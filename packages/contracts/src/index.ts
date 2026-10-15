import createClient, { type Client } from 'openapi-fetch';
import type { paths } from './generated/schema.js';

export type { components, paths } from './generated/schema.js';

export type ApiClient = Client<paths>;

/**
 * A client typed by the API's OpenAPI document (ADR-009). In the browser the base URL is the page's own
 * origin, since the edge forwards /api/* to the API.
 */
export function createApiClient(
  options: { baseUrl?: string; fetch?: typeof fetch } = {},
): ApiClient {
  return createClient<paths>({ baseUrl: options.baseUrl ?? '', fetch: options.fetch });
}
