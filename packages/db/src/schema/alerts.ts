import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { projects } from './catalog.js';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

/**
 * A project's consumption crossing a threshold of its budget (ALR-01 … ALR-04). Raised and resolved
 * by the evaluation that follows every recalculation; a resolved alert stays as history, and crossing
 * the threshold again raises a new one (ALR-02). Acknowledging doesn't resolve (ALR-04).
 */
export const alerts = app.table(
  'alerts',
  {
    id: uuid().primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    projectId: uuid('project_id').notNull(),
    // Percent of the budget: 75, 90 or 100.
    threshold: smallint().notNull(),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: uuid('acknowledged_by').references(() => users.id),
  },
  (table) => [
    foreignKey({
      name: 'alerts_project_fk',
      columns: [table.organisationId, table.projectId],
      foreignColumns: [projects.organisationId, projects.id],
    }),
    // At most one open alert per project and threshold (ALR-01).
    uniqueIndex('alerts_open_unique')
      .on(table.organisationId, table.projectId, table.threshold)
      .where(sql`${table.resolvedAt} is null`),
    index('alerts_organisation_raised_idx').on(table.organisationId, table.raisedAt),
    check('alerts_threshold_check', sql`${table.threshold} in (75, 90, 100)`),
    check(
      'alerts_acknowledged_check',
      sql`(${table.acknowledgedAt} is null) = (${table.acknowledgedBy} is null)`,
    ),
    tenantPolicy('alerts', table.organisationId),
  ],
);
