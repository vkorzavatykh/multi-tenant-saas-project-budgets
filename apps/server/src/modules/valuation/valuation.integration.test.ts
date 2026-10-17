// Valuation and totals (P4-03, P6-05): RATE-03 through the API, with the recalculation in a job; the SQL
// valuation against the pure functions (CALC-01, CALC-02, CALC-03, CALC-06), atomic recalculation
// (CALC-05) and concurrent rate changes.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import {
  clients,
  eq,
  isNotNull,
  isNull,
  lockOrganisation,
  people,
  projects,
  projectTotals,
  rates,
  recalculateProject,
} from '@project-budgets/db';
import { PgBoss } from 'pg-boss';
import fc from 'fast-check';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import {
  inOrganisation,
  insertEntries,
  type NewEntry,
  type StoredValuation,
  storedValuation,
} from '../../testing/valuation.js';
import { startWorker, testQueues } from '../../testing/worker.js';
import type { ClientDto, PersonDto, ProjectDto } from '../catalog/catalog.dto.js';
import type { ProjectRecalculateJob } from '../jobs/jobs.js';
import { LocalFileStorage } from '../storage/file-storage.js';
import { type RateRecord, resolveRate } from '../rates/rate-resolution.js';
import type { RateDto } from '../rates/rates.dto.js';
import { totalsOf, valueEntry } from './valuation.js';

const { runtime } = inject('databaseUrls');
const pool = new Pool({ connectionString: runtime });
const queues = testQueues();
// Shared by the API instances here, so the owner's session works on each.
const secret = randomBytes(32).toString('hex');
// The worker application needs file storage; these tests import no files.
const unusedStorage = new LocalFileStorage(mkdtempSync(join(tmpdir(), 'valuation-')));
let api: TestApi;
let worker: INestApplication;
let owner: SignedInUser;

async function call(method: string, path: string, body?: unknown, on = api) {
  const response = await on.request(method, path, { cookie: owner.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function addRate(path: string, body: Record<string, string>, on = api): Promise<RateDto> {
  const added = await call('POST', path, body, on);
  expect(added.status).toBe(201);
  return added.body as RateDto;
}

/** An organisation with one client, two projects and two people, made through the API. */
async function organisation(on = api) {
  const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);
  const base = `/api/orgs/${id}`;
  const client = (await call('POST', `${base}/clients`, { name: 'Client' }, on)).body as ClientDto;
  const project = async (code: string) =>
    (
      await call(
        'POST',
        `${base}/projects`,
        { clientId: client.id, code, name: code, budgetAmount: '10000' },
        on,
      )
    ).body as ProjectDto;
  const person = async (name: string) =>
    (
      await call(
        'POST',
        `${base}/people`,
        { email: `${name.toLowerCase()}@example.test`, name },
        on,
      )
    ).body as PersonDto;
  return {
    id,
    base,
    web: await project('WEB'),
    app: await project('APP'),
    anna: await person('Anna'),
    ben: await person('Ben'),
  };
}

/** The organisation's rates, the deleted ones left out as resolution leaves them out. */
function ratesOf(organisationId: string): Promise<RateRecord[]> {
  return inOrganisation(pool, organisationId, (tx) =>
    tx
      .select({
        id: rates.id,
        personId: rates.personId,
        projectId: rates.projectId,
        rate: rates.rate,
        effectiveFrom: rates.effectiveFrom,
      })
      .from(rates)
      .where(isNull(rates.deletedAt)),
  );
}

/** The projects marked as recalculating. */
function marked(organisationId: string) {
  return inOrganisation(pool, organisationId, (tx) =>
    tx
      .select({ projectId: projectTotals.projectId })
      .from(projectTotals)
      .where(isNotNull(projectTotals.staleSince)),
  );
}

/** Waits until the worker has run every recalculation the organisation asked for. */
async function settled(organisationId: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if ((await marked(organisationId)).length === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the recalculations didn’t finish');
}

/** The valuation the pure functions give for the stored entries: RATE-02, CALC-01 to CALC-03. */
function expectedValuation(
  rateRecords: readonly RateRecord[],
  stored: StoredValuation,
): StoredValuation {
  const entries = stored.entries.map((entry) => {
    const rate = resolveRate(rateRecords, entry);
    return {
      ...entry,
      rateId: rate?.id ?? null,
      valuedAmount: rate ? valueEntry(entry.hours, rate.rate) : null,
    };
  });
  return { entries, totals: totalsOf(entries) };
}

async function amounts(organisationId: string, projectId: string) {
  const { entries, totals } = await storedValuation(pool, organisationId, projectId);
  return {
    amounts: Object.fromEntries(entries.map((entry) => [entry.id, entry.valuedAmount])),
    totals,
  };
}

beforeAll(async () => {
  api = await startApi({ pool, queues, secret });
  worker = await startWorker({ databaseUrl: runtime, storage: unusedStorage, queues });
  owner = await signedInUser(api, pool, 'Olga');
});

afterAll(async () => {
  await worker.close();
  await api.close();
});

describe('RATE-03 a rate change has the affected projects recalculated by a job (M2)', () => {
  it('a new project starts with zero totals', async () => {
    const { id, web } = await organisation();

    expect(await storedValuation(pool, id, web.id)).toEqual({
      entries: [],
      totals: { consumedAmount: '0.0000', consumedHours: '0.00', unvaluedHours: '0.00' },
    });
  });

  it('RATE-03 CALC-02 adding, changing and deleting default and project rates', async () => {
    const { id, base, web, app, anna, ben } = await organisation();
    const [webJan, webFeb, appJan, benWeb] = (await insertEntries(pool, id, [
      { projectId: web.id, personId: anna.id, workDate: '2026-01-10', hours: '2.50' },
      { projectId: web.id, personId: anna.id, workDate: '2026-02-10', hours: '1.00' },
      { projectId: app.id, personId: anna.id, workDate: '2026-01-15', hours: '3.00' },
      { projectId: web.id, personId: ben.id, workDate: '2026-01-10', hours: '4.00' },
    ])) as [string, string, string, string];
    const annaRates = `${base}/people/${anna.id}/rates`;
    const totals = (consumedAmount: string, consumedHours: string, unvaluedHours: string) => ({
      consumedAmount,
      consumedHours,
      unvaluedHours,
    });

    // A default rate values Anna's entries on both projects; Ben has no rate, so his stay unvalued.
    const defaultRate = await addRate(annaRates, { rate: '80', effectiveFrom: '2026-01-01' });
    await settled(id);
    expect(await amounts(id, web.id)).toEqual({
      amounts: { [webJan]: '200.0000', [webFeb]: '80.0000', [benWeb]: null },
      totals: totals('280.0000', '7.50', '4.00'),
    });
    expect(await amounts(id, app.id)).toEqual({
      amounts: { [appJan]: '240.0000' },
      totals: totals('240.0000', '3.00', '0.00'),
    });

    // A project rate overrides the default on its project from its start.
    const projectRate = await addRate(annaRates, {
      rate: '100',
      effectiveFrom: '2026-02-01',
      projectId: web.id,
    });
    await settled(id);
    expect((await amounts(id, web.id)).amounts).toMatchObject({
      [webJan]: '200.0000',
      [webFeb]: '100.0000',
    });
    expect((await amounts(id, web.id)).totals).toEqual(totals('300.0000', '7.50', '4.00'));

    expect(
      (
        await call('PATCH', `${base}/rates/${projectRate.id}`, {
          effectiveFrom: '2026-01-01',
        })
      ).status,
    ).toBe(200);
    await settled(id);
    expect((await amounts(id, web.id)).totals).toEqual(totals('350.0000', '7.50', '4.00'));

    // Changing the default revalues the project without a project rate only.
    expect((await call('PATCH', `${base}/rates/${defaultRate.id}`, { rate: '90' })).status).toBe(
      200,
    );
    await settled(id);
    expect((await amounts(id, app.id)).totals).toEqual(totals('270.0000', '3.00', '0.00'));
    expect((await amounts(id, web.id)).totals).toEqual(totals('350.0000', '7.50', '4.00'));

    // Without the project rate, the default applies again.
    expect((await call('DELETE', `${base}/rates/${projectRate.id}`)).status).toBe(204);
    await settled(id);
    expect(await amounts(id, web.id)).toEqual({
      amounts: { [webJan]: '225.0000', [webFeb]: '90.0000', [benWeb]: null },
      totals: totals('315.0000', '7.50', '4.00'),
    });

    // CALC-02: with no rate left, the entries are unvalued, not valued at zero.
    expect((await call('DELETE', `${base}/rates/${defaultRate.id}`)).status).toBe(204);
    await settled(id);
    expect(await amounts(id, web.id)).toEqual({
      amounts: { [webJan]: null, [webFeb]: null, [benWeb]: null },
      totals: totals('0.0000', '7.50', '7.50'),
    });
    expect(await amounts(id, app.id)).toEqual({
      amounts: { [appJan]: null },
      totals: totals('0.0000', '3.00', '3.00'),
    });
  });

  it('RATE-03 CALC-05 until the job runs, the projects show as recalculating with their previous valuation', async () => {
    // Queues of their own and no worker yet, so the state in between can be looked at.
    const ownQueues = testQueues();
    // A pool of its own: closing an API instance closes its pool.
    const ownApi = await startApi({
      pool: new Pool({ connectionString: runtime }),
      queues: ownQueues,
      secret,
    });
    try {
      const { id, base, web, app, anna } = await organisation(ownApi);
      await insertEntries(pool, id, [
        { projectId: web.id, personId: anna.id, workDate: '2026-01-10', hours: '2.00' },
        { projectId: app.id, personId: anna.id, workDate: '2026-01-10', hours: '3.00' },
      ]);
      const consumption = async (projectId: string) =>
        (await call('GET', `${base}/projects/${projectId}/consumption`, undefined, ownApi))
          .body as {
          consumedAmount: string;
          recalculating: boolean;
        };

      const rate = await addRate(
        `${base}/people/${anna.id}/rates`,
        { rate: '80', effectiveFrom: '2026-01-01' },
        ownApi,
      );

      // The default rate affects both projects: marked, still with the valuation they had.
      expect((await marked(id)).map((row) => row.projectId).sort()).toEqual(
        [web.id, app.id].sort(),
      );
      expect(await consumption(web.id)).toMatchObject({
        consumedAmount: '0.00',
        recalculating: true,
      });
      const ownWorker = await startWorker({
        databaseUrl: runtime,
        storage: unusedStorage,
        queues: ownQueues,
      });
      try {
        await settled(id);
        expect(await consumption(web.id)).toMatchObject({
          consumedAmount: '160.00',
          recalculating: false,
        });

        // A deleted rate is gone from the lists at once, but its entries keep their amounts until
        // the job revalues them, in one transaction (CALC-05); then the rate itself is removed.
        await ownWorker.close();
        expect((await call('DELETE', `${base}/rates/${rate.id}`, undefined, ownApi)).status).toBe(
          204,
        );
        expect(
          (await call('GET', `${base}/people/${anna.id}/rates`, undefined, ownApi)).body,
        ).toEqual([]);
        expect(await consumption(web.id)).toMatchObject({
          consumedAmount: '160.00',
          recalculating: true,
        });
        expect((await storedValuation(pool, id, web.id)).entries[0]?.rateId).toBe(rate.id);
        // RATE-01 counts only rates that aren't deleted: the same date can be used again at once.
        await addRate(
          `${base}/people/${anna.id}/rates`,
          { rate: '90', effectiveFrom: '2026-01-01' },
          ownApi,
        );
      } finally {
        await ownWorker.close();
      }
      const lastWorker = await startWorker({
        databaseUrl: runtime,
        storage: unusedStorage,
        queues: ownQueues,
      });
      try {
        await settled(id);
        expect(await consumption(web.id)).toMatchObject({
          consumedAmount: '180.00',
          recalculating: false,
        });
        const left = await inOrganisation(pool, id, (tx) =>
          tx.select({ id: rates.id }).from(rates).where(eq(rates.id, rate.id)),
        );
        expect(left).toEqual([]);
      } finally {
        await lastWorker.close();
      }
    } finally {
      await ownApi.close();
    }
  });

  it('TEN-05 a recalculation job naming another organisation’s project changes nothing there', async () => {
    const mine = await organisation();
    const theirs = await organisation();
    await insertEntries(pool, theirs.id, [
      { projectId: theirs.web.id, personId: theirs.anna.id, workDate: '2026-01-10', hours: '2.00' },
    ]);
    const before = await storedValuation(pool, theirs.id, theirs.web.id);

    const job: ProjectRecalculateJob = { organisationId: mine.id, projectIds: [theirs.web.id] };
    const id = await worker.get(PgBoss).send(queues.projectRecalculate, job);
    for (let attempt = 0; attempt < 100; attempt++) {
      const [found] = await worker
        .get(PgBoss)
        .findJobs(queues.projectRecalculate, { id: id ?? '' });
      if (found?.state === 'completed') {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const [found] = await worker.get(PgBoss).findJobs(queues.projectRecalculate, { id: id ?? '' });
    expect(found?.state).toBe('completed');
    expect(found?.output).toEqual({ recalculated: 0 });
    expect(await storedValuation(pool, theirs.id, theirs.web.id)).toEqual(before);
  });
});

describe('the stored valuation', () => {
  const hundredths = (n: number) =>
    `${String(Math.floor(n / 100))}.${String(n % 100).padStart(2, '0')}`;
  const day = (offset: number) =>
    new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10);
  const scenario = fc
    .record({
      rates: fc.uniqueArray(
        fc.record({
          person: fc.integer({ min: 0, max: 1 }),
          project: fc.option(fc.integer({ min: 0, max: 1 }), { nil: null }),
          day: fc.integer({ min: 0, max: 90 }),
          cents: fc.integer({ min: 1, max: 999_999_999 }),
        }),
        // RATE-01: one rate per scope and start date.
        {
          selector: (rate) => `${String(rate.person)}/${String(rate.project)}/${String(rate.day)}`,
          maxLength: 8,
        },
      ),
      entries: fc.array(
        fc.record({
          person: fc.integer({ min: 0, max: 1 }),
          project: fc.integer({ min: 0, max: 1 }),
          day: fc.integer({ min: 0, max: 90 }),
          hundredths: fc.integer({ min: 1, max: 2400 }),
        }),
        { maxLength: 30 },
      ),
    })
    .chain((data) =>
      fc.record({
        data: fc.constant(data),
        rateOrder: fc.shuffledSubarray(data.rates, {
          minLength: data.rates.length,
          maxLength: data.rates.length,
        }),
        entryOrder: fc.shuffledSubarray(data.entries, {
          minLength: data.entries.length,
          maxLength: data.entries.length,
        }),
      }),
    );

  type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

  /** A fresh organisation with the rates and entries inserted in the given order, then recalculated. */
  async function seeded(
    rateList: Scenario['data']['rates'],
    entryList: Scenario['data']['entries'],
  ): Promise<{ id: string; projectIds: string[] }> {
    const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);
    const clientId = randomUUID();
    const projectIds = [randomUUID(), randomUUID()];
    const personIds = [randomUUID(), randomUUID()];
    await inOrganisation(pool, id, async (tx) => {
      await tx.insert(clients).values({ id: clientId, organisationId: id, name: 'Client' });
      await tx.insert(projects).values(
        projectIds.map((projectId, index) => ({
          id: projectId,
          organisationId: id,
          clientId,
          code: `P${String(index)}`,
          name: `Project ${String(index)}`,
          budgetAmount: '1000',
        })),
      );
      await tx.insert(people).values(
        personIds.map((personId, index) => ({
          id: personId,
          organisationId: id,
          email: `person${String(index)}@example.test`,
          name: `Person ${String(index)}`,
        })),
      );
      for (const rate of rateList) {
        await tx.insert(rates).values({
          id: randomUUID(),
          organisationId: id,
          personId: personIds[rate.person] ?? '',
          projectId: rate.project === null ? null : (projectIds[rate.project] ?? ''),
          rate: hundredths(rate.cents),
          effectiveFrom: day(rate.day),
        });
      }
    });
    await insertEntries(
      pool,
      id,
      entryList.map((entry): NewEntry => ({
        projectId: projectIds[entry.project] ?? '',
        personId: personIds[entry.person] ?? '',
        workDate: day(entry.day),
        hours: hundredths(entry.hundredths),
      })),
    );
    await inOrganisation(pool, id, async (tx) => {
      await lockOrganisation(tx, id);
      for (const projectId of projectIds) {
        await recalculateProject(tx, id, projectId);
      }
    });
    return { id, projectIds };
  }

  it('CALC-01 CALC-02 CALC-03 CALC-06 property: it matches the pure functions, whatever the insertion order', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ data, rateOrder, entryOrder }) => {
        const first = await seeded(data.rates, data.entries);
        const reordered = await seeded(rateOrder, entryOrder);
        const firstRates = await ratesOf(first.id);
        for (const [index, projectId] of first.projectIds.entries()) {
          const stored = await storedValuation(pool, first.id, projectId);
          const again = await storedValuation(
            pool,
            reordered.id,
            reordered.projectIds[index] ?? '',
          );

          expect(stored).toEqual(expectedValuation(firstRates, stored));
          expect(again.totals).toEqual(stored.totals);
        }
      }),
      { numRuns: 25 },
    );
  }, 120_000);
});

describe('CALC-05 a project is recalculated atomically', () => {
  it('a reader sees the old valuation until the recalculation commits, then all of the new one', async () => {
    const { id, base, web, anna } = await organisation();
    await insertEntries(
      pool,
      id,
      ['2026-01-05', '2026-01-06', '2026-01-07'].map((workDate) => ({
        projectId: web.id,
        personId: anna.id,
        workDate,
        hours: '1.25',
      })),
    );
    const rate = await addRate(`${base}/people/${anna.id}/rates`, {
      rate: '80',
      effectiveFrom: '2026-01-01',
    });
    await settled(id);
    const before = await storedValuation(pool, id, web.id);

    let during: StoredValuation | undefined;
    await inOrganisation(pool, id, async (tx) => {
      await lockOrganisation(tx, id);
      await tx.update(rates).set({ rate: '96.00' }).where(eq(rates.id, rate.id));
      await recalculateProject(tx, id, web.id);
      // Another connection, while this transaction is still open.
      during = await storedValuation(pool, id, web.id);
    });
    const after = await storedValuation(pool, id, web.id);

    expect(during).toEqual(before);
    expect(before.totals?.consumedAmount).toBe('300.0000');
    expect(after.totals?.consumedAmount).toBe('360.0000');
    expect(after).toEqual(expectedValuation(await ratesOf(id), after));
  });

  it('while a rate changes through the API, every snapshot is one whole valuation', async () => {
    const { id, base, web, anna } = await organisation();
    // Same hours on every entry: in one valuation, every entry has the same amount.
    await insertEntries(
      pool,
      id,
      Array.from({ length: 20 }, (_, index) => ({
        projectId: web.id,
        personId: anna.id,
        workDate: `2026-01-${String(index + 1).padStart(2, '0')}`,
        hours: '1.00',
      })),
    );
    const rate = await addRate(`${base}/people/${anna.id}/rates`, {
      rate: '80',
      effectiveFrom: '2026-01-01',
    });
    await settled(id);
    const seen = new Set<string>();
    const check = async () => {
      const snapshot = await storedValuation(pool, id, web.id);
      const amountsSeen = new Set(snapshot.entries.map((entry) => entry.valuedAmount));

      expect(amountsSeen.size).toBe(1);
      expect(snapshot.totals).toEqual(totalsOf(snapshot.entries));
      seen.add([...amountsSeen].join());
    };

    await check();
    const progress = { changing: true };
    const changes = (async () => {
      try {
        for (let value = 81; value <= 90; value += 1) {
          const changed = await call('PATCH', `${base}/rates/${rate.id}`, { rate: String(value) });
          expect(changed.status).toBe(200);
        }
      } finally {
        progress.changing = false;
      }
    })();
    while (progress.changing) {
      await check();
    }
    await changes;
    while ((await marked(id)).length > 0) {
      await check();
    }
    await check();

    expect(seen.has('80.0000')).toBe(true);
    expect(seen.has('90.0000')).toBe(true);
  });
});

describe('concurrent rate changes', () => {
  it('leave every project valued with the rates that remain', async () => {
    const { id, base, web, app, anna } = await organisation();
    await insertEntries(
      pool,
      id,
      ['2026-01-10', '2026-02-10', '2026-03-10'].flatMap((workDate) =>
        [web, app].map((project) => ({
          projectId: project.id,
          personId: anna.id,
          workDate,
          hours: '2.00',
        })),
      ),
    );
    const annaRates = `${base}/people/${anna.id}/rates`;
    const defaultRate = await addRate(annaRates, { rate: '80', effectiveFrom: '2026-01-01' });
    const projectRate = await addRate(annaRates, {
      rate: '100',
      effectiveFrom: '2026-02-01',
      projectId: web.id,
    });

    for (let round = 0; round < 5; round += 1) {
      const responses = await Promise.all([
        call('PATCH', `${base}/rates/${defaultRate.id}`, { rate: String(81 + round) }),
        call('PATCH', `${base}/rates/${projectRate.id}`, { rate: String(101 + round) }),
        call('POST', annaRates, {
          rate: String(90 + round),
          effectiveFrom: `2026-03-0${String(round + 1)}`,
        }),
      ]);
      expect(responses.map((response) => response.status)).toEqual([200, 200, 201]);
      await settled(id);

      const current = await ratesOf(id);
      for (const project of [web, app]) {
        const stored = await storedValuation(pool, id, project.id);
        expect(stored).toEqual(expectedValuation(current, stored));
      }
    }
  });
});
