import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { people, projects } from './catalog.js';
import { rates } from './rates.js';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

/**
 * Hours a person worked on a project on a date (docs/domain.md §3), as imported. Each entry stores the
 * rate it was valued with and its valued amount (ADR-012); both are null for an unvalued entry, which
 * counts in hours but never as money (CALC-02).
 */
export const timeEntries = app.table(
  'time_entries',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    projectId: uuid('project_id').notNull(),
    personId: uuid('person_id').notNull(),
    workDate: date('work_date', { mode: 'string' }).notNull(),
    hours: numeric({ precision: 5, scale: 2 }).notNull(),
    description: text().notNull().default(''),
    source: text().notNull(),
    externalId: text('external_id').notNull(),
    revision: integer().notNull().default(1),
    rateId: uuid('rate_id'),
    // hours (2 decimals) × rate (2 decimals) is exact with 4 decimals (CALC-01).
    valuedAmount: numeric('valued_amount', { precision: 18, scale: 4 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'time_entries_project_fk',
      columns: [table.organisationId, table.projectId],
      foreignColumns: [projects.organisationId, projects.id],
    }),
    foreignKey({
      name: 'time_entries_person_fk',
      columns: [table.organisationId, table.personId],
      foreignColumns: [people.organisationId, people.id],
    }),
    foreignKey({
      name: 'time_entries_rate_fk',
      columns: [table.organisationId, table.rateId],
      foreignColumns: [rates.organisationId, rates.id],
    }),
    // IMP-01: an entry is identified by (organisation, source, external ID).
    unique('time_entries_import_key_unique').on(
      table.organisationId,
      table.source,
      table.externalId,
    ),
    // Consumption and burn-rate queries (architecture §6).
    index('time_entries_project_work_date_idx').on(
      table.organisationId,
      table.projectId,
      table.workDate,
    ),
    index('time_entries_person_idx').on(table.organisationId, table.personId),
    check('time_entries_hours_check', sql`${table.hours} > 0 and ${table.hours} <= 24`),
    // CALC-02: valued means both a rate and an amount; unvalued means neither, never a zero amount.
    check(
      'time_entries_valuation_check',
      sql`(${table.rateId} is null) = (${table.valuedAmount} is null)`,
    ),
    tenantPolicy('time_entries', table.organisationId),
  ],
);

/** A project's stored sums (ADR-012), rewritten with its entries in one transaction (CALC-05). */
export const projectTotals = app.table(
  'project_totals',
  {
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    projectId: uuid('project_id').notNull(),
    consumedAmount: numeric('consumed_amount', { precision: 18, scale: 4 }).notNull(),
    consumedHours: numeric('consumed_hours', { precision: 12, scale: 2 }).notNull(),
    unvaluedHours: numeric('unvalued_hours', { precision: 12, scale: 2 }).notNull(),
    calculatedAt: timestamp('calculated_at', { withTimezone: true }).notNull(),
    // Set when a rate change asks for a recalculation, cleared by the next one: the project shows as
    // recalculating in between, with its previous valuation (RATE-03, P6-05).
    staleSince: timestamp('stale_since', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.organisationId, table.projectId] }),
    foreignKey({
      name: 'project_totals_project_fk',
      columns: [table.organisationId, table.projectId],
      foreignColumns: [projects.organisationId, projects.id],
    }),
    tenantPolicy('project_totals', table.organisationId),
  ],
);
