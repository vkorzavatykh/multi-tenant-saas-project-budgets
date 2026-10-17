import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type Stripe from 'stripe';
import { AUTH_SETTINGS, type AuthSettings } from '../auth/auth-settings.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { hasLiveSubscription } from './billing.js';
import type { BillingDto, RedirectDto } from './billing.dto.js';
import { BillingRepository, type SubscriptionRow } from './billing.repository.js';
import { Entitlements } from './entitlements.js';
import { findPortalConfiguration, findPrice } from './stripe-catalog.js';
import { STRIPE, STRIPE_TEST_CLOCKS, type StripeClient } from './stripe.module.js';

const NOT_SET_UP = 'Billing isn’t set up in Stripe yet: run pnpm stripe:setup (runbook §4)';

/**
 * Checkout and the billing portal, both hosted by Stripe (architecture §7). The Stripe calls run inside
 * the request's transaction, under the organisation's billing lock.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly context: TenantContext,
    private readonly billing: BillingRepository,
    private readonly entitlements: Entitlements,
    @Inject(STRIPE) private readonly stripe: StripeClient,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
    @Inject(STRIPE_TEST_CLOCKS) private readonly testClocks: boolean,
  ) {}

  async get(): Promise<BillingDto> {
    const row = await this.billing.get();
    return {
      ...(await this.entitlements.usage()),
      configured: this.stripe !== null,
      subscription:
        row?.stripeSubscriptionId && row.status
          ? {
              status: row.status,
              currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
              cancelAt: row.cancelAt?.toISOString() ?? null,
            }
          : null,
      checkoutAvailable: !row || !hasLiveSubscription(row),
      portalAvailable: row !== undefined,
    };
  }

  /** A Checkout Session for the Pro plan. The organisation's Stripe customer is created the first time. */
  async checkout(): Promise<RedirectDto> {
    const stripe = this.configured();
    await this.billing.lock();
    const row = await this.billing.get();
    if (row && hasLiveSubscription(row)) {
      throw new ConflictException(
        'The organisation already has a subscription: manage it in the billing portal',
      );
    }
    if (row?.checkoutSessionId) {
      await this.closePreviousCheckout(stripe, row, row.checkoutSessionId);
    }
    const price = await findPrice(stripe);
    if (!price) {
      throw new ServiceUnavailableException(NOT_SET_UP);
    }
    const organisationId = this.context.current.organisationId;
    const customerId = row?.stripeCustomerId ?? (await this.createCustomer(stripe)).id;
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: price.id, quantity: 1 }],
      client_reference_id: organisationId,
      metadata: { organisation_id: organisationId },
      subscription_data: { metadata: { organisation_id: organisationId } },
      success_url: this.appUrl('settings?checkout=done'),
      cancel_url: this.appUrl('settings'),
    });
    await this.billing.setCheckoutSession(session.id);
    if (!session.url) {
      throw new Error(`Checkout Session ${session.id} has no URL`);
    }
    return { url: session.url };
  }

  /** A billing portal session for the organisation's Stripe customer. */
  async portal(): Promise<RedirectDto> {
    const stripe = this.configured();
    const row = await this.billing.get();
    if (!row) {
      throw new ConflictException('There is no billing account yet: start a subscription first');
    }
    const configuration = await findPortalConfiguration(stripe);
    if (!configuration) {
      throw new ServiceUnavailableException(NOT_SET_UP);
    }
    const session = await stripe.billingPortal.sessions.create({
      customer: row.stripeCustomerId,
      configuration: configuration.id,
      return_url: this.appUrl('settings'),
    });
    return { url: session.url };
  }

  private configured(): Stripe {
    if (!this.stripe) {
      throw new ServiceUnavailableException(
        'Billing is switched off: the server has no Stripe key (runbook §4)',
      );
    }
    return this.stripe;
  }

  /**
   * Only one checkout can be paid (BIL-07): a previous one still open is expired. One paid for a
   * subscription Stripe hasn't confirmed here yet refuses the new checkout instead.
   */
  private async closePreviousCheckout(
    stripe: Stripe,
    row: SubscriptionRow,
    checkoutSessionId: string,
  ): Promise<void> {
    const previous = await stripe.checkout.sessions.retrieve(checkoutSessionId);
    const subscriptionId =
      typeof previous.subscription === 'string' ? previous.subscription : previous.subscription?.id;
    if (previous.status === 'complete' && subscriptionId !== row.stripeSubscriptionId) {
      throw new ConflictException(
        'A checkout has just been paid: the subscription shows here once Stripe confirms it',
      );
    }
    if (previous.status === 'open') {
      await stripe.checkout.sessions.expire(checkoutSessionId);
    }
  }

  /**
   * The organisation's Stripe customer and its row here. Its ID maps Stripe's webhooks to the
   * organisation; the organisation ID in its metadata is the cross-check (docs/security.md §6). If the
   * request fails later, the row rolls back and the customer stays unused in Stripe.
   */
  private async createCustomer(stripe: Stripe): Promise<Stripe.Customer> {
    const organisationId = this.context.current.organisationId;
    const name = await this.billing.organisationName();
    // Locally, for the lifecycle check: a test clock of the customer's own (STRIPE_TEST_CLOCKS).
    const clock = this.testClocks
      ? await stripe.testHelpers.testClocks.create({
          frozen_time: Math.floor(Date.now() / 1000),
          name: `Project Budgets: ${name}`.slice(0, 300),
        })
      : undefined;
    const customer = await stripe.customers.create({
      name,
      metadata: { organisation_id: organisationId },
      ...(clock ? { test_clock: clock.id } : {}),
    });
    await this.billing.create(customer.id);
    return customer;
  }

  private appUrl(path: string): string {
    return new URL(`/orgs/${this.context.current.organisationId}/${path}`, this.settings.baseURL)
      .href;
  }
}
