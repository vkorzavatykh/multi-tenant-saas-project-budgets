// Audit log (P3-07): AUD-01 through the API, AUD-03 for reading. AUD-02 is a database test in packages/db.
import { randomBytes } from 'node:crypto';
import { auditLog, createDatabase, eq, invitations, setTenantContext } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import type { EmailMessage, EmailSender } from '../email/email-sender.js';
import type { AuditEntryDto, AuditPageDto } from './audit.controller.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const sent: EmailMessage[] = [];
const capture: EmailSender = {
  send: (message) => {
    sent.push(message);
    return Promise.resolve();
  },
};
const failing: EmailSender = { send: () => Promise.reject(new Error('SMTP is down')) };

let api: TestApi;
let apiWithoutEmail: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;
let member: SignedInUser;
let outsider: SignedInUser;

async function call(user: SignedInUser, method: string, path: string, body?: unknown, on = api) {
  const response = await on.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function entries(organisationId: string, as = owner, query = ''): Promise<AuditEntryDto[]> {
  const { status, body } = await call(as, 'GET', `/api/orgs/${organisationId}/audit-log${query}`);
  if (status !== 200) {
    throw new Error(`audit log: ${String(status)}`);
  }
  return (body as AuditPageDto).items;
}

function tokenSentTo(email: string): string {
  const message = sent.filter((candidate) => candidate.to === email).at(-1);
  return (
    new URL(/https?:\/\/\S+/.exec(message?.text ?? '')?.[0] ?? 'http://x').searchParams.get(
      'token',
    ) ?? ''
  );
}

beforeAll(async () => {
  // The same secret, so a session from one instance is valid on the other.
  const secret = randomBytes(32).toString('hex');
  api = await startApi({ pool, email: capture, secret });
  apiWithoutEmail = await startApi({ pool, email: failing, secret });
  [owner, admin, member, outsider] = await Promise.all([
    signedInUser(api, pool, 'Olga'),
    signedInUser(api, pool, 'Adam'),
    signedInUser(api, pool, 'Mira'),
    signedInUser(api, pool, 'Otto'),
  ]);
});

afterAll(async () => {
  await api.close();
  await apiWithoutEmail.close();
});

describe('AUD-01 changes are recorded with them', () => {
  it('AUD-01 organisation, invitation, membership and role changes each leave an entry', async () => {
    const created = await call(owner, 'POST', '/api/orgs', {
      name: 'Audited',
      slug: `audited-${owner.id.slice(0, 8)}`,
      currency: 'EUR',
      timeZone: 'Europe/Warsaw',
    });
    const id = (created.body as { id: string }).id;
    const orgs = `/api/orgs/${id}`;
    await call(owner, 'PATCH', orgs, { name: 'Audited Ltd' });
    await call(owner, 'POST', `${orgs}/invitations`, { email: admin.email, role: 'admin' });
    await call(admin, 'POST', '/api/invitations/accept', { token: tokenSentTo(admin.email) });
    await call(owner, 'POST', `${orgs}/invitations`, { email: member.email, role: 'member' });
    await call(member, 'POST', '/api/invitations/accept', { token: tokenSentTo(member.email) });
    await call(admin, 'PATCH', `${orgs}/members/${member.id}`, { role: 'admin' });
    await call(owner, 'DELETE', `${orgs}/members/${member.id}`);
    const revocable = await call(owner, 'POST', `${orgs}/invitations`, {
      email: outsider.email,
      role: 'member',
    });
    await call(owner, 'DELETE', `${orgs}/invitations/${(revocable.body as { id: string }).id}`);
    await call(admin, 'DELETE', `${orgs}/membership`);

    const log = (await entries(id)).reverse();

    expect(log.map(({ action, actor }) => [action, actor?.name])).toEqual([
      ['organisation.created', 'Olga'],
      ['organisation.updated', 'Olga'],
      ['invitation.sent', 'Olga'],
      ['invitation.accepted', 'Adam'],
      ['invitation.sent', 'Olga'],
      ['invitation.accepted', 'Mira'],
      ['membership.role_changed', 'Adam'],
      ['membership.removed', 'Olga'],
      ['invitation.sent', 'Olga'],
      ['invitation.revoked', 'Olga'],
      ['membership.left', 'Adam'],
    ]);
    expect(log[1]?.data).toEqual({ name: { from: 'Audited', to: 'Audited Ltd' } });
    expect(log[6]).toMatchObject({
      entity: 'membership',
      entityId: member.id,
      data: { email: member.email, from: 'member', to: 'admin' },
    });
  });

  it('AUD-01 a change that fails leaves no entry: they share the transaction', async () => {
    const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);
    const before = await entries(id);

    // The invitation and its entry are written, then the email fails and the request rolls back.
    const response = await call(
      owner,
      'POST',
      `/api/orgs/${id}/invitations`,
      { email: 'unreachable@example.test', role: 'member' },
      apiWithoutEmail,
    );
    const stored = await createDatabase(pool).transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: id });
      return tx.select().from(invitations).where(eq(invitations.email, 'unreachable@example.test'));
    });

    expect(response.status).toBe(500);
    expect(stored).toEqual([]);
    expect(await entries(id)).toEqual(before);
  });

  it('AUD-01 a refused change writes nothing', async () => {
    const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);

    expect((await call(owner, 'DELETE', `/api/orgs/${id}/membership`)).status).toBe(409);
    expect(await entries(id)).toEqual([]);
  });
});

describe('AUD-03 reading the audit log', () => {
  it('AUD-03 owners and admins read it; members can’t; outsiders get 404', async () => {
    const id = await createOrganisation(pool, [
      { userId: owner.id, role: 'owner' },
      { userId: admin.id, role: 'admin' },
      { userId: member.id, role: 'member' },
    ]);

    expect((await call(admin, 'GET', `/api/orgs/${id}/audit-log`)).status).toBe(200);
    expect((await call(member, 'GET', `/api/orgs/${id}/audit-log`)).status).toBe(403);
    expect((await call(outsider, 'GET', `/api/orgs/${id}/audit-log`)).status).toBe(404);
  });

  it('AUD-03 nobody reads another organisation’s entries', async () => {
    const mine = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }], 'Mine');
    const theirs = await createOrganisation(
      pool,
      [{ userId: outsider.id, role: 'owner' }],
      'Theirs',
    );
    await call(outsider, 'PATCH', `/api/orgs/${theirs}`, { name: 'Theirs, renamed' });
    await call(owner, 'PATCH', `/api/orgs/${mine}`, { name: 'Mine, renamed' });

    const own = await entries(mine);

    expect(own.map((entry) => entry.data)).toEqual([
      { name: { from: 'Mine', to: 'Mine, renamed' } },
    ]);
    expect((await call(owner, 'GET', `/api/orgs/${theirs}/audit-log`)).status).toBe(404);
  });

  it('pages through the entries, newest first', async () => {
    const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }], 'Paged');
    for (const name of ['One', 'Two', 'Three']) {
      await call(owner, 'PATCH', `/api/orgs/${id}`, { name });
    }

    const first = (await call(owner, 'GET', `/api/orgs/${id}/audit-log?limit=2`))
      .body as AuditPageDto;
    const next = (
      await call(owner, 'GET', `/api/orgs/${id}/audit-log?limit=2&cursor=${first.nextCursor ?? ''}`)
    ).body as AuditPageDto;

    expect(first.items.map((entry) => (entry.data.name as { to: string }).to)).toEqual([
      'Three',
      'Two',
    ]);
    expect(next.items.map((entry) => (entry.data.name as { to: string }).to)).toEqual(['One']);
    expect(next.nextCursor).toBeNull();
    expect((await call(owner, 'GET', `/api/orgs/${id}/audit-log?limit=500`)).status).toBe(400);
    expect((await call(owner, 'GET', `/api/orgs/${id}/audit-log?cursor=bm9wZQ`)).status).toBe(400);
  });

  it('pages through entries written in one transaction, which share a timestamp, without losing one', async () => {
    const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }], 'Same time');
    await createDatabase(pool).transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: id });
      await tx.insert(auditLog).values(
        ['first', 'second', 'third', 'fourth', 'fifth'].map((step) => ({
          organisationId: id,
          action: 'test.step',
          entity: 'organisation',
          entityId: id,
          data: { step },
        })),
      );
    });

    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: AuditPageDto = (
        await call(
          owner,
          'GET',
          `/api/orgs/${id}/audit-log?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        )
      ).body as AuditPageDto;
      seen.push(...page.items.map((entry) => entry.id));
      cursor = page.nextCursor;
    }

    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });
});
