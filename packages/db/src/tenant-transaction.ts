import { sql } from 'drizzle-orm';
import type { Transaction } from './database.js';

export interface TenantContext {
  /** The signed-in user, set before the membership check (docs/security.md §4). */
  readonly userId?: string;
  /** The user's verified email address: invitations addressed to it are visible (INV-02). */
  readonly userEmail?: string;
  /** The organisation, set only after the membership check (TEN-01) or from a job's payload (TEN-05). */
  readonly organisationId?: string;
}

/**
 * Sets the tenant context for the current transaction only: `set_config(..., true)` ends with the
 * transaction, so a pooled connection never carries it into the next one (ADR-006, TEN-04). RLS policies
 * read it through `currentOrganisationId` and `currentUserId`.
 */
export async function setTenantContext(tx: Transaction, context: TenantContext): Promise<void> {
  await tx.execute(
    sql`select set_config('app.user_id', ${context.userId ?? ''}, true),
               set_config('app.user_email', ${context.userEmail ?? ''}, true),
               set_config('app.organisation_id', ${context.organisationId ?? ''}, true)`,
  );
}
