// The import job (P6-02): an upload through the API, worked by the worker application from the queue.
// IMP-01 … IMP-04, IMP-07, IMP-09 and TEN-05; IMP-05 and IMP-06 have their own tests (P6-03, P6-04).
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { timeEntries } from '@project-budgets/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { inOrganisation, storedValuation } from '../../testing/valuation.js';
import { startWorker, testQueues } from '../../testing/worker.js';
import type { ClientDto, PersonDto, ProjectDto } from '../catalog/catalog.dto.js';
import { importFileKey, LocalFileStorage } from '../storage/file-storage.js';
import { CSV_HEADER } from './csv-file.js';
import { runImport } from './import-processor.js';
import type { ImportDto, RowErrorPageDto } from './imports.dto.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let storage: LocalFileStorage;
const queues = testQueues();
// Shared by every API instance here, so the owner's session cookie works on each.
const secret = randomBytes(32).toString('hex');
let api: TestApi;
let worker: INestApplication;
let owner: SignedInUser;

const HEADER = CSV_HEADER.join(',');
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

async function call(method: string, path: string, body?: unknown, on = api) {
  const response = await on.request(method, path, { cookie: owner.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** An organisation with two projects, Anna (default rate 100) and Ben (no rate). */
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
    (await call('POST', `${base}/people`, { email: `${name}@example.test`, name }, on))
      .body as PersonDto;
  const web = await project('WEB-01');
  const app = await project('APP-02');
  const anna = await person('anna');
  await person('ben');
  await call(
    'POST',
    `${base}/people/${anna.id}/rates`,
    { rate: '100', effectiveFrom: '2026-01-01' },
    on,
  );
  return { id, base, web, app };
}

function upload(base: string, content: string, source = 'toggl', on = api) {
  const form = new FormData();
  form.append('source', source);
  form.append('file', new Blob([content], { type: 'text/csv' }), 'entries.csv');
  return call('POST', `${base}/imports`, form, on);
}

async function finished(base: string, importId: string, on = api): Promise<ImportDto> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const current = (await call('GET', `${base}/imports/${importId}`, undefined, on))
      .body as ImportDto;
    if (current.status === 'done' || current.status === 'failed') {
      return current;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`import ${importId} didn't finish`);
}

/** Uploads a file and waits until the worker has run its import. */
async function importCsv(base: string, content: string, source = 'toggl'): Promise<ImportDto> {
  const uploaded = await upload(base, content, source);
  expect(uploaded.status).toBe(201);
  return finished(base, (uploaded.body as ImportDto).id);
}

function entriesOf(organisationId: string) {
  return inOrganisation(pool, organisationId, (tx) =>
    tx
      .select({
        source: timeEntries.source,
        externalId: timeEntries.externalId,
        projectId: timeEntries.projectId,
        hours: timeEntries.hours,
        description: timeEntries.description,
        revision: timeEntries.revision,
        valuedAmount: timeEntries.valuedAmount,
        updatedAt: timeEntries.updatedAt,
      })
      .from(timeEntries)
      .orderBy(timeEntries.source, timeEntries.externalId),
  );
}

beforeAll(async () => {
  storage = new LocalFileStorage(await mkdtemp(join(tmpdir(), 'import-')));
  api = await startApi({ pool, storage, queues, secret });
  worker = await startWorker({ databaseUrl: inject('databaseUrls').runtime, storage, queues });
  owner = await signedInUser(api, pool, 'Olga');
});

afterAll(async () => {
  await worker.close();
  await api.close();
});

describe('import.process', () => {
  it('IMP-04 IMP-07 applies the valid rows, records each rejected one, and values the entries', async () => {
    const { id, base, web } = await organisation();

    const done = await importCsv(
      base,
      csv(
        'T-1,2026-09-14,anna@example.test,WEB-01,2.50,Checkout fixes',
        'T-2,2026-09-15,ben@example.test,web-01,1.00,No rate yet',
        ',2026-09-15,anna@example.test,WEB-01,1.00,',
        'T-1,2026-09-16,anna@example.test,WEB-01,1.00,Again',
        'T-3,2026-02-30,anna@example.test,WEB-01,1.00,',
        'T-4,2026-09-15,anna@example.test,WEB-01,25,',
        'T-5,2026-09-15,anna@example.test,NOPE-1,1.00,',
        'T-6,2026-09-15,ghost@example.test,WEB-01,1.00,',
        `T-7,2026-09-15,anna@example.test,WEB-01,1.00,${'x'.repeat(1001)}`,
      ),
    );
    const errors = (await call('GET', `${base}/imports/${done.id}/errors`)).body as RowErrorPageDto;

    expect(done).toMatchObject({
      status: 'done',
      rowCount: 9,
      rowsCreated: 2,
      rowsUpdated: 0,
      rowsUnchanged: 0,
      rowsRejected: 7,
      error: null,
    });
    expect(
      errors.items.map(({ rowNumber, code, externalId }) => ({ rowNumber, code, externalId })),
    ).toEqual([
      { rowNumber: 4, code: 'MISSING_EXTERNAL_ID', externalId: '' },
      { rowNumber: 5, code: 'DUPLICATE_IN_FILE', externalId: 'T-1' },
      { rowNumber: 6, code: 'INVALID_DATE', externalId: 'T-3' },
      { rowNumber: 7, code: 'INVALID_HOURS', externalId: 'T-4' },
      { rowNumber: 8, code: 'UNKNOWN_PROJECT', externalId: 'T-5' },
      { rowNumber: 9, code: 'UNKNOWN_PERSON', externalId: 'T-6' },
      { rowNumber: 10, code: 'DESCRIPTION_TOO_LONG', externalId: 'T-7' },
    ]);
    // Valued in the import's transaction: Anna's 2.50 h at 100; Ben's hour has no rate (CALC-02).
    expect((await storedValuation(pool, id, web.id)).totals).toEqual({
      consumedAmount: '250.0000',
      consumedHours: '3.50',
      unvaluedHours: '1.00',
    });
  });

  it('IMP-07 an archived project’s rows are rejected; imports never create projects or people', async () => {
    const { id, base, app } = await organisation();
    await call('POST', `${base}/projects/${app.id}/archive`);

    const done = await importCsv(base, csv('T-1,2026-09-14,anna@example.test,APP-02,1.00,'));
    const errors = (await call('GET', `${base}/imports/${done.id}/errors`)).body as RowErrorPageDto;

    expect(errors.items.map((error) => error.code)).toEqual(['ARCHIVED_PROJECT']);
    expect(await entriesOf(id)).toEqual([]);
  });

  it('IMP-02 the same file again changes nothing; a changed row is a correction with a new revision', async () => {
    const { id, base, web } = await organisation();
    const first = csv(
      'T-1,2026-09-14,anna@example.test,WEB-01,2.50,Checkout',
      'T-2,2026-09-15,anna@example.test,WEB-01,1.00,Review',
    );
    await importCsv(base, first);
    const before = await entriesOf(id);

    const again = await importCsv(base, first);
    const corrected = await importCsv(
      base,
      csv(
        'T-1,2026-09-14,anna@example.test,WEB-01,2.5,Checkout',
        'T-2,2026-09-15,anna@example.test,WEB-01,1.50,Review',
      ),
    );
    const after = await entriesOf(id);

    expect(again).toMatchObject({ rowsCreated: 0, rowsUpdated: 0, rowsUnchanged: 2 });
    // 2.5 is the same number as 2.50: no change.
    expect(corrected).toMatchObject({ rowsCreated: 0, rowsUpdated: 1, rowsUnchanged: 1 });
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toMatchObject({ hours: '1.50', revision: 2, valuedAmount: '150.0000' });
    expect((await storedValuation(pool, id, web.id)).totals?.consumedAmount).toBe('400.0000');
  });

  it('IMP-03 an import never deletes entries', async () => {
    const { id, base } = await organisation();
    await importCsv(
      base,
      csv(
        'T-1,2026-09-14,anna@example.test,WEB-01,1.00,',
        'T-2,2026-09-15,anna@example.test,WEB-01,1.00,',
      ),
    );

    await importCsv(base, csv('T-2,2026-09-15,anna@example.test,WEB-01,1.00,'));

    expect((await entriesOf(id)).map((entry) => entry.externalId)).toEqual(['T-1', 'T-2']);
  });

  it('IMP-01 the source is part of the key: the same external ID from another source is another entry', async () => {
    const { id, base } = await organisation();
    const row = csv('T-1,2026-09-14,anna@example.test,WEB-01,1.00,');

    await importCsv(base, row, 'toggl');
    await importCsv(base, row, 'harvest');

    expect(
      (await entriesOf(id)).map(({ source, externalId }) => `${source}/${externalId}`),
    ).toEqual(['harvest/T-1', 'toggl/T-1']);
  });

  it('IMP-09 a correction that moves an entry to another project recalculates both', async () => {
    const { id, base, web, app } = await organisation();
    await importCsv(base, csv('T-1,2026-09-14,anna@example.test,WEB-01,3.00,'));

    await importCsv(base, csv('T-1,2026-09-14,anna@example.test,APP-02,3.00,'));

    expect((await storedValuation(pool, id, web.id)).totals).toMatchObject({
      consumedAmount: '0.0000',
      consumedHours: '0.00',
    });
    expect((await storedValuation(pool, id, app.id)).totals).toMatchObject({
      consumedAmount: '300.0000',
      consumedHours: '3.00',
    });
  });

  it('TEN-05 a job for another organisation’s import, run under this one, finds nothing', async () => {
    const mine = await organisation();
    const theirs = await organisation();
    const theirImport = (
      await upload(theirs.base, csv('T-1,2026-09-14,anna@example.test,WEB-01,1.00,'))
    ).body as ImportDto;

    const outcome = await inOrganisation(pool, mine.id, (tx) =>
      runImport(tx, mine.id, theirImport.id, () =>
        storage.read(importFileKey(theirs.id, theirImport.id)),
      ),
    );

    expect(outcome).toEqual({ status: 'skipped', reason: 'not found' });
    expect(await entriesOf(mine.id)).toEqual([]);
  });
});

describe('one organisation’s imports', () => {
  it('IMP-06 run in upload order, and a failed one doesn’t hold back the next', async () => {
    // Queues of its own, worked only after both uploads, so the order is the queue's and not the
    // uploads' timing.
    const ownQueues = testQueues();
    // A pool of its own: closing an API instance closes its pool.
    const ownApi = await startApi({
      pool: new Pool({ connectionString: inject('databaseUrls').runtime }),
      storage,
      queues: ownQueues,
      secret,
    });
    try {
      const { id, base, web } = await organisation(ownApi);
      const send = async (row: string) =>
        (await upload(base, csv(row), 'toggl', ownApi)).body as ImportDto;
      const broken = await send('T-1,2026-09-14,anna@example.test,WEB-01,1.00,');
      const next = await send('T-2,2026-09-15,anna@example.test,WEB-01,2.00,');
      // The stored file changes after the upload's checks: the import can't run it (a permanent error).
      await storage.put(importFileKey(id, broken.id), Buffer.from('not,the,header\n'));

      const ownWorker = await startWorker({
        databaseUrl: inject('databaseUrls').runtime,
        storage,
        queues: ownQueues,
      });
      try {
        const failed = await finished(base, broken.id, ownApi);
        const done = await finished(base, next.id, ownApi);

        expect(failed).toMatchObject({
          status: 'failed',
          error: `The first row must be the header: ${HEADER}`,
          rowsCreated: null,
        });
        expect(done).toMatchObject({ status: 'done', rowsCreated: 1 });
        expect(Date.parse(done.startedAt ?? '')).toBeGreaterThanOrEqual(
          Date.parse(failed.finishedAt ?? ''),
        );
        expect((await storedValuation(pool, id, web.id)).totals?.consumedAmount).toBe('200.0000');
      } finally {
        await ownWorker.close();
      }
    } finally {
      await ownApi.close();
    }
  });
});
