import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createDatabase } from './database.js';
import { auditLog, memberships, organisations, users } from './schema/index.js';
import { setTenantContext } from './tenant-transaction.js';
import { eq } from 'drizzle-orm';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const db = createDatabase(pool);
const organisationId = randomUUID();
const userId = randomUUID();

/** The PostgreSQL error code behind a failed Drizzle query. */
async function errorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { cause?: { code?: string } }).cause?.code;
  }
}

const asTenant = <T>(work: Parameters<typeof db.transaction<T>>[0]) =>
  db.transaction(async (tx) => {
    await setTenantContext(tx, { userId, organisationId });
    return work(tx);
  });

beforeAll(async () => {
  await db.insert(users).values({ id: userId, name: 'Auditor', email: `${userId}@example.test` });
  await asTenant(async (tx) => {
    await tx.insert(organisations).values({
      id: organisationId,
      name: 'Audited',
      slug: organisationId,
      currency: 'EUR',
      timeZone: 'UTC',
    });
    await tx.insert(memberships).values({ organisationId, userId, role: 'owner' });
  });
});

afterAll(async () => {
  await pool.end();
});

it('AUD-02 app_runtime can add audit entries but not change or delete them', async () => {
  const [entry] = await asTenant((tx) =>
    tx
      .insert(auditLog)
      .values({ organisationId, actorUserId: userId, action: 'test.done', entity: 'test' })
      .returning(),
  );
  const id = entry?.id ?? '';

  // One at a time: a refusal that arrives while another is still awaited would be an unhandled
  // rejection.
  expect(
    await errorCode(
      asTenant((tx) =>
        tx.update(auditLog).set({ action: 'test.rewritten' }).where(eq(auditLog.id, id)),
      ),
    ),
  ).toBe('42501');
  expect(await errorCode(asTenant((tx) => tx.delete(auditLog).where(eq(auditLog.id, id))))).toBe(
    '42501',
  );
  const [kept] = await asTenant((tx) => tx.select().from(auditLog).where(eq(auditLog.id, id)));
  expect(kept?.action).toBe('test.done');
});
