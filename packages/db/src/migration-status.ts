import { readMigrationFiles } from 'drizzle-orm/migrator';
import type { Pool } from 'pg';
import { migrationsFolder } from './migrate.js';

export interface BundledMigration {
  hash: string;
  folderMillis: number;
}

let latest: BundledMigration | undefined;

/** The newest migration shipped with this build. */
export function latestBundledMigration(): BundledMigration {
  if (!latest) {
    const newest = readMigrationFiles({ migrationsFolder }).at(-1);
    if (!newest) {
      throw new Error(`No migrations found in ${migrationsFolder}`);
    }
    latest = { hash: newest.hash, folderMillis: newest.folderMillis };
  }
  return latest;
}

// PostgreSQL error codes that mean the journal isn't there or isn't readable yet: undefined_table,
// invalid_schema_name, insufficient_privilege. All three mean the migrations haven't been applied.
const NOT_MIGRATED = new Set(['42P01', '3F000', '42501']);

/**
 * Whether the newest applied migration is the newest one this build ships. Rejects when the database
 * can't be reached.
 */
export async function isSchemaCurrent(pool: Pick<Pool, 'query'>): Promise<boolean> {
  const expected = latestBundledMigration();
  try {
    const { rows } = await pool.query<{ hash: string; created_at: string }>(
      'SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1',
    );
    const applied = rows[0];
    return applied?.hash === expected.hash && Number(applied.created_at) === expected.folderMillis;
  } catch (error) {
    if (NOT_MIGRATED.has((error as { code?: string }).code ?? '')) {
      return false;
    }
    throw error;
  }
}
