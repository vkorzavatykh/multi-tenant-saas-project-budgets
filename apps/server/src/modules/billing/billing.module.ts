import { Module } from '@nestjs/common';
import { AuthSettingsModule } from '../auth/auth-settings.js';
import { BillingController } from './billing.controller.js';
import { BillingRepository } from './billing.repository.js';
import { BillingService } from './billing.service.js';

/** The Pro subscription: checkout and the billing portal, both Stripe-hosted (architecture §7). */
@Module({
  imports: [AuthSettingsModule],
  controllers: [BillingController],
  providers: [BillingRepository, BillingService],
})
export class BillingModule {}
