// Read models (P4-04): the dashboard, a project's consumption and its entries, from the stored valuation.
// CALC-04 through the API with a fixed clock; the formulas themselves are unit-tested in valuation.test.ts.
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { insertEntries, recalculateMarkedProjects } from '../../testing/valuation.js';
import type { ClientDto, PersonDto, ProjectDto } from '../catalog/catalog.dto.js';
import type {
  DashboardDto,
  EntryDto,
  EntryPageDto,
  ProjectConsumptionDto,
} from './consumption.dto.js';

// 23:30 UTC on 28 March 2026 is 00:30 on 29 March in Warsaw, the test organisations' time zone.
const NOW = new Date('2026-03-28T23:30:00Z');
const TODAY = '2026-03-29';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let api: TestApi;
let owner: SignedInUser;
let member: SignedInUser;

async function call(user: SignedInUser, method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: user.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: member.id, role: 'member' },
  ]);
  const base = `/api/orgs/${id}`;
  const post = async (path: string, body: unknown) => {
    const created = await call(owner, 'POST', `${base}${path}`, body);
    expect(created.status).toBe(201);
    return created.body;
  };
  const client = (await post('/clients', { name: 'Northwind' })) as ClientDto;
  const project = async (code: string, budgetAmount: string) =>
    (await post('/projects', {
      clientId: client.id,
      code,
      name: code,
      budgetAmount,
    })) as ProjectDto;
  const person = async (name: string) =>
    (await post('/people', { email: `${name.toLowerCase()}@example.test`, name })) as PersonDto;
  return {
    id,
    base,
    client,
    web: await project('WEB', '10000'),
    app: await project('APP', '1000'),
    anna: await person('Anna'),
    ben: await person('Ben'),
    post,
  };
}

/** Two projects with entries around the burn-rate window, valued by Anna's default rate of 100. */
async function organisationWithEntries() {
  const org = await organisation();
  const { id, web, app, anna, ben } = org;
  const entry = (projectId: string, personId: string, workDate: string, hours: string) => ({
    projectId,
    personId,
    workDate,
    hours,
  });
  await insertEntries(pool, id, [
    entry(web.id, anna.id, '2026-03-01', '10.00'), // 28 days before today: outside the window
    entry(web.id, anna.id, '2026-03-02', '2.00'), // today − 27: the window's first day
    entry(web.id, ben.id, '2026-03-10', '4.00'), // Ben has no rate: unvalued (CALC-02)
    entry(web.id, anna.id, TODAY, '3.00'), // today in Warsaw, still 28 March in UTC
    entry(web.id, anna.id, '2026-03-30', '1.00'), // tomorrow: consumed, but not in the window
    entry(app.id, anna.id, '2026-03-15', '12.00'),
  ]);
  // Adding the rate asks for a recalculation of both projects (RATE-03); done here as the job would.
  await org.post(`/people/${anna.id}/rates`, { rate: '100', effectiveFrom: '2026-01-01' });
  await recalculateMarkedProjects(pool, id);
  return org;
}

beforeAll(async () => {
  api = await startApi({ pool, now: () => NOW });
  [owner, member] = await Promise.all([
    signedInUser(api, pool, 'Olga'),
    signedInUser(api, pool, 'Mira'),
  ]);
});

afterAll(async () => {
  await api.close();
});

describe('dashboard', () => {
  it('CALC-03 CALC-04 active projects with consumed %, burn rate and runway; today in the organisation’s time zone', async () => {
    const { base, client, web, app, post } = await organisationWithEntries();
    const archived = (await post('/projects', {
      clientId: client.id,
      code: 'OLD',
      name: 'Archived',
      budgetAmount: '100',
    })) as ProjectDto;
    await call(owner, 'POST', `${base}/projects/${archived.id}/archive`);

    const dashboard = await call(member, 'GET', `${base}/dashboard`);

    expect(dashboard.status).toBe(200);
    expect(dashboard.body).toEqual({
      today: TODAY,
      projects: [
        {
          id: app.id,
          code: 'APP',
          name: 'APP',
          clientId: client.id,
          clientName: 'Northwind',
          budgetAmount: '1000.00',
          consumedAmount: '1200.00',
          remainingAmount: '-200.00',
          consumedPercent: '120',
          consumedHours: '12.00',
          unvaluedHours: '0.00',
          burnRatePerWeek: '300.00',
          // Nothing left: no runway (CALC-04).
          runwayWeeks: null,
          recalculating: false,
        },
        {
          id: web.id,
          code: 'WEB',
          name: 'WEB',
          clientId: client.id,
          clientName: 'Northwind',
          budgetAmount: '10000.00',
          consumedAmount: '1600.00',
          remainingAmount: '8400.00',
          consumedPercent: '16',
          consumedHours: '20.00',
          unvaluedHours: '4.00',
          // 2 h on the window's first day and 3 h today, at 100: 500 ÷ 4.
          burnRatePerWeek: '125.00',
          runwayWeeks: '67.20',
          recalculating: false,
        },
      ],
    } satisfies DashboardDto);
  });

  it('CALC-04 a project with no entries has no burn rate and no runway', async () => {
    const { base, web } = await organisation();

    const dashboard = (await call(owner, 'GET', `${base}/dashboard`)).body as DashboardDto;

    expect(dashboard.projects.find((project) => project.id === web.id)).toMatchObject({
      consumedAmount: '0.00',
      remainingAmount: '10000.00',
      consumedPercent: '0',
      burnRatePerWeek: '0.00',
      runwayWeeks: null,
    });
  });
});

describe('project consumption', () => {
  it('CALC-04 the dashboard’s figures and the consumption per week, Monday to Sunday', async () => {
    const { base, web } = await organisationWithEntries();

    const consumption = await call(member, 'GET', `${base}/projects/${web.id}/consumption`);

    expect(consumption.status).toBe(200);
    expect(consumption.body).toEqual({
      projectId: web.id,
      today: TODAY,
      budgetAmount: '10000.00',
      consumedAmount: '1600.00',
      remainingAmount: '8400.00',
      consumedPercent: '16',
      consumedHours: '20.00',
      unvaluedHours: '4.00',
      burnRatePerWeek: '125.00',
      runwayWeeks: '67.20',
      recalculating: false,
      weeks: [
        { weekStart: '2026-02-23', consumedAmount: '1000.00', hours: '10.00' },
        { weekStart: '2026-03-02', consumedAmount: '200.00', hours: '2.00' },
        { weekStart: '2026-03-09', consumedAmount: '0.00', hours: '4.00' },
        { weekStart: '2026-03-23', consumedAmount: '300.00', hours: '3.00' },
        { weekStart: '2026-03-30', consumedAmount: '100.00', hours: '1.00' },
      ],
    } satisfies ProjectConsumptionDto);
  });

  it('is 404 for a project that doesn’t exist or an ID that isn’t one', async () => {
    const { base } = await organisation();

    expect(
      (
        await call(
          owner,
          'GET',
          `${base}/projects/00000000-0000-4000-8000-000000000000/consumption`,
        )
      ).status,
    ).toBe(404);
    expect((await call(owner, 'GET', `${base}/projects/not-a-uuid/consumption`)).status).toBe(404);
  });
});

describe('entries', () => {
  it('pages through a project’s entries, newest work date first, with their rate and amount', async () => {
    const { id, base, web, anna, ben, post } = await organisation();
    await insertEntries(pool, id, [
      ...['2026-03-03', '2026-03-03', '2026-03-03', '2026-03-05', '2026-03-01'].map((workDate) => ({
        projectId: web.id,
        personId: anna.id,
        workDate,
        hours: '2.50',
      })),
      { projectId: web.id, personId: ben.id, workDate: '2026-03-04', hours: '1.00' },
      { projectId: web.id, personId: ben.id, workDate: '2026-03-02', hours: '1.25' },
    ]);
    await post(`/people/${anna.id}/rates`, { rate: '85', effectiveFrom: '2026-01-01' });
    await recalculateMarkedProjects(pool, id);
    const entries = `${base}/projects/${web.id}/entries`;

    const all = (await call(member, 'GET', entries)).body as EntryPageDto;
    const pages: EntryPageDto[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const query: string = cursor ? `&cursor=${cursor}` : '';
      const page = await call(member, 'GET', `${entries}?limit=3${query}`);
      expect(page.status).toBe(200);
      pages.push(page.body as EntryPageDto);
      cursor = (page.body as EntryPageDto).nextCursor;
    }

    expect(all.nextCursor).toBeNull();
    expect(all.items.map((entry) => entry.workDate)).toEqual([
      '2026-03-05',
      '2026-03-04',
      '2026-03-03',
      '2026-03-03',
      '2026-03-03',
      '2026-03-02',
      '2026-03-01',
    ]);
    expect(pages.map((page) => page.items.length)).toEqual([3, 3, 1]);
    expect(pages.flatMap((page) => page.items)).toEqual(all.items);
    expect(all.items[0]).toEqual({
      id: expect.any(String) as string,
      workDate: '2026-03-05',
      personId: anna.id,
      personName: 'Anna',
      hours: '2.50',
      description: '',
      rate: '85.00',
      valuedAmount: '212.50',
    } satisfies EntryDto);
    // CALC-02: Ben has no rate; his entries show no rate and no amount, not zero.
    expect(all.items[1]).toMatchObject({ personName: 'Ben', rate: null, valuedAmount: null });
  });

  it('refuses a cursor it didn’t issue and a page size out of range', async () => {
    const { base, web } = await organisation();
    const entries = `${base}/projects/${web.id}/entries`;

    expect((await call(owner, 'GET', `${entries}?cursor=bm90LWEtY3Vyc29y`)).status).toBe(400);
    expect((await call(owner, 'GET', `${entries}?limit=0`)).status).toBe(400);
    expect((await call(owner, 'GET', `${entries}?limit=201`)).status).toBe(400);
    expect((await call(owner, 'GET', `${entries}?limit=200`)).body).toEqual({
      items: [],
      nextCursor: null,
    });
  });
});
