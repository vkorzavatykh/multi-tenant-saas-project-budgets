// P7-01: the setup script creates the product, the price and the billing portal configuration once; a
// second run finds them and creates nothing new.
import type Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeStripe, list, missing, parseParams } from '../../testing/stripe.js';
import { createStripe } from './stripe.js';
import {
  CatalogError,
  ensureCatalog,
  PRO_PRICE_LOOKUP_KEY,
  PRO_PRODUCT_ID,
  STRIPE_METADATA,
} from './stripe-catalog.js';

type StripeObject = Record<string, unknown>;

let fake: FakeStripe;
let stripe: Stripe;
let products: Map<string, StripeObject>;
let prices: StripeObject[];
let configurations: StripeObject[];

/** A Stripe account's catalogue, kept in memory like Stripe keeps it. */
beforeEach(async () => {
  products = new Map();
  prices = [];
  configurations = [];
  fake = new FakeStripe()
    .on('GET', /^\/v1\/products\/([^/]+)$/, (_, [, id = '']) => {
      const product = products.get(id);
      return product ? { body: product } : missing(id);
    })
    .on('POST', /^\/v1\/products$/, ({ params }) => {
      const product = { object: 'product', active: true, ...params };
      products.set(String(params.id), product);
      return { body: product };
    })
    .on('GET', /^\/v1\/prices$/, ({ params }) => {
      const keys = params.lookup_keys as string[];
      return list(prices.filter((price) => keys.includes(String(price.lookup_key))));
    })
    .on('POST', /^\/v1\/prices$/, ({ params }) => {
      const price = {
        ...params,
        id: `price_${String(prices.length + 1)}`,
        object: 'price',
        active: true,
        unit_amount: Number(params.unit_amount),
      };
      prices.push(price);
      return { body: price };
    })
    .on('GET', /^\/v1\/billing_portal\/configurations$/, () => list(configurations))
    .on('POST', /^\/v1\/billing_portal\/configurations$/, ({ params }) => {
      const configuration = {
        ...params,
        id: `bpc_${String(configurations.length + 1)}`,
        object: 'billing_portal.configuration',
        active: true,
      };
      configurations.push(configuration);
      return { body: configuration };
    });
  stripe = await fake.start();
});

afterEach(async () => {
  await fake.close();
});

const creations = () => fake.requests.filter((request) => request.method === 'POST');

describe('Stripe setup', () => {
  it('creates the product, the price and the portal configuration once; a second run creates nothing new', async () => {
    const first = await ensureCatalog(stripe);
    expect(first).toEqual({
      product: { id: PRO_PRODUCT_ID, created: true },
      price: { id: 'price_1', created: true },
      portalConfiguration: { id: 'bpc_1', created: true },
    });
    expect(creations()).toHaveLength(3);

    const second = await ensureCatalog(stripe);

    expect(second).toEqual({
      product: { id: PRO_PRODUCT_ID, created: false },
      price: { id: 'price_1', created: false },
      portalConfiguration: { id: 'bpc_1', created: false },
    });
    expect(creations()).toHaveLength(3);
  });

  it('creates a monthly price under the lookup key, and a portal that cancels at the end of the period', async () => {
    await ensureCatalog(stripe);

    expect(prices[0]).toMatchObject({
      product: PRO_PRODUCT_ID,
      currency: 'eur',
      unit_amount: 1900,
      recurring: { interval: 'month' },
      lookup_key: PRO_PRICE_LOOKUP_KEY,
    });
    expect(configurations[0]).toMatchObject({
      metadata: STRIPE_METADATA,
      features: {
        subscription_cancel: { enabled: 'true', mode: 'at_period_end' },
        subscription_update: { enabled: 'false' },
      },
    });
  });

  it('finds the portal configuration among others by its metadata', async () => {
    configurations.push({ id: 'bpc_other', active: true, metadata: {} });

    expect((await ensureCatalog(stripe)).portalConfiguration.created).toBe(true);
    expect((await ensureCatalog(stripe)).portalConfiguration).toEqual({
      id: 'bpc_2',
      created: false,
    });
  });

  it.each([
    ['archived', { active: false }],
    ['for another amount', { unit_amount: 2900 }],
    ['for another product', { product: 'prod_other' }],
  ])(
    'stops, without a second price, when the price under the lookup key is %s',
    async (_, change) => {
      await ensureCatalog(stripe);
      Object.assign(prices[0] ?? {}, change);

      await expect(ensureCatalog(stripe)).rejects.toThrow(CatalogError);
      expect(prices).toHaveLength(1);
    },
  );

  it('stops when the product is archived', async () => {
    await ensureCatalog(stripe);
    Object.assign(products.get(PRO_PRODUCT_ID) ?? {}, { active: false });

    await expect(ensureCatalog(stripe)).rejects.toThrow(/archived/);
  });

  it('refuses a live key before making any request', () => {
    expect(() => createStripe('sk_live_anything')).toThrow(/test-mode key/);
    expect(() => createStripe('pk_test_anything')).toThrow(/test-mode key/);
    expect(fake.requests).toEqual([]);
  });
});

describe('the fake Stripe’s form parsing', () => {
  it('reads nested fields and indexed arrays', () => {
    expect(
      parseParams('a=1&b[c]=2&b[d][0]=x&b[d][1]=y&lookup_keys[0]=k&features[e][enabled]=true'),
    ).toEqual({
      a: '1',
      b: { c: '2', d: ['x', 'y'] },
      lookup_keys: ['k'],
      features: { e: { enabled: 'true' } },
    });
  });
});
