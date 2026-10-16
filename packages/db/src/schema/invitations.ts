import { sql } from 'drizzle-orm';
import { pgPolicy, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { app, appRuntime } from './schemas.js';
import { membershipRole, organisations } from './tenancy.js';
import { currentOrganisationId, currentUserEmail, tenantPolicy } from './tenant-context.js';

/**
 * An offer to join an organisation with a role, sent to one email address (docs/domain.md §2). Only a
 * hash of the token is stored (INV-05). Inside the organisation the tenant policy applies; before a
 * tenant is chosen, a signed-in user sees the invitations addressed to their own verified email
 * address and nothing else, which is how they accept one (INV-02).
 */
export const invitations = app.table(
  'invitations',
  {
    id: uuid().primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    email: text().notNull(),
    role: membershipRole().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // One open invitation per address and organisation: inviting again revokes the last (INV-03).
    uniqueIndex('invitations_open_email_idx')
      .on(table.organisationId, sql`lower(${table.email})`)
      .where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
    tenantPolicy('invitations', table.organisationId),
    pgPolicy('invitations_invitee', {
      for: 'select',
      to: appRuntime,
      using: sql`${currentOrganisationId} is null and lower(${table.email}) = ${currentUserEmail}`,
    }),
  ],
);
