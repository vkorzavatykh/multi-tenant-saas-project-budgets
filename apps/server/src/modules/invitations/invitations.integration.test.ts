// Invitations (P3-06): create, revoke, accept, with the email through Mailpit. INV-01 … INV-05.
import { createDatabase, eq, invitations, setTenantContext, sql } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi, WEB_ORIGIN } from '../../testing/api.js';
import { type Mailpit, startMailpit } from '../../testing/mailpit.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { SmtpEmailSender } from '../email/smtp-email-sender.js';
import { hashInvitationToken } from './invitation-token.js';
import type { InvitationDto } from './invitations.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let mailpit: Mailpit;
let api: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;
let member: SignedInUser;

async function call(user: SignedInUser, method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** A fresh organisation with the owner, the admin and the member. */
function team(): Promise<string> {
  return createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
    { userId: member.id, role: 'member' },
  ]);
}

/** Invites an address and returns the token from the email Mailpit received for it. */
async function invite(organisationId: string, email: string, role = 'member', as = owner) {
  const previous = await mailpit.waitForText(email).catch(() => '');
  const response = await call(as, 'POST', `/api/orgs/${organisationId}/invitations`, {
    email,
    role,
  });
  if (response.status !== 201) {
    return { response, token: '', text: '' };
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const text = await mailpit.waitForText(email);
    if (text !== previous) {
      const link = new URL(/https?:\/\/\S+/.exec(text)?.[0] ?? '');
      return { response, token: link.searchParams.get('token') ?? '', text, link };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('no new invitation email');
}

const accept = (user: SignedInUser, token: string) =>
  call(user, 'POST', '/api/invitations/accept', { token });

/** Moves an invitation's expiry into the past, as if seven days had gone by. */
async function expire(organisationId: string, token: string): Promise<void> {
  await createDatabase(pool).transaction(async (tx) => {
    await setTenantContext(tx, { organisationId });
    await tx
      .update(invitations)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(invitations.tokenHash, hashInvitationToken(token)));
  });
}

beforeAll(async () => {
  mailpit = await startMailpit();
  api = await startApi({
    pool,
    email: new SmtpEmailSender(mailpit.smtpUrl, 'Project Budgets <no-reply@project-budgets.test>'),
  });
  [owner, admin, member] = await Promise.all([
    signedInUser(api, pool, 'Olga'),
    signedInUser(api, pool, 'Adam'),
    signedInUser(api, pool, 'Mira'),
  ]);
});

afterAll(async () => {
  await api.close();
  await mailpit.stop();
});

describe('sending invitations', () => {
  it('sends the invitation by email with a link to the web app', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Ivy');
    const { response, text, link } = await invite(organisationId, invitee.email);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ email: invitee.email, role: 'member', status: 'open' });
    expect(link?.origin).toBe(WEB_ORIGIN);
    expect(link?.pathname).toBe('/invitations/accept');
    expect(text).toContain(
      'Olga invited you to join Test organisation on Project Budgets as member.',
    );
  });

  it('INV-05 only a hash of the token is stored', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Ivo');
    const { token } = await invite(organisationId, invitee.email);
    const stored = await createDatabase(pool).transaction(async (tx) => {
      await setTenantContext(tx, { organisationId });
      return tx.select().from(invitations).where(eq(invitations.email, invitee.email));
    });

    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).toBe(hashInvitationToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('INV-04 only owners invite owners; admins invite admins and members', async () => {
    const organisationId = await team();
    const asAdmin = await call(admin, 'POST', `/api/orgs/${organisationId}/invitations`, {
      email: 'future-owner@example.test',
      role: 'owner',
    });
    const adminInvitesAdmin = await call(admin, 'POST', `/api/orgs/${organisationId}/invitations`, {
      email: 'future-admin@example.test',
      role: 'admin',
    });
    const asOwner = await call(owner, 'POST', `/api/orgs/${organisationId}/invitations`, {
      email: 'future-owner@example.test',
      role: 'owner',
    });

    expect(asAdmin.status).toBe(403);
    expect(adminInvitesAdmin.status).toBe(201);
    expect(asOwner.status).toBe(201);
  });

  it('members can’t invite; an address that already belongs to a member is refused', async () => {
    const organisationId = await team();

    expect(
      (
        await call(member, 'POST', `/api/orgs/${organisationId}/invitations`, {
          email: 'someone@example.test',
          role: 'member',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(owner, 'POST', `/api/orgs/${organisationId}/invitations`, {
          email: member.email.toUpperCase(),
          role: 'member',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(owner, 'POST', `/api/orgs/${organisationId}/invitations`, {
          email: 'not-an-email',
          role: 'member',
        })
      ).status,
    ).toBe(400);
  });
});

describe('accepting invitations', () => {
  it('INV-02 only the invited, verified address can accept, matched case-insensitively', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Iris');
    const stranger = await signedInUser(api, pool, 'Stan');
    const { token } = await invite(organisationId, invitee.email.toUpperCase(), 'admin');

    const byStranger = await accept(stranger, token);
    const byInvitee = await accept(invitee, token);

    expect(byStranger.status).toBe(404);
    expect(byInvitee).toEqual({ status: 200, body: { organisationId, role: 'admin' } });
    expect((await call(invitee, 'GET', `/api/orgs/${organisationId}`)).body).toMatchObject({
      role: 'admin',
    });
    expect((await call(stranger, 'GET', `/api/orgs/${organisationId}`)).status).toBe(404);
  });

  it('INV-01 an invitation is single-use', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Ian');
    const { token } = await invite(organisationId, invitee.email);

    expect((await accept(invitee, token)).status).toBe(200);
    expect((await accept(invitee, token)).status).toBe(410);
  });

  it('INV-01 an invitation can’t be accepted after it expires', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Ina');
    const { token } = await invite(organisationId, invitee.email);
    await expire(organisationId, token);

    expect((await accept(invitee, token)).status).toBe(410);
    expect((await call(invitee, 'GET', `/api/orgs/${organisationId}`)).status).toBe(404);
  });

  it('an unknown token is 404', async () => {
    const invitee = await signedInUser(api, pool, 'Ike');

    expect((await accept(invitee, 'x'.repeat(43))).status).toBe(404);
  });
});

describe('re-inviting and revoking', () => {
  it('INV-03 inviting the same address again revokes the previous open invitation', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Isa');
    const first = await invite(organisationId, invitee.email);
    const second = await invite(organisationId, invitee.email.toUpperCase(), 'admin', admin);
    const open = (await call(owner, 'GET', `/api/orgs/${organisationId}/invitations`))
      .body as InvitationDto[];

    expect(second.token).not.toBe(first.token);
    expect(open.filter((invitation) => invitation.email === invitee.email)).toHaveLength(1);
    expect((await accept(invitee, first.token)).status).toBe(410);
    expect((await accept(invitee, second.token)).body).toMatchObject({ role: 'admin' });
  });

  it('a revoked invitation can’t be accepted', async () => {
    const organisationId = await team();
    const invitee = await signedInUser(api, pool, 'Ilse');
    const { token, response } = await invite(organisationId, invitee.email);
    const { id } = response.body as InvitationDto;

    expect(
      (await call(admin, 'DELETE', `/api/orgs/${organisationId}/invitations/${id}`)).status,
    ).toBe(204);
    expect((await accept(invitee, token)).status).toBe(410);
  });

  it('members can’t list or revoke invitations; another organisation’s is 404', async () => {
    const organisationId = await team();
    const other = await team();
    const invitee = await signedInUser(api, pool, 'Ilya');
    const { response } = await invite(organisationId, invitee.email);
    const { id } = response.body as InvitationDto;

    expect((await call(member, 'GET', `/api/orgs/${organisationId}/invitations`)).status).toBe(403);
    expect(
      (await call(member, 'DELETE', `/api/orgs/${organisationId}/invitations/${id}`)).status,
    ).toBe(403);
    expect((await call(owner, 'DELETE', `/api/orgs/${other}/invitations/${id}`)).status).toBe(404);
  });
});
