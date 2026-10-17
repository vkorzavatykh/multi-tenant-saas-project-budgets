import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { DATABASE_POOL } from '../modules/database/database.module.js';
import { JobQueues } from '../modules/jobs/jobs.js';
import { FileStorage } from '../modules/storage/file-storage.js';
import { WorkerModule } from '../worker.module.js';

/**
 * Queue names of their own, for a test file that runs a worker: integration test files share one
 * database and run in parallel, and a worker must only take its own file's jobs.
 */
export function testQueues(): JobQueues {
  return new JobQueues(`test-${randomUUID().slice(0, 8)}.`);
}

/**
 * The worker application against the test database, working the given queues. It has a pool of its own,
 * which it closes when it's closed, so a test can stop and start workers without losing its own pool.
 */
export async function startWorker(options: {
  databaseUrl: string;
  storage: FileStorage;
  queues: JobQueues;
}): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(DATABASE_POOL)
    .useValue(new Pool({ connectionString: options.databaseUrl }))
    .overrideProvider(FileStorage)
    .useValue(options.storage)
    .overrideProvider(JobQueues)
    .useValue(options.queues)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  // init() runs the lifecycle hooks: pg-boss starts and the import worker begins polling.
  await app.init();
  return app;
}
