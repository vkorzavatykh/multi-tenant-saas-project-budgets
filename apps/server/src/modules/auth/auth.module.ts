import { Module } from '@nestjs/common';
import type { Database } from '@project-budgets/db';
import { AuthModule as BetterAuthModule } from '@thallesp/nestjs-better-auth';
import { DATABASE } from '../database/database.module.js';
import { EMAIL_SENDER, type EmailSender } from '../email/email-sender.js';
import { EmailModule } from '../email/email.module.js';
import { AUTH_SETTINGS, type AuthSettings, AuthSettingsModule } from './auth-settings.js';
import { createAuth } from './auth.js';

/**
 * Mounts Better Auth at /api/auth through the community NestJS integration. Its guard is global:
 * every route needs a session unless it is marked @AllowAnonymous().
 */
@Module({
  imports: [
    BetterAuthModule.forRootAsync({
      imports: [AuthSettingsModule, EmailModule],
      inject: [DATABASE, AUTH_SETTINGS, EMAIL_SENDER],
      useFactory: (db: Database, settings: AuthSettings, email: EmailSender) => ({
        auth: createAuth(db, settings, email),
        // One origin for web and API (ADR-009), so no CORS headers, not even for trusted origins.
        disableTrustedOriginsCors: true,
        // The JSON parser keeps the bytes as well: the Stripe webhook's signature covers the raw body.
        bodyParser: { rawBody: true },
      }),
    }),
  ],
})
export class AuthModule {}
