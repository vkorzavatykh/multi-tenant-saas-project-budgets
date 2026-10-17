// IMP-05 (P6-03): the worker process is killed in the middle of an import. Nothing of it is ever
// visible, and after the retry the result equals an uninterrupted run of the same file.
//
// The worker runs as its own process from the build (dist/), so it can be killed with SIGKILL. To kill it
// provably in the middle, the test holds a row lock that the import's recalculation needs: the worker
// has written the entries in its transaction and waits there when it dies.
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { eq, people, projects, timeEntries } from '@project-budgets/db';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { inOrganisation, storedValuation } from '../../testing/valuation.js';
import { startWorker, testQueues } from '../../testing/worker.js';
import type { ClientDto, PersonDto } from '../catalog/catalog.dto.js';
import { LocalFileStorage } from '../storage/file-storage.js';
import { CSV_HEADER } from './csv-file.js';
import type { ImportDto } from './imports.dto.js';

const WORKER = fileURLToPath(new URL('../../../dist/main.worker.js', import.meta.url));
const APPLICATION_NAME = 'killed-worker';

const { runtime } = inject('databaseUrls');
const pool = new Pool({ connectionString: runtime });
const queues = testQueues();
const secret = randomBytes(32).toString('hex');
let storageRoot: string;
let storage: LocalFileStorage;
let api: TestApi;
let owner: SignedInUser;

async function call(method: string, path: string, body?: unknown) {
  const response = await api.request(method, path, { cookie: owner.cookie, body });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** The same catalogue in each organisation: WEB-01 and APP-02, Anna (rate 100) and Ben (no rate). */
async function organisation() {
  const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);
  const base = `/api/orgs/${id}`;
  const client = (await call('POST', `${base}/clients`, { name: 'Client' })).body as ClientDto;
  for (const code of ['WEB-01', 'APP-02']) {
    await call('POST', `${base}/projects`, {
      clientId: client.id,
      code,
      name: code,
      budgetAmount: '100000',
    });
  }
  const anna = (await call('POST', `${base}/people`, { email: 'anna@example.test', name: 'Anna' }))
    .body as PersonDto;
  await call('POST', `${base}/people`, { email: 'ben@example.test', name: 'Ben' });
  await call('POST', `${base}/people/${anna.id}/rates`, {
    rate: '100',
    effectiveFrom: '2026-01-01',
  });
  return { id, base };
}

/** 600 rows over both projects and people, with a few the import rejects. */
function file(): string {
  const rows = Array.from({ length: 600 }, (_, n) => {
    const person = n % 3 === 0 ? 'ben' : 'anna';
    const project = n % 2 === 0 ? 'WEB-01' : 'APP-02';
    const day = String(1 + (n % 28)).padStart(2, '0');
    const hours =
      n % 50 === 49 ? '25' : `${String(1 + (n % 7))}.${String((n * 25) % 100).padStart(2, '0')}`;
    return `T-${String(n)},2026-09-${day},${person}@example.test,${project},${hours},Row ${String(n)}`;
  });
  return [CSV_HEADER.join(','), ...rows].join('\n');
}

async function upload(base: string): Promise<ImportDto> {
  const form = new FormData();
  form.append('source', 'toggl');
  form.append('file', new Blob([file()], { type: 'text/csv' }), 'september.csv');
  const uploaded = await call('POST', `${base}/imports`, form);
  expect(uploaded.status).toBe(201);
  return uploaded.body as ImportDto;
}

async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  what: string,
): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const value = await read();
    if (done(value)) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const importOf = (base: string, id: string) =>
  call('GET', `${base}/imports/${id}`).then((response) => response.body as ImportDto);

/** An organisation's entries and totals, by external ID, project code and email: comparable across organisations. */
async function outcome(organisationId: string) {
  const entries = await inOrganisation(pool, organisationId, (tx) =>
    tx
      .select({
        externalId: timeEntries.externalId,
        project: projects.code,
        person: people.email,
        workDate: timeEntries.workDate,
        hours: timeEntries.hours,
        description: timeEntries.description,
        revision: timeEntries.revision,
        valuedAmount: timeEntries.valuedAmount,
      })
      .from(timeEntries)
      .innerJoin(projects, eq(projects.id, timeEntries.projectId))
      .innerJoin(people, eq(people.id, timeEntries.personId))
      .orderBy(timeEntries.externalId),
  );
  const projectIds = await inOrganisation(pool, organisationId, (tx) =>
    tx.select({ id: projects.id, code: projects.code }).from(projects).orderBy(projects.code),
  );
  const totals: Record<string, unknown> = {};
  for (const { id, code } of projectIds) {
    totals[code] = (await storedValuation(pool, organisationId, id)).totals;
  }
  return { entries, totals };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === 'object' && address ? address.port : 0);
      });
    });
  });
}

/** The worker as a process of its own, on this file's queues and storage. */
async function spawnWorker(): Promise<{ process: ChildProcess; output: string[] }> {
  if (!existsSync(WORKER)) {
    throw new Error(`${WORKER} is missing: build the server first (pnpm build)`);
  }
  const port = await freePort();
  const url = new URL(runtime);
  url.searchParams.set('application_name', APPLICATION_NAME);
  const output: string[] = [];
  const child = spawn(process.execPath, [WORKER], {
    env: {
      ...process.env,
      DATABASE_URL: url.toString(),
      FILE_STORAGE_DIR: storageRoot,
      HEALTH_PORT: String(port),
      JOB_QUEUE_PREFIX: queues.importProcess.slice(0, -'import.process'.length),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  await until(
    () =>
      fetch(`http://127.0.0.1:${String(port)}/health/ready`).then(
        (response) => response.ok,
        () => false,
      ),
    Boolean,
    `the worker process to be ready:\n${output.join('')}`,
  );
  return { process: child, output };
}

/** Backends of the killed worker, by state. */
async function workerBackends(): Promise<{ waiting: number; total: number }> {
  const { rows } = await pool.query<{ waiting: string; total: string }>(
    `SELECT count(*) FILTER (WHERE wait_event_type = 'Lock') AS waiting, count(*) AS total
     FROM pg_stat_activity WHERE application_name = $1`,
    [APPLICATION_NAME],
  );
  return { waiting: Number(rows[0]?.waiting ?? 0), total: Number(rows[0]?.total ?? 0) };
}

/** What the worker's waiting connection is running. */
async function waitingStatement(): Promise<string> {
  const { rows } = await pool.query<{ query: string }>(
    `SELECT query FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'`,
    [APPLICATION_NAME],
  );
  return rows.map((row) => row.query).join('\n');
}

let worker: INestApplication | undefined;

beforeAll(async () => {
  storageRoot = await mkdtemp(join(tmpdir(), 'crash-'));
  storage = new LocalFileStorage(storageRoot);
  api = await startApi({ pool, storage, queues, secret });
  owner = await signedInUser(api, pool, 'Olga');
});

afterAll(async () => {
  await worker?.close();
  await api.close();
});

it('IMP-05 a worker killed in the middle of an import leaves nothing; the retry gives what an uninterrupted run gives', async () => {
  // The reference: the same file, imported without interruption in another organisation.
  const reference = await organisation();
  worker = await startWorker({ databaseUrl: inject('databaseUrls').runtime, storage, queues });
  const referenceImport = await upload(reference.base);
  const referenceDone = await until(
    () => importOf(reference.base, referenceImport.id),
    (current) => current.status === 'done',
    'the reference import',
  );
  await worker.close();
  worker = undefined;

  const crashed = await organisation();
  const blocker = await pool.connect();
  const killed = await spawnWorker();
  try {
    await blocker.query('BEGIN');
    await blocker.query(`SELECT set_config('app.organisation_id', $1, true)`, [crashed.id]);
    // WEB-01's totals row: the import recalculates it after writing the entries.
    await blocker.query(
      `SELECT 1 FROM app.project_totals t JOIN app.projects p ON p.id = t.project_id
         WHERE p.code = 'WEB-01' FOR UPDATE OF t`,
    );
    const started = await upload(crashed.base);

    // The worker waits in the recalculation's write of the totals, which comes after the entries'
    // upserts: its transaction holds them, uncommitted.
    await until(workerBackends, ({ waiting }) => waiting > 0, 'the worker to wait for the lock');
    expect(await waitingStatement()).toContain('insert into app.project_totals');
    const during = await outcome(crashed.id);
    expect(during.entries).toEqual([]);
    expect((await importOf(crashed.base, started.id)).status).toBe('running');

    killed.process.kill('SIGKILL');
    await new Promise((resolve) => killed.process.once('exit', resolve));
    await blocker.query('ROLLBACK');
    // Its connections end without a commit, so its transaction rolls back.
    await until(
      workerBackends,
      ({ total }) => total === 0,
      'the killed worker’s connections to end',
    );
    expect((await outcome(crashed.id)).entries).toEqual([]);

    // Recovery: maintenance finds the job whose worker stopped sending heartbeats and retries it. The
    // test ages the heartbeat instead of waiting 30 seconds for it. It also makes the queue's check due:
    // pg-boss checks a queue at most once a minute, counted across every instance in the database, and
    // a worker of another test file supervises this file's queues too, so it may just have checked.
    worker = await startWorker({ databaseUrl: inject('databaseUrls').runtime, storage, queues });
    await pool.query(
      `UPDATE pgboss.job SET heartbeat_on = now() - interval '1 hour'
         WHERE name = $1 AND state = 'active' AND data->>'importId' = $2`,
      [queues.importProcess, started.id],
    );
    await pool.query(
      'UPDATE pgboss.queue SET monitor_claim_on = NULL, monitor_on = NULL WHERE name = $1',
      [queues.importProcess],
    );
    await worker.get(PgBoss).supervise(queues.importProcess);
    const retried = await until(
      () => importOf(crashed.base, started.id),
      (current) => current.status === 'done',
      'the retried import',
    );

    expect(retried).toMatchObject({
      rowsCreated: referenceDone.rowsCreated,
      rowsUpdated: referenceDone.rowsUpdated,
      rowsUnchanged: referenceDone.rowsUnchanged,
      rowsRejected: referenceDone.rowsRejected,
    });
    expect(await outcome(crashed.id)).toEqual(await outcome(reference.id));
  } finally {
    blocker.release();
    if (killed.process.exitCode === null) {
      killed.process.kill('SIGKILL');
    }
  }
}, 120_000);
