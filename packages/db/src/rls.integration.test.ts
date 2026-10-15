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
