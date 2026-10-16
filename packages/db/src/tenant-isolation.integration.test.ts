import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, type Transaction } from './database.js';
import { invitations, memberships, organisations, users } from './schema/index.js';
import { setTenantContext, type TenantContext } from './tenant-transaction.js';

// Everything runs as app_runtime, the role the API and the worker use (ADR-007). The queries below
// deliberately have no WHERE clause on organisation_id: RLS alone has to hold (ADR-006).
const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const db = createDatabase(pool);

const organisationA = randomUUID();
const organisationB = randomUUID();
const userInBoth = randomUUID();
const userInA = randomUUID();

function inContext<T>(context: TenantContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await setTenantContext(tx, context);
    return work(tx);
  });
}

/** The PostgreSQL error code behind a failed Drizzle query. */
async function errorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { cause?: { code?: string } }).cause?.code;
  }
}

beforeAll(async () => {
  await db.insert(users).values([
    { id: userInBoth, name: 'In both', email: `${userInBoth}@example.test` },
    { id: userInA, name: 'In A', email: `${userInA}@example.test` },
  ]);
  // Creating an organisation sets its new ID as the context first, as the API will (P3-02).
  for (const [id, members] of [
    [organisationA, [userInBoth, userInA]],
    [organisationB, [userInBoth]],
  ] as const) {
    await inContext({ organisationId: id }, async (tx) => {
      await tx.insert(organisations).values({
        id,
        name: `Organisation ${id}`,
        slug: id,
        currency: 'EUR',
        timeZone: 'Europe/Warsaw',
      });
      await tx
        .insert(memberships)
        .values(members.map((userId) => ({ organisationId: id, userId, role: 'owner' as const })));
    });
  }
});

afterAll(async () => {
  await pool.end();
});

describe('TEN-02 row-level security as app_runtime', () => {
  it('an unfiltered query returns only the current tenant’s rows', async () => {
    const { orgs, members } = await inContext({ organisationId: organisationA }, async (tx) => ({
      orgs: await tx.select().from(organisations),
      members: await tx.select().from(memberships),
    }));

    expect(orgs.map((org) => org.id)).toEqual([organisationA]);
    expect(members.map((member) => member.userId).sort()).toEqual([userInA, userInBoth].sort());
    expect(members.every((member) => member.organisationId === organisationA)).toBe(true);
  });

  it('without a tenant context, queries return no rows', async () => {
    const { orgs, members } = await inContext({}, async (tx) => ({
      orgs: await tx.select().from(organisations),
      members: await tx.select().from(memberships),
    }));

    expect(orgs).toEqual([]);
    expect(members).toEqual([]);
  });

  it('with only the user set, a user sees their own memberships and organisations', async () => {
    const { orgs, members } = await inContext({ userId: userInBoth }, async (tx) => ({
      orgs: await tx.select().from(organisations),
      members: await tx.select().from(memberships),
    }));

    expect(orgs.map((org) => org.id).sort()).toEqual([organisationA, organisationB].sort());
    expect(members.every((member) => member.userId === userInBoth)).toBe(true);
    expect(members).toHaveLength(2);
  });

  it('with a tenant chosen, the user’s own rows in other organisations aren’t visible', async () => {
    const { orgs, members } = await inContext(
      { userId: userInBoth, organisationId: organisationA },
      async (tx) => ({
        orgs: await tx.select().from(organisations),
        members: await tx.select().from(memberships),
      }),
    );

    expect(orgs.map((org) => org.id)).toEqual([organisationA]);
    expect(members.every((member) => member.organisationId === organisationA)).toBe(true);
  });

  it('writes without a tenant context fail', async () => {
    const id = randomUUID();
    const insert = inContext({}, (tx) =>
      tx.insert(organisations).values({
        id,
        name: 'No context',
        slug: id,
        currency: 'EUR',
        timeZone: 'UTC',
      }),
    );

    expect(await errorCode(insert)).toBe('42501');
  });

  it('a tenant can neither add rows to another tenant nor change its rows', async () => {
    const addToB = inContext({ organisationId: organisationA }, (tx) =>
      tx
        .insert(memberships)
        .values({ organisationId: organisationB, userId: userInA, role: 'admin' }),
    );
    const renameB = inContext({ organisationId: organisationA }, (tx) =>
      tx
        .update(organisations)
        .set({ name: 'Taken over' })
        .where(eq(organisations.id, organisationB))
        .returning(),
    );

    expect(await errorCode(addToB)).toBe('42501');
    expect(await renameB).toEqual([]);
  });
});

describe('INV-02 invitations before a tenant is chosen', () => {
  it('INV-02 a user sees only the invitations addressed to their own email, in any case', async () => {
    const forUser = randomUUID();
    const forSomeoneElse = randomUUID();
    await inContext({ organisationId: organisationB }, async (tx) => {
      await tx.insert(invitations).values([
        {
          id: forUser,
          organisationId: organisationB,
          email: `Invitee-${userInA}@Example.Test`,
          role: 'member',
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
          invitedBy: userInBoth,
        },
        {
          id: forSomeoneElse,
          organisationId: organisationB,
          email: `someone-else-${userInA}@example.test`,
          role: 'member',
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
          invitedBy: userInBoth,
        },
      ]);
    });
    const user = { userId: userInA, userEmail: `invitee-${userInA}@example.test` };

    const beforeTenant = await inContext(user, (tx) => tx.select().from(invitations));
    const insideTenantA = await inContext({ ...user, organisationId: organisationA }, (tx) =>
      tx.select().from(invitations),
    );

    expect(beforeTenant.map((invitation) => invitation.id)).toEqual([forUser]);
    expect(insideTenantA).toEqual([]);
  });
});
