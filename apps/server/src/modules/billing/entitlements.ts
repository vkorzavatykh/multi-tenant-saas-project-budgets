import { ConflictException, Injectable } from '@nestjs/common';
import { effectivePlan, type Plan, PROJECT_LIMITS } from './billing.js';
import { BillingRepository } from './billing.repository.js';

export interface PlanUsage {
  plan: Plan;
  activeProjects: number;
  /** Null: no limit. */
  projectLimit: number | null;
}

/** What the organisation's plan allows (domain §8), checked where it matters (BIL-05, BIL-06). */
@Injectable()
export class Entitlements {
  constructor(private readonly billing: BillingRepository) {}

  /** The effective plan (BIL-01) and how many of its active projects are in use. */
  async usage(): Promise<PlanUsage> {
    const plan = effectivePlan((await this.billing.get())?.status ?? null);
    return {
      plan,
      activeProjects: await this.billing.countActiveProjects(),
      projectLimit: PROJECT_LIMITS[plan],
    };
  }

  /**
   * Refuses another active project once the plan's limit is reached (BIL-05). The billing lock, held to
   * the end of the request's transaction, makes concurrent creations and reactivations, and a plan change
   * from Stripe, take turns, so no count goes stale before the project is written. After a downgrade,
   * projects over the limit stay as they are (BIL-06): only adding one is refused, until enough are
   * archived or the organisation upgrades.
   */
  async requireProjectPlace(): Promise<void> {
    await this.billing.lock();
    const { plan, activeProjects, projectLimit } = await this.usage();
    if (projectLimit !== null && activeProjects >= projectLimit) {
      throw new ConflictException(
        `The ${plan} plan allows ${String(projectLimit)} active projects, and the organisation has ${String(activeProjects)}. Archive a project or upgrade to Pro first.`,
      );
    }
  }
}
