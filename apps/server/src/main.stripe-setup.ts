// `pnpm stripe:setup` (runbook §4): the Pro product, its monthly price and the billing portal's
// configuration, in Stripe test mode. It can run again: what exists is left alone.
import { requiredEnv } from './config.js';
import { createStripe } from './modules/billing/stripe.js';
import { ensureCatalog } from './modules/billing/stripe-catalog.js';

const catalog = await ensureCatalog(createStripe(requiredEnv('STRIPE_SECRET_KEY')));
for (const [what, item] of [
  ['Product', catalog.product],
  ['Price', catalog.price],
  ['Billing portal configuration', catalog.portalConfiguration],
] as const) {
  console.log(`${what} ${item.id}: ${item.created ? 'created' : 'already there, left as it is'}`);
}
