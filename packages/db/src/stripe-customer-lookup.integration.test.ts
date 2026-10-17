// ADR-007: the only code that reads across tenants is one SECURITY DEFINER function, which maps a
// Stripe customer to its organisation for the billing worker (P7-04) and returns nothing else.
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createDatabase } from './database.js';
import { organisations, subscriptions } from './schema/index.js';
import { setTenantContext } from './tenant-transaction.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const db = createDatabase(pool);
const organisationA = randomUUID();
const organisationB = randomUUID();

const lookup = async (customerId: string | null) =>
  (
    await pool.query<{ organisation: string | null }>(
      'SELECT app.organisation_for_stripe_customer($1) AS organisation',
      [customerId],
    )
  ).rows[0]?.organisation;

beforeAll(async () => {
  for (const id of [organisationA, organisationB]) {
    await db.transaction(async (tx) => {
      await setTenantContext(tx, { organisationId: id });
      await tx.insert(organisations).values({
        id,
        name: `Organisation ${id}`,
        slug: id,
        currency: 'EUR',
        timeZone: 'Europe/Warsaw',
      });
      await tx.insert(subscriptions).values({ organisationId: id, stripeCustomerId: `cus_${id}` });
    });
  }
});

afterAll(async () => {
  await pool.end();
});

it('ADR-007 maps a Stripe customer to its organisation, without a tenant context', async () => {
  expect(await lookup(`cus_${organisationA}`)).toBe(organisationA);
  expect(await lookup(`cus_${organisationB}`)).toBe(organisationB);
  expect(await lookup('cus_unknown')).toBeNull();
  expect(await lookup(null)).toBeNull();
  // The table itself stays hidden from app_runtime without a tenant (RLS).
  const { rows } = await pool.query('SELECT * FROM app.subscriptions');
  expect(rows).toEqual([]);
});

it('ADR-007 is the only SECURITY DEFINER function, with a fixed search_path, callable by app_runtime alone', async () => {
  const { rows } = await pool.query<{ fn: string; config: string[] | null; owner: string }>(`
    SELECT p.oid::regprocedure::text AS fn, p.proconfig AS config, pg_get_userbyid(p.proowner) AS owner
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')`);
  expect(rows).toEqual([
    {
      fn: 'app.organisation_for_stripe_customer(text)',
      config: ['search_path=pg_catalog, pg_temp'],
      owner: 'app_owner',
    },
  ]);
  // EXECUTE for app_runtime and the owner; none for PUBLIC, whose entry would start with "=".
  const { rows: acl } = await pool.query<{ entry: string }>(`
    SELECT unnest(proacl)::text AS entry FROM pg_proc
    WHERE oid = 'app.organisation_for_stripe_customer(text)'::regprocedure ORDER BY 1`);
  expect(acl.map((row) => row.entry)).toEqual(['app_owner=X/app_owner', 'app_runtime=X/app_owner']);
});
