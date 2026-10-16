// Memberships (P3-05): list, change role, remove, leave. ACC-02, ACC-03, ACC-04 through the API.
import { randomUUID } from 'node:crypto';
import {
  and,
  createDatabase,
  eq,
  memberships,
  organisations,
  setTenantContext,
  sql,
} from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import type { Role } from '../tenancy/permissions.js';
import type { MemberDto } from './memberships.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let users: SignedInUser[];
let outsider: SignedInUser;

async function call(user: SignedInUser, method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** A fresh organisation per test, with the first users in the given roles. */
async function organisation(...roles: Role[]) {
  const members = roles.map((role, index) => {
    const user = users[index];
    if (!user) {
      throw new Error('not enough test users');
    }
    return { user, role };
  });
  const id = await createOrganisation(
    pool,
    members.map(({ user, role }) => ({ userId: user.id, role })),
  );
  return { id, members: members.map(({ user }) => user) };
}

async function roles(organisationId: string, as: SignedInUser): Promise<Record<string, Role>> {
  const { body } = await call(as, 'GET', `/api/orgs/${organisationId}/members`);
  return Object.fromEntries((body as MemberDto[]).map((member) => [member.userId, member.role]));
}

beforeAll(async () => {
  api = await startApi({ pool });
  users = await Promise.all(
    ['Olga', 'Oscar', 'Ada', 'Max'].map((name) => signedInUser(api, pool, name)),
  );
  outsider = await signedInUser(api, pool, 'Outsider');
});

afterAll(async () => {
  await api.close();
});

describe('listing members', () => {
  it('every member sees the members with their names, emails and roles', async () => {
    const { id, members } = await organisation('owner', 'admin', 'member');
    const [owner, admin, member] = members as [SignedInUser, SignedInUser, SignedInUser];
    const { status, body } = await call(member, 'GET', `/api/orgs/${id}/members`);

    expect(status).toBe(200);
    expect(
      (body as MemberDto[]).map(({ userId, email, role }) => ({ userId, email, role })),
    ).toEqual([
      { userId: owner.id, email: owner.email, role: 'owner' },
      { userId: admin.id, email: admin.email, role: 'admin' },
      { userId: member.id, email: member.email, role: 'member' },
    ]);
  });
});

describe('ACC-03 who changes roles', () => {
  it('ACC-03 admins promote and demote members and admins', async () => {
    const { id, members } = await organisation('owner', 'admin', 'member');
    const [, admin, member] = members as [SignedInUser, SignedInUser, SignedInUser];

    const promoted = await call(admin, 'PATCH', `/api/orgs/${id}/members/${member.id}`, {
      role: 'admin',
    });
    const demoted = await call(admin, 'PATCH', `/api/orgs/${id}/members/${member.id}`, {
      role: 'member',
    });

    expect(promoted).toMatchObject({ status: 200, body: { userId: member.id, role: 'admin' } });
    expect(demoted).toMatchObject({ status: 200, body: { role: 'member' } });
  });

  it('ACC-03 admins can’t grant the owner role, demote an owner or remove one', async () => {
    const { id, members } = await organisation('owner', 'admin', 'member');
    const [owner, admin, member] = members as [SignedInUser, SignedInUser, SignedInUser];
    const before = await roles(id, owner);

    expect(
      (await call(admin, 'PATCH', `/api/orgs/${id}/members/${member.id}`, { role: 'owner' }))
        .status,
    ).toBe(403);
    expect(
      (await call(admin, 'PATCH', `/api/orgs/${id}/members/${admin.id}`, { role: 'owner' })).status,
    ).toBe(403);
    expect(
      (await call(admin, 'PATCH', `/api/orgs/${id}/members/${owner.id}`, { role: 'admin' })).status,
    ).toBe(403);
    expect((await call(admin, 'DELETE', `/api/orgs/${id}/members/${owner.id}`)).status).toBe(403);
    expect(await roles(id, owner)).toEqual(before);
  });

  it('ACC-03 owners grant and remove the owner role', async () => {
    const { id, members } = await organisation('owner', 'admin');
    const [owner, admin] = members as [SignedInUser, SignedInUser];

    const granted = await call(owner, 'PATCH', `/api/orgs/${id}/members/${admin.id}`, {
      role: 'owner',
    });
    const removed = await call(admin, 'PATCH', `/api/orgs/${id}/members/${owner.id}`, {
      role: 'member',
    });

    expect(granted).toMatchObject({ status: 200, body: { role: 'owner' } });
    expect(removed).toMatchObject({ status: 200, body: { role: 'member' } });
  });

  it('members can’t change roles; non-members get 404', async () => {
    const { id, members } = await organisation('owner', 'member');
    const [owner, member] = members as [SignedInUser, SignedInUser];

    expect(
      (await call(member, 'PATCH', `/api/orgs/${id}/members/${member.id}`, { role: 'admin' }))
        .status,
    ).toBe(403);
    expect(
      (await call(outsider, 'PATCH', `/api/orgs/${id}/members/${owner.id}`, { role: 'member' }))
        .status,
    ).toBe(404);
  });

  it('a user who isn’t a member of this organisation is 404, even by a malformed ID', async () => {
    const { id, members } = await organisation('owner');
    const [owner] = members as [SignedInUser];

    expect(
      (await call(owner, 'PATCH', `/api/orgs/${id}/members/${outsider.id}`, { role: 'admin' }))
        .status,
    ).toBe(404);
    expect((await call(owner, 'DELETE', `/api/orgs/${id}/members/${randomUUID()}`)).status).toBe(
      404,
    );
    expect((await call(owner, 'DELETE', `/api/orgs/${id}/members/not-an-id`)).status).toBe(404);
  });
});

describe('ACC-02 an organisation always has an owner', () => {
  it('ACC-02 the last owner can’t be demoted, removed or leave', async () => {
    const { id, members } = await organisation('owner', 'admin');
    const [owner] = members as [SignedInUser];

    const demote = await call(owner, 'PATCH', `/api/orgs/${id}/members/${owner.id}`, {
      role: 'admin',
    });
    const remove = await call(owner, 'DELETE', `/api/orgs/${id}/members/${owner.id}`);
    const leave = await call(owner, 'DELETE', `/api/orgs/${id}/membership`);

    expect([demote.status, remove.status, leave.status]).toEqual([409, 409, 409]);
    expect((await roles(id, owner))[owner.id]).toBe('owner');
  });

  it('ACC-02 with a second owner, an owner can leave', async () => {
    const { id, members } = await organisation('owner', 'owner');
    const [first, second] = members as [SignedInUser, SignedInUser];

    expect((await call(first, 'DELETE', `/api/orgs/${id}/membership`)).status).toBe(204);
    expect(await roles(id, second)).toEqual({ [second.id]: 'owner' });
  });

  it('ACC-02 two owners demoting each other at the same moment leave one owner', async () => {
    for (let round = 0; round < 5; round++) {
      const { id, members } = await organisation('owner', 'owner');
      const [first, second] = members as [SignedInUser, SignedInUser];

      const results = await Promise.all([
        call(first, 'PATCH', `/api/orgs/${id}/members/${second.id}`, { role: 'admin' }),
        call(second, 'PATCH', `/api/orgs/${id}/members/${first.id}`, { role: 'admin' }),
      ]);
      const owners = Object.values(await roles(id, first)).filter((role) => role === 'owner');

      // One succeeds. The other is refused: 409 if both read two owners, or 403 if it started after
      // the first had committed and its caller was no longer an owner.
      const statuses = results.map((result) => result.status).sort();
      expect(statuses[0]).toBe(200);
      expect([403, 409]).toContain(statuses[1]);
      expect(owners).toHaveLength(1);
    }
  });
});

describe('membership changes use the caller’s role as it is once the organisation is locked', () => {
  it('ACC-03 an owner demoted while their request waits for the lock is refused', async () => {
    const { id, members } = await organisation('owner', 'owner', 'member');
    const [first, second, member] = members as [SignedInUser, SignedInUser, SignedInUser];

    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });
    // Another change holds the organisation's lock and demotes the first owner.
    const concurrentChange = createDatabase(pool).transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: id });
      await tx.execute(
        sql`select 1 from ${organisations} where ${organisations.id} = ${id} for update`,
      );
      locked();
      await held;
      await tx
        .update(memberships)
        .set({ role: 'member' })
        .where(and(eq(memberships.organisationId, id), eq(memberships.userId, first.id)));
    });
    await lockTaken;

    // The first owner's request passes the permission check as an owner, then waits for the lock.
    const request = call(first, 'PATCH', `/api/orgs/${id}/members/${member.id}`, { role: 'admin' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await concurrentChange;

    expect((await request).status).toBe(403);
    expect((await roles(id, second))[member.id]).toBe('member');
  });
});

describe('ACC-04 removal takes effect at once', () => {
  it('ACC-04 a removed member loses this organisation and keeps their others', async () => {
    const { id, members } = await organisation('owner', 'member');
    const [owner, member] = members as [SignedInUser, SignedInUser];
    const other = await createOrganisation(pool, [{ userId: member.id, role: 'owner' }]);

    expect((await call(member, 'GET', `/api/orgs/${id}`)).status).toBe(200);
    expect((await call(owner, 'DELETE', `/api/orgs/${id}/members/${member.id}`)).status).toBe(204);
    expect((await call(member, 'GET', `/api/orgs/${id}`)).status).toBe(404);
    expect((await call(member, 'GET', `/api/orgs/${id}/members`)).status).toBe(404);
    expect((await call(member, 'GET', `/api/orgs/${other}`)).status).toBe(200);
  });

  it('a member who leaves loses access the same way', async () => {
    const { id, members } = await organisation('owner', 'member');
    const [, member] = members as [SignedInUser, SignedInUser];

    expect((await call(member, 'DELETE', `/api/orgs/${id}/membership`)).status).toBe(204);
    expect((await call(member, 'GET', `/api/orgs/${id}`)).status).toBe(404);
  });
});
