import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type Database, sql, stripeEvents } from '@project-budgets/db';
import { fromDrizzle, PgBoss } from 'pg-boss';
import type Stripe from 'stripe';
import { DATABASE } from '../database/database.module.js';
import { JobQueues, type StripeEventJob } from '../jobs/jobs.js';
import { STRIPE, STRIPE_WEBHOOK_SECRET, type StripeClient } from './stripe.module.js';

/**
 * The events that can change a subscription. Each is about one customer; the worker fetches that
 * customer's subscription from Stripe, whatever the event says (BIL-02).
 */
export const SUBSCRIPTION_EVENTS: ReadonlySet<string> = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.paid',
  'invoice.payment_failed',
]);

export type Receipt = 'stored' | 'duplicate' | 'ignored';

/**
 * The webhook's work (architecture §7): verify the signature on the raw body (BIL-04), then store the
 * event under its ID and enqueue it in one transaction, unless it was stored before (BIL-03). Nothing
 * else happens here, so Stripe gets its answer quickly.
 */
@Injectable()
export class StripeWebhooks {
  private readonly logger = new Logger('StripeWebhooks');

  constructor(
    @Inject(STRIPE) private readonly stripe: StripeClient,
    @Inject(STRIPE_WEBHOOK_SECRET) private readonly secret: string | null,
    @Inject(DATABASE) private readonly db: Database,
    private readonly boss: PgBoss,
    private readonly queues: JobQueues,
  ) {}

  async receive(rawBody: Buffer | undefined, signature: string | undefined): Promise<Receipt> {
    if (!this.stripe || !this.secret) {
      throw new ServiceUnavailableException('Stripe webhooks are switched off (runbook §4)');
    }
    if (!rawBody || !signature) {
      throw new BadRequestException('A signed Stripe event is required');
    }
    let event: Stripe.Event;
    try {
      // Checks the signature against the bytes as received, and the timestamp against Stripe's
      // default tolerance of five minutes, which also limits replays of a captured request.
      event = this.stripe.webhooks.constructEvent(rawBody, signature, this.secret);
    } catch {
      throw new BadRequestException('Invalid Stripe signature');
    }
    const customerId = customerOf(event);
    if (event.livemode || !SUBSCRIPTION_EVENTS.has(event.type) || !customerId) {
      return 'ignored';
    }
    const receipt = await this.db.transaction(async (tx): Promise<Receipt> => {
      const [stored] = await tx
        .insert(stripeEvents)
        .values({ id: event.id, type: event.type })
        .onConflictDoNothing()
        .returning({ id: stripeEvents.id });
      if (!stored) {
        return 'duplicate';
      }
      await this.boss.send(
        this.queues.stripeEvent,
        { eventId: event.id, customerId } satisfies StripeEventJob,
        { db: fromDrizzle(tx, sql) },
      );
      return 'stored';
    });
    if (receipt === 'duplicate') {
      this.logger.log(`Stripe event ${event.id} was received before; acknowledged and ignored`);
    }
    return receipt;
  }
}

/** The customer an event is about: every subscription event's object names one. */
function customerOf(event: Stripe.Event): string | undefined {
  const { customer } = event.data.object as { customer?: string | { id: string } | null };
  return typeof customer === 'string' ? customer : customer?.id;
}
