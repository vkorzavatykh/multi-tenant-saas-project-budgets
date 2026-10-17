import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Pool } from 'pg';
import type Stripe from 'stripe';
import { configureApi } from '../api.js';
import { ApiModule } from '../api.module.js';
import { AUTH_SETTINGS, type AuthSettings } from '../modules/auth/auth-settings.js';
import {
  STRIPE,
  STRIPE_TEST_CLOCKS,
  STRIPE_WEBHOOK_SECRET,
} from '../modules/billing/stripe.module.js';
import { Clock } from '../modules/consumption/clock.js';
import { DATABASE_POOL } from '../modules/database/database.module.js';
import { EMAIL_SENDER, type EmailSender } from '../modules/email/email-sender.js';
import { JobQueues } from '../modules/jobs/jobs.js';
import { FileStorage, LocalFileStorage } from '../modules/storage/file-storage.js';

/** The origin the browser uses, as in Compose (nginx). */
export const WEB_ORIGIN = 'http://localhost:3000';
/** The Vite dev server, trusted like in Compose. */
export const DEV_ORIGIN = 'http://localhost:5173';

export interface TestApi {
  app: INestApplication;
  baseUrl: string;
  /** A request as the web app makes it: same origin, a JSON body or a multipart form. */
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
  /** Where uploads go; by default a new temporary directory. */
  storage?: FileStorage;
  /** Queue names, prefixed for a test file that runs a worker (startWorker). */
  queues?: JobQueues;
  /** A client of a fake Stripe (testing/stripe.ts); without it, billing is switched off. */
  stripe?: Stripe;
  /** The webhook signing secret; without it, the webhook is switched off. */
  webhookSecret?: string;
  /** Customers created at checkout get a test clock each (STRIPE_TEST_CLOCKS). */
  stripeTestClocks?: boolean;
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
    .overrideProvider(FileStorage)
    .useValue(options.storage ?? new LocalFileStorage(mkdtempSync(join(tmpdir(), 'uploads-'))))
    .overrideProvider(JobQueues)
    .useValue(options.queues ?? new JobQueues())
    .overrideProvider(STRIPE)
    .useValue(options.stripe ?? null)
    .overrideProvider(STRIPE_WEBHOOK_SECRET)
    .useValue(options.webhookSecret ?? null)
    .overrideProvider(STRIPE_TEST_CLOCKS)
    .useValue(options.stripeTestClocks ?? false)
    .compile();
  const app = configureApi(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();

  return {
    app,
    baseUrl,
    request(method, path, { body, cookie, headers } = {}) {
      // A form goes as multipart, with the boundary fetch sets; anything else as JSON.
      const form = body instanceof FormData;
      return fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          origin: WEB_ORIGIN,
          ...(body === undefined || form ? {} : { 'content-type': 'application/json' }),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        body:
          body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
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
