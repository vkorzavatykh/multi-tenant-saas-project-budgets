import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Transaction } from './database.js';

/** A row that passed validation, with its project and person resolved. */
export interface EntryRow {
  externalId: string;
  workDate: string;
  personId: string;
  projectId: string;
  hours: string;
  description: string;
}

export interface UpsertResult {
  created: number;
  updated: number;
  /** Every project whose entries changed, including the one a moved entry left (IMP-09). */
  affectedProjectIds: Set<string>;
}

/**
 * Writes rows by their key (organisation, source, external ID; IMP-01) in the caller's transaction. A
 * new key is a new entry. A known key with different content updates the entry, increments its revision
 * and clears its valuation for the recalculation; with identical content nothing changes, not even the
 * revision (IMP-02). Nothing is ever deleted (IMP-03). Rows must have distinct external IDs.
 */
export async function upsertEntries(
  tx: Transaction,
  organisationId: string,
  source: string,
  rows: readonly EntryRow[],
): Promise<UpsertResult> {
  if (rows.length === 0) {
    return { created: 0, updated: 0, affectedProjectIds: new Set() };
  }
  const column = <T>(pick: (row: EntryRow) => T) => sql.param(rows.map(pick));
  // `previous` reads the entries as they were before this statement (all of a statement's CTEs share
  // one snapshot), so a moved entry's old project is known. `xmax = 0` marks a row that was inserted.
  const { rows: changed } = await tx.execute<{
    project_id: string;
    previous_project_id: string | null;
    created: boolean;
  }>(sql`
    with incoming as (
      select * from unnest(
        ${column(() => randomUUID())}::uuid[],
        ${column((row) => row.externalId)}::text[],
        ${column((row) => row.projectId)}::uuid[],
        ${column((row) => row.personId)}::uuid[],
        ${column((row) => row.workDate)}::date[],
        ${column((row) => row.hours)}::numeric[],
        ${column((row) => row.description)}::text[]
      ) as t(id, external_id, project_id, person_id, work_date, hours, description)
    ),
    previous as (
      select e.external_id, e.project_id from app.time_entries e
      join incoming i on i.external_id = e.external_id
      where e.source = ${source}
    ),
    upserted as (
      insert into app.time_entries as e
        (id, organisation_id, source, external_id, project_id, person_id, work_date, hours, description)
      select id, ${organisationId}, ${source}, external_id, project_id, person_id, work_date, hours,
             description
      from incoming
      on conflict (organisation_id, source, external_id) do update
        set project_id = excluded.project_id,
            person_id = excluded.person_id,
            work_date = excluded.work_date,
            hours = excluded.hours,
            description = excluded.description,
            revision = e.revision + 1,
            rate_id = null,
            valued_amount = null,
            updated_at = now()
        where (e.project_id, e.person_id, e.work_date, e.hours, e.description)
          is distinct from
          (excluded.project_id, excluded.person_id, excluded.work_date, excluded.hours, excluded.description)
      returning e.external_id, e.project_id, (e.xmax = 0) as created
    )
    select u.project_id, p.project_id as previous_project_id, u.created
    from upserted u left join previous p on p.external_id = u.external_id`);

  const affectedProjectIds = new Set<string>();
  let created = 0;
  for (const row of changed) {
    if (row.created) {
      created += 1;
    }
    affectedProjectIds.add(row.project_id);
    if (row.previous_project_id) {
      affectedProjectIds.add(row.previous_project_id);
    }
  }
  return { created, updated: changed.length - created, affectedProjectIds };
}

export interface RowErrorRecord {
  rowNumber: number;
  code: string;
  message: string;
  externalId: string;
}

/** Records an import's rejected rows (IMP-04) in the caller's transaction. */
export async function insertRowErrors(
  tx: Transaction,
  organisationId: string,
  importId: string,
  errors: readonly RowErrorRecord[],
): Promise<void> {
  if (errors.length === 0) {
    return;
  }
  const column = <T>(pick: (error: RowErrorRecord) => T) => sql.param(errors.map(pick));
  await tx.execute(sql`
    insert into app.import_row_errors (organisation_id, import_id, row_number, code, message, external_id)
    select ${organisationId}, ${importId}, row_number, code::app.import_row_error_code, message, external_id
    from unnest(
      ${column((error) => error.rowNumber)}::int[],
      ${column((error) => error.code)}::text[],
      ${column((error) => error.message)}::text[],
      ${column((error) => error.externalId)}::text[]
    ) as t(row_number, code, message, external_id)`);
}
