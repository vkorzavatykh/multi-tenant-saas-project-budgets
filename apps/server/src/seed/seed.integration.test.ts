// The demo seed (P5-03): known totals for one seeded project, users for every role and one in both
// organisations, a rate change in the middle of a project, sign-in with the demo password, and a second
// run that changes nothing.
import { randomBytes } from 'node:crypto';
import { createDatabase, eq, people, projects, rates, timeEntries } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { OrganisationDto } from '../modules/organisations/organisations.dto.js';
import { createAuth } from '../modules/auth/auth.js';
import { WEB_ORIGIN, sessionCookie, startApi, type TestApi } from '../testing/api.js';
import { inOrganisation, storedValuation } from '../testing/valuation.js';
import { resolveRate } from '../modules/rates/rate-resolution.js';
import { totalsOf, valueEntry } from '../modules/valuation/valuation.js';
import { DEMO_USERS } from './demo-data.js';
import { type SeededOrganisation, seedDemo } from './seed.js';

// Any Monday gives the same totals: the dates move by whole weeks.
const ANCHOR = '2026-10-12';
const PASSWORD = 'demo-password-for-tests';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const secret = randomBytes(32).toString('hex');
const auth = createAuth(
  createDatabase(pool),
  { secret, baseURL: WEB_ORIGIN, trustedOrigins: [] },
  { send: () => Promise.resolve() },
);
let api: TestApi;
let seeded: SeededOrganisation[];

function organisationId(slug: string): string {
  const id = seeded.find((organisation) => organisation.slug === slug)?.id;
  if (!id) {
    throw new Error(`${slug} wasn’t seeded`);
  }
  return id;
}

async function projectId(organisation: string, code: string): Promise<string> {
  const [project] = await inOrganisation(pool, organisation, (tx) =>
    tx.select({ id: projects.id }).from(projects).where(eq(projects.code, code)),
  );
  if (!project) {
    throw new Error(`No project ${code}`);
  }
  return project.id;
}

async function signIn(email: string, password = PASSWORD) {
  const response = await api.request('POST', '/api/auth/sign-in/email', {
    body: { email, password },
  });
  return { status: response.status, cookie: sessionCookie(response)?.pair };
}

beforeAll(async () => {
  seeded = await seedDemo(pool, auth, { password: PASSWORD, anchor: ANCHOR });
  api = await startApi({ pool, secret });
}, 120_000);

afterAll(async () => {
  await api.close();
});

describe('demo seed', () => {
  it('P5-03 WEB-01 at Acme Studio has the known totals, as the runbook lists them', async () => {
    const acme = organisationId('acme-studio');
    const stored = await storedValuation(pool, acme, await projectId(acme, 'WEB-01'));

    expect(stored.entries).toHaveLength(353);
    expect(stored.totals).toEqual({
      consumedAmount: '74758.7500',
      consumedHours: '853.00',
      unvaluedHours: '0.00',
    });
  });

  it('P5-03 the stored valuation of every seeded project agrees with the pure functions', async () => {
    for (const organisation of seeded) {
      const rateRecords = await inOrganisation(pool, organisation.id, (tx) =>
        tx
          .select({
            id: rates.id,
            personId: rates.personId,
            projectId: rates.projectId,
            rate: rates.rate,
            effectiveFrom: rates.effectiveFrom,
          })
          .from(rates),
      );
      const projectIds = await inOrganisation(pool, organisation.id, (tx) =>
        tx.select({ id: projects.id }).from(projects),
      );
      for (const { id } of projectIds) {
        const stored = await storedValuation(pool, organisation.id, id);
        const expected = stored.entries.map((entry) => {
          const rate = resolveRate(rateRecords, entry);
          return {
            hours: entry.hours,
            valuedAmount: rate ? valueEntry(entry.hours, rate.rate) : null,
          };
        });

        expect(stored.entries.map((entry) => entry.valuedAmount)).toEqual(
          expected.map((entry) => entry.valuedAmount),
        );
        expect(stored.totals).toEqual(totalsOf(expected));
      }
    }
  });

  it('P5-03 about 2,000 entries; hours without a rate stay unvalued (CALC-02)', async () => {
    const counts = await Promise.all(
      seeded.map((organisation) =>
        inOrganisation(
          pool,
          organisation.id,
          async (tx) => (await tx.select({ id: timeEntries.id }).from(timeEntries)).length,
        ),
      ),
    );
    const globex = organisationId('globex-digital');
    const data = await storedValuation(pool, globex, await projectId(globex, 'DATA-11'));

    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(2019);
    expect(data.totals?.unvaluedHours).toBe('114.00');
  });

  it('P5-03 a rate changes in the middle of WEB-01: Anna’s entries there are valued at both rates', async () => {
    const acme = organisationId('acme-studio');
    const web = await projectId(acme, 'WEB-01');
    const [anna] = await inOrganisation(pool, acme, (tx) =>
      tx
        .select({ id: people.id })
        .from(people)
        .where(eq(people.email, 'anna.berg@acme-studio.test')),
    );
    const stored = await storedValuation(pool, acme, web);
    const annasRates = await inOrganisation(pool, acme, (tx) =>
      tx
        .select({ id: rates.id, rate: rates.rate })
        .from(rates)
        .where(eq(rates.personId, anna?.id ?? '')),
    );
    const used = new Set(
      stored.entries.filter((entry) => entry.personId === anna?.id).map((entry) => entry.rateId),
    );

    expect([...used].map((id) => annasRates.find((rate) => rate.id === id)?.rate).sort()).toEqual([
      '85.00',
      '95.00',
    ]);
  });

  it('P5-03 an owner, an admin and a member in each organisation, and one user in both', async () => {
    const roles = async (email: string) => {
      const { cookie } = await signIn(email);
      const response = await api.request('GET', '/api/orgs', { cookie });
      const organisations = (await response.json()) as OrganisationDto[];
      return Object.fromEntries(
        organisations.map((organisation) => [organisation.slug, organisation.role]),
      );
    };

    expect(await roles(DEMO_USERS.acmeOwner.email)).toEqual({ 'acme-studio': 'owner' });
    expect(await roles(DEMO_USERS.acmeAdmin.email)).toEqual({ 'acme-studio': 'admin' });
    expect(await roles(DEMO_USERS.acmeMember.email)).toEqual({ 'acme-studio': 'member' });
    expect(await roles(DEMO_USERS.globexOwner.email)).toEqual({ 'globex-digital': 'owner' });
    expect(await roles(DEMO_USERS.globexAdmin.email)).toEqual({ 'globex-digital': 'admin' });
    expect(await roles(DEMO_USERS.globexMember.email)).toEqual({ 'globex-digital': 'member' });
    expect(await roles(DEMO_USERS.shared.email)).toEqual({
      'acme-studio': 'member',
      'globex-digital': 'admin',
    });
  });

  it('seeded users sign in with the demo password only', async () => {
    expect((await signIn(DEMO_USERS.acmeOwner.email)).status).toBe(200);
    expect((await signIn(DEMO_USERS.acmeOwner.email, 'not-the-password')).status).toBe(401);
  });

  it('running it again creates nothing', async () => {
    const again = await seedDemo(pool, auth, { password: PASSWORD, anchor: '2026-11-02' });
    const acme = organisationId('acme-studio');

    expect(again).toEqual(seeded.map((organisation) => ({ ...organisation, created: false })));
    expect(
      (await storedValuation(pool, acme, await projectId(acme, 'WEB-01'))).entries,
    ).toHaveLength(353);
  });
});
