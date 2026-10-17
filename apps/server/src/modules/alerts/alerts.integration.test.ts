// Budget alerts (P6-06): raised and resolved by the evaluation after every recalculation and after a
// budget change (ALR-01, ALR-02), on valued amounts only (ALR-03), acknowledged without resolving (ALR-04).
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import {
  inOrganisation,
  insertEntries,
  recalculateMarkedProjects,
} from '../../testing/valuation.js';
import type { AuditPageDto } from '../audit/audit.controller.js';
import type { ClientDto, PersonDto, ProjectDto } from '../catalog/catalog.dto.js';
import type { RateDto } from '../rates/rates.dto.js';
import { lockOrganisation, recalculateProject } from '@project-budgets/db';
import type { AlertDto } from './alerts.dto.js';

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

/** WEB-01 with a budget of 1,000; Anna at 100 an hour, Ben without a rate. */
async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
    { userId: member.id, role: 'member' },
  ]);
  const base = `/api/orgs/${id}`;
  const client = (await call(owner, 'POST', `${base}/clients`, { name: 'Client' }))
    .body as ClientDto;
  const web = (
    await call(owner, 'POST', `${base}/projects`, {
      clientId: client.id,
      code: 'WEB-01',
      name: 'Website',
      budgetAmount: '1000',
    })
  ).body as ProjectDto;
  const person = async (name: string) =>
    (await call(owner, 'POST', `${base}/people`, { email: `${name}@example.test`, name }))
      .body as PersonDto;
  const anna = await person('anna');
  const ben = await person('ben');
  const rate = (
    await call(owner, 'POST', `${base}/people/${anna.id}/rates`, {
      rate: '100',
      effectiveFrom: '2026-01-01',
    })
  ).body as RateDto;
  let day = 1;
  /** Adds hours as an import would, then recalculates the project as the import does. */
  const work = async (personId: string, hours: string) => {
    await insertEntries(pool, id, [
      { projectId: web.id, personId, workDate: `2026-03-${String(day++).padStart(2, '0')}`, hours },
    ]);
    await inOrganisation(pool, id, async (tx) => {
      await lockOrganisation(tx, id);
      await recalculateProject(tx, id, web.id);
    });
  };
  return { id, base, web, anna, ben, rate, work };
}

const openAlerts = async (base: string) =>
  ((await call(member, 'GET', `${base}/alerts`)).body as AlertDto[])
    .map((alert) => alert.threshold)
    .sort((a, b) => a - b);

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

describe('alerts', () => {
  it('ALR-01 one alert per threshold reached, raised by the recalculation that reaches it', async () => {
    const { base, anna, work } = await organisation();

    await work(anna.id, '7.40');
    expect(await openAlerts(base)).toEqual([]);
    await work(anna.id, '0.10'); // 750 of 1,000: 75% exactly
    expect(await openAlerts(base)).toEqual([75]);
    await work(anna.id, '2.00'); // 950
    expect(await openAlerts(base)).toEqual([75, 90]);
    await work(anna.id, '1.00'); // 1,050
    expect(await openAlerts(base)).toEqual([75, 90, 100]);
    await work(anna.id, '1.00'); // still over: no second alert per threshold
    expect(await openAlerts(base)).toEqual([75, 90, 100]);

    const [latest] = (await call(member, 'GET', `${base}/alerts`)).body as AlertDto[];
    expect(latest).toMatchObject({
      projectCode: 'WEB-01',
      threshold: 100,
      resolvedAt: null,
      acknowledgedAt: null,
      consumedPercent: '115',
      unvaluedHours: '0.00',
    });
  });

  it('ALR-02 a lower rate resolves what is no longer reached; reaching it again raises a new alert', async () => {
    const { id, base, anna, rate, work } = await organisation();
    await work(anna.id, '9.50'); // 950: 75 and 90
    const before = (await call(member, 'GET', `${base}/alerts`)).body as AlertDto[];

    await call(owner, 'PATCH', `${base}/rates/${rate.id}`, { rate: '80' });
    await recalculateMarkedProjects(pool, id); // as the project.recalculate job does: 760
    expect(await openAlerts(base)).toEqual([75]);

    await call(owner, 'PATCH', `${base}/rates/${rate.id}`, { rate: '100' });
    await recalculateMarkedProjects(pool, id);
    const after = (await call(member, 'GET', `${base}/alerts`)).body as AlertDto[];
    const resolved = (await call(member, 'GET', `${base}/alerts?status=resolved`))
      .body as AlertDto[];

    expect(after.map((alert) => alert.threshold).sort()).toEqual([75, 90]);
    // The 90% alert is a new one; the first stays resolved, as history.
    const first90 = before.find((alert) => alert.threshold === 90);
    expect(after.find((alert) => alert.threshold === 90)?.id).not.toBe(first90?.id);
    expect(resolved.map((alert) => alert.id)).toEqual([first90?.id]);
    expect(resolved[0]?.resolvedAt).not.toBeNull();
  });

  it('ALR-02 a budget change raises or resolves at once, without a recalculation', async () => {
    const { base, web, anna, work } = await organisation();
    await work(anna.id, '8.00'); // 800 of 1,000

    await call(owner, 'PATCH', `${base}/projects/${web.id}`, { budgetAmount: '2000' });
    expect(await openAlerts(base)).toEqual([]);
    await call(owner, 'PATCH', `${base}/projects/${web.id}`, { budgetAmount: '800' });
    expect(await openAlerts(base)).toEqual([75, 90, 100]);
  });

  it('ALR-03 hours without a rate don’t count, and the alert says the consumption may be understated', async () => {
    const { base, anna, ben, work } = await organisation();
    await work(ben.id, '20.00'); // unvalued: nothing reached
    expect(await openAlerts(base)).toEqual([]);

    await work(anna.id, '8.00'); // 800 valued
    const [alert] = (await call(member, 'GET', `${base}/alerts`)).body as AlertDto[];

    expect(alert).toMatchObject({ threshold: 75, consumedPercent: '80', unvaluedHours: '20.00' });
  });

  it('ALR-04 owners and admins acknowledge; the alert stays open; members can’t', async () => {
    const { id, base, anna, work } = await organisation();
    await work(anna.id, '8.00');
    const [alert] = (await call(member, 'GET', `${base}/alerts`)).body as AlertDto[];
    const path = `${base}/alerts/${alert?.id ?? ''}/acknowledge`;

    expect((await call(member, 'POST', path)).status).toBe(403);
    const acknowledged = await call(admin, 'POST', path);
    const again = await call(owner, 'POST', path);

    expect(acknowledged.status).toBe(200);
    expect(acknowledged.body).toMatchObject({
      resolvedAt: null,
      acknowledgedBy: { userId: admin.id, name: 'Adam' },
    });
    // The first acknowledgement stands.
    expect(again.body).toMatchObject({ acknowledgedBy: { userId: admin.id } });
    expect(await openAlerts(base)).toEqual([75]);
    const log = (await call(owner, 'GET', `/api/orgs/${id}/audit-log`)).body as AuditPageDto;
    expect(log.items.filter((entry) => entry.action === 'alert.acknowledged')).toHaveLength(1);
    expect(
      (await call(owner, 'POST', `${base}/alerts/00000000-0000-4000-8000-000000000000/acknowledge`))
        .status,
    ).toBe(404);
  });
});
