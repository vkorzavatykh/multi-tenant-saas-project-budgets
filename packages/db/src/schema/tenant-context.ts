import { sql } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import { appRuntime } from './schemas.js';

// The tenant context lives in transaction-local settings (`set_config(..., true)`, ADR-006).
// current_setting(name, true) returns NULL while a session has never set the value, but '' once a
// transaction that set it has ended, so a pooled connection would see ''. nullif() turns both into
// NULL, which matches no row; a bare ''::uuid cast would fail the query instead.

/** The organisation of the current transaction, or NULL without a tenant context. */
export const currentOrganisationId = sql`nullif(current_setting('app.organisation_id', true), '')::uuid`;

/** The signed-in user of the current transaction, or NULL. */
export const currentUserId = sql`nullif(current_setting('app.user_id', true), '')::uuid`;

/** The signed-in user's verified email address, lowercased, or NULL. */
export const currentUserEmail = sql`lower(nullif(current_setting('app.user_email', true), ''))`;

/**
 * The policy every tenant table gets (ADR-006, docs/security.md §4): app_runtime reads and writes only
 * the current organisation's rows. FORCE ROW LEVEL SECURITY and the grants go into the same migration by
 * hand, since drizzle-kit can't express them (ADR-005).
 */
export function tenantPolicy(table: string, organisationId: AnyPgColumn) {
  return pgPolicy(`${table}_tenant`, {
    for: 'all',
    to: appRuntime,
    using: sql`${organisationId} = ${currentOrganisationId}`,
    withCheck: sql`${organisationId} = ${currentOrganisationId}`,
  });
}
