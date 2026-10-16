import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase } from '@project-budgets/db';
import { Pool } from 'pg';
import { requiredEnv } from '../../config.js';

/**
 * The connection pool, as app_runtime (ADR-007). Repositories never use it directly: they use the
 * request's or the job's transaction (ADR-006). Only infrastructure such as the readiness check
 * queries the pool.
 */
export const DATABASE_POOL = Symbol('DATABASE_POOL');

/** Drizzle over the pool. Transactions start here: per request (TenantInterceptor) or per job. */
export const DATABASE = Symbol('DATABASE');

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_POOL,
      useFactory: (): Pool => {
        const pool = new Pool({
          connectionString: requiredEnv('DATABASE_URL'),
          connectionTimeoutMillis: 5_000,
        });
        // An idle connection that breaks (for example, PostgreSQL restarting) must not crash the process.
        pool.on('error', (error) => {
          new Logger('DatabasePool').warn(`Idle connection error: ${error.message}`);
        });
        return pool;
      },
    },
    { provide: DATABASE, inject: [DATABASE_POOL], useFactory: createDatabase },
  ],
  exports: [DATABASE_POOL, DATABASE],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
