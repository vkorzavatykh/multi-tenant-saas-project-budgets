import { Client } from 'pg';
import { expect, inject, it } from 'vitest';

interface TableSecurity {
  table: string;
  rlsEnabled: boolean;
  rlsForced: boolean;
  hasTenantPolicy: boolean;
}

// The organisations table, plus every table with an organisation_id column: tables added later are
// checked without changing this test.
const tableSecurity = `
  SELECT c.relname AS "table",
         c.relrowsecurity AS "rlsEnabled",
         c.relforcerowsecurity AS "rlsForced",
         coalesce(bool_or(p.polqual IS NOT NULL
                          AND p.polwithcheck IS NOT NULL
                          AND 'app_runtime'::regrole = ANY (p.polroles)), false) AS "hasTenantPolicy"
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_policy p ON p.polrelid = c.oid
  WHERE n.nspname = 'app'
    AND c.relkind IN ('r', 'p')
    AND (c.relname = 'organisations'
         OR EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = c.oid AND a.attname = 'organisation_id' AND NOT a.attisdropped))
  GROUP BY c.relname, c.relrowsecurity, c.relforcerowsecurity
  ORDER BY c.relname`;

it('TEN-02 every tenant table has RLS enabled and forced, with a USING and WITH CHECK policy for app_runtime', async () => {
  const client = new Client({ connectionString: inject('databaseUrls').runtime });
  await client.connect();
  try {
    const { rows } = await client.query<TableSecurity>(tableSecurity);

    expect(rows.map((row) => row.table)).toEqual(
      expect.arrayContaining(['memberships', 'organisations']),
    );
    expect(rows.filter((row) => !(row.rlsEnabled && row.rlsForced && row.hasTenantPolicy))).toEqual(
      [],
    );
  } finally {
    await client.end();
  }
});

it('ADR-007 app_runtime owns nothing and can’t bypass RLS', async () => {
  const client = new Client({ connectionString: inject('databaseUrls').runtime });
  await client.connect();
  try {
    const { rows: roles } = await client.query<{ role: string; attributes: string[] }>(`
      SELECT rolname AS role,
             array_remove(ARRAY[
               CASE WHEN rolsuper THEN 'SUPERUSER' END,
               CASE WHEN rolbypassrls THEN 'BYPASSRLS' END,
               CASE WHEN rolcreaterole THEN 'CREATEROLE' END,
               CASE WHEN rolcreatedb THEN 'CREATEDB' END
             ], NULL) AS attributes
      FROM pg_roles WHERE rolname IN ('app_owner', 'app_runtime') ORDER BY rolname`);
    const { rows: owned } = await client.query<{ object: string }>(`
      SELECT 'relation ' || c.oid::regclass AS object FROM pg_class c
        WHERE c.relowner = 'app_runtime'::regrole
      UNION ALL SELECT 'schema ' || nspname FROM pg_namespace WHERE nspowner = 'app_runtime'::regrole
      UNION ALL SELECT 'function ' || p.oid::regprocedure FROM pg_proc p
        WHERE p.proowner = 'app_runtime'::regrole
      UNION ALL SELECT 'type ' || t.oid::regtype FROM pg_type t
        WHERE t.typowner = 'app_runtime'::regrole`);

    // Neither role bypasses RLS; FORCE makes it apply to app_owner, the owner, as well.
    expect(roles).toEqual([
      { role: 'app_owner', attributes: [] },
      { role: 'app_runtime', attributes: [] },
    ]);
    expect(owned).toEqual([]);
  } finally {
    await client.end();
  }
});

// Between two tenant tables a foreign key must include organisation_id, so a row can't point at
// another tenant's row even through a bug in the application (docs/security.md §4). It covers every
// table added later; references to organisations itself are keyed by the organisation ID anyway.
const foreignKeysWithoutOrganisation = `
  WITH tenant_tables AS (
    SELECT a.attrelid AS oid FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app' AND a.attname = 'organisation_id' AND NOT a.attisdropped
  )
  SELECT con.conname AS "constraint", con.conrelid::regclass::text AS "table"
  FROM pg_constraint con
  WHERE con.contype = 'f'
    AND con.conrelid IN (SELECT oid FROM tenant_tables)
    AND con.confrelid IN (SELECT oid FROM tenant_tables)
    AND NOT EXISTS (
      SELECT 1 FROM unnest(con.conkey) AS k(attnum)
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
      WHERE a.attname = 'organisation_id'
    )`;

it('TEN-02 foreign keys between tenant tables include organisation_id', async () => {
  // The check itself, on two throwaway tables in a transaction that is rolled back: a key on the
  // client ID alone is flagged, a composite one isn't.
  const owner = new Client({ connectionString: inject('databaseUrls').owner });
  await owner.connect();
  try {
    await owner.query('BEGIN');
    await owner.query(`
      CREATE TABLE app.fk_check_clients (organisation_id uuid, id uuid, PRIMARY KEY (id),
                                      UNIQUE (organisation_id, id));
      CREATE TABLE app.fk_check_projects (organisation_id uuid, client_id uuid,
        CONSTRAINT single_key FOREIGN KEY (client_id) REFERENCES app.fk_check_clients (id),
        CONSTRAINT composite_key FOREIGN KEY (organisation_id, client_id)
          REFERENCES app.fk_check_clients (organisation_id, id))`);
    const { rows: flagged } = await owner.query<{ constraint: string }>(
      foreignKeysWithoutOrganisation,
    );
    expect(flagged.map((row) => row.constraint)).toEqual(['single_key']);
  } finally {
    await owner.query('ROLLBACK');
    await owner.end();
  }

  const client = new Client({ connectionString: inject('databaseUrls').runtime });
  await client.connect();
  try {
    const { rows } = await client.query(foreignKeysWithoutOrganisation);

    expect(rows).toEqual([]);
  } finally {
    await client.end();
  }
});
