import { createApiClient } from '@project-budgets/contracts';
import { describe, expect, it } from 'vitest';
import { fetchApiStatus } from './api';

function clientAnswering(status: number, body: unknown) {
  const requested: string[] = [];
  const client = createApiClient({
    baseUrl: 'http://localhost:3000',
    fetch: (input) => {
      requested.push(new Request(input).url);
      return Promise.resolve(Response.json(body, { status }));
    },
  });
  return { client, requested };
}

describe('fetchApiStatus', () => {
  it('asks the API for readiness under /api and reports ok', async () => {
    const { client, requested } = clientAnswering(200, { status: 'ok' });

    expect(await fetchApiStatus(client)).toBe('ok');
    expect(requested).toEqual(['http://localhost:3000/api/health/ready']);
  });

  it('reports unavailable when the API isn’t ready', async () => {
    const { client } = clientAnswering(503, {
      status: 'unavailable',
      reason: 'migrations pending',
    });

    expect(await fetchApiStatus(client)).toBe('unavailable');
  });
});
