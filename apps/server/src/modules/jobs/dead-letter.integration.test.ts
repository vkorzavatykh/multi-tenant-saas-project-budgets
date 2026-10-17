// Dead letters (P6-08): a job that always fails is retried and then ends in its queue's dead letter
// queue, where the runbook's query shows it (docs/runbook.md §5).
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { startWorker, testQueues } from '../../testing/worker.js';
import { LocalFileStorage } from '../storage/file-storage.js';
import type { ProjectRecalculateJob } from './jobs.js';

const { runtime } = inject('databaseUrls');
const pool = new Pool({ connectionString: runtime });
const queues = testQueues();
let worker: INestApplication;

beforeAll(async () => {
  worker = await startWorker({
    databaseUrl: runtime,
    storage: new LocalFileStorage(mkdtempSync(join(tmpdir(), 'dead-letter-'))),
    queues,
  });
});

afterAll(async () => {
  await worker.close();
  await pool.end();
});

it('a job that always fails ends in the dead letter queue after its retries', async () => {
  const boss = worker.get(PgBoss);
  // A payload no attempt can run: the project ID isn't a UUID, so its query fails every time.
  const job: ProjectRecalculateJob = {
    organisationId: randomUUID(),
    projectIds: ['not-a-project'],
  };
  // The queue's retries (3, backing off from 5 s) are shortened for this one job.
  const id = await boss.send(queues.projectRecalculate, job, {
    retryLimit: 2,
    retryDelay: 1,
    retryBackoff: false,
  });

  let dead: { state: string; retry_count: number }[] = [];
  for (let attempt = 0; attempt < 200 && dead.length === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    ({ rows: dead } = await pool.query(
      `SELECT state, retry_count FROM pgboss.job WHERE name = $1 AND data->'projectIds' ? 'not-a-project'`,
      [queues.projectRecalculateDeadLetter],
    ));
  }
  const [failed] = await boss.findJobs(queues.projectRecalculate, { id: id ?? '' });

  // Tried three times in all, then failed for good and copied to the dead letter queue.
  expect(failed).toMatchObject({ state: 'failed', retryCount: 2 });
  expect(dead).toEqual([{ state: 'created', retry_count: 0 }]);
  // The runbook's query (§5) shows it.
  const { rows } = await pool.query<{ name: string; state: string; count: string }>(
    'SELECT name, state, count(*) FROM pgboss.job GROUP BY name, state ORDER BY name, state',
  );
  expect(rows).toContainEqual({
    name: queues.projectRecalculateDeadLetter,
    state: 'created',
    count: '1',
  });
  expect(rows).toContainEqual({ name: queues.projectRecalculate, state: 'failed', count: '1' });
  // And its dead letter with the failed job's error, as the runbook lists them.
  const { rows: letters } = await pool.query<{ source_name: string; source_output: unknown }>(
    `SELECT name, source_name, created_on, data, source_output
     FROM pgboss.job WHERE name = $1 ORDER BY created_on DESC`,
    [queues.projectRecalculateDeadLetter],
  );
  expect(letters[0]?.source_name).toBe(queues.projectRecalculate);
  expect(JSON.stringify(letters[0]?.source_output)).toContain('uuid');
});
