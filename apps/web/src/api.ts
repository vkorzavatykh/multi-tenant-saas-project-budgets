import { type ApiClient, createApiClient } from '@project-budgets/contracts';

export type ApiStatus = 'ok' | 'unavailable';

/** The API's readiness, through the same origin as the page: the edge forwards /api/* (ADR-009). */
export async function fetchApiStatus(client: ApiClient = createApiClient()): Promise<ApiStatus> {
  try {
    const { data } = await client.GET('/api/health/ready');
    return data?.status === 'ok' ? 'ok' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
