import { vi } from 'vitest';

export interface Reply {
  status?: number;
  body?: unknown;
}

export interface RecordedRequest {
  method: string;
  path: string;
  /** The query string, such as `?limit=50&cursor=…`. */
  search: string;
  body: unknown;
}

/**
 * Replaces `fetch` with answers keyed by "METHOD /path", for the API and Better Auth alike, and records
 * every request. A request without an answer fails the test with a 500 that names it.
 */
export function fakeApi(routes: Record<string, Reply | ((body: unknown, url: URL) => Reply)>) {
  const requests: RecordedRequest[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const { pathname } = url;
    // A multipart form is recorded as its fields, with files as File objects; anything else as JSON.
    const body: unknown = (request.headers.get('content-type') ?? '').startsWith(
      'multipart/form-data',
    )
      ? Object.fromEntries(await request.formData())
      : await request.text().then((text) => (text ? (JSON.parse(text) as unknown) : undefined));
    requests.push({ method: request.method, path: pathname, search: url.search, body });
    const route = routes[`${request.method} ${pathname}`];
    if (!route) {
      return Response.json(
        { message: `No fake answer for ${request.method} ${pathname}` },
        { status: 500 },
      );
    }
    const reply = typeof route === 'function' ? route(body, url) : route;
    const status = reply.status ?? 200;
    return status === 204
      ? new Response(null, { status })
      : Response.json(reply.body ?? null, { status });
  });
  return {
    requests,
    /** The bodies sent to one endpoint, in order. */
    sent: (method: string, path: string) =>
      requests.filter((r) => r.method === method && r.path === path).map((r) => r.body),
  };
}

export function sessionOf(user: { id: string; email: string; name: string }) {
  return {
    user: {
      ...user,
      emailVerified: true,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    },
    session: {
      id: 'session-1',
      userId: user.id,
      expiresAt: '2026-11-01T00:00:00.000Z',
      token: 'token',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    },
  };
}

const ALL = [
  'view',
  'requestExplanation',
  'manageCatalog',
  'uploadImports',
  'acknowledgeAlerts',
  'manageMembers',
  'manageOwners',
  'manageBilling',
  'readAuditLog',
  'editSettings',
] as const;

/** The permissions per role, as the API sends them (docs/domain.md §4). */
export const PERMISSIONS_OF = {
  owner: [...ALL],
  admin: ALL.filter((p) => !['manageOwners', 'manageBilling', 'editSettings'].includes(p)),
  member: ['view', 'requestExplanation'],
} as const;

export function organisationOf(id: string, name: string, role: 'owner' | 'admin' | 'member') {
  return {
    id,
    name,
    slug: id,
    currency: 'EUR',
    timeZone: 'Europe/Warsaw',
    role,
    permissions: PERMISSIONS_OF[role],
  };
}
