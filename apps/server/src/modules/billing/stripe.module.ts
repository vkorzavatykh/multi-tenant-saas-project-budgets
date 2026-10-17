import { Global, Module } from '@nestjs/common';
import type Stripe from 'stripe';
import { createStripe } from './stripe.js';

/**
 * The Stripe client, or null when the server has no `STRIPE_SECRET_KEY`: billing is then switched off
 * and its endpoints answer 503, while everything else works (runbook §4).
 */
export const STRIPE = Symbol('STRIPE');

export type StripeClient = Stripe | null;

/**
 * The webhook signing secret (`whsec_…`): printed by `stripe listen` locally, the endpoint's secret on
 * AWS. Null switches the webhook off (503).
 */
export const STRIPE_WEBHOOK_SECRET = Symbol('STRIPE_WEBHOOK_SECRET');

@Global()
@Module({
  providers: [
    {
      provide: STRIPE,
      useFactory: (): StripeClient => {
        const key = process.env.STRIPE_SECRET_KEY;
        return key ? createStripe(key) : null;
      },
    },
    {
      provide: STRIPE_WEBHOOK_SECRET,
      useFactory: (): string | null => {
        const secret = process.env.STRIPE_WEBHOOK_SECRET;
        return secret === undefined || secret === '' ? null : secret;
      },
    },
  ],
  exports: [STRIPE, STRIPE_WEBHOOK_SECRET],
})
export class StripeModule {}
