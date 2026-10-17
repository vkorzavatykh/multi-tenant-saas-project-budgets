import Stripe from 'stripe';

/** A secret or a restricted key, in test mode. Live keys are never used (runbook §4). */
const TEST_MODE_KEY = /^(sk|rk)_test_/;

/**
 * A Stripe client for a test-mode key; a live key is refused before any request is made. The API version
 * is the one the pinned SDK was generated for. Tests point `config` at a fake Stripe on localhost.
 */
export function createStripe(secretKey: string, config: Stripe.StripeConfig = {}): Stripe {
  if (!TEST_MODE_KEY.test(secretKey)) {
    throw new Error(
      'STRIPE_SECRET_KEY must be a test-mode key (sk_test_… or rk_test_…); live keys are never used',
    );
  }
  return new Stripe(secretKey, { maxNetworkRetries: 2, ...config });
}

/** Whether a Stripe request failed because the object doesn't exist. */
export function isMissing(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing'
  );
}
