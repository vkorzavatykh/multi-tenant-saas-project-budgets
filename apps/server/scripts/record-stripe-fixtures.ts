// Records one subscription's life in Stripe test mode as fixtures for the billing worker's tests (P7-04,
// BIL-02): subscribe, renew, fail a payment, cancel, on a test clock. For each step it keeps every event
// Stripe created about the customer, and the customer's subscriptions as Stripe returns them after the
// step. The fixtures are committed and the repository becomes public, so each Stripe ID is replaced by a
// placeholder and personal or account fields are dropped; the script refuses to write a file that still
// contains the account's ID. Deleting the test clock at the end deletes its customer and subscription.
//
// Needs the catalogue (`pnpm stripe:setup`). Run from the repository root (runbook §4):
//
//   node --env-file=.env apps/server/scripts/record-stripe-fixtures.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import Stripe from 'stripe';

/** As in src/modules/billing/stripe-catalog.ts, which this script can't import (it isn't built). */
const PRICE_LOOKUP_KEY = 'project_budgets_pro_monthly';
/** The organisation the recorded objects name; the tests put their own in its place. */
const ORGANISATION_ID = '00000000-0000-4000-8000-00000000f001';
const OUTPUT = new URL(
  '../src/modules/billing/fixtures/subscription-lifecycle.json',
  import.meta.url,
);

/**
 * Fields that would name a person or the Stripe account, link to its hosted pages, or carry a token
 * built from an ID (a payment intent's client secret) or from the card network.
 */
const DROPPED = new Set([
  'account_country',
  'account_name',
  'account_tax_ids',
  'address',
  'authorization_code',
  'billing_details',
  'client_secret',
  'customer_address',
  'customer_email',
  'customer_name',
  'customer_phone',
  'customer_shipping',
  'email',
  'fingerprint',
  'hosted_invoice_url',
  'invoice_pdf',
  'name',
  'network_transaction_id',
  'phone',
  'receipt_email',
  'receipt_url',
  'shipping',
  'statement_descriptor',
]);

/** A Stripe ID: a lowercase prefix such as `sub_` or `cs_test_`, then a token with a digit or capital. */
const STRIPE_ID = /\b((?:[a-z]+_)+)(?=[A-Za-z0-9]*[A-Z0-9])([A-Za-z0-9]{14,})\b/g;

interface Step {
  name: string;
  events: Stripe.Event[];
  subscriptions: Stripe.Subscription[];
}

const key = process.env.STRIPE_SECRET_KEY ?? '';
if (!/^(sk|rk)_test_/.test(key)) {
  throw new Error('STRIPE_SECRET_KEY must be a test-mode key (sk_test_… or rk_test_…)');
}
const stripe = new Stripe(key);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function advance(clockId: string, frozenTime: number): Promise<void> {
  await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: frozenTime });
  for (let attempt = 0; attempt < 90; attempt++) {
    const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
    if (clock.status === 'ready') {
      return;
    }
    if (clock.status === 'internal_failure') {
      throw new Error('The test clock failed to advance');
    }
    await sleep(2_000);
  }
  throw new Error('The test clock took too long to advance');
}

/** Events about the customer not taken yet, once the expected types are in and nothing else arrives. */
async function newEvents(
  customerId: string,
  since: number,
  seen: Set<string>,
  expected: string[],
): Promise<Stripe.Event[]> {
  let found: Stripe.Event[] = [];
  for (let attempt = 0; attempt < 60; attempt++) {
    const events: Stripe.Event[] = [];
    for await (const event of stripe.events.list({ created: { gte: since }, limit: 100 })) {
      const object = event.data.object as { id?: string; customer?: unknown };
      if ((object.customer === customerId || object.id === customerId) && !seen.has(event.id)) {
        events.push(event);
      }
    }
    const complete = expected.every((type) => events.some((event) => event.type === type));
    if (complete && events.length === found.length) {
      break;
    }
    found = events;
    await sleep(3_000);
  }
  if (!expected.every((type) => found.some((event) => event.type === type))) {
    throw new Error(`Stripe sent no ${expected.join(' or ')} event`);
  }
  // Oldest first, as Stripe sends them; the list comes newest first.
  found.reverse().sort((a, b) => a.created - b.created);
  for (const event of found) {
    seen.add(event.id);
  }
  return found;
}

/** The steps with placeholders for IDs and without the dropped fields; a step's own name stays. */
function sanitise(steps: Step[]): unknown[] {
  const replacements = new Map<string, string>();
  const counts = new Map<string, number>();
  const placeholder = (match: string, prefix: string) => {
    let replacement = replacements.get(match);
    if (!replacement) {
      const count = (counts.get(prefix) ?? 0) + 1;
      counts.set(prefix, count);
      replacement = `${prefix}fixture${String(count)}`;
      replacements.set(match, replacement);
    }
    return replacement;
  };
  const clean = (recorded: unknown): unknown =>
    JSON.parse(
      JSON.stringify(recorded, (field, value: unknown) => {
        if (DROPPED.has(field)) {
          return null;
        }
        if (field === 'request') {
          return { id: null, idempotency_key: null };
        }
        return typeof value === 'string' ? value.replace(STRIPE_ID, placeholder) : value;
      }),
    );
  return steps.map(({ name, events, subscriptions }) => ({
    name,
    events: clean(events),
    subscriptions: clean(subscriptions),
  }));
}

/**
 * Whether the text still holds any part of the account's ID, or a key. Stripe builds object IDs from
 * the account's, so any eight characters in a row of it count, not only the whole ID.
 */
function revealsAccount(text: string, accountId: string): boolean {
  const token = accountId.replace(/^acct_/, '');
  for (let start = 0; start + 8 <= token.length; start++) {
    if (text.includes(token.slice(start, start + 8))) {
      return true;
    }
  }
  return /\b(sk|rk|pk)_(test|live)_/.test(text);
}

const account = await stripe.accounts.retrieveCurrent();
const price = (await stripe.prices.list({ lookup_keys: [PRICE_LOOKUP_KEY], active: true })).data[0];
if (!price) {
  throw new Error('The Pro price is missing: run pnpm stripe:setup first');
}
const since = Math.floor(Date.now() / 1000) - 5;
const clock = await stripe.testHelpers.testClocks.create({
  frozen_time: Math.floor(Date.now() / 1000),
  name: 'project-budgets fixtures',
});
const steps: Step[] = [];
try {
  const customer = await stripe.customers.create({
    test_clock: clock.id,
    name: 'Fixture organisation',
    metadata: { organisation_id: ORGANISATION_ID },
  });
  const seen = new Set<string>();
  const step = async (name: string, act: () => Promise<unknown>, expected: string[]) => {
    await act();
    const events = await newEvents(customer.id, since, seen, expected);
    const { data: subscriptions } = await stripe.subscriptions.list({
      customer: customer.id,
      status: 'all',
      limit: 100,
    });
    steps.push({ name, events, subscriptions });
    console.log(
      `${name}: ${String(events.length)} events, ${subscriptions.map((s) => s.status).join(', ')}`,
    );
  };
  const useCard = async (token: string) => {
    const card = await stripe.paymentMethods.attach(token, { customer: customer.id });
    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: card.id },
    });
  };
  const periodEnd = async (subscriptionId: string) => {
    const { items } = await stripe.subscriptions.retrieve(subscriptionId);
    return Math.max(...items.data.map((item) => item.current_period_end));
  };

  await useCard('pm_card_visa');
  let subscriptionId = '';
  await step(
    'subscribed',
    async () => {
      subscriptionId = (
        await stripe.subscriptions.create({
          customer: customer.id,
          items: [{ price: price.id }],
          metadata: { organisation_id: ORGANISATION_ID },
        })
      ).id;
    },
    ['customer.subscription.created', 'invoice.paid'],
  );
  // Two hours past the period's end: the renewal invoice is finalised an hour after it's created.
  await step(
    'renewed',
    async () => advance(clock.id, (await periodEnd(subscriptionId)) + 2 * 3600),
    ['invoice.paid'],
  );
  await useCard('pm_card_chargeCustomerFail');
  await step(
    'payment_failed',
    async () => advance(clock.id, (await periodEnd(subscriptionId)) + 2 * 3600),
    ['invoice.payment_failed', 'customer.subscription.updated'],
  );
  await step('canceled', () => stripe.subscriptions.cancel(subscriptionId), [
    'customer.subscription.deleted',
  ]);
} finally {
  await stripe.testHelpers.testClocks.del(clock.id);
}

const fixtures = `${JSON.stringify(
  { recordedWith: Stripe.API_VERSION, organisationId: ORGANISATION_ID, steps: sanitise(steps) },
  null,
  2,
)}\n`;
if (revealsAccount(fixtures, account.id)) {
  throw new Error(
    'The sanitised fixtures still contain part of the account ID or a key: not written',
  );
}
mkdirSync(new URL('.', OUTPUT), { recursive: true });
writeFileSync(OUTPUT, fixtures);
console.log(`Written ${OUTPUT.pathname}`);
