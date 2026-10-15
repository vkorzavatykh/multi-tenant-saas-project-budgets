import { Pool } from 'pg';
import { expect, inject, it } from 'vitest';
import { isSchemaCurrent } from './migration-status.js';

it('app_runtime sees that every bundled migration is applied', async () => {
  const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
  try {
    expect(await isSchemaCurrent(pool)).toBe(true);
  } finally {
    await pool.end();
  }
});
