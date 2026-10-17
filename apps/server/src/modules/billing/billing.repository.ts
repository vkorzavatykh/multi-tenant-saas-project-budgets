import { Injectable } from '@nestjs/common';
import { eq, organisations, sql, subscriptions } from '@project-budgets/db';
import { TenantContext } from '../tenancy/tenant-context.js';

export type SubscriptionRow = typeof subscriptions.$inferSelect;

/** The current organisation's billing row. RLS limits every query to it. */
@Injectable()
export class BillingRepository {
  constructor(private readonly context: TenantContext) {}

  private get tx() {
    return this.context.current.transaction;
  }

  /**
   * Takes the organisation's billing lock until the transaction ends, so two checkouts started at once
   * can't both create a customer or both open a session (BIL-07). Imports don't wait for it.
   */
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`billing:${this.context.current.organisationId}`}, 0))`,
    );
  }

  async get(): Promise<SubscriptionRow | undefined> {
    const [row] = await this.tx.select().from(subscriptions);
    return row;
  }

  async organisationName(): Promise<string> {
    const [row] = await this.tx
      .select({ name: organisations.name })
      .from(organisations)
      .where(eq(organisations.id, this.context.current.organisationId));
    if (!row) {
      throw new Error('The current organisation is missing');
    }
    return row.name;
  }

  async create(stripeCustomerId: string): Promise<SubscriptionRow> {
    const [row] = await this.tx
      .insert(subscriptions)
      .values({ organisationId: this.context.current.organisationId, stripeCustomerId })
      .returning();
    if (!row) {
      throw new Error('The billing row was not created');
    }
    return row;
  }

  async setCheckoutSession(checkoutSessionId: string): Promise<void> {
    await this.tx.update(subscriptions).set({ checkoutSessionId });
  }
}
