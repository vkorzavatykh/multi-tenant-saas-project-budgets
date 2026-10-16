import { Logger } from '@nestjs/common';
import { accounts, type Database, sessions, users, verifications } from '@project-budgets/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { EmailSender } from '../email/email-sender.js';
import type { AuthSettings } from './auth-settings.js';

const logger = new Logger('Auth');

/**
 * Better Auth (ADR-008): users, sessions, email-and-password sign-in and email verification, stored in
 * the auth schema with UUID keys. Organisations, memberships and roles are our own tables.
 */
export function createAuth(db: Database, settings: AuthSettings, email: EmailSender) {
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
    // Sign-in needs a verified email address; signing up sends the link (docs/security.md §3).
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) => {
        // Not awaited, as Better Auth advises: sign-up takes the same time whether or not an email goes
        // out, so its timing doesn't reveal which addresses have accounts.
        email
          .send({
            to: user.email,
            subject: 'Confirm your email address for Project Budgets',
            text: [
              `Hello ${user.name},`,
              '',
              'Confirm your email address to finish signing up for Project Budgets:',
              '',
              url,
              '',
              "The link is valid for one hour. If you didn't sign up, you can ignore this email.",
            ].join('\n'),
          })
          .catch((error: unknown) => {
            logger.error(
              `Verification email not sent: ${error instanceof Error ? error.message : 'unknown'}`,
            );
          });
        return Promise.resolve();
      },
    },
    advanced: {
      database: { generateId: 'uuid' },
      // Better Auth skips its origin and CSRF checks by default when NODE_ENV is "test" or TEST is
      // set. Explicitly on, they run in every environment, so the tests see what production does.
      disableOriginCheck: false,
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
