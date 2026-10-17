// Rates (P4-02): default and project rates with effective dates. RATE-01 and RATE-04 through the API,
// ACC-01 per endpoint, the currency lock and the audit entries. RATE-02 is the resolution's unit tests.
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import type { AuditPageDto } from '../audit/audit.controller.js';
import type { ClientDto, PersonDto, ProjectDto } from '../catalog/catalog.dto.js';
import type { RateDto } from './rates.dto.js';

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

async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
    { userId: member.id, role: 'member' },
  ]);
  const base = `/api/orgs/${id}`;
  const client = (await call(owner, 'POST', `${base}/clients`, { name: 'Client' }))
    .body as ClientDto;
  const project = (
    await call(owner, 'POST', `${base}/projects`, {
      clientId: client.id,
      code: 'WEB-01',
      name: 'Website',
      budgetAmount: '10000',
    })
  ).body as ProjectDto;
  const person = (
    await call(owner, 'POST', `${base}/people`, { email: 'anna@example.test', name: 'Anna' })
  ).body as PersonDto;
  const rates = `${base}/people/${person.id}/rates`;
  return { id, base, project, person, rates };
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

describe('rates', () => {
  it('adds default and project rates and lists them, newest start first', async () => {
    const { project, person, rates } = await organisation();
    await call(admin, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' });
    await call(admin, 'POST', rates, {
      rate: '120.5',
      effectiveFrom: '2026-03-01',
      projectId: project.id,
    });
    await call(admin, 'POST', rates, {
      rate: '90.00',
      effectiveFrom: '2026-06-01',
      projectId: null,
    });

    const listed = await call(member, 'GET', rates);

    expect(listed.status).toBe(200);
    expect(
      (listed.body as RateDto[]).map(({ personId, projectId, rate, effectiveFrom }) => ({
        personId,
        projectId,
        rate,
        effectiveFrom,
      })),
    ).toEqual([
      { personId: person.id, projectId: null, rate: '90.00', effectiveFrom: '2026-06-01' },
      { personId: person.id, projectId: project.id, rate: '120.50', effectiveFrom: '2026-03-01' },
      { personId: person.id, projectId: null, rate: '80.00', effectiveFrom: '2026-01-01' },
    ]);
  });

  it('lists a project’s rates, and nothing for a project that doesn’t exist', async () => {
    const { base, project, rates } = await organisation();
    await call(owner, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' });
    const projectRate = (
      await call(owner, 'POST', rates, {
        rate: '120',
        effectiveFrom: '2026-03-01',
        projectId: project.id,
      })
    ).body as RateDto;

    const listed = await call(member, 'GET', `${base}/projects/${project.id}/rates`);
    const missing = await call(
      member,
      'GET',
      `${base}/projects/00000000-0000-4000-8000-000000000000/rates`,
    );

    expect(listed).toEqual({ status: 200, body: [projectRate] });
    expect(missing.status).toBe(404);
  });

  it('RATE-01 two rates in one scope can’t start on the same date', async () => {
    const { project, rates, base } = await organisation();
    await call(owner, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' });
    const second = (await call(owner, 'POST', rates, { rate: '85', effectiveFrom: '2026-02-01' }))
      .body as RateDto;

    const sameDefault = await call(owner, 'POST', rates, {
      rate: '81',
      effectiveFrom: '2026-01-01',
    });
    const projectSameDay = await call(owner, 'POST', rates, {
      rate: '100',
      effectiveFrom: '2026-01-01',
      projectId: project.id,
    });
    const movedOntoFirst = await call(owner, 'PATCH', `${base}/rates/${second.id}`, {
      effectiveFrom: '2026-01-01',
    });

    expect(sameDefault.status).toBe(409);
    expect(projectSameDay.status).toBe(201);
    expect(movedOntoFirst.status).toBe(409);
  });

  it('RATE-04 a rate is a positive decimal string with at most 2 decimals; dates are real dates', async () => {
    const { rates } = await organisation();
    const add = (rate: unknown, effectiveFrom: unknown = '2026-01-01') =>
      call(owner, 'POST', rates, { rate, effectiveFrom });

    for (const invalid of ['0', '0.00', '-10', '85.555', 'eighty', 85, '100000000']) {
      expect((await add(invalid)).status, JSON.stringify(invalid)).toBe(400);
    }
    for (const date of ['2026-02-30', '2026-1-1', '01.01.2026', '2026-01-01T00:00:00Z']) {
      expect((await add('80', date)).status, date).toBe(400);
    }
    expect((await add('0.01')).status).toBe(201);
  });

  it('changes and deletes a rate', async () => {
    const { base, rates } = await organisation();
    const rate = (await call(owner, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' }))
      .body as RateDto;

    const changed = await call(admin, 'PATCH', `${base}/rates/${rate.id}`, { rate: '82.50' });
    const removed = await call(admin, 'DELETE', `${base}/rates/${rate.id}`);

    expect(changed.body).toMatchObject({ rate: '82.50', effectiveFrom: '2026-01-01' });
    expect(removed.status).toBe(204);
    expect((await call(admin, 'GET', rates)).body).toEqual([]);
    expect((await call(admin, 'DELETE', `${base}/rates/${rate.id}`)).status).toBe(404);
  });

  it('ACC-01 members read rates; only owners and admins add, change or delete them', async () => {
    const { base, rates } = await organisation();
    const rate = (await call(owner, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' }))
      .body as RateDto;

    expect((await call(member, 'GET', rates)).status).toBe(200);
    expect(
      (await call(member, 'POST', rates, { rate: '1', effectiveFrom: '2026-05-01' })).status,
    ).toBe(403);
    expect((await call(member, 'PATCH', `${base}/rates/${rate.id}`, { rate: '1' })).status).toBe(
      403,
    );
    expect((await call(member, 'DELETE', `${base}/rates/${rate.id}`)).status).toBe(403);
  });

  it('an unknown person or project is 404', async () => {
    const { base, rates } = await organisation();

    expect((await call(owner, 'GET', `${base}/people/${crypto.randomUUID()}/rates`)).status).toBe(
      404,
    );
    expect(
      (
        await call(owner, 'POST', rates, {
          rate: '80',
          effectiveFrom: '2026-01-01',
          projectId: crypto.randomUUID(),
        })
      ).status,
    ).toBe(404);
  });

  it('AUD-01 rate changes are audited', async () => {
    const { id, base, rates } = await organisation();
    const rate = (await call(owner, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' }))
      .body as RateDto;
    await call(owner, 'PATCH', `${base}/rates/${rate.id}`, { rate: '85' });
    await call(owner, 'DELETE', `${base}/rates/${rate.id}`);

    const log = ((await call(owner, 'GET', `/api/orgs/${id}/audit-log`)).body as AuditPageDto).items
      .filter((entry) => entry.entity === 'rate')
      .reverse();

    expect(log.map((entry) => entry.action)).toEqual([
      'rate.created',
      'rate.updated',
      'rate.deleted',
    ]);
    expect(log[1]?.data).toMatchObject({ rate: { from: '80.00', to: '85.00' } });
  });
});

describe('the organisation’s currency', () => {
  it('can change until the first rate exists, and then not; other settings still can', async () => {
    const { base, rates } = await organisation();

    expect((await call(owner, 'PATCH', base, { currency: 'PLN' })).status).toBe(200);
    await call(owner, 'POST', rates, { rate: '80', effectiveFrom: '2026-01-01' });
    expect((await call(owner, 'PATCH', base, { currency: 'USD' })).status).toBe(409);
    expect((await call(owner, 'PATCH', base, { currency: 'PLN', name: 'Renamed' })).status).toBe(
      200,
    );
  });
});
