import { Module } from '@nestjs/common';
import { createDatabase } from '@project-budgets/db';
import { AuthModule as BetterAuthModule } from '@thallesp/nestjs-better-auth';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../database/database.module.js';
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
      inject: [DATABASE_POOL, AUTH_SETTINGS, EMAIL_SENDER],
      useFactory: (pool: Pool, settings: AuthSettings, email: EmailSender) => ({
        auth: createAuth(createDatabase(pool), settings, email),
        // One origin for web and API (ADR-009), so no CORS headers, not even for trusted origins.
        disableTrustedOriginsCors: true,
      }),
    }),
  ],
})
export class AuthModule {}
