import type { Readable } from 'node:stream';
import {
  type EntryRow,
  eq,
  imports,
  insertRowErrors,
  people,
  projects,
  recalculateProject,
  type Transaction,
  upsertEntries,
} from '@project-budgets/db';
import { parse } from 'csv-parse';
import { CSV_HEADER, CSV_OPTIONS, ImportFileError, isHeader, MAX_ROWS } from './csv-file.js';
import { checkRow, type ImportReferences, type RowError } from './import-rows.js';

// Rows per statement: well inside PostgreSQL's limits, few round trips for 100,000 rows.
const CHUNK = 2_000;

export type ImportOutcome =
  | { status: 'done'; created: number; updated: number; unchanged: number; rejected: number }
  | { status: 'skipped'; reason: 'not found' | 'already finished' };

/**
 * One import, in the caller's transaction under the organisation's lock (architecture §5): the rows are
 * checked (IMP-04, IMP-07), written by key (IMP-01 … IMP-03), the rejected ones recorded, and every
 * affected project recalculated (IMP-09, CALC-05), so all of it becomes visible at once or not at all
 * (IMP-05). An import of another organisation isn't found (TEN-05); one that already finished is left
 * alone, so a job delivered twice changes nothing.
 */
export async function runImport(
  tx: Transaction,
  organisationId: string,
  importId: string,
  openFile: () => Promise<Readable>,
): Promise<ImportOutcome> {
  const [record] = await tx
    .select({ source: imports.source, status: imports.status })
    .from(imports)
    .where(eq(imports.id, importId))
    .for('update');
  if (!record) {
    return { status: 'skipped', reason: 'not found' };
  }
  if (record.status === 'done' || record.status === 'failed') {
    return { status: 'skipped', reason: 'already finished' };
  }

  const references = await loadReferences(tx);
  const valid: EntryRow[] = [];
  const rejected: RowError[] = [];
  const seen = new Set<string>();
  let index = 0;
  for await (const fields of (await openFile()).pipe(parse(CSV_OPTIONS)) as AsyncIterable<
    string[]
  >) {
    if (index === 0) {
      if (!isHeader(fields)) {
        throw new ImportFileError(`The first row must be the header: ${CSV_HEADER.join(',')}`);
      }
    } else {
      if (index > MAX_ROWS) {
        throw new ImportFileError('A file has at most 100,000 rows');
      }
      const result = checkRow(fields, index + 1, references, seen);
      if ('row' in result) {
        valid.push(result.row);
      } else {
        rejected.push(result.error);
      }
    }
    index += 1;
  }

  let created = 0;
  let updated = 0;
  const affected = new Set<string>();
  for (let start = 0; start < valid.length; start += CHUNK) {
    const result = await upsertEntries(
      tx,
      organisationId,
      record.source,
      valid.slice(start, start + CHUNK),
    );
    created += result.created;
    updated += result.updated;
    result.affectedProjectIds.forEach((projectId) => affected.add(projectId));
  }
  for (let start = 0; start < rejected.length; start += CHUNK) {
    await insertRowErrors(tx, organisationId, importId, rejected.slice(start, start + CHUNK));
  }
  // In a fixed order, like every recalculation, so two never wait on each other's rows.
  for (const projectId of [...affected].sort()) {
    await recalculateProject(tx, organisationId, projectId);
  }

  const unchanged = valid.length - created - updated;
  await tx
    .update(imports)
    .set({
      status: 'done',
      rowsCreated: created,
      rowsUpdated: updated,
      rowsUnchanged: unchanged,
      rowsRejected: rejected.length,
      error: null,
      finishedAt: new Date(),
    })
    .where(eq(imports.id, importId));
  return { status: 'done', created, updated, unchanged, rejected: rejected.length };
}

/** The organisation's projects by code and people by email; RLS limits both to the tenant. */
async function loadReferences(tx: Transaction): Promise<ImportReferences> {
  const projectRows = await tx
    .select({ id: projects.id, code: projects.code, status: projects.status })
    .from(projects);
  const personRows = await tx.select({ id: people.id, email: people.email }).from(people);
  return {
    projects: new Map(
      projectRows.map((project) => [
        project.code,
        { id: project.id, archived: project.status === 'archived' },
      ]),
    ),
    people: new Map(personRows.map((person) => [person.email, person.id])),
  };
}
