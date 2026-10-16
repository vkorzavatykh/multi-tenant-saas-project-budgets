import { randomBytes } from 'node:crypto';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Pool } from 'pg';
import { configureApi } from '../api.js';
import { ApiModule } from '../api.module.js';
import { AUTH_SETTINGS, type AuthSettings } from '../modules/auth/auth-settings.js';
import { Clock } from '../modules/consumption/clock.js';
import { DATABASE_POOL } from '../modules/database/database.module.js';
import { EMAIL_SENDER, type EmailSender } from '../modules/email/email-sender.js';

/** The origin the browser uses, as in Compose (nginx). */
export const WEB_ORIGIN = 'http://localhost:3000';
/** The Vite dev server, trusted like in Compose. */
export const DEV_ORIGIN = 'http://localhost:5173';

export interface TestApi {
  app: INestApplication;
  baseUrl: string;
  /** A request as the web app makes it: same origin, JSON body. */
  request(
    method: string,
    path: string,
    options?: { body?: unknown; cookie?: string; headers?: Record<string, string> },
  ): Promise<Response>;
  close(): Promise<void>;
}

const noEmail: EmailSender = { send: () => Promise.resolve() };

/** Starts the API on a free port against the test database, with extra controllers if given. */
export async function startApi(options: {
  pool: Pool;
  controllers?: Type[];
  email?: EmailSender;
  /** Shared by two instances that must accept each other's session cookies. */
  secret?: string;
  /** The current time, to fix "today" (CALC-04). */
  now?: () => Date;
}): Promise<TestApi> {
  const settings: AuthSettings = {
    secret: options.secret ?? randomBytes(32).toString('hex'),
    baseURL: WEB_ORIGIN,
    trustedOrigins: [DEV_ORIGIN],
  };
  const moduleRef = await Test.createTestingModule({
    imports: [ApiModule],
    controllers: options.controllers ?? [],
  })
    .overrideProvider(DATABASE_POOL)
    .useValue(options.pool)
    .overrideProvider(AUTH_SETTINGS)
    .useValue(settings)
    .overrideProvider(EMAIL_SENDER)
    .useValue(options.email ?? noEmail)
    .overrideProvider(Clock)
    .useValue({ now: options.now ?? (() => new Date()) })
    .compile();
  const app = configureApi(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();

  return {
    app,
    baseUrl,
    request(method, path, { body, cookie, headers } = {}) {
      return fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          origin: WEB_ORIGIN,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    },
    close: () => app.close(),
  };
}

/** The session cookie a response sets, as `name=value`, with its attributes separately. */
export function sessionCookie(
  response: Response,
): { pair: string; attributes: string } | undefined {
  const header = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('better-auth.session_token='));
  if (!header) {
    return undefined;
  }
  const [pair = '', ...attributes] = header.split('; ');
  return { pair, attributes: attributes.join('; ') };
}
