import { createAuthClient } from 'better-auth/client';

/** Better Auth's endpoints under /api/auth on the page's origin (ADR-008, ADR-009). */
export const authClient = createAuthClient({
  baseURL: window.location.origin,
  fetchOptions: {
    // Looked up on every call, so tests can replace it.
    customFetchImpl: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
  },
});
