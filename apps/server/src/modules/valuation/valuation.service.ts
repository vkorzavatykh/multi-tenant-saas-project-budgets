import { Injectable } from '@nestjs/common';
import {
  detachRate,
  lockOrganisation,
  projectsAffectedByRate,
  recalculateProject,
} from '@project-budgets/db';
import { TenantContext } from '../tenancy/tenant-context.js';

/**
 * Stored valuation (ADR-012) in the request's transaction. Synchronous for now: a rate change
 * recalculates the affected projects before the request commits (RATE-03); M2 moves it to the worker.
 */
@Injectable()
export class ValuationService {
  constructor(private readonly context: TenantContext) {}

  /** Call before a change that revalues entries: one valuation per organisation at a time. */
  async lock(): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    await lockOrganisation(transaction, organisationId);
  }

  /** Revalues the projects' entries and rewrites their totals (CALC-05: all in this transaction). */
  async recalculate(projectIds: Iterable<string>): Promise<void> {
    const { transaction, organisationId } = this.context.current;
    for (const projectId of [...new Set(projectIds)].sort()) {
      await recalculateProject(transaction, organisationId, projectId);
    }
  }

  affectedByRate(personId: string, projectId: string | null): Promise<string[]> {
    return projectsAffectedByRate(this.context.current.transaction, personId, projectId);
  }

  /** Unvalues the entries that use a rate, so it can be deleted and they revalued. */
  detachRate(rateId: string): Promise<void> {
    return detachRate(this.context.current.transaction, rateId);
  }
}
