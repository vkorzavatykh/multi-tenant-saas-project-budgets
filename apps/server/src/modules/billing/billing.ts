// Billing rules that don't need the database or Stripe (domain §5, BIL-01 … BIL-07).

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
