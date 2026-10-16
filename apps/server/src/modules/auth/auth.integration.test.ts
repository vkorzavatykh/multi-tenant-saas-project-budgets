// Identity (P3-01): sign-up, email verification through Mailpit, sign-in and sign-out, with Better Auth's
// cookie and CSRF behaviour from the spike (P2-07, docs/spike.md §4). The two proxies are checked against
// the running stack.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { configureApi } from '../../api.js';
import { ApiModule } from '../../api.module.js';
import { type Mailpit, startMailpit } from '../../testing/mailpit.js';
import { DATABASE_POOL } from '../database/database.module.js';
import { EMAIL_SENDER } from '../email/email-sender.js';
import { SmtpEmailSender } from '../email/smtp-email-sender.js';
import { AUTH_SETTINGS, type AuthSettings } from './auth-settings.js';

const webOrigin = 'http://localhost:3000';
const devOrigin = 'http://localhost:5173';
const settings: AuthSettings = {
  secret: randomBytes(32).toString('hex'),
  baseURL: webOrigin,
  trustedOrigins: [devOrigin],
};

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let mailpit: Mailpit;
let app: INestApplication;
let baseUrl: string;

const email = `${randomUUID()}@example.test`;
const password = 'correct horse battery staple';

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: webOrigin, ...headers },
    body: JSON.stringify(body),
  });
}

/** The session cookie a response sets, as `name=value`, with its attributes separately. */
function sessionCookie(response: Response): { pair: string; attributes: string } | undefined {
  const header = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('better-auth.session_token='));
  if (!header) {
    return undefined;
  }
  const [pair = '', ...attributes] = header.split('; ');
  return { pair, attributes: attributes.join('; ') };
}

async function sessionFor(cookie: string | undefined): Promise<{ user: { email: string } } | null> {
  const response = await fetch(`${baseUrl}/api/auth/get-session`, {
    headers: cookie ? { cookie } : {},
  });
  return (await response.json()) as { user: { email: string } } | null;
}

async function emailVerified(): Promise<boolean | undefined> {
  const { rows } = await pool.query<{ email_verified: boolean }>(
    'SELECT email_verified FROM auth.users WHERE email = $1',
    [email],
  );
  return rows[0]?.email_verified;
}

beforeAll(async () => {
  mailpit = await startMailpit();
  const moduleRef = await Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(DATABASE_POOL)
    .useValue(pool)
    .overrideProvider(AUTH_SETTINGS)
    .useValue(settings)
    .overrideProvider(EMAIL_SENDER)
    .useValue(
      new SmtpEmailSender(mailpit.smtpUrl, 'Project Budgets <no-reply@project-budgets.test>'),
    )
    .compile();
  app = configureApi(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app.close();
  await mailpit.stop();
});

describe('sign-up, email verification and sign-in', () => {
  let cookie: string | undefined;

  it('signs up a user into auth.users with a UUID, unverified and not signed in', async () => {
    const response = await post('/api/auth/sign-up/email', { email, password, name: 'Ada' });
    const { rows } = await pool.query<{ id: string }>(
      'SELECT id FROM auth.users WHERE email = $1',
      [email],
    );

    expect(response.status).toBe(200);
    expect(rows[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(await emailVerified()).toBe(false);
    expect(sessionCookie(response)).toBeUndefined();
  });

  it('refuses to sign in until the email address is verified', async () => {
    const response = await post('/api/auth/sign-in/email', { email, password });

    expect(response.status).toBe(403);
    expect(sessionCookie(response)).toBeUndefined();
  });

  it('sends a verification link through Mailpit; opening it verifies the address and signs in', async () => {
    const text = await mailpit.waitForText(email);
    const link = new URL(/https?:\/\/\S+/.exec(text)?.[0] ?? '');
    // The link points at the edge (BETTER_AUTH_URL); this test talks to the API directly.
    const response = await fetch(`${baseUrl}${link.pathname}${link.search}`, {
      redirect: 'manual',
    });

    expect(link.origin).toBe(webOrigin);
    expect(link.pathname).toBe('/api/auth/verify-email');
    expect(text).toContain('Hello Ada,');
    expect(response.status).toBeLessThan(400);
    expect(await emailVerified()).toBe(true);
    expect(sessionCookie(response)).toBeDefined();
  });

  it('signs in with an HttpOnly, SameSite=Lax session cookie', async () => {
    const response = await post('/api/auth/sign-in/email', { email, password });
    const session = sessionCookie(response);
    cookie = session?.pair;

    expect(response.status).toBe(200);
    expect(session?.attributes).toMatch(/HttpOnly/i);
    expect(session?.attributes).toMatch(/SameSite=Lax/i);
    // Secure follows the base URL's scheme: http locally, https on AWS.
    expect(session?.attributes).not.toMatch(/Secure/i);
    expect((await sessionFor(cookie))?.user.email).toBe(email);
  });

  it('rejects a cookie-carrying request from an untrusted origin (CSRF)', async () => {
    const response = await post(
      '/api/auth/sign-out',
      {},
      { origin: 'https://attacker.example', cookie: cookie ?? '' },
    );

    expect(response.status).toBe(403);
    expect((await sessionFor(cookie))?.user.email).toBe(email);
  });

  it('rejects a sign-in from an untrusted origin, even without a cookie', async () => {
    const response = await post(
      '/api/auth/sign-in/email',
      { email, password },
      { origin: 'https://attacker.example' },
    );

    expect(response.status).toBe(403);
  });

  it('accepts a sign-in from a trusted origin, the Vite dev server', async () => {
    const response = await post(
      '/api/auth/sign-in/email',
      { email, password },
      { origin: devOrigin },
    );

    expect(response.status).toBe(200);
    expect(sessionCookie(response)).toBeDefined();
  });

  it('signs out: the session ends', async () => {
    const response = await post('/api/auth/sign-out', {}, { cookie: cookie ?? '' });

    expect(response.status).toBe(200);
    expect(await sessionFor(cookie)).toBeNull();
  });
});
