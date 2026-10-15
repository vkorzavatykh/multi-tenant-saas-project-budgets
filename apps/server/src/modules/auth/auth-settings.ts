import { Module } from '@nestjs/common';
import { requiredEnv } from '../../config.js';

export interface AuthSettings {
  /** Signs session cookies. At least 32 characters. */
  secret: string;
  /** The origin the browser uses, the edge's (ADR-009). Cookies are Secure when it is https. */
  baseURL: string;
  /** Other origins allowed to send cookie-carrying requests, such as the Vite dev server. */
  trustedOrigins: string[];
}

export const AUTH_SETTINGS = Symbol('AUTH_SETTINGS');

export function authSettingsFromEnv(): AuthSettings {
  return {
    secret: requiredEnv('BETTER_AUTH_SECRET'),
    baseURL: requiredEnv('BETTER_AUTH_URL'),
    trustedOrigins: (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ''),
  };
}

@Module({
  providers: [{ provide: AUTH_SETTINGS, useFactory: authSettingsFromEnv }],
  exports: [AUTH_SETTINGS],
})
export class AuthSettingsModule {}
