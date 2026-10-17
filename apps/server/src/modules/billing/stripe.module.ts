import { Global, Module } from '@nestjs/common';
import type Stripe from 'stripe';
import { createStripe } from './stripe.js';

/**
 * The Stripe client, or null when the server has no `STRIPE_SECRET_KEY`: billing is then switched off
 * and its endpoints answer 503, while everything else works (runbook §4).
 */
export const STRIPE = Symbol('STRIPE');

export type StripeClient = Stripe | null;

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
  ],
  exports: [STRIPE],
})
export class StripeModule {}
