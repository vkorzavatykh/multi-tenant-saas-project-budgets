import { Module } from '@nestjs/common';
import { AuthSettingsModule } from '../auth/auth-settings.js';
import { BillingController } from './billing.controller.js';
import { BillingRepository } from './billing.repository.js';
import { BillingService } from './billing.service.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';
import { StripeWebhooks } from './stripe-webhooks.js';

/**
 * The Pro subscription: checkout and the billing portal, both Stripe-hosted, and the webhook that
 * receives Stripe's events (architecture §7).
 */
@Module({
  imports: [AuthSettingsModule],
  controllers: [BillingController, StripeWebhookController],
  providers: [BillingRepository, BillingService, StripeWebhooks],
})
export class BillingModule {}
