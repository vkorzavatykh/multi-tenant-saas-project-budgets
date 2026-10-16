import { randomUUID } from 'node:crypto';
import { createDatabase, memberships, organisations, setTenantContext } from '@project-budgets/db';
import type { Pool } from 'pg';
import type { Role } from '../modules/tenancy/permissions.js';

/**
 * An organisation with the given members, created as app_runtime through the RLS policies: the new
 * organisation's ID is set as the context first, as the API does.
 */
export async function createOrganisation(
  pool: Pool,
  members: { userId: string; role: Role }[],
  name = 'Test organisation',
): Promise<string> {
  const id = randomUUID();
  await createDatabase(pool).transaction(async (tx) => {
    await setTenantContext(tx, { organisationId: id });
    await tx
      .insert(organisations)
      .values({ id, name, slug: id, currency: 'EUR', timeZone: 'Europe/Warsaw' });
    await tx
      .insert(memberships)
      .values(members.map((member) => ({ organisationId: id, ...member })));
  });
  return id;
}
