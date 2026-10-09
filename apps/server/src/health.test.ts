import type { INestApplication } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import { createApi } from './api.js';
import { createWorker } from './worker.js';

describe('health endpoints', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function get(created: INestApplication, path: string): Promise<Response> {
    app = created;
    await app.listen(0, '127.0.0.1');
    return fetch(`${await app.getUrl()}${path}`);
  }

  it('the API serves liveness under /api', async () => {
    const response = await get(await createApi({ logger: false }), '/api/health/live');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('the worker serves liveness without the /api prefix', async () => {
    const response = await get(await createWorker({ logger: false }), '/health/live');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
