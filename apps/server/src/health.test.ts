import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { latestBundledMigration } from '@project-budgets/db';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { configureApi } from './api.js';
import { ApiModule } from './api.module.js';
import { AUTH_SETTINGS, type AuthSettings } from './modules/auth/auth-settings.js';
import { DATABASE_POOL } from './modules/database/database.module.js';
import { EMAIL_SENDER, type EmailSender } from './modules/email/email-sender.js';
import { FileStorage, LocalFileStorage } from './modules/storage/file-storage.js';
import { PgBoss } from 'pg-boss';
import { configureWorker } from './worker.js';
import { WorkerModule } from './worker.module.js';

function fakePool(query: () => Promise<{ rows: unknown[] }>): Pool {
  return { query, end: () => Promise.resolve() } as unknown as Pool;
}

const idleBoss = {
  on: () => undefined,
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
  createQueue: () => Promise.resolve(),
  updateQueue: () => Promise.resolve(),
  work: () => Promise.resolve('worker'),
} as unknown as PgBoss;

const newest = latestBundledMigration();
const migrated = fakePool(() =>
  Promise.resolve({ rows: [{ hash: newest.hash, created_at: String(newest.folderMillis) }] }),
);
const behind = fakePool(() =>
  Promise.resolve({ rows: [{ hash: 'older', created_at: String(newest.folderMillis - 1) }] }),
);
const unreachable = fakePool(() => Promise.reject(new Error('connect ECONNREFUSED')));

const authSettings: AuthSettings = {
  secret: randomBytes(32).toString('hex'),
  baseURL: 'http://localhost:3000',
  trustedOrigins: [],
};

const noEmail: EmailSender = { send: () => Promise.resolve() };

describe('health endpoints', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(
    module: typeof ApiModule | typeof WorkerModule,
    pool: Pool,
    configure: (app: INestApplication) => INestApplication,
  ): Promise<string> {
    const moduleRef = await Test.createTestingModule({ imports: [module] })
      .overrideProvider(DATABASE_POOL)
      .useValue(pool)
      .overrideProvider(AUTH_SETTINGS)
      .useValue(authSettings)
      .overrideProvider(EMAIL_SENDER)
      .useValue(noEmail)
      .overrideProvider(FileStorage)
      .useValue(new LocalFileStorage(tmpdir()))
      // The pool is a fake here, so pg-boss mustn't start on it.
      .overrideProvider(PgBoss)
      .useValue(idleBoss)
      .compile();
    app = configure(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.listen(0, '127.0.0.1');
    return app.getUrl();
  }

  async function get(url: string): Promise<{ status: number; body: unknown }> {
    const response = await fetch(url);
    return { status: response.status, body: await response.json() };
  }

  describe('API, under /api', () => {
    it('is live', async () => {
      const url = await start(ApiModule, unreachable, configureApi);

      expect(await get(`${url}/api/health/live`)).toEqual({ status: 200, body: { status: 'ok' } });
    });

    it('is ready when the newest bundled migration is applied', async () => {
      const url = await start(ApiModule, migrated, configureApi);

      expect(await get(`${url}/api/health/ready`)).toEqual({ status: 200, body: { status: 'ok' } });
    });

    it('is not ready while migrations are pending', async () => {
      const url = await start(ApiModule, behind, configureApi);

      expect(await get(`${url}/api/health/ready`)).toEqual({
        status: 503,
        body: { status: 'unavailable', reason: 'migrations pending' },
      });
    });

    it('is not ready when the database is unreachable', async () => {
      const url = await start(ApiModule, unreachable, configureApi);

      expect(await get(`${url}/api/health/ready`)).toEqual({
        status: 503,
        body: { status: 'unavailable', reason: 'database unreachable' },
      });
    });
  });

  describe('worker, without a prefix', () => {
    it('is live and ready', async () => {
      const url = await start(WorkerModule, migrated, configureWorker);

      expect(await get(`${url}/health/live`)).toEqual({ status: 200, body: { status: 'ok' } });
      expect(await get(`${url}/health/ready`)).toEqual({ status: 200, body: { status: 'ok' } });
    });
  });
});
