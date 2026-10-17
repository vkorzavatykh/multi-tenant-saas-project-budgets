import {
  type DynamicModule,
  Global,
  Logger,
  Module,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../database/database.module.js';
import { createQueues, JobQueues } from './jobs.js';

export interface JobsOptions {
  /** Maintenance (expiring, retrying, archiving jobs) runs in the worker only. */
  supervise: boolean;
}

const JOBS_OPTIONS = Symbol('JOBS_OPTIONS');

/**
 * pg-boss (ADR-004) on the app_runtime pool. Its schema is installed by a migration (0010); pg-boss runs
 * with its own migrations, schema creation and reindexing off, so it never changes the schema
 * (docs/spike.md §3). The API sends jobs; the worker also works and supervises them.
 */
@Global()
@Module({})
export class JobsModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Jobs');

  constructor(
    private readonly boss: PgBoss,
    private readonly queues: JobQueues,
  ) {}

  static forRoot(options: JobsOptions): DynamicModule {
    return {
      module: JobsModule,
      providers: [
        { provide: JOBS_OPTIONS, useValue: options },
        // Unset in production. Tests that run a worker use a prefix of their own, so they don't take each
        // other's jobs: in-process ones replace this provider, a worker process gets JOB_QUEUE_PREFIX.
        { provide: JobQueues, useFactory: () => new JobQueues(process.env.JOB_QUEUE_PREFIX ?? '') },
        {
          provide: PgBoss,
          inject: [DATABASE_POOL, JOBS_OPTIONS],
          useFactory: (pool: Pool, jobs: JobsOptions) =>
            new PgBoss({
              db: { executeSql: (text, values) => pool.query(text, values) },
              schema: 'pgboss',
              migrate: false,
              createSchema: false,
              reindex: false,
              schedule: false,
              supervise: jobs.supervise,
            }),
        },
      ],
      exports: [PgBoss, JobQueues],
    };
  }

  async onModuleInit(): Promise<void> {
    this.boss.on('error', (error) => {
      this.logger.error(`pg-boss: ${error.message}`);
    });
    await this.boss.start();
    await createQueues(this.boss, this.queues);
  }

  // Before the pool closes (DatabaseModule closes it on application shutdown, which comes later).
  async onModuleDestroy(): Promise<void> {
    // Running jobs get a moment to finish; anything left is retried after it expires.
    await this.boss.stop({ graceful: true, timeout: 10_000 });
  }
}
