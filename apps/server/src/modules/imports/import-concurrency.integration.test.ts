// IMP-06 and CALC-06 (P6-04): imports uploaded at the same moment, worked by two workers, give the same
// result as running them one after another in upload order; and the same entries give the same totals
// whatever order their files are imported in.
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { eq, projects, timeEntries } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { inOrganisation, storedValuation } from '../../testing/valuation.js';
import { startWorker, testQueues } from '../../testing/worker.js';
import type { ClientDto, PersonDto } from '../catalog/catalog.dto.js';
import { LocalFileStorage } from '../storage/file-storage.js';
import { CSV_HEADER } from './csv-file.js';
import type { ImportDto } from './imports.dto.js';

const { runtime } = inject('databaseUrls');
const pool = new Pool({ connectionString: runtime });
const queues = testQueues();
const secret = randomBytes(32).toString('hex');
let storage: LocalFileStorage;
let api: TestApi;
let workers: INestApplication[] = [];
let owner: SignedInUser;

const csv = (...rows: string[]) => [CSV_HEADER.join(','), ...rows].join('\n');

async function call(method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: owner.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** WEB-01 and APP-02; Anna at 100 and Ben at 80. */
async function organisation() {
  const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);
  const base = `/api/orgs/${id}`;
  const client = (await call('POST', `${base}/clients`, { name: 'Client' })).body as ClientDto;
  for (const code of ['WEB-01', 'APP-02']) {
    await call('POST', `${base}/projects`, {
      clientId: client.id,
      code,
      name: code,
      budgetAmount: '50000',
    });
  }
  for (const [name, rate] of [
    ['anna', '100'],
    ['ben', '80'],
  ] as const) {
    const person = (await call('POST', `${base}/people`, { email: `${name}@example.test`, name }))
      .body as PersonDto;
    await call('POST', `${base}/people/${person.id}/rates`, { rate, effectiveFrom: '2026-01-01' });
  }
  return { id, base };
}

async function upload(base: string, content: string): Promise<ImportDto> {
  const form = new FormData();
  form.append('source', 'toggl');
  form.append('file', new Blob([content], { type: 'text/csv' }), 'entries.csv');
  const uploaded = await call('POST', `${base}/imports`, form);
  expect(uploaded.status).toBe(201);
  return uploaded.body as ImportDto;
}

async function finished(base: string, id: string): Promise<ImportDto> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const current = (await call('GET', `${base}/imports/${id}`)).body as ImportDto;
    if (current.status === 'done' || current.status === 'failed') {
      return current;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`import ${id} didn't finish`);
}

/** Entries by external ID and project code, and totals by code: comparable across organisations. */
async function outcome(organisationId: string) {
  const entries = await inOrganisation(pool, organisationId, (tx) =>
    tx
      .select({
        externalId: timeEntries.externalId,
        project: projects.code,
        workDate: timeEntries.workDate,
        hours: timeEntries.hours,
        description: timeEntries.description,
        revision: timeEntries.revision,
        valuedAmount: timeEntries.valuedAmount,
      })
      .from(timeEntries)
      .innerJoin(projects, eq(projects.id, timeEntries.projectId))
      .orderBy(timeEntries.externalId),
  );
  const projectRows = await inOrganisation(pool, organisationId, (tx) =>
    tx.select({ id: projects.id, code: projects.code }).from(projects).orderBy(projects.code),
  );
  const totals: Record<string, unknown> = {};
  for (const { id, code } of projectRows) {
    totals[code] = (await storedValuation(pool, organisationId, id)).totals;
  }
  return { entries, totals };
}

/** Rows that overlap from file to file: the same external IDs with other hours, projects or people. */
function overlappingFile(version: number): string {
  return csv(
    ...Array.from({ length: 200 }, (_, n) => {
      const person = (n + version) % 2 === 0 ? 'anna' : 'ben';
      const project = (n * version) % 3 === 0 ? 'APP-02' : 'WEB-01';
      const hours = `${String(1 + ((n + version) % 8))}.${String((version * 25) % 100).padStart(2, '0')}`;
      return `T-${String(n)},2026-09-${String(1 + (n % 28)).padStart(2, '0')},${person}@example.test,${project},${hours},Version ${String(version)}`;
    }),
  );
}

beforeAll(async () => {
  storage = new LocalFileStorage(await mkdtemp(join(tmpdir(), 'concurrency-')));
  api = await startApi({ pool, storage, queues, secret });
  owner = await signedInUser(api, pool, 'Olga');
  // Two workers on the same queue: the queue has to keep one organisation's imports apart.
  workers = await Promise.all([
    startWorker({ databaseUrl: runtime, storage, queues }),
    startWorker({ databaseUrl: runtime, storage, queues }),
  ]);
});

afterAll(async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  await api.close();
});

describe('concurrent imports', () => {
  it('IMP-06 three files uploaded at once give the result of importing them one by one, in upload order', async () => {
    const files = [overlappingFile(1), overlappingFile(2), overlappingFile(3)];
    const concurrent = await organisation();

    const uploaded = await Promise.all(files.map((content) => upload(concurrent.base, content)));
    const done = await Promise.all(uploaded.map((item) => finished(concurrent.base, item.id)));

    // Upload order is the order the uploads committed, which is the queue's order.
    const { rows } = await pool.query<{ import_id: string }>(
      `SELECT data->>'importId' AS import_id FROM pgboss.job WHERE name = $1
       AND data->>'organisationId' = $2 ORDER BY created_on, id`,
      [queues.importProcess, concurrent.id],
    );
    const order = rows.map((row) => row.import_id);
    const byId = new Map(done.map((item) => [item.id, item]));
    const inOrder = order.map((id) => {
      const item = byId.get(id);
      if (!item) {
        throw new Error(`no import ${id}`);
      }
      return item;
    });
    expect(inOrder.map((item) => item.status)).toEqual(['done', 'done', 'done']);
    // One at a time: each import started after the one before it finished.
    for (let index = 1; index < inOrder.length; index++) {
      expect(Date.parse(inOrder[index]?.startedAt ?? '')).toBeGreaterThanOrEqual(
        Date.parse(inOrder[index - 1]?.finishedAt ?? ''),
      );
    }

    // The same files, one after another in that order, in another organisation.
    const sequential = await organisation();
    for (const id of order) {
      const content = files[uploaded.findIndex((item) => item.id === id)] ?? '';
      await finished(sequential.base, (await upload(sequential.base, content)).id);
    }

    expect(await outcome(concurrent.id)).toEqual(await outcome(sequential.id));
  }, 120_000);

  it('CALC-06 the same entries give the same totals, whatever order their files come in', async () => {
    const rows = Array.from({ length: 300 }, (_, n) => {
      const person = n % 2 === 0 ? 'anna' : 'ben';
      const project = n % 3 === 0 ? 'APP-02' : 'WEB-01';
      return `T-${String(n)},2026-09-${String(1 + (n % 28)).padStart(2, '0')},${person}@example.test,${project},${String(1 + (n % 5))}.${String((n * 7) % 100).padStart(2, '0')},`;
    });
    const parts = [
      csv(...rows.slice(0, 100)),
      csv(...rows.slice(100, 200)),
      csv(...rows.slice(200)),
    ];
    const forwards = await organisation();
    const backwards = await organisation();

    for (const content of parts) {
      await finished(forwards.base, (await upload(forwards.base, content)).id);
    }
    for (const content of [...parts].reverse()) {
      await finished(backwards.base, (await upload(backwards.base, content)).id);
    }

    expect((await outcome(backwards.id)).totals).toEqual((await outcome(forwards.id)).totals);
  }, 120_000);
});
