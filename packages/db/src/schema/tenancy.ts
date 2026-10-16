import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  pgPolicy,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { app, appRuntime } from './schemas.js';
import { currentOrganisationId, currentUserId } from './tenant-context.js';

export const membershipRole = app.enum('membership_role', ['owner', 'admin', 'member']);

/**
 * The tenant itself. Before a tenant is chosen, a user sees the organisations they belong to; once one
 * is chosen, only that one. Writes are allowed only for the current tenant: creating one sets its new ID
 * as the context first. There is no DELETE grant.
 */
export const organisations = app.table(
  'organisations',
  {
    id: uuid().primaryKey(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    currency: char({ length: 3 }).notNull(),
    timeZone: text('time_zone').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('organisations_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    pgPolicy('organisations_tenant', {
      for: 'all',
      to: appRuntime,
      using: sql`${table.id} = ${currentOrganisationId}`,
      withCheck: sql`${table.id} = ${currentOrganisationId}`,
    }),
    pgPolicy('organisations_member', {
      for: 'select',
      to: appRuntime,
      using: sql`${currentOrganisationId} is null and exists (
        select 1 from app.memberships m
        where m.organisation_id = ${table.id} and m.user_id = ${currentUserId}
      )`,
    }),
  ],
);

/**
 * A user's access to one organisation (docs/security.md §4). Before a tenant is chosen, a user sees
 * their own memberships; inside a tenant, only its members. Writes are allowed only inside the tenant.
 */
export const memberships = app.table(
  'memberships',
  {
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: membershipRole().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organisationId, table.userId] }),
    index('memberships_user_id_idx').on(table.userId),
    pgPolicy('memberships_tenant', {
      for: 'all',
      to: appRuntime,
      using: sql`${table.organisationId} = ${currentOrganisationId}`,
      withCheck: sql`${table.organisationId} = ${currentOrganisationId}`,
    }),
    pgPolicy('memberships_own', {
      for: 'select',
      to: appRuntime,
      using: sql`${currentOrganisationId} is null and ${table.userId} = ${currentUserId}`,
    }),
  ],
);
