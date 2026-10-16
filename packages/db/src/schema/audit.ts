import { desc } from 'drizzle-orm';
import { index, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { app } from './schemas.js';
import { organisations } from './tenancy.js';
import { tenantPolicy } from './tenant-context.js';

/**
 * Who changed what in an organisation (AUD-01), written in the same transaction as the change.
 * app_runtime may insert and read rows but never update or delete them (AUD-02, migration grants).
 */
export const auditLog = app.table(
  'audit_log',
  {
    id: uuid().primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    // Null for changes no user made, such as a Stripe event (M2).
    actorUserId: uuid('actor_user_id').references(() => users.id),
    action: text().notNull(),
    entity: text().notNull(),
    entityId: text('entity_id'),
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_log_organisation_created_idx').on(table.organisationId, desc(table.createdAt)),
    tenantPolicy('audit_log', table.organisationId),
  ],
);
