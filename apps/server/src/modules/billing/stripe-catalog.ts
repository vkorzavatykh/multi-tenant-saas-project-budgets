// What the app sells, in Stripe test mode (domain §8): one product, Pro, with one monthly price, and the
// billing portal's configuration. The setup script (`pnpm stripe:setup`) creates whatever is missing and
// leaves the rest alone. Each object is found by something of ours: the product by its fixed ID, the
// price by its lookup key and the portal configuration by its metadata. The API finds them the same way.
import type Stripe from 'stripe';
import { isMissing } from './stripe.js';

export const PRO_PRODUCT_ID = 'project_budgets_pro';
export const PRO_PRICE_LOOKUP_KEY = 'project_budgets_pro_monthly';
/** Marks the objects this app creates in Stripe. */
export const STRIPE_METADATA = { app: 'project-budgets' } as const;

/** Illustrative only: the account is in test mode, and nobody is ever charged. */
const PRO_PRICE = { currency: 'eur', unitAmount: 1900, interval: 'month' } as const;

/** Someone changed a catalogue object by hand, so the setup can't tell which one the app should use. */
export class CatalogError extends Error {}

export interface CatalogItem {
  id: string;
  created: boolean;
}

export interface Catalog {
  product: CatalogItem;
  price: CatalogItem;
  portalConfiguration: CatalogItem;
}

/** The Pro plan's active monthly price, or undefined before the setup has run. */
export async function findPrice(stripe: Stripe): Promise<Stripe.Price | undefined> {
  return (await stripe.prices.list({ lookup_keys: [PRO_PRICE_LOOKUP_KEY], active: true })).data[0];
}

/** The billing portal configuration the setup created, or undefined before it has run. */
export async function findPortalConfiguration(
  stripe: Stripe,
): Promise<Stripe.BillingPortal.Configuration | undefined> {
  for await (const configuration of stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  })) {
    if (configuration.metadata?.app === STRIPE_METADATA.app) {
      return configuration;
    }
  }
  return undefined;
}

/** Creates the missing catalogue objects; a second run finds them all and creates nothing. */
export async function ensureCatalog(stripe: Stripe): Promise<Catalog> {
  return {
    product: await ensureProduct(stripe),
    price: await ensurePrice(stripe),
    portalConfiguration: await ensurePortalConfiguration(stripe),
  };
}

async function ensureProduct(stripe: Stripe): Promise<CatalogItem> {
  const existing = await stripe.products.retrieve(PRO_PRODUCT_ID).catch((error: unknown) => {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  });
  if (existing) {
    if (!existing.active) {
      throw new CatalogError(
        `Product ${PRO_PRODUCT_ID} is archived in Stripe: restore it in the dashboard`,
      );
    }
    return { id: existing.id, created: false };
  }
  const created = await stripe.products.create({
    id: PRO_PRODUCT_ID,
    name: 'Project Budgets Pro',
    description: 'No limit on active projects, and AI explanations. Test mode only.',
    metadata: STRIPE_METADATA,
  });
  return { id: created.id, created: true };
}

async function ensurePrice(stripe: Stripe): Promise<CatalogItem> {
  // Archived prices too: a lookup key stays with its price when the price is archived.
  const existing = (await stripe.prices.list({ lookup_keys: [PRO_PRICE_LOOKUP_KEY] })).data[0];
  if (existing) {
    const problem = priceProblem(existing);
    if (problem) {
      throw new CatalogError(
        `Price ${existing.id} with lookup key ${PRO_PRICE_LOOKUP_KEY} ${problem}, then run the setup again`,
      );
    }
    return { id: existing.id, created: false };
  }
  const created = await stripe.prices.create({
    product: PRO_PRODUCT_ID,
    currency: PRO_PRICE.currency,
    unit_amount: PRO_PRICE.unitAmount,
    recurring: { interval: PRO_PRICE.interval },
    lookup_key: PRO_PRICE_LOOKUP_KEY,
    nickname: 'Pro, monthly',
    metadata: STRIPE_METADATA,
  });
  return { id: created.id, created: true };
}

function priceProblem(price: Stripe.Price): string | undefined {
  if (!price.active) {
    return 'is archived: restore it in the dashboard';
  }
  const product = typeof price.product === 'string' ? price.product : price.product.id;
  if (
    product !== PRO_PRODUCT_ID ||
    price.currency !== PRO_PRICE.currency ||
    price.unit_amount !== PRO_PRICE.unitAmount ||
    price.recurring?.interval !== PRO_PRICE.interval
  ) {
    return `isn't the Pro plan's monthly price: remove its lookup key in the dashboard`;
  }
  return undefined;
}

async function ensurePortalConfiguration(stripe: Stripe): Promise<CatalogItem> {
  const existing = await findPortalConfiguration(stripe);
  if (existing) {
    return { id: existing.id, created: false };
  }
  // One paid plan: the portal updates the payment method and cancels, and there's nothing to switch to.
  const created = await stripe.billingPortal.configurations.create({
    name: 'Project Budgets',
    business_profile: { headline: 'Project Budgets, in Stripe test mode' },
    features: {
      customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: 'at_period_end', proration_behavior: 'none' },
      subscription_update: { enabled: false },
    },
    metadata: STRIPE_METADATA,
  });
  return { id: created.id, created: true };
}
