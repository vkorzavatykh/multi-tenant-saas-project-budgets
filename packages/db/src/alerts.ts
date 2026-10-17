import { sql } from 'drizzle-orm';
import type { Transaction } from './database.js';

/** The thresholds an alert is raised at, in percent of the budget (docs/domain.md §5). */
export const ALERT_THRESHOLDS = [75, 90, 100] as const;

/**
 * Brings a project's alerts in line with its stored totals, in the caller's transaction: a threshold the
 * consumption has reached gets an open alert if it has none (ALR-01); an open alert whose threshold is no
 * longer reached is resolved (ALR-02). Only valued amounts count (ALR-03): the totals hold nothing else.
 * Runs after every recalculation and after a budget change.
 */
export async function evaluateAlerts(
  tx: Transaction,
  organisationId: string,
  projectId: string,
): Promise<void> {
  // consumed × 100 ≥ budget × threshold: exact numeric arithmetic, no rounding (CALC-01).
  const crossed = sql`
    select t.threshold from app.project_totals pt
    join app.projects p on p.id = pt.project_id
    cross join unnest(${sql.param([...ALERT_THRESHOLDS])}::smallint[]) as t(threshold)
    where pt.project_id = ${projectId}
      and pt.consumed_amount * 100 >= p.budget_amount * t.threshold`;
  await tx.execute(sql`
    update app.alerts set resolved_at = now()
    where project_id = ${projectId} and resolved_at is null
      and threshold not in (${crossed})`);
  await tx.execute(sql`
    insert into app.alerts (organisation_id, project_id, threshold)
    select ${organisationId}, ${projectId}, c.threshold from (${crossed}) c
    where not exists (
      select 1 from app.alerts a
      where a.project_id = ${projectId} and a.threshold = c.threshold and a.resolved_at is null)`);
}
