import { sql } from 'drizzle-orm';
import { evaluateAlerts } from './alerts.js';
import type { Transaction } from './database.js';

/**
 * Takes the organisation's advisory lock until the transaction ends. Every change that revalues
 * entries takes it first, so valuations of one organisation run one at a time and none works from rates
 * another has just changed but not yet committed (architecture §5, IMP-06; the spike, §3).
 */
export async function lockOrganisation(tx: Transaction, organisationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`organisation:${organisationId}`}, 0))`,
  );
}

/**
 * Revalues a project's entries and rewrites its totals in the caller's transaction, so a reader sees
 * either the old valuation or the new one, never a mix (ADR-012, CALC-05). An entry's rate follows
 * RATE-02, as `resolveRate()` does: the person's project rate on the entry's date, else their default
 * rate on that date, else none, in which case the entry stays unvalued (CALC-02). The amount is
 * hours × rate in exact numeric arithmetic (CALC-01). The project's alerts are evaluated against the new
 * totals in the same transaction (ALR-01, ALR-02). RLS limits everything to the current tenant.
 */
export async function recalculateProject(
  tx: Transaction,
  organisationId: string,
  projectId: string,
): Promise<void> {
  await tx.execute(sql`
    with resolved as (
      select e.id,
             coalesce(project_rate.id, default_rate.id) as rate_id,
             coalesce(project_rate.rate, default_rate.rate) as rate
      from app.time_entries e
      left join lateral (
        select r.id, r.rate from app.rates r
        where r.person_id = e.person_id and r.project_id = e.project_id
          and r.effective_from <= e.work_date and r.deleted_at is null
        order by r.effective_from desc limit 1
      ) project_rate on true
      left join lateral (
        select r.id, r.rate from app.rates r
        where r.person_id = e.person_id and r.project_id is null
          and r.effective_from <= e.work_date and r.deleted_at is null
        order by r.effective_from desc limit 1
      ) default_rate on true
      where e.project_id = ${projectId}
    )
    update app.time_entries e
    set rate_id = resolved.rate_id,
        valued_amount = e.hours * resolved.rate,
        updated_at = now()
    from resolved
    where e.id = resolved.id
      and (e.rate_id is distinct from resolved.rate_id
           or e.valued_amount is distinct from e.hours * resolved.rate)`);

  await tx.execute(sql`
    insert into app.project_totals
      (organisation_id, project_id, consumed_amount, consumed_hours, unvalued_hours, calculated_at,
       stale_since)
    select ${organisationId}, ${projectId},
           coalesce(sum(e.valued_amount), 0),
           coalesce(sum(e.hours), 0),
           coalesce(sum(e.hours) filter (where e.rate_id is null), 0),
           now(),
           null
    from app.time_entries e
    where e.project_id = ${projectId}
    on conflict (organisation_id, project_id) do update
      set consumed_amount = excluded.consumed_amount,
          consumed_hours = excluded.consumed_hours,
          unvalued_hours = excluded.unvalued_hours,
          calculated_at = excluded.calculated_at,
          stale_since = null`);

  // ALR-01, ALR-02: after every recalculation.
  await evaluateAlerts(tx, organisationId, projectId);
}

/**
 * The projects a rate change can revalue (RATE-03): the rate's project, or, for a default rate, every
 * project the person has entries on.
 */
export async function projectsAffectedByRate(
  tx: Transaction,
  personId: string,
  projectId: string | null,
): Promise<string[]> {
  if (projectId !== null) {
    return [projectId];
  }
  const { rows } = await tx.execute<{ project_id: string }>(
    sql`select distinct project_id from app.time_entries where person_id = ${personId}`,
  );
  return rows.map((row) => row.project_id);
}

/**
 * Marks projects as waiting for a recalculation, in the transaction of the change that needs it; the
 * mark stays until a recalculation of the project (RATE-03). The earliest request is kept.
 */
export async function markProjectsStale(
  tx: Transaction,
  projectIds: readonly string[],
): Promise<void> {
  if (projectIds.length === 0) {
    return;
  }
  await tx.execute(
    sql`update app.project_totals set stale_since = coalesce(stale_since, now())
        where project_id = any(${sql.param([...projectIds])}::uuid[])`,
  );
}

/** Removes the deleted rates no entry refers to any more: their recalculation has run. */
export async function purgeDeletedRates(tx: Transaction): Promise<void> {
  await tx.execute(
    sql`delete from app.rates r where r.deleted_at is not null
        and not exists (select 1 from app.time_entries e where e.rate_id = r.id)`,
  );
}
