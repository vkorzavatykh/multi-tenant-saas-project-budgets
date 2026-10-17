// The billing worker (P7-04): the recorded events of one subscription's life (subscribe, renew, failed
// payment, cancel; fixtures/subscription-lifecycle.json, made by scripts/record-stripe-fixtures.ts) go
// through the webhook in order, out of order and twice. The worker stores what Stripe says now (a fake
// here, serving the recorded state), so the stored state follows Stripe and never moves backwards
// (BIL-02), and each event is applied at most once (BIL-03).
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { asc, auditLog, eq, subscriptions } from '@project-budgets/db';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import type Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApi, type TestApi } from '../../testing/api.js';
import { createOrganisation } from '../../testing/organisations.js';
import { FakeStripe, list } from '../../testing/stripe.js';
import { type SignedInUser, signedInUser } from '../../testing/users.js';
import { inOrganisation } from '../../testing/valuation.js';
import { startWorker, testQueues } from '../../testing/worker.js';
import { LocalFileStorage } from '../storage/file-storage.js';
import { SUBSCRIPTION_EVENTS } from './stripe-webhooks.js';

interface Step {
  name: string;
  events: Stripe.Event[];
  subscriptions: Stripe.Subscription[];
}

const RECORDED = readFileSync(
  new URL('./fixtures/subscription-lifecycle.json', import.meta.url),
  'utf8',
);
const RECORDED_ORGANISATION = (JSON.parse(RECORDED) as { organisationId: string }).organisationId;

const { runtime } = inject('databaseUrls');
const pool = new Pool({ connectionString: runtime });
const queues = testQueues();
const webhookSecret = `whsec_${randomBytes(24).toString('hex')}`;
const fake = new FakeStripe();
/** What the fake Stripe answers for each customer's subscriptions. */
const stripeHas = new Map<string, Stripe.Subscription[]>();
let stripe: Stripe;
let api: TestApi;
let worker: INestApplication;
let owner: SignedInUser;

fake.on('GET', /^\/v1\/subscriptions$/, ({ params }) =>
  list(stripeHas.get(String(params.customer)) ?? []),
);

/** The recorded life, for one test's organisation: its own customer, subscription and event IDs. */
function lifecycle(organisationId: string) {
  const suffix = randomUUID().slice(0, 8);
  const customerId = `cus_fixture1_${suffix}`;
  const text = RECORDED.replaceAll(RECORDED_ORGANISATION, organisationId)
    .replaceAll('"cus_fixture1"', `"${customerId}"`)
    .replace(/"(evt|sub)_fixture(\d+)"/g, `"$1_fixture$2_${suffix}"`);
  const steps = (JSON.parse(text) as { steps: Step[] }).steps;
  const step = (name: string) => {
    const found = steps.find((candidate) => candidate.name === name);
    if (!found) {
      throw new Error(`No step ${name} in the fixtures`);
    }
    return found;
  };
  return { customerId, steps, step };
}

/**
 * An organisation whose owner has started checkout, so its billing row names the recorded customer;
 * or, with `knowsCustomer: false`, another customer.
 */
async function organisation({ knowsCustomer = true } = {}) {
  const id = await createOrganisation(pool, [{ userId: owner.id, role: 'owner' }]);
  const life = lifecycle(id);
  await inOrganisation(pool, id, (tx) =>
    tx.insert(subscriptions).values({
      organisationId: id,
      stripeCustomerId: knowsCustomer ? life.customerId : `cus_other_${randomUUID()}`,
    }),
  );
  return { id, ...life };
}

const relevant = (events: Stripe.Event[]) =>
  events.filter((event) => SUBSCRIPTION_EVENTS.has(event.type)).map((event) => event.id);

/** Delivers events as Stripe does, signed, and waits until the worker has processed the ones it keeps. */
async function deliver(events: Stripe.Event[]): Promise<void> {
  for (const event of events) {
    const payload = JSON.stringify(event, null, 2);
    const response = await fetch(`${api.baseUrl}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'stripe-signature': stripe.webhooks.generateTestHeaderString({
          payload,
          secret: webhookSecret,
        }),
      },
      body: payload,
    });
    expect(response.status).toBe(200);
  }
  await processed(relevant(events));
}

async function processed(eventIds: string[]): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const { rows } = await pool.query<{ count: string }>(
      'SELECT count(*) FROM app.stripe_events WHERE id = ANY($1) AND processed_at IS NOT NULL',
      [eventIds],
    );
    if (Number(rows[0]?.count) === new Set(eventIds).size) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The worker didn’t process the events in time');
}

async function stored(organisationId: string) {
  const [row] = await inOrganisation(pool, organisationId, (tx) => tx.select().from(subscriptions));
  return row;
}

/** What the worker records about a change (the entry's data). */
interface AuditedChange extends Record<string, unknown> {
  status: string;
  previousStatus: string | null;
  currentPeriodEnd: string | null;
  previousPeriodEnd: string | null;
  cancelAt: string | null;
  previousCancelAt: string | null;
}

/** The subscription's audited changes, oldest first. */
async function changes(organisationId: string) {
  const rows = await inOrganisation(pool, organisationId, (tx) =>
    tx
      .select({ actor: auditLog.actorUserId, data: auditLog.data })
      .from(auditLog)
      .where(eq(auditLog.action, 'subscription.changed'))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id)),
  );
  return rows.map((row) => ({ actor: row.actor, ...(row.data as AuditedChange) }));
}

/** The recorded subscription after a step, as the app should store it. */
function expected(step: Step) {
  const [subscription] = step.subscriptions;
  if (!subscription) {
    throw new Error(`No subscription after ${step.name}`);
  }
  const periodEnd = subscription.items.data[0]?.current_period_end ?? 0;
  return {
    stripeSubscriptionId: subscription.id,
    status: subscription.status,
    currentPeriodEnd: new Date(periodEnd * 1000),
  };
}

const subscriptionRequests = (customerId: string) =>
  fake.requests.filter(
    (request) => request.path === '/v1/subscriptions' && request.params.customer === customerId,
  ).length;

beforeAll(async () => {
  stripe = await fake.start();
  api = await startApi({ pool, stripe, webhookSecret, queues });
  owner = await signedInUser(api, pool, 'Olga');
  const storage = new LocalFileStorage(await mkdtemp(join(tmpdir(), 'billing-')));
  worker = await startWorker({ databaseUrl: runtime, storage, queues, stripe });
});

afterAll(async () => {
  await worker.close();
  await api.close();
  await fake.close();
});

describe('Stripe events', () => {
  it('BIL-02 in order: after each step the stored subscription is Stripe’s, and each change is audited', async () => {
    const org = await organisation();

    for (const step of org.steps) {
      stripeHas.set(org.customerId, step.subscriptions);
      await deliver(step.events);
      expect(await stored(org.id)).toMatchObject(expected(step));
    }

    const audited = await changes(org.id);
    expect(audited.map(({ previousStatus, status }) => [previousStatus, status])).toEqual([
      [null, 'active'],
      // The renewal: same status, a new period.
      ['active', 'active'],
      ['active', 'past_due'],
      ['past_due', 'canceled'],
    ]);
    expect(audited[1]?.currentPeriodEnd).not.toBe(audited[1]?.previousPeriodEnd);
    // Stripe made these changes, not a user.
    expect(audited.every(({ actor }) => actor === null)).toBe(true);

    // A late event, never delivered before, about the subscription's start: Stripe says canceled now,
    // and canceled it stays.
    const created = org
      .step('subscribed')
      .events.find((event) => event.type === 'customer.subscription.created');
    await deliver([{ ...created, id: `evt_late_${randomUUID()}` } as Stripe.Event]);
    expect(await stored(org.id)).toMatchObject({ status: 'canceled' });
    expect(await changes(org.id)).toHaveLength(4);
  });

  it('BIL-02 out of order: the whole life delivered backwards ends as Stripe has it now', async () => {
    const org = await organisation();
    const last = org.step('canceled');
    stripeHas.set(org.customerId, last.subscriptions);

    await deliver(org.steps.flatMap((step) => step.events).reverse());

    expect(await stored(org.id)).toMatchObject(expected(last));
    expect((await changes(org.id)).map(({ status }) => status)).toEqual(['canceled']);
  });

  it('BIL-03 a replayed event is acknowledged and not applied again', async () => {
    const org = await organisation();
    const step = org.step('subscribed');
    stripeHas.set(org.customerId, step.subscriptions);
    await deliver(step.events);
    const fetches = subscriptionRequests(org.customerId);

    // Stripe resends the same events: the webhook acknowledges them and enqueues nothing.
    await deliver(step.events);
    const { rows } = await pool.query<{ count: string }>(
      `SELECT count(*) FROM pgboss.job WHERE name = $1 AND data->>'eventId' = ANY($2)`,
      [queues.stripeEvent, relevant(step.events)],
    );
    expect(Number(rows[0]?.count)).toBe(relevant(step.events).length);

    // A second job for an event already processed is completed without asking Stripe.
    const [eventId = ''] = relevant(step.events);
    const jobId = await worker
      .get(PgBoss)
      .send(queues.stripeEvent, { eventId, customerId: org.customerId });
    for (let attempt = 0; attempt < 300; attempt++) {
      const { rows: jobs } = await pool.query<{ state: string; output: unknown }>(
        'SELECT state, output FROM pgboss.job WHERE id = $1',
        [jobId],
      );
      if (jobs[0]?.state === 'completed') {
        expect(jobs[0].output).toEqual({ outcome: 'processed before; skipped' });
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(subscriptionRequests(org.customerId)).toBe(fetches);
    expect(await changes(org.id)).toHaveLength(1);
  });

  it('BIL-02 the state is fetched under the billing lock, so a later fetch always wins', async () => {
    const org = await organisation();
    stripeHas.set(org.customerId, org.step('subscribed').subscriptions);
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `billing:${org.id}`,
      ]);
      const { rows } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const created = org
        .step('subscribed')
        .events.filter((event) => event.type === 'customer.subscription.created');
      const delivery = deliver(created);

      // The worker waits for the lock, and hasn't asked Stripe yet.
      for (let attempt = 0; attempt < 300; attempt++) {
        const { rows: waiting } = await pool.query<{ count: string }>(
          'SELECT count(*) FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
          [rows[0]?.pid],
        );
        if (Number(waiting[0]?.count) > 0) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(subscriptionRequests(org.customerId)).toBe(0);
      // Meanwhile Stripe moves on: the payment fails.
      stripeHas.set(org.customerId, org.step('payment_failed').subscriptions);
      await blocker.query('ROLLBACK');
      await delivery;
    } finally {
      blocker.release();
    }

    expect(await stored(org.id)).toMatchObject({ status: 'past_due' });
  });

  it('an event about a customer no organisation has is processed and changes nothing', async () => {
    const org = await organisation({ knowsCustomer: false });
    const step = org.step('subscribed');
    stripeHas.set(org.customerId, step.subscriptions);

    await deliver(step.events);

    expect(subscriptionRequests(org.customerId)).toBe(0);
    expect(await stored(org.id)).toMatchObject({ stripeSubscriptionId: null, status: null });
  });

  it('a subscription naming another organisation is not applied', async () => {
    const org = await organisation();
    const step = org.step('subscribed');
    stripeHas.set(
      org.customerId,
      step.subscriptions.map((subscription) => ({
        ...subscription,
        metadata: { organisation_id: randomUUID() },
      })),
    );

    await deliver(step.events);

    expect(await stored(org.id)).toMatchObject({ stripeSubscriptionId: null, status: null });
    expect(await changes(org.id)).toEqual([]);
  });
});
