import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  numeric,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

// The agency's catalogue (docs/domain.md §3): clients, their projects with budgets, and the people whose
// time is tracked. Tenant tables: forced RLS and grants are in the migration, and every foreign key
// between them includes organisation_id, so a row can't point at another tenant's row (TEN-02).

export const projectStatus = app.enum('project_status', ['active', 'archived']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const clients = app.table(
  'clients',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    name: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('clients_organisation_id_id_unique').on(table.organisationId, table.id),
    tenantPolicy('clients', table.organisationId),
  ],
);

export const projects = app.table(
  'projects',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    clientId: uuid('client_id').notNull(),
    // Uppercase letters, digits, '-' and '_'; the CSV import refers to projects by it (domain §6).
    code: text().notNull(),
    name: text().notNull(),
    budgetAmount: numeric('budget_amount', { precision: 14, scale: 2 }).notNull(),
    status: projectStatus().notNull().default('active'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: 'projects_client_fk',
      columns: [table.organisationId, table.clientId],
      foreignColumns: [clients.organisationId, clients.id],
    }),
    unique('projects_organisation_id_id_unique').on(table.organisationId, table.id),
    unique('projects_organisation_id_code_unique').on(table.organisationId, table.code),
    index('projects_organisation_id_client_id_idx').on(table.organisationId, table.clientId),
    // CALC-03: a budget is greater than zero.
    check('projects_budget_amount_check', sql`${table.budgetAmount} > 0`),
    check('projects_code_check', sql`${table.code} ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'`),
    tenantPolicy('projects', table.organisationId),
  ],
);

export const people = app.table(
  'people',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    // Stored lowercased: unique per organisation, case-insensitively (domain §3).
    email: text().notNull(),
    name: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('people_organisation_id_id_unique').on(table.organisationId, table.id),
    unique('people_organisation_id_email_unique').on(table.organisationId, table.email),
    check('people_email_check', sql`${table.email} = lower(${table.email})`),
    tenantPolicy('people', table.organisationId),
  ],
);
