import { sql } from 'drizzle-orm';

// The tenant context lives in transaction-local settings (`set_config(..., true)`, ADR-006).
// current_setting(name, true) returns NULL while a session has never set the value, but '' once a
// transaction that set it has ended, so a pooled connection would see ''. nullif() turns both into
// NULL, which matches no row; a bare ''::uuid cast would fail the query instead.

/** The organisation of the current transaction, or NULL without a tenant context. */
export const currentOrganisationId = sql`nullif(current_setting('app.organisation_id', true), '')::uuid`;

/** The signed-in user of the current transaction, or NULL. */
export const currentUserId = sql`nullif(current_setting('app.user_id', true), '')::uuid`;
