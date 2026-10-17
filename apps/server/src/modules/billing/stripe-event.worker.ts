import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import {
  and,
  auditLog,
  type Database,
  eq,
  isNull,
  lockBilling,
  organisationForStripeCustomer,
  setTenantContext,
  sql,
  stripeEvents,
  subscriptions,
  type Transaction,
} from '@project-budgets/db';
import { fromDrizzle, type JobWithMetadata, PgBoss } from 'pg-boss';
import type Stripe from 'stripe';
import { DATABASE } from '../database/database.module.js';
import { JobQueues, type StripeEventJob } from '../jobs/jobs.js';
import { currentSubscription, hasChanged, stateOf } from './billing.js';
import { STRIPE, type StripeClient } from './stripe.module.js';

/**
 * Works `billing.stripe-event` jobs (architecture §7). The organisation comes from the customer through
 * the one SECURITY DEFINER lookup (ADR-007). Then, in one transaction under its tenant context and its
 * billing lock: the event is claimed, so it is processed at most once (BIL-03); the customer's
 * subscription is fetched from Stripe, never taken from the event, and stored with an audit entry if it
 * changed (BIL-02, AUD-01); and the job is completed. Fetching under the lock means a state fetched
 * earlier can't overwrite one fetched later, whatever order the events arrive in.
 */
@Injectable()
export class StripeEventWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger('StripeEventWorker');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly boss: PgBoss,
    private readonly queues: JobQueues,
    @Inject(STRIPE) private readonly stripe: StripeClient,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const stripe = this.stripe;
    if (!stripe) {
      this.logger.warn('No STRIPE_SECRET_KEY: Stripe events wait in their queue');
      return;
    }
    await this.boss.work(
      this.queues.stripeEvent,
      { includeMetadata: true, batchSize: 1, pollingIntervalSeconds: 1 },
      async ([job]: JobWithMetadata<StripeEventJob>[]) => {
        if (job) {
          await this.handle(stripe, job);
        }
      },
    );
  }

  async handle(stripe: Stripe, job: JobWithMetadata<StripeEventJob>): Promise<void> {
    const { eventId, customerId } = job.data;
    const outcome = await this.db.transaction(async (tx) => {
      const organisationId = await organisationForStripeCustomer(tx, customerId);
      if (organisationId) {
        await setTenantContext(tx, { organisationId });
        await lockBilling(tx, organisationId);
      }
      const [claimed] = await tx
        .update(stripeEvents)
        .set({ processedAt: sql`now()` })
        .where(and(eq(stripeEvents.id, eventId), isNull(stripeEvents.processedAt)))
        .returning({ id: stripeEvents.id });
      const result = !claimed
        ? 'processed before; skipped'
        : !organisationId
          ? 'no organisation has this customer; nothing to do'
          : await this.apply(tx, stripe, organisationId, customerId);
      await this.boss.complete(
        this.queues.stripeEvent,
        { id: job.id, retryCount: job.retryCount },
        { outcome: result },
        { db: fromDrizzle(tx, sql) },
      );
      return result;
    });
    this.logger.log(`Stripe event ${eventId}: ${outcome}`);
  }

  /** Stores the customer's subscription as Stripe has it now. */
  private async apply(
    tx: Transaction,
    stripe: Stripe,
    organisationId: string,
    customerId: string,
  ): Promise<string> {
    const { data } = await stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 100,
    });
    const subscription = currentSubscription(data);
    if (!subscription) {
      return 'the customer has no subscription yet';
    }
    // The cross-check (docs/security.md §6): checkout put the organisation's ID in the metadata.
    const named = subscription.metadata.organisation_id;
    if (named !== undefined && named !== organisationId) {
      this.logger.error(
        `Subscription ${subscription.id} names organisation ${named}, but its customer belongs to ${organisationId}: not applied`,
      );
      return 'the subscription names another organisation; not applied';
    }
    const state = stateOf(subscription);
    const [stored] = await tx.select().from(subscriptions);
    if (!stored) {
      throw new Error(`The billing row of ${organisationId} is missing`);
    }
    await tx
      .update(subscriptions)
      .set({ ...state, syncedAt: new Date() })
      .where(eq(subscriptions.organisationId, organisationId));
    if (!hasChanged(stored, state)) {
      return `unchanged (${state.status})`;
    }
    const iso = (date: Date | null) => date?.toISOString() ?? null;
    await tx.insert(auditLog).values({
      organisationId,
      actorUserId: null,
      action: 'subscription.changed',
      entity: 'subscription',
      entityId: state.stripeSubscriptionId,
      data: {
        status: state.status,
        previousStatus: stored.status,
        currentPeriodEnd: iso(state.currentPeriodEnd),
        previousPeriodEnd: iso(stored.currentPeriodEnd),
        cancelAt: iso(state.cancelAt),
        previousCancelAt: iso(stored.cancelAt),
      },
    });
    return `stored (${state.status})`;
  }
}
