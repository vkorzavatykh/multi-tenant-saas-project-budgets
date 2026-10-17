// The isolation suite (P3-08, TEN-03): every tenant endpoint, called by the owner of organisation A
// with organisation B's IDs, answers 404 and changes nothing in B; A's lists never return B's rows. The
// route-coverage test fails when a tenant endpoint is added without a case here.
import { lockOrganisation, recalculateProject } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AlertDto } from './modules/alerts/alerts.dto.js';
import type { AuditPageDto } from './modules/audit/audit.controller.js';
import type { ClientDto, PersonDto, ProjectDto } from './modules/catalog/catalog.dto.js';
import type { DashboardDto } from './modules/consumption/consumption.dto.js';
import { CSV_HEADER } from './modules/imports/csv-file.js';
import type { ImportDto, ImportPageDto } from './modules/imports/imports.dto.js';
import type { RateDto } from './modules/rates/rates.dto.js';
import type { InvitationDto } from './modules/invitations/invitations.dto.js';
import type { MemberDto } from './modules/memberships/memberships.dto.js';
import type { OrganisationDto } from './modules/organisations/organisations.dto.js';
import { startApi, type TestApi } from './testing/api.js';
import { createOrganisation } from './testing/organisations.js';
import { tenantRoutes } from './testing/tenant-routes.js';
import { type SignedInUser, signedInUser } from './testing/users.js';
import { inOrganisation, insertEntries } from './testing/valuation.js';

/** Organisation B, the one the attacks aim at. */
interface Target {
  organisationId: string;
  member: SignedInUser;
  invitationId: string;
  clientId: string;
  projectId: string;
  personId: string;
  rateId: string;
  importId: string;
  alertId: string;
  auditEntryIds: string[];
}

interface IsolationCase {
  /** Path parameters other than :organisationId, filled with B's IDs. */
  params?: (b: Target) => Record<string, string>;
  body?: unknown;
  /** A body that refers to B's records, such as a project for B's client. */
  bodyFromB?: (b: Target) => unknown;
  /** A multipart form, for uploads. */
  form?: () => FormData;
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
  'GET /api/orgs/:organisationId/billing': {},
  'POST /api/orgs/:organisationId/billing/checkout': {},
  'POST /api/orgs/:organisationId/billing/portal': {},
  'GET /api/orgs/:organisationId/audit-log': {
    rowsOf: (body, b) =>
      (body as AuditPageDto).items
        .map((entry) => entry.id)
        .filter((id) => b.auditEntryIds.includes(id)),
  },
  'GET /api/orgs/:organisationId/clients': {
    rowsOf: (body, b) => (body as ClientDto[]).map((c) => c.id).filter((id) => id === b.clientId),
  },
  'POST /api/orgs/:organisationId/clients': { body: { name: 'Planted client' } },
  'PATCH /api/orgs/:organisationId/clients/:clientId': {
    params: (b) => ({ clientId: b.clientId }),
    body: { name: 'Renamed client' },
  },
  'GET /api/orgs/:organisationId/projects': {
    rowsOf: (body, b) => (body as ProjectDto[]).map((p) => p.id).filter((id) => id === b.projectId),
  },
  'POST /api/orgs/:organisationId/projects': {
    bodyFromB: (b) => ({
      clientId: b.clientId,
      code: 'PLANT-1',
      name: 'Planted',
      budgetAmount: '10',
    }),
  },
  'GET /api/orgs/:organisationId/projects/:projectId': {
    params: (b) => ({ projectId: b.projectId }),
  },
  'PATCH /api/orgs/:organisationId/projects/:projectId': {
    params: (b) => ({ projectId: b.projectId }),
    body: { budgetAmount: '1' },
  },
  'POST /api/orgs/:organisationId/projects/:projectId/archive': {
    params: (b) => ({ projectId: b.projectId }),
  },
  'POST /api/orgs/:organisationId/projects/:projectId/reactivate': {
    params: (b) => ({ projectId: b.projectId }),
  },
  'GET /api/orgs/:organisationId/people': {
    rowsOf: (body, b) => (body as PersonDto[]).map((p) => p.id).filter((id) => id === b.personId),
  },
  'POST /api/orgs/:organisationId/people': {
    body: { email: 'planted@example.test', name: 'Planted' },
  },
  'PATCH /api/orgs/:organisationId/people/:personId': {
    params: (b) => ({ personId: b.personId }),
    body: { name: 'Renamed person' },
  },
  'GET /api/orgs/:organisationId/people/:personId/rates': {
    params: (b) => ({ personId: b.personId }),
  },
  'POST /api/orgs/:organisationId/people/:personId/rates': {
    params: (b) => ({ personId: b.personId }),
    body: { rate: '1.00', effectiveFrom: '2026-01-15' },
  },
  'GET /api/orgs/:organisationId/projects/:projectId/rates': {
    params: (b) => ({ projectId: b.projectId }),
  },
  'PATCH /api/orgs/:organisationId/rates/:rateId': {
    params: (b) => ({ rateId: b.rateId }),
    body: { rate: '1.00' },
  },
  'DELETE /api/orgs/:organisationId/rates/:rateId': { params: (b) => ({ rateId: b.rateId }) },
  'GET /api/orgs/:organisationId/imports': {
    rowsOf: (body, b) =>
      (body as ImportPageDto).items.map((i) => i.id).filter((id) => id === b.importId),
  },
  'POST /api/orgs/:organisationId/imports': { form: () => csvForm('planted.csv') },
  'GET /api/orgs/:organisationId/imports/:importId': {
    params: (b) => ({ importId: b.importId }),
  },
  'GET /api/orgs/:organisationId/imports/:importId/errors': {
    params: (b) => ({ importId: b.importId }),
  },
  'GET /api/orgs/:organisationId/imports/:importId/file': {
    params: (b) => ({ importId: b.importId }),
  },
  'GET /api/orgs/:organisationId/alerts': {
    rowsOf: (body, b) => (body as AlertDto[]).map((a) => a.id).filter((id) => id === b.alertId),
  },
  'POST /api/orgs/:organisationId/alerts/:alertId/acknowledge': {
    params: (b) => ({ alertId: b.alertId }),
  },
  'GET /api/orgs/:organisationId/dashboard': {
    rowsOf: (body, b) =>
      (body as DashboardDto).projects.map((p) => p.id).filter((id) => id === b.projectId),
  },
  'GET /api/orgs/:organisationId/projects/:projectId/consumption': {
    params: (b) => ({ projectId: b.projectId }),
  },
  'GET /api/orgs/:organisationId/projects/:projectId/entries': {
    params: (b) => ({ projectId: b.projectId }),
  },
};

function csvForm(name: string): FormData {
  const form = new FormData();
  form.append('source', 'isolation');
  form.append(
    'file',
    new Blob([`${CSV_HEADER.join(',')}\nT-1,2026-01-15,someone@example.test,X-1,1.00,\n`], {
      type: 'text/csv',
    }),
    name,
  );
  return form;
}

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let attacker: SignedInUser;
let ownerOfB: SignedInUser;
let organisationA: string;
let projectOfA: ProjectDto;
let personOfA: PersonDto;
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
  const response = await api.request(method, path, {
    cookie: user.cookie,
    body: testCase.form?.() ?? testCase.body ?? testCase.bodyFromB?.(b),
  });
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
    auditLog: ((await read('/audit-log')) as AuditPageDto).items,
    clients: (await read('/clients')) as ClientDto[],
    projects: (await read('/projects')) as ProjectDto[],
    people: (await read('/people')) as PersonDto[],
    rates: (await read(`/people/${b.personId}/rates`)) as RateDto[],
    dashboard: ((await read('/dashboard')) as DashboardDto).projects,
    entries: await read(`/projects/${b.projectId}/entries`),
    imports: ((await read('/imports')) as ImportPageDto).items,
    alerts: (await read('/alerts?status=all')) as AlertDto[],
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
  const catalogue = async (organisationId: string, owner: SignedInUser, tag: string) => {
    const post = async <T>(path: string, body: unknown) =>
      (await (
        await api.request('POST', `/api/orgs/${organisationId}${path}`, {
          cookie: owner.cookie,
          body,
        })
      ).json()) as T;
    const client = await post<ClientDto>('/clients', { name: `Client ${tag}` });
    const project = await post<ProjectDto>('/projects', {
      clientId: client.id,
      code: `${tag}-01`,
      name: `Project ${tag}`,
      budgetAmount: '1000.00',
    });
    const person = await post<PersonDto>('/people', {
      email: `person-${tag.toLowerCase()}@example.test`,
      name: `Person ${tag}`,
    });
    const rate = await post<RateDto>(`/people/${person.id}/rates`, {
      rate: '80.00',
      effectiveFrom: '2026-01-01',
    });
    return { client, project, person, rate };
  };
  const catalogueOfA = await catalogue(organisationA, userA, 'A');
  projectOfA = catalogueOfA.project;
  personOfA = catalogueOfA.person;
  const catalogueOfB = await catalogue(organisationB, userB, 'B');
  // B's project has valued entries, so a leak of consumption or entries would show.
  await insertEntries(pool, organisationB, [
    {
      projectId: catalogueOfB.project.id,
      personId: catalogueOfB.person.id,
      workDate: '2026-01-15',
      // 800 of a 1,000 budget at 80 an hour: B has an open 75% alert.
      hours: '10.00',
    },
  ]);
  await inOrganisation(pool, organisationB, async (tx) => {
    await lockOrganisation(tx, organisationB);
    await recalculateProject(tx, organisationB, catalogueOfB.project.id);
  });
  const importOfB = (await (
    await api.request('POST', `/api/orgs/${organisationB}/imports`, {
      cookie: userB.cookie,
      body: csvForm('b-secrets.csv'),
    })
  ).json()) as ImportDto;
  const alertsOfB = (await (
    await api.request('GET', `/api/orgs/${organisationB}/alerts`, { cookie: userB.cookie })
  ).json()) as AlertDto[];
  if (alertsOfB.length === 0) {
    throw new Error('Organisation B needs an open alert for the alert cases to mean anything');
  }
  const auditOfB = (await (
    await api.request('GET', `/api/orgs/${organisationB}/audit-log`, { cookie: userB.cookie })
  ).json()) as AuditPageDto;
  b = {
    organisationId: organisationB,
    member: memberOfB,
    invitationId: invitation.id,
    clientId: catalogueOfB.client.id,
    projectId: catalogueOfB.project.id,
    personId: catalogueOfB.person.id,
    rateId: catalogueOfB.rate.id,
    importId: importOfB.id,
    alertId: alertsOfB[0]?.id ?? '',
    auditEntryIds: auditOfB.items.map((entry) => entry.id),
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

  it.each(routes.filter((route) => suite[route]?.params ?? suite[route]?.bodyFromB))(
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

  it('TEN-03 a record of A can’t be pointed at one of B’s: moving A’s project to B’s client is 404', async () => {
    const response = await api.request(
      'PATCH',
      `/api/orgs/${organisationA}/projects/${projectOfA.id}`,
      {
        cookie: attacker.cookie,
        body: { clientId: b.clientId },
      },
    );

    expect(response.status).toBe(404);
  });

  it('TEN-03 a rate for A’s person can’t point at B’s project', async () => {
    const response = await api.request(
      'POST',
      `/api/orgs/${organisationA}/people/${personOfA.id}/rates`,
      {
        cookie: attacker.cookie,
        body: { rate: '1.00', effectiveFrom: '2026-02-01', projectId: b.projectId },
      },
    );

    expect(response.status).toBe(404);
  });

  it('TEN-03 after every attempt, organisation B is exactly as it was', async () => {
    expect(await snapshot()).toEqual(snapshotOfB);
  });
});
