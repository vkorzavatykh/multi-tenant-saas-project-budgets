// Spike P2-07, claim 4: Better Auth in NestJS 12 with the community package (ADR-008). The proxies are
// checked against the running stack; commands and results are in docs/spike.md.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { configureApi } from '../../api.js';
import { ApiModule } from '../../api.module.js';
import { DATABASE_POOL } from '../database/database.module.js';
import { AUTH_SETTINGS, type AuthSettings } from './auth-settings.js';

const webOrigin = 'http://localhost:3000';
const devOrigin = 'http://localhost:5173';
const settings: AuthSettings = {
  secret: randomBytes(32).toString('hex'),
  baseURL: webOrigin,
  trustedOrigins: [devOrigin],
};

const pool = new Pool({ connectionString: inject('databaseUrls').runtime });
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

function sessionCookie(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('better-auth.session_token='));
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [ApiModule] })
    .overrideProvider(DATABASE_POOL)
    .useValue(pool)
    .overrideProvider(AUTH_SETTINGS)
    .useValue(settings)
    .compile();
  app = configureApi(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app.close();
});

describe('Better Auth at /api/auth', () => {
  let cookie: string | undefined;

  it('signs up a user into auth.users with a UUID and sets an HttpOnly, SameSite=Lax cookie', async () => {
    const response = await post('/api/auth/sign-up/email', { email, password, name: 'Spike' });
    cookie = sessionCookie(response);
    const { rows } = await pool.query<{ id: string }>(
      'SELECT id FROM auth.users WHERE email = $1',
      [email],
    );

    expect(response.status).toBe(200);
    expect(rows[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(cookie).toMatch(/; HttpOnly/i);
    expect(cookie).toMatch(/; SameSite=Lax/i);
    // Secure follows the base URL's scheme: http locally, https on AWS.
    expect(cookie).not.toMatch(/; Secure/i);
  });

  it('reads the session back with the cookie', async () => {
    const response = await fetch(`${baseUrl}/api/auth/get-session`, {
      headers: { cookie: cookie?.split(';')[0] ?? '' },
    });
    const body = (await response.json()) as { user: { email: string } } | null;

    expect(response.status).toBe(200);
    expect(body?.user.email).toBe(email);
  });

  it('rejects a cookie-carrying request from an untrusted origin (CSRF)', async () => {
    const response = await post(
      '/api/auth/sign-out',
      {},
      { origin: 'https://attacker.example', cookie: cookie?.split(';')[0] ?? '' },
    );

    expect(response.status).toBe(403);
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
});
