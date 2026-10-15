import { accounts, type Database, sessions, users, verifications } from '@project-budgets/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { AuthSettings } from './auth-settings.js';

/**
 * Better Auth (ADR-008): users, sessions and email-and-password sign-in, stored in the auth schema
 * with UUID keys. Organisations, memberships and roles are our own tables.
 */
export function createAuth(db: Database, settings: AuthSettings) {
  return betterAuth({
    secret: settings.secret,
    baseURL: settings.baseURL,
    // Under /api like every API route: the edge forwards /api/* to the API (ADR-009).
    basePath: '/api/auth',
    trustedOrigins: settings.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
    }),
    emailAndPassword: { enabled: true },
    advanced: {
      database: { generateId: 'uuid' },
      // Better Auth skips its origin and CSRF checks by default when NODE_ENV is "test" or TEST is
      // set. Explicitly on, they run in every environment, so the tests see what production does.
      disableOriginCheck: false,
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
