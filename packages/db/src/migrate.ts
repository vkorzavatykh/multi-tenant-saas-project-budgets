import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

/** The reviewed SQL migrations, shipped with the package (the same path from src/ and dist/). */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/**
 * Applies the pending migrations in one transaction. Runs as app_owner, which owns the schemas, tables
 * and policies (ADR-005, ADR-007); the API and the worker never run it.
 */
export async function runMigrations(ownerConnectionString: string): Promise<void> {
  const pool = new Pool({ connectionString: ownerConnectionString, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
  } finally {
    await pool.end();
  }
}
