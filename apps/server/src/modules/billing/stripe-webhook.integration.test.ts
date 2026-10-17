// The Stripe webhook (P7-03): a signed event is stored under its ID and enqueued once, however often it
// arrives (BIL-03); a request without a valid signature is refused and leaves nothing behind (BIL-04).
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { signedRoutes } from '../../testing/tenant-routes.js';
import { testQueues } from '../../testing/worker.js';
import { createStripe } from './stripe.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
const queues = testQueues();
// Signing needs no network: the client only computes the header.
const stripe = createStripe('sk_test_fake');
const secret = `whsec_${randomBytes(24).toString('hex')}`;
let api: TestApi;

/** An event as Stripe sends it: pretty-printed, so only the bytes as received match the signature. */
function event(type = 'customer.subscription.updated', changes: Record<string, unknown> = {}) {
  const id = `evt_${randomUUID().replaceAll('-', '')}`;
  const customer = `cus_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
  const body = {
    id,
    object: 'event',
    api_version: '2026-09-30.endive',
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    type,
    data: { object: { id: 'sub_1', object: 'subscription', customer, status: 'active' } },
    ...changes,
  };
  return { id, customer, payload: JSON.stringify(body, null, 2) };
}

const sign = (payload: string, options: { secret?: string; timestamp?: number } = {}) =>
  stripe.webhooks.generateTestHeaderString({
    payload,
    secret: options.secret ?? secret,
    ...options,
  });

/** A delivery as Stripe makes it: no session, no Origin header. */
function deliver(payload: string, signature?: string, to = api) {
  return fetch(`${to.baseUrl}/api/billing/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'user-agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks)',
      ...(signature === undefined ? {} : { 'stripe-signature': signature }),
    },
    body: payload,
  });
}

async function storedEvents(id: string) {
  const { rows } = await pool.query<{ type: string; processed_at: Date | null }>(
    'SELECT type, processed_at FROM app.stripe_events WHERE id = $1',
    [id],
  );
  return rows;
}

async function jobsFor(id: string) {
  const { rows } = await pool.query<{ data: unknown }>(
    `SELECT data FROM pgboss.job WHERE name = $1 AND data->>'eventId' = $2`,
    [queues.stripeEvent, id],
  );
  return rows.map((row) => row.data);
}

beforeAll(async () => {
  api = await startApi({ pool, stripe, webhookSecret: secret, queues });
});

afterAll(async () => {
  await api.close();
});

describe('the Stripe webhook', () => {
  it('BIL-03 stores a signed event and enqueues it; a second delivery is acknowledged and ignored', async () => {
    const { id, customer, payload } = event();

    const first = await deliver(payload, sign(payload));
    const second = await deliver(payload, sign(payload));

    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await first.json()).toEqual({ received: true });
    expect(await storedEvents(id)).toEqual([
      { type: 'customer.subscription.updated', processed_at: null },
    ]);
    expect(await jobsFor(id)).toEqual([{ eventId: id, customerId: customer }]);
  });

  it('BIL-03 the same event delivered several times at once is enqueued once', async () => {
    const { id, payload } = event('invoice.payment_failed');

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => deliver(payload, sign(payload))),
    );

    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await storedEvents(id)).toHaveLength(1);
    expect(await jobsFor(id)).toHaveLength(1);
  });

  it.each([
    ['without a signature', (payload: string) => ({ payload, signature: undefined })],
    [
      'signed with another secret',
      (payload: string) => ({
        payload,
        signature: sign(payload, { secret: `whsec_${randomBytes(24).toString('hex')}` }),
      }),
    ],
    [
      'changed after signing',
      (payload: string) => ({
        payload: payload.replace('"status": "active"', '"status": "canceled"'),
        signature: sign(payload),
      }),
    ],
    [
      'parsed and re-serialised',
      (payload: string) => ({
        payload: JSON.stringify(JSON.parse(payload)),
        signature: sign(payload),
      }),
    ],
    [
      'signed ten minutes ago, past the tolerance',
      (payload: string) => ({
        payload,
        signature: sign(payload, { timestamp: Math.floor(Date.now() / 1000) - 600 }),
      }),
    ],
    ['with a malformed signature', (payload: string) => ({ payload, signature: 't=1,v1=abc' })],
  ])('BIL-04 refuses an event %s, and stores and enqueues nothing', async (_, tamper) => {
    const original = event();
    const { payload, signature } = tamper(original.payload);

    const response = await deliver(payload, signature);

    expect(response.status).toBe(400);
    expect(await storedEvents(original.id)).toEqual([]);
    expect(await jobsFor(original.id)).toEqual([]);
  });

  it.each([
    ['an event type that can’t change a subscription', event('product.created')],
    ['a live-mode event', event('customer.subscription.updated', { livemode: true })],
  ])('acknowledges %s without storing it', async (_, { id, payload }) => {
    const response = await deliver(payload, sign(payload));

    expect(response.status).toBe(200);
    expect(await storedEvents(id)).toEqual([]);
    expect(await jobsFor(id)).toEqual([]);
  });

  it('is the only route that skips the origin check, since it checks a signature instead', () => {
    expect(signedRoutes(api.app)).toEqual(['POST /api/billing/webhook']);
  });

  it('answers 503 when the server has no webhook secret', async () => {
    const offPool = new Pool({ connectionString: inject('databaseUrls').runtime });
    const off = await startApi({ pool: offPool, stripe });
    try {
      const { id, payload } = event();

      expect((await deliver(payload, sign(payload), off)).status).toBe(503);
      expect(await storedEvents(id)).toEqual([]);
    } finally {
      await off.close();
    }
  });
});
