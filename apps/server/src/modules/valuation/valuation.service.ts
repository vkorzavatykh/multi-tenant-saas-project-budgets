import { Injectable } from '@nestjs/common';
import {
  evaluateAlerts,
  lockOrganisation,
  markProjectsStale,
  projectsAffectedByRate,
  recalculateProject,
  sql,
} from '@project-budgets/db';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { JobQueues, type ProjectRecalculateJob } from '../jobs/jobs.js';
import { TenantContext } from '../tenancy/tenant-context.js';

/**
 * Stored valuation (ADR-012) from the request's side. A rate change asks for a recalculation of the
 * projects it affects: they show as recalculating, and the `project.recalculate` job revalues them in
 * the worker (RATE-03). Until then they keep their previous valuation, whole (CALC-05).
 */
@Injectable()
export class ValuationService {
  constructor(
    private readonly context: TenantContext,
    private readonly boss: PgBoss,
    private readonly queues: JobQueues,
  ) {}

  /** Call before a change that revalues entries: one valuation per organisation at a time. */
  async lock(): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    await lockOrganisation(transaction, organisationId);
  }

  /** Revalues the projects now, in this transaction: for a new project, which has no entries yet. */
  async recalculate(projectIds: Iterable<string>): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    for (const projectId of [...new Set(projectIds)].sort()) {
      await recalculateProject(transaction, organisationId, projectId);
    }
  }

  /**
   * Marks the projects as recalculating and enqueues their job, both in the request's transaction: if
   * the change rolls back, so do they (ADR-004).
   */
  async requestRecalculation(projectIds: Iterable<string>): Promise<void> {
    const ids = [...new Set(projectIds)].sort();
    if (ids.length === 0) {
      return;
    }
    const { transaction, organisationId } = this.context.current;
    await markProjectsStale(transaction, ids);
    const job: ProjectRecalculateJob = { organisationId, projectIds: ids };
    await this.boss.send(this.queues.projectRecalculate, job, {
      db: fromDrizzle(transaction, sql),
    });
  }

  /** ALR-01, ALR-02 after a budget change: the consumed % moved without a recalculation. */
  async evaluateAlerts(projectId: string): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    await evaluateAlerts(transaction, organisationId, projectId);
  }

  affectedByRate(personId: string, projectId: string | null): Promise<string[]> {
    return projectsAffectedByRate(this.context.current.transaction, personId, projectId);
  }
}
