// The isolation suite (P3-08, TEN-03): every tenant endpoint, called by the owner of organisation A
// with organisation B's IDs, answers 404 and changes nothing in B; A's lists never return B's rows. The
// route-coverage test fails when a tenant endpoint is added without a case here.
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AuditEntryDto } from './modules/audit/audit.controller.js';
import type { InvitationDto } from './modules/invitations/invitations.dto.js';
import type { MemberDto } from './modules/memberships/memberships.dto.js';
import type { OrganisationDto } from './modules/organisations/organisations.dto.js';
import { startApi, type TestApi } from './testing/api.js';
import { createOrganisation } from './testing/organisations.js';
import { tenantRoutes } from './testing/tenant-routes.js';
import { type SignedInUser, signedInUser } from './testing/users.js';

/** Organisation B, the one the attacks aim at. */
interface Target {
  organisationId: string;
  member: SignedInUser;
  invitationId: string;
  auditEntryIds: string[];
}

interface IsolationCase {
  /** Path parameters other than :organisationId, filled with B's IDs. */
  params?: (b: Target) => Record<string, string>;
  body?: unknown;
  /** For a list: the IDs in A's response that belong to B. Must always be empty. */
  rowsOf?: (body: unknown, b: Target) => string[];
}

// One case per tenant endpoint. Adding an endpoint without a case fails the coverage test below.
const suite: Record<string, IsolationCase> = {
  'GET /api/orgs/:organisationId': {},
  'PATCH /api/orgs/:organisationId': { body: { name: 'Taken over' } },
  'GET /api/orgs/:organisationId/members': {
    rowsOf: (body, b) =>
      (body as MemberDto[]).map((member) => member.userId).filter((id) => id === b.member.id),
  },
  'PATCH /api/orgs/:organisationId/members/:userId': {
    params: (b) => ({ userId: b.member.id }),
    body: { role: 'admin' },
  },
  'DELETE /api/orgs/:organisationId/members/:userId': { params: (b) => ({ userId: b.member.id }) },
  'DELETE /api/orgs/:organisationId/membership': {},
  'GET /api/orgs/:organisationId/invitations': {
    rowsOf: (body, b) =>
      (body as InvitationDto[])
        .map((invitation) => invitation.id)
        .filter((id) => id === b.invitationId),
  },
  'POST /api/orgs/:organisationId/invitations': {
    body: { email: 'new-hire@example.test', role: 'member' },
  },
  'DELETE /api/orgs/:organisationId/invitations/:invitationId': {
    params: (b) => ({ invitationId: b.invitationId }),
  },
  'GET /api/orgs/:organisationId/audit-log': {
    rowsOf: (body, b) =>
      (body as AuditEntryDto[])
        .map((entry) => entry.id)
        .filter((id) => b.auditEntryIds.includes(id)),
  },
};

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let attacker: SignedInUser;
let ownerOfB: SignedInUser;
let organisationA: string;
let b: Target;
let snapshotOfB: unknown;

async function call(
  user: SignedInUser,
  route: string,
  organisationId: string,
  testCase: IsolationCase,
) {
  const [method = 'GET', template = ''] = route.split(' ');
  const params: Record<string, string> = { organisationId, ...testCase.params?.(b) };
  const path = template.replace(/:(\w+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) {
      throw new Error(`${route}: no value for :${name}; give the case its params`);
    }
    return value;
  });
  const response = await api.request(method, path, { cookie: user.cookie, body: testCase.body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** What organisation B looks like to its owner: the record, the members, invitations and log. */
async function snapshot(): Promise<unknown> {
  const read = async (path: string) =>
    (
      await api.request('GET', `/api/orgs/${b.organisationId}${path}`, { cookie: ownerOfB.cookie })
    ).json();
  return {
    organisation: (await read('')) as OrganisationDto,
    members: (await read('/members')) as MemberDto[],
    invitations: (await read('/invitations')) as InvitationDto[],
    auditLog: (await read('/audit-log')) as AuditEntryDto[],
  };
}

beforeAll(async () => {
  api = await startApi({ pool });
  const [userA, colleagueOfA, userB, memberOfB] = await Promise.all([
    signedInUser(api, pool, 'Alice'),
    signedInUser(api, pool, 'Andrew'),
    signedInUser(api, pool, 'Bob'),
    signedInUser(api, pool, 'Beth'),
  ]);
  attacker = userA;
  ownerOfB = userB;
  // The attacker owns A, so no permission check can hide a leak: only the tenant boundary stops them.
  organisationA = await createOrganisation(
    pool,
    [
      { userId: userA.id, role: 'owner' },
      { userId: colleagueOfA.id, role: 'member' },
    ],
    'Organisation A',
  );
  const organisationB = await createOrganisation(
    pool,
    [
      { userId: userB.id, role: 'owner' },
      { userId: memberOfB.id, role: 'member' },
    ],
    'Organisation B',
  );
  await api.request('POST', `/api/orgs/${organisationA}/invitations`, {
    cookie: userA.cookie,
    body: { email: 'joining-a@example.test', role: 'member' },
  });
  const invitation = (await (
    await api.request('POST', `/api/orgs/${organisationB}/invitations`, {
      cookie: userB.cookie,
      body: { email: 'joining-b@example.test', role: 'member' },
    })
  ).json()) as InvitationDto;
  const auditOfB = (await (
    await api.request('GET', `/api/orgs/${organisationB}/audit-log`, { cookie: userB.cookie })
  ).json()) as AuditEntryDto[];
  b = {
    organisationId: organisationB,
    member: memberOfB,
    invitationId: invitation.id,
    auditEntryIds: auditOfB.map((entry) => entry.id),
  };
  snapshotOfB = await snapshot();
});

afterAll(async () => {
  await api.close();
});

const routes = Object.keys(suite);

describe('TEN-03 isolation suite', () => {
  it('TEN-03 route coverage: every tenant endpoint has a case in the suite', () => {
    expect(tenantRoutes(api.app)).toEqual([...routes].sort());
  });

  it.each(routes)('TEN-03 %s with organisation B in the URL is 404', async (route) => {
    const { status } = await call(attacker, route, b.organisationId, suite[route] ?? {});

    expect(status).toBe(404);
  });

  it.each(routes.filter((route) => suite[route]?.params))(
    'TEN-03 %s in organisation A with B’s IDs is 404',
    async (route) => {
      const { status } = await call(attacker, route, organisationA, suite[route] ?? {});

      expect(status).toBe(404);
    },
  );

  it.each(routes.filter((route) => suite[route]?.rowsOf))(
    'TEN-03 %s in organisation A returns none of B’s rows',
    async (route) => {
      const testCase = suite[route] ?? {};
      const { status, body } = await call(attacker, route, organisationA, testCase);

      expect(status).toBe(200);
      expect(testCase.rowsOf?.(body, b)).toEqual([]);
    },
  );

  it('TEN-03 after every attempt, organisation B is exactly as it was', async () => {
    expect(await snapshot()).toEqual(snapshotOfB);
  });
});
