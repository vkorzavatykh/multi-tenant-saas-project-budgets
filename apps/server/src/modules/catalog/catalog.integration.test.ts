// Catalogue (P4-01): clients, projects with budgets, people. ACC-01 per endpoint; CALC-03 validation.
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import type { AuditPageDto } from '../audit/audit.controller.js';
import type { ClientDto, PersonDto, ProjectDto } from './catalog.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;
let member: SignedInUser;

async function call(user: SignedInUser, method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** A fresh organisation with an owner, an admin and a member, and one client, project and person. */
async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
    { userId: member.id, role: 'member' },
  ]);
  const base = `/api/orgs/${id}`;
  const client = (await call(owner, 'POST', `${base}/clients`, { name: 'Northwind' }))
    .body as ClientDto;
  const project = (
    await call(owner, 'POST', `${base}/projects`, {
      clientId: client.id,
      code: 'web-01',
      name: 'Website',
      budgetAmount: '12000',
    })
  ).body as ProjectDto;
  const person = (
    await call(owner, 'POST', `${base}/people`, { email: 'Anna@Example.test', name: 'Anna' })
  ).body as PersonDto;
  return { id, base, client, project, person };
}

beforeAll(async () => {
  api = await startApi({ pool });
  [owner, admin, member] = await Promise.all([
    signedInUser(api, pool, 'Olga'),
    signedInUser(api, pool, 'Adam'),
    signedInUser(api, pool, 'Mira'),
  ]);
});

afterAll(async () => {
  await api.close();
});

describe('ACC-01 catalogue permissions', () => {
  it('ACC-01 every member reads clients, projects and people', async () => {
    const { base, project } = await organisation();

    for (const path of ['/clients', '/projects', `/projects/${project.id}`, '/people']) {
      expect((await call(member, 'GET', `${base}${path}`)).status).toBe(200);
    }
  });

  it('ACC-01 only owners and admins change the catalogue; members get 403', async () => {
    const { base, client, project, person } = await organisation();
    const changes: [string, string, () => unknown][] = [
      ['POST', '/clients', () => ({ name: `Client ${randomUUID()}` })],
      ['PATCH', `/clients/${client.id}`, () => ({ name: 'Renamed client' })],
      [
        'POST',
        '/projects',
        () => ({
          clientId: client.id,
          code: `P-${randomUUID().slice(0, 8)}`,
          name: 'Another',
          budgetAmount: '500',
        }),
      ],
      ['PATCH', `/projects/${project.id}`, () => ({ name: 'Renamed project' })],
      ['POST', `/projects/${project.id}/archive`, () => undefined],
      ['POST', `/projects/${project.id}/reactivate`, () => undefined],
      ['POST', '/people', () => ({ email: `${randomUUID()}@example.test`, name: 'Someone' })],
      ['PATCH', `/people/${person.id}`, () => ({ name: 'Renamed person' })],
    ];

    for (const [method, path, body] of changes) {
      expect(
        (await call(member, method, `${base}${path}`, body())).status,
        `${method} ${path}`,
      ).toBe(403);
      for (const allowed of [admin, owner]) {
        expect(
          (await call(allowed, method, `${base}${path}`, body())).status,
          `${method} ${path}`,
        ).toBeLessThan(300);
      }
    }
  });
});

describe('projects', () => {
  it('stores the code uppercase and the budget as a decimal string', async () => {
    const { project } = await organisation();

    expect(project).toMatchObject({ code: 'WEB-01', budgetAmount: '12000.00', status: 'active' });
  });

  it('CALC-03 a budget is a positive decimal string with at most 2 decimals', async () => {
    const { base, client } = await organisation();
    const create = (budgetAmount: unknown) =>
      call(owner, 'POST', `${base}/projects`, {
        clientId: client.id,
        code: `B-${randomUUID().slice(0, 8)}`,
        name: 'Budgeted',
        budgetAmount,
      });

    for (const invalid of ['0', '0.00', '-5', '12.345', 'abc', '1e3', '1,000', 12000, '']) {
      expect((await create(invalid)).status, JSON.stringify(invalid)).toBe(400);
    }
    expect((await create('0.01')).body).toMatchObject({ budgetAmount: '0.01' });
    expect((await create('999999999999.99')).body).toMatchObject({
      budgetAmount: '999999999999.99',
    });
  });

  it('a code is unique in the organisation, whatever its case; another organisation may reuse it', async () => {
    const first = await organisation();
    const second = await organisation();
    const duplicate = await call(owner, 'POST', `${first.base}/projects`, {
      clientId: first.client.id,
      code: 'WEB-01',
      name: 'Duplicate',
      budgetAmount: '1',
    });

    expect(duplicate.status).toBe(409);
    expect(second.project.code).toBe('WEB-01');
  });

  it('archives and reactivates a project; the list can be filtered by status', async () => {
    const { base, project } = await organisation();

    const archived = await call(admin, 'POST', `${base}/projects/${project.id}/archive`);
    const listed = await call(member, 'GET', `${base}/projects?status=archived`);
    const reactivated = await call(admin, 'POST', `${base}/projects/${project.id}/reactivate`);

    expect(archived.body).toMatchObject({ status: 'archived' });
    expect((listed.body as ProjectDto[]).map((p) => p.id)).toEqual([project.id]);
    expect(reactivated.body).toMatchObject({ status: 'active' });
  });

  it('AUD-01 project and budget changes are audited', async () => {
    const { id, base, project } = await organisation();
    await call(admin, 'PATCH', `${base}/projects/${project.id}`, { budgetAmount: '15000.50' });
    await call(admin, 'POST', `${base}/projects/${project.id}/archive`);
    await call(admin, 'POST', `${base}/projects/${project.id}/archive`);
    await call(owner, 'POST', `${base}/projects/${project.id}/reactivate`);

    const log = (
      (await call(owner, 'GET', `/api/orgs/${id}/audit-log`)).body as AuditPageDto
    ).items.reverse();

    // The organisation comes from the test helper, not the API, so it has no entry of its own;
    // archiving twice records one change.
    expect(log.map((entry) => entry.action)).toEqual([
      'project.created',
      'project.updated',
      'project.archived',
      'project.reactivated',
    ]);
    expect(log.find((entry) => entry.action === 'project.updated')?.data).toEqual({
      budgetAmount: { from: '12000.00', to: '15000.50' },
    });
  });

  it('a project needs a client of this organisation', async () => {
    const { base } = await organisation();

    expect(
      (
        await call(owner, 'POST', `${base}/projects`, {
          clientId: randomUUID(),
          code: 'NO-CLIENT',
          name: 'Orphan',
          budgetAmount: '1',
        })
      ).status,
    ).toBe(404);
  });
});

describe('people', () => {
  it('stores the email lowercased and keeps it unique in the organisation, whatever its case', async () => {
    const { base, person } = await organisation();
    const duplicate = await call(owner, 'POST', `${base}/people`, {
      email: 'ANNA@example.TEST',
      name: 'Anna again',
    });

    expect(person.email).toBe('anna@example.test');
    expect(duplicate.status).toBe(409);
  });
});
