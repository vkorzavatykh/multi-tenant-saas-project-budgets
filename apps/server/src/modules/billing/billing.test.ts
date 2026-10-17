import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import {
  currentSubscription,
  effectivePlan,
  hasChanged,
  hasLiveSubscription,
  PROJECT_LIMITS,
  stateOf,
} from './billing.js';

/** The fields of a Stripe subscription the rules read. */
function subscription(
  id: string,
  status: string,
  created: number,
  changes: Partial<{ cancel_at: number | null; cancel_at_period_end: boolean }> = {},
): Stripe.Subscription {
  return {
    id,
    status,
    created,
    cancel_at: null,
    cancel_at_period_end: false,
    items: { data: [{ current_period_end: 1_800_000_000 }] },
    ...changes,
  } as unknown as Stripe.Subscription;
}

describe('billing rules', () => {
  it('BIL-01 the plan is Pro while the subscription is active or past due, free otherwise', () => {
    expect(effectivePlan('active')).toBe('pro');
    expect(effectivePlan('past_due')).toBe('pro');
    for (const status of [
      'canceled',
      'unpaid',
      'incomplete',
      'incomplete_expired',
      'paused',
      'trialing',
      'a_status_stripe_adds_later',
    ]) {
      expect(effectivePlan(status)).toBe('free');
    }
    expect(effectivePlan(null)).toBe('free');
    expect(PROJECT_LIMITS).toEqual({ free: 3, pro: null });
  });

  it('BIL-07 a subscription that hasn’t ended holds checkout back', () => {
    for (const status of ['active', 'past_due', 'unpaid', 'incomplete', 'trialing', 'paused']) {
      expect(hasLiveSubscription({ stripeSubscriptionId: 'sub_1', status })).toBe(true);
    }
    for (const status of ['canceled', 'incomplete_expired']) {
      expect(hasLiveSubscription({ stripeSubscriptionId: 'sub_1', status })).toBe(false);
    }
    expect(hasLiveSubscription({ stripeSubscriptionId: null, status: null })).toBe(false);
  });

  it('the subscription that counts is the newest that hasn’t ended, else the newest', () => {
    const ended = subscription('sub_old', 'canceled', 100);
    const live = subscription('sub_live', 'active', 50);
    const newerEnded = subscription('sub_newer', 'incomplete_expired', 200);

    expect(currentSubscription([ended, live, newerEnded])?.id).toBe('sub_live');
    expect(currentSubscription([ended, newerEnded])?.id).toBe('sub_newer');
    expect(currentSubscription([])).toBeUndefined();
  });

  it('a subscription cancelled at the end of its period ends then', () => {
    const end = new Date(1_800_000_000 * 1000);

    expect(stateOf(subscription('sub_1', 'active', 1))).toMatchObject({
      currentPeriodEnd: end,
      cancelAt: null,
    });
    expect(
      stateOf(subscription('sub_1', 'active', 1, { cancel_at_period_end: true })).cancelAt,
    ).toEqual(end);
    expect(
      stateOf(subscription('sub_1', 'active', 1, { cancel_at: 1_700_000_000 })).cancelAt,
    ).toEqual(new Date(1_700_000_000 * 1000));
  });

  it('a change of status, period or cancellation is a change; a fetch of the same state isn’t', () => {
    const state = stateOf(subscription('sub_1', 'active', 1));
    const stored = { ...state };

    expect(hasChanged(stored, state)).toBe(false);
    expect(hasChanged({ ...stored, status: 'past_due' }, state)).toBe(true);
    expect(hasChanged({ ...stored, currentPeriodEnd: new Date(0) }, state)).toBe(true);
    expect(hasChanged({ ...stored, cancelAt: new Date(0) }, state)).toBe(true);
    expect(
      hasChanged(
        { stripeSubscriptionId: null, status: null, currentPeriodEnd: null, cancelAt: null },
        state,
      ),
    ).toBe(true);
  });
});
