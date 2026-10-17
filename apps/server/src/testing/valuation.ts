import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  eq,
  isNotNull,
  lockOrganisation,
  projectTotals,
  purgeDeletedRates,
  recalculateProject,
  setTenantContext,
  timeEntries,
  type Transaction,
} from '@project-budgets/db';
import type { Pool } from 'pg';
import type { ProjectTotals } from '../modules/valuation/valuation.js';

/** Runs the work as app_runtime in one transaction with the organisation as the tenant context. */
export function inOrganisation<T>(
  pool: Pool,
  organisationId: string,
  work: (tx: Transaction) => Promise<T>,
  config?: { isolationLevel?: 'read committed' | 'repeatable read'; accessMode?: 'read only' },
): Promise<T> {
  return createDatabase(pool).transaction(async (tx) => {
    await setTenantContext(tx, { organisationId });
    return work(tx);
  }, config);
}

export interface NewEntry {
  projectId: string;
  personId: string;
  workDate: string;
  hours: string;
}

/**
 * Time entries as the import (P6-02) will add them, unvalued until their project is recalculated. The
 * IDs are returned in the order given.
 */
export async function insertEntries(
  pool: Pool,
  organisationId: string,
  entries: readonly NewEntry[],
): Promise<string[]> {
  const rows = entries.map((entry) => ({
    id: randomUUID(),
    organisationId,
    source: 'test',
    externalId: randomUUID(),
    ...entry,
  }));
  if (rows.length > 0) {
    await inOrganisation(pool, organisationId, (tx) => tx.insert(timeEntries).values(rows));
  }
  return rows.map((row) => row.id);
}

export interface StoredEntry extends NewEntry {
  id: string;
  rateId: string | null;
  valuedAmount: string | null;
}

export interface StoredValuation {
  /** Ordered by ID. */
  entries: StoredEntry[];
  totals: ProjectTotals | undefined;
}

/** A project's entries and totals from one snapshot, as a reader sees them. */
export function storedValuation(
  pool: Pool,
  organisationId: string,
  projectId: string,
): Promise<StoredValuation> {
  return inOrganisation(
    pool,
    organisationId,
    async (tx) => {
      const entries = await tx
        .select({
          id: timeEntries.id,
          projectId: timeEntries.projectId,
          personId: timeEntries.personId,
          workDate: timeEntries.workDate,
          hours: timeEntries.hours,
          rateId: timeEntries.rateId,
          valuedAmount: timeEntries.valuedAmount,
        })
        .from(timeEntries)
        .where(eq(timeEntries.projectId, projectId));
      const [totals] = await tx
        .select({
          consumedAmount: projectTotals.consumedAmount,
          consumedHours: projectTotals.consumedHours,
          unvaluedHours: projectTotals.unvaluedHours,
        })
        .from(projectTotals)
        .where(eq(projectTotals.projectId, projectId));
      return { entries: entries.sort((a, b) => a.id.localeCompare(b.id)), totals };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/**
 * Does now what the `project.recalculate` job would do (P6-05), for tests that run no worker: revalues
 * every project marked as recalculating and removes the deleted rates nothing refers to.
 */
export async function recalculateMarkedProjects(pool: Pool, organisationId: string): Promise<void> {
  await inOrganisation(pool, organisationId, async (tx) => {
    await lockOrganisation(tx, organisationId);
    const marked = await tx
      .select({ projectId: projectTotals.projectId })
      .from(projectTotals)
      .where(isNotNull(projectTotals.staleSince));
    for (const { projectId } of marked) {
      await recalculateProject(tx, organisationId, projectId);
    }
    await purgeDeletedRates(tx);
  });
}
