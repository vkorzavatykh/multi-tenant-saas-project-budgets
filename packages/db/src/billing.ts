import { sql } from 'drizzle-orm';
import type { Transaction } from './database.js';

/**
 * Takes the organisation's billing lock until the transaction ends. Starting checkout (BIL-07) and
 * applying a Stripe event (BIL-02) take it, so one organisation's billing changes run one at a time and
 * a state fetched from Stripe under it can't be overwritten by one fetched earlier. It is a lock of its
 * own: imports and recalculations don't wait for it.
 */
export async function lockBilling(tx: Transaction, organisationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`billing:${organisationId}`}, 0))`,
  );
}

/**
 * The organisation a Stripe customer belongs to, or null, through the one SECURITY DEFINER function
 * (ADR-007): it works without a tenant context and returns nothing but the organisation's ID.
 */
export async function organisationForStripeCustomer(
  tx: Transaction,
  customerId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ organisation_id: string | null }>(
    sql`select app.organisation_for_stripe_customer(${customerId}) as organisation_id`,
  );
  return rows[0]?.organisation_id ?? null;
}
