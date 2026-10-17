import { Module } from '@nestjs/common';
import { AuthSettingsModule } from '../auth/auth-settings.js';
import { BillingController } from './billing.controller.js';
import { BillingRepository } from './billing.repository.js';
import { BillingService } from './billing.service.js';
import { Entitlements } from './entitlements.js';
import { StripeEventWorker } from './stripe-event.worker.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';
import { StripeWebhooks } from './stripe-webhooks.js';

/**
 * The Pro subscription: checkout and the billing portal, both Stripe-hosted, and the webhook that
 * receives Stripe's events (architecture §7).
 */
@Module({
  imports: [AuthSettingsModule],
  controllers: [BillingController, StripeWebhookController],
  providers: [BillingRepository, BillingService, Entitlements, StripeWebhooks],
  // The catalogue checks the plan's project limit (BIL-05).
  exports: [Entitlements],
})
export class BillingModule {}

/** The worker's part: applying Stripe's events to the organisations' subscriptions (BIL-02). */
@Module({ providers: [StripeEventWorker] })
export class BillingWorkerModule {}
