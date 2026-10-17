import { Injectable } from '@nestjs/common';
import {
  count,
  eq,
  lockBilling,
  organisations,
  projects,
  subscriptions,
} from '@project-budgets/db';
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
   * can't both create a customer or both open a session (BIL-07), and two projects added at once can't
   * both take the plan's last place (BIL-05).
   */
  lock(): Promise<void> {
    return lockBilling(this.tx, this.context.current.organisationId);
  }

  async get(): Promise<SubscriptionRow | undefined> {
    const [row] = await this.tx.select().from(subscriptions);
    return row;
  }

  async countActiveProjects(): Promise<number> {
    const [row] = await this.tx
      .select({ active: count() })
      .from(projects)
      .where(eq(projects.status, 'active'));
    return row?.active ?? 0;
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
