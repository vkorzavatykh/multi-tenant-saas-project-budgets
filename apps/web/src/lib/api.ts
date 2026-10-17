import { createApiClient, type components } from '@project-budgets/contracts';

export type Schemas = components['schemas'];
export type Organisation = Schemas['OrganisationDto'];
export type Permission = Organisation['permissions'][number];
export type Role = Organisation['role'];

/**
 * The API on the page's own origin: the edge forwards /api/* to it (ADR-009). `fetch` is looked up on
 * every call, so tests can replace it.
 */
export const api = createApiClient({
  baseUrl: window.location.origin,
  fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
});

/** A failed API call, with the status the pages tell apart (404, 409, 410) and the API's message. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The response body of a call, or an ApiError. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) {
    throw new ApiError(response.status, messageOf(error) ?? response.statusText);
  }
  return data as T;
}

/** NestJS errors carry `message`: one string, or a list from validation. */
function messageOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('message' in error)) {
    return undefined;
  }
  const { message } = error;
  if (Array.isArray(message)) {
    return message.join('. ');
  }
  return typeof message === 'string' ? message : undefined;
}

export function hasStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}
