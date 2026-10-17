import { sql } from 'drizzle-orm';
import { check, index, integer, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

export const importStatus = app.enum('import_status', ['queued', 'running', 'done', 'failed']);

/**
 * An uploaded CSV file and what its import did (domain §6, ADR-013). The file itself is in file storage
 * under `org/{organisationId}/imports/{id}.csv` (ADR-014); the uploaded name is kept for display only.
 * Imports are history, so there is no DELETE grant.
 */
export const imports = app.table(
  'imports',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    // Chosen at upload; with each row's external ID it identifies the entry (IMP-01).
    source: text().notNull(),
    fileName: text('file_name').notNull(),
    fileSize: integer('file_size').notNull(),
    rowCount: integer('row_count').notNull(),
    status: importStatus().notNull().default('queued'),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id),
    // Filled in when the import is done: created + updated + unchanged + rejected = row count.
    rowsCreated: integer('rows_created'),
    rowsUpdated: integer('rows_updated'),
    rowsUnchanged: integer('rows_unchanged'),
    rowsRejected: integer('rows_rejected'),
    // Why a failed import failed, for the uploader; never a stack trace.
    error: text(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    unique('imports_organisation_id_id_unique').on(table.organisationId, table.id),
    index('imports_organisation_created_idx').on(table.organisationId, table.createdAt),
    check('imports_source_check', sql`${table.source} ~ '^[a-z0-9][a-z0-9-]{0,39}$'`),
    check('imports_file_size_check', sql`${table.fileSize} between 1 and 10485760`),
    check('imports_row_count_check', sql`${table.rowCount} between 0 and 100000`),
    tenantPolicy('imports', table.organisationId),
  ],
);
