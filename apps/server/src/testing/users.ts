import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { sessionCookie, type TestApi } from './api.js';

export interface SignedInUser {
  id: string;
  email: string;
  /** The session cookie, ready for a `cookie` header. */
  cookie: string;
}

/**
 * A user who signed up through Better Auth, has a verified email address (the link is skipped here;
 * P3-01's test follows it) and is signed in.
 */
export async function signedInUser(
  api: TestApi,
  pool: Pool,
  name = 'Test user',
): Promise<SignedInUser> {
  const email = `${randomUUID()}@example.test`;
  const password = 'correct horse battery staple';
  const signUp = await api.request('POST', '/api/auth/sign-up/email', {
    body: { email, password, name },
  });
  if (!signUp.ok) {
    throw new Error(`sign-up failed: ${String(signUp.status)}`);
  }
  const { rows } = await pool.query<{ id: string }>(
    'UPDATE auth.users SET email_verified = true WHERE email = $1 RETURNING id',
    [email],
  );
  const signIn = await api.request('POST', '/api/auth/sign-in/email', {
    body: { email, password },
  });
  const cookie = sessionCookie(signIn)?.pair;
  const id = rows[0]?.id;
  if (!cookie || !id) {
    throw new Error(`sign-in failed: ${String(signIn.status)}`);
  }
  return { id, email, cookie };
}
