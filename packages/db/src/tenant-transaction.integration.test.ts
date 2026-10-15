import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, expect, inject, it } from 'vitest';
import { createDatabase, type Transaction } from './database.js';
import { setTenantContext } from './tenant-transaction.js';

// One connection: every transaction below runs on the same pooled connection.
const pool = new Pool({ connectionString: inject('databaseUrls').runtime, max: 1 });
const db = createDatabase(pool);

afterAll(async () => {
  await pool.end();
});

interface Settings {
  pid: number;
  organisation: string | null;
  user: string | null;
}

async function settings(tx: Transaction): Promise<Settings> {
  const { rows } = await tx.execute<Settings & Record<string, unknown>>(
    sql`select pg_backend_pid() as pid,
               nullif(current_setting('app.organisation_id', true), '') as organisation,
               nullif(current_setting('app.user_id', true), '') as "user"`,
  );
  const row = rows[0];
  if (!row) {
    throw new Error('no row');
  }
  return row;
}

it('TEN-04 the tenant context lasts one transaction; the pooled connection carries none into the next', async () => {
  const organisationA = randomUUID();
  const organisationB = randomUUID();
  const user = randomUUID();

  const first = await db.transaction(async (tx) => {
    await setTenantContext(tx, { userId: user, organisationId: organisationA });
    return settings(tx);
  });
  const next = await db.transaction((tx) => settings(tx));
  const otherTenant = await db.transaction(async (tx) => {
    await setTenantContext(tx, { organisationId: organisationB });
    return settings(tx);
  });

  expect(first).toEqual({ pid: first.pid, organisation: organisationA, user });
  expect(next).toEqual({ pid: first.pid, organisation: null, user: null });
  expect(otherTenant).toEqual({ pid: first.pid, organisation: organisationB, user: null });
});

it('TEN-04 a rolled-back transaction leaves no tenant context on the connection either', async () => {
  const failed = db.transaction(async (tx) => {
    await setTenantContext(tx, { organisationId: randomUUID() });
    throw new Error('the request failed');
  });
  await expect(failed).rejects.toThrow('the request failed');

  const next = await db.transaction((tx) => settings(tx));

  expect(next).toMatchObject({ organisation: null, user: null });
});
