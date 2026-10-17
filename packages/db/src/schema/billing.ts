import { text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

/**
 * The organisation's Stripe customer and its subscription (BIL-01 … BIL-07), one row per organisation:
 * an organisation has at most one subscription (BIL-07). The row appears when an owner first starts
 * checkout, with the customer created for it; the subscription's fields stay null until the worker
 * fetches it from Stripe (BIL-02).
 */
export const subscriptions = app.table(
  'subscriptions',
  {
    organisationId: uuid('organisation_id')
      .primaryKey()
      .references(() => organisations.id),
    // Unique: a customer belongs to one organisation, and webhooks find the organisation through it.
    stripeCustomerId: text('stripe_customer_id').notNull().unique(),
    // The checkout the owner started last. Starting another expires it, so only one can be paid.
    checkoutSessionId: text('checkout_session_id'),
    stripeSubscriptionId: text('stripe_subscription_id').unique(),
    // Stripe's subscription status as last fetched. Free text: Stripe may add statuses, and BIL-01
    // treats any status but active and past_due as the free plan.
    status: text(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [tenantPolicy('subscriptions', table.organisationId)],
);
