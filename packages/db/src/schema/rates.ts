import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  numeric,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { people, projects } from './catalog.js';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

/**
 * Hourly rates (docs/domain.md §2, §5). A rate applies to a person from its effective date until the
 * next rate in the same scope: the person's default rate (no project), or the person on one project,
 * which overrides the default there (RATE-01, RATE-02).
 *
 * Deleting a rate marks it deleted: from then on nothing lists or resolves it, but entries keep the
 * valuation it gave them until their projects' recalculation job revalues them in one transaction
 * (CALC-05) and removes the rate (RATE-03, P6-05).
 */
export const rates = app.table(
  'rates',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    personId: uuid('person_id').notNull(),
    // Null: the person's default rate.
    projectId: uuid('project_id'),
    rate: numeric({ precision: 10, scale: 2 }).notNull(),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'rates_person_fk',
      columns: [table.organisationId, table.personId],
      foreignColumns: [people.organisationId, people.id],
    }),
    foreignKey({
      name: 'rates_project_fk',
      columns: [table.organisationId, table.projectId],
      foreignColumns: [projects.organisationId, projects.id],
    }),
    unique('rates_organisation_id_id_unique').on(table.organisationId, table.id),
    // RATE-01: one rate per scope and start date among the rates not deleted. A default rate's scope has
    // no project; the zero UUID stands for it, so two default rates on one date collide too.
    uniqueIndex('rates_scope_effective_from_unique')
      .on(
        table.organisationId,
        table.personId,
        sql`coalesce(${table.projectId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        table.effectiveFrom,
      )
      .where(sql`${table.deletedAt} is null`),
    index('rates_organisation_id_project_id_idx').on(table.organisationId, table.projectId),
    // RATE-04: positive; numeric(10,2) holds at most 2 decimals.
    check('rates_rate_check', sql`${table.rate} > 0`),
    tenantPolicy('rates', table.organisationId),
  ],
);
