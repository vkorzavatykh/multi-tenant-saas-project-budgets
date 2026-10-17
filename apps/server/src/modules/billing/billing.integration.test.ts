// Checkout and the billing portal (P7-02, BIL-07): only owners start them, and an organisation has at most
// one subscription, so checkout isn't offered while one exists. Stripe is a fake on localhost.
import { randomBytes } from 'node:crypto';
import { subscriptions } from '@project-budgets/db';
import { Pool } from 'pg';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi, WEB_ORIGIN } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { FakeStripe, list, missing, type StripeRequest } from '../../testing/stripe.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { inOrganisation } from '../../testing/valuation.js';
import type { BillingDto, RedirectDto } from './billing.dto.js';
import { PRO_PRICE_LOOKUP_KEY, STRIPE_METADATA } from './stripe-catalog.js';

type StripeObject = Record<string, unknown>;

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const fake = new FakeStripe();
// Shared with the second API below, so it accepts the same session cookies.
const secret = randomBytes(32).toString('hex');
let stripe: Stripe;
let api: TestApi;
let owner: SignedInUser;
let admin: SignedInUser;
let member: SignedInUser;

/** The fake account: what the setup script made, and what checkout and the portal create. */
const account = {
  catalogue: true,
  customers: [] as StripeObject[],
  sessions: new Map<string, StripeObject>(),
  portalSessions: [] as StripeObject[],
  testClocks: [] as StripeObject[],
  /** Holds customer creation back, so concurrent checkouts overlap. */
  customerDelay: 0,
};

fake
  .on('GET', /^\/v1\/prices$/, () =>
    list(
      account.catalogue
        ? [{ id: 'price_pro', object: 'price', active: true, lookup_key: PRO_PRICE_LOOKUP_KEY }]
        : [],
    ),
  )
  .on('GET', /^\/v1\/billing_portal\/configurations$/, () =>
    list(
      account.catalogue
        ? [
            { id: 'bpc_other', object: 'billing_portal.configuration', active: true, metadata: {} },
            {
              id: 'bpc_app',
              object: 'billing_portal.configuration',
              active: true,
              metadata: STRIPE_METADATA,
            },
          ]
        : [],
    ),
  )
  .on('POST', /^\/v1\/customers$/, async ({ params }) => {
    await new Promise((resolve) => setTimeout(resolve, account.customerDelay));
    const customer = {
      ...params,
      id: `cus_${String(account.customers.length + 1)}`,
      object: 'customer',
    };
    account.customers.push(customer);
    return { body: customer };
  })
  .on('POST', /^\/v1\/checkout\/sessions$/, ({ params }) => {
    const id = `cs_${String(account.sessions.size + 1)}`;
    const session = {
      ...params,
      id,
      object: 'checkout.session',
      status: 'open',
      subscription: null,
      url: `https://checkout.stripe.test/${id}`,
    };
    account.sessions.set(id, session);
    return { body: session };
  })
  .on('GET', /^\/v1\/checkout\/sessions\/([^/]+)$/, (_, [, id = '']) => {
    const session = account.sessions.get(id);
    return session ? { body: session } : missing(id);
  })
  .on('POST', /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/, (_, [, id = '']) => {
    const session = account.sessions.get(id);
    if (!session) {
      return missing(id);
    }
    session.status = 'expired';
    return { body: session };
  })
  .on('POST', /^\/v1\/test_helpers\/test_clocks$/, ({ params }) => {
    const clock = {
      ...params,
      id: `clock_${String(account.testClocks.length + 1)}`,
      object: 'test_helpers.test_clock',
      status: 'ready',
    };
    account.testClocks.push(clock);
    return { body: clock };
  })
  .on('POST', /^\/v1\/billing_portal\/sessions$/, ({ params }) => {
    const id = `bps_${String(account.portalSessions.length + 1)}`;
    const session = {
      ...params,
      id,
      object: 'billing_portal.session',
      url: `https://billing.stripe.test/${id}`,
    };
    account.portalSessions.push(session);
    return { body: session };
  });

async function call(user: SignedInUser, method: string, path: string, through = api) {
  const response = await through.request(method, path, { cookie: user.cookie });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function organisation() {
  const id = await createOrganisation(pool, [
    { userId: owner.id, role: 'owner' },
    { userId: admin.id, role: 'admin' },
    { userId: member.id, role: 'member' },
  ]);
  return { id, base: `/api/orgs/${id}/billing` };
}

/** What the worker will store once Stripe confirms a subscription (P7-04). */
function storeSubscription(organisationId: string, stripeSubscriptionId: string, status: string) {
  return inOrganisation(pool, organisationId, (tx) =>
    tx.update(subscriptions).set({ stripeSubscriptionId, status, syncedAt: new Date() }),
  );
}

const creations = (path: string) =>
  fake.requests.filter(
    (request: StripeRequest) => request.method === 'POST' && request.path === path,
  );

beforeAll(async () => {
  stripe = await fake.start();
  api = await startApi({ pool, secret, stripe });
  owner = await signedInUser(api, pool, 'Olga');
  admin = await signedInUser(api, pool, 'Adam');
  member = await signedInUser(api, pool, 'Mira');
});

beforeEach(() => {
  account.catalogue = true;
  account.customerDelay = 0;
});

afterAll(async () => {
  await api.close();
  await fake.close();
});

describe('checkout and the billing portal', () => {
  it('BIL-07 only owners start checkout or open the billing portal', async () => {
    const { base } = await organisation();
    const before = fake.requests.length;

    for (const user of [admin, member]) {
      expect((await call(user, 'POST', `${base}/checkout`)).status).toBe(403);
      expect((await call(user, 'POST', `${base}/portal`)).status).toBe(403);
    }
    expect(fake.requests.length).toBe(before);

    const checkout = await call(owner, 'POST', `${base}/checkout`);
    expect(checkout.status).toBe(200);
    expect((checkout.body as RedirectDto).url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect((await call(owner, 'POST', `${base}/portal`)).status).toBe(200);
    // Everyone in the organisation sees the state.
    expect((await call(member, 'GET', base)).body).toEqual({
      plan: 'free',
      activeProjects: 0,
      projectLimit: 3,
      configured: true,
      subscription: null,
      checkoutAvailable: true,
      portalAvailable: true,
    });
  });

  it('the first checkout creates the organisation’s Stripe customer; the next reuses it and expires the open session', async () => {
    const { id, base } = await organisation();
    const customersBefore = account.customers.length;

    const first = (await call(owner, 'POST', `${base}/checkout`)).body as RedirectDto;
    const second = (await call(owner, 'POST', `${base}/checkout`)).body as RedirectDto;

    const customers = account.customers.slice(customersBefore);
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({ metadata: { organisation_id: id } });
    expect(customers[0]?.test_clock).toBeUndefined();
    const [firstSession, secondSession] = [first, second].map((redirect) =>
      account.sessions.get(redirect.url.split('/').pop() ?? ''),
    );
    expect(firstSession?.status).toBe('expired');
    expect(secondSession).toMatchObject({
      status: 'open',
      mode: 'subscription',
      customer: customers[0]?.id,
      line_items: [{ price: 'price_pro', quantity: '1' }],
      client_reference_id: id,
      metadata: { organisation_id: id },
      subscription_data: { metadata: { organisation_id: id } },
      success_url: `${WEB_ORIGIN}/orgs/${id}/settings?checkout=done`,
      cancel_url: `${WEB_ORIGIN}/orgs/${id}/settings`,
    });
  });

  it('two checkouts started at once create one customer', async () => {
    const { base } = await organisation();
    const customersBefore = account.customers.length;
    account.customerDelay = 200;

    const both = await Promise.all([
      call(owner, 'POST', `${base}/checkout`),
      call(owner, 'POST', `${base}/checkout`),
    ]);

    expect(both.map((response) => response.status)).toEqual([200, 200]);
    expect(account.customers.length - customersBefore).toBe(1);
  });

  it.each(['active', 'past_due', 'unpaid', 'incomplete', 'trialing', 'paused'])(
    'BIL-07 no checkout while a subscription is %s',
    async (status) => {
      const { id, base } = await organisation();
      await call(owner, 'POST', `${base}/checkout`);
      await storeSubscription(id, `sub_${id}`, status);
      const sessionsBefore = creations('/v1/checkout/sessions').length;

      expect((await call(owner, 'POST', `${base}/checkout`)).status).toBe(409);
      expect(creations('/v1/checkout/sessions')).toHaveLength(sessionsBefore);
      expect((await call(owner, 'GET', base)).body).toMatchObject({
        subscription: { status },
        checkoutAvailable: false,
        portalAvailable: true,
      });
    },
  );

  it.each(['canceled', 'incomplete_expired'])(
    'checkout is offered again once the subscription is %s',
    async (status) => {
      const { id, base } = await organisation();
      const first = (await call(owner, 'POST', `${base}/checkout`)).body as RedirectDto;
      // The first checkout was paid, for the subscription that has since ended.
      const paid = account.sessions.get(first.url.split('/').pop() ?? '');
      Object.assign(paid ?? {}, { status: 'complete', subscription: `sub_${id}` });
      await storeSubscription(id, `sub_${id}`, status);

      expect((await call(owner, 'GET', base)).body).toMatchObject({ checkoutAvailable: true });
      expect((await call(owner, 'POST', `${base}/checkout`)).status).toBe(200);
    },
  );

  it('BIL-07 a checkout paid but not yet confirmed by Stripe refuses another', async () => {
    const { id, base } = await organisation();
    const first = (await call(owner, 'POST', `${base}/checkout`)).body as RedirectDto;
    const paid = account.sessions.get(first.url.split('/').pop() ?? '');
    Object.assign(paid ?? {}, { status: 'complete', subscription: `sub_${id}` });
    const sessionsBefore = creations('/v1/checkout/sessions').length;

    expect((await call(owner, 'POST', `${base}/checkout`)).status).toBe(409);
    expect(creations('/v1/checkout/sessions')).toHaveLength(sessionsBefore);
  });

  it('the billing portal opens for the organisation’s customer, with the app’s configuration', async () => {
    const { id, base } = await organisation();
    expect((await call(owner, 'POST', `${base}/portal`)).status).toBe(409);

    await call(owner, 'POST', `${base}/checkout`);
    const portal = await call(owner, 'POST', `${base}/portal`);

    expect(portal.status).toBe(200);
    expect(account.portalSessions.at(-1)).toMatchObject({
      customer: account.customers.find(
        (customer) => (customer.metadata as Record<string, string>).organisation_id === id,
      )?.id,
      configuration: 'bpc_app',
      return_url: `${WEB_ORIGIN}/orgs/${id}/settings`,
    });
    expect((portal.body as RedirectDto).url).toBe(account.portalSessions.at(-1)?.url);
  });

  it('answers 503 and creates nothing in Stripe before the setup has run', async () => {
    const { base } = await organisation();
    account.catalogue = false;
    const customersBefore = account.customers.length;

    expect((await call(owner, 'POST', `${base}/checkout`)).status).toBe(503);
    expect(account.customers).toHaveLength(customersBefore);
    expect((await call(owner, 'GET', base)).body).toMatchObject({ portalAvailable: false });
  });

  it('locally, with STRIPE_TEST_CLOCKS, puts each new customer on a test clock of its own', async () => {
    const clocksPool = new Pool({ connectionString: inject('databaseUrls').runtime });
    const clocks = await startApi({
      pool: clocksPool,
      secret,
      stripe,
      stripeTestClocks: true,
    });
    try {
      const { id, base } = await organisation();
      const before = account.testClocks.length;

      expect((await call(owner, 'POST', `${base}/checkout`, clocks)).status).toBe(200);
      expect((await call(owner, 'POST', `${base}/checkout`, clocks)).status).toBe(200);

      expect(account.testClocks).toHaveLength(before + 1);
      const clock = account.testClocks.at(-1);
      const customer = account.customers.find(
        (candidate) => (candidate.metadata as Record<string, string>).organisation_id === id,
      );
      expect(customer?.test_clock).toBe(clock?.id);
    } finally {
      await clocks.close();
    }
  });

  it('answers 503 when the server has no Stripe key, and says billing is off', async () => {
    const offPool = new Pool({ connectionString: inject('databaseUrls').runtime });
    const off = await startApi({ pool: offPool, secret });
    try {
      const { base } = await organisation();
      const before = fake.requests.length;

      expect((await call(owner, 'POST', `${base}/checkout`, off)).status).toBe(503);
      expect((await call(owner, 'POST', `${base}/portal`, off)).status).toBe(503);
      expect(((await call(owner, 'GET', base, off)).body as BillingDto).configured).toBe(false);
      expect(fake.requests.length).toBe(before);
    } finally {
      await off.close();
    }
  });
});
