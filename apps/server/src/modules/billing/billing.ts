// Billing rules that don't need the database or Stripe's API (domain §5, BIL-01 … BIL-07).
import type Stripe from 'stripe';

/** Stripe's statuses for a subscription that has ended for good: a new checkout may start (BIL-07). */
const ENDED = new Set(['canceled', 'incomplete_expired']);

/** Whether the organisation has a subscription that hasn't ended, so checkout isn't offered (BIL-07). */
export function hasLiveSubscription(subscription: {
  stripeSubscriptionId: string | null;
  status: string | null;
}): boolean {
  return (
    subscription.stripeSubscriptionId !== null &&
    (subscription.status === null || !ENDED.has(subscription.status))
  );
}

export type Plan = 'free' | 'pro';

/** The statuses that keep the Pro plan (BIL-01): an overdue payment keeps it while Stripe retries. */
const PRO_STATUSES = new Set(['active', 'past_due']);

/** BIL-01: Pro while the subscription is active or past due, free otherwise and without one. */
export function effectivePlan(status: string | null): Plan {
  return status !== null && PRO_STATUSES.has(status) ? 'pro' : 'free';
}

/** The active projects each plan allows (domain §8); null for no limit. */
export const PROJECT_LIMITS: Record<Plan, number | null> = { free: 3, pro: null };

/** What the app keeps of a subscription, as Stripe has it now (BIL-02). */
export interface SubscriptionState {
  stripeSubscriptionId: string;
  status: string;
  currentPeriodEnd: Date | null;
  /** When a cancelled subscription ends; null while it renews. */
  cancelAt: Date | null;
}

/**
 * The customer's subscription that counts: the newest that hasn't ended, else the newest of those that
 * have. Checkout makes sure there is only one at a time (BIL-07).
 */
export function currentSubscription(
  subscriptions: readonly Stripe.Subscription[],
): Stripe.Subscription | undefined {
  const newestFirst = [...subscriptions].sort((a, b) => b.created - a.created);
  return newestFirst.find((subscription) => !ENDED.has(subscription.status)) ?? newestFirst[0];
}

export function stateOf(subscription: Stripe.Subscription): SubscriptionState {
  // The period is kept on the items since API version 2025-03-31; there is one item, the Pro price.
  const ends = subscription.items.data.map((item) => item.current_period_end);
  const periodEnd = ends.length > 0 ? Math.max(...ends) : null;
  const cancelAt = subscription.cancel_at ?? (subscription.cancel_at_period_end ? periodEnd : null);
  return {
    stripeSubscriptionId: subscription.id,
    status: subscription.status,
    currentPeriodEnd: periodEnd === null ? null : new Date(periodEnd * 1000),
    cancelAt: cancelAt === null ? null : new Date(cancelAt * 1000),
  };
}

const time = (date: Date | null) => date?.getTime() ?? null;

/** Whether the stored subscription differs from Stripe's, so the change is audited (AUD-01). */
export function hasChanged(
  stored: {
    stripeSubscriptionId: string | null;
    status: string | null;
    currentPeriodEnd: Date | null;
    cancelAt: Date | null;
  },
  state: SubscriptionState,
): boolean {
  return (
    stored.stripeSubscriptionId !== state.stripeSubscriptionId ||
    stored.status !== state.status ||
    time(stored.currentPeriodEnd) !== time(state.currentPeriodEnd) ||
    time(stored.cancelAt) !== time(state.cancelAt)
  );
}
