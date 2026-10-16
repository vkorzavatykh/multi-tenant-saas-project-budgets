// Identity (P3-01): sign-up, email verification through Mailpit, sign-in and sign-out, with Better Auth's
// cookie and CSRF behaviour from the spike (P2-07, docs/spike.md §4). The two proxies are checked against
// the running stack.
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  DEV_ORIGIN,
  sessionCookie,
  startApi,
  type TestApi,
  WEB_ORIGIN,
} from '../../testing/api.js';
import { type Mailpit, startMailpit } from '../../testing/mailpit.js';
import { SmtpEmailSender } from '../email/smtp-email-sender.js';

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
let mailpit: Mailpit;
let api: TestApi;

const email = `${randomUUID()}@example.test`;
const password = 'correct horse battery staple';

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return api.request('POST', path, { body, headers });
}

async function sessionFor(cookie: string | undefined): Promise<{ user: { email: string } } | null> {
  const response = await api.request('GET', '/api/auth/get-session', { cookie });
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
  api = await startApi({
    pool,
    email: new SmtpEmailSender(mailpit.smtpUrl, 'Project Budgets <no-reply@project-budgets.test>'),
  });
});

afterAll(async () => {
  await api.close();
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
    const response = await fetch(`${api.baseUrl}${link.pathname}${link.search}`, {
      redirect: 'manual',
    });

    expect(link.origin).toBe(WEB_ORIGIN);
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
      { origin: DEV_ORIGIN },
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
