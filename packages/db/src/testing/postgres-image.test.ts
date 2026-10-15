import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { POSTGRES_IMAGE } from './global-setup.js';

it('integration tests run the same PostgreSQL image as Docker Compose', async () => {
  const compose = await readFile(
    new URL('../../../../docker-compose.yml', import.meta.url),
    'utf8',
  );

  expect(/^\s+image: (postgres:\S+)$/m.exec(compose)?.[1]).toBe(POSTGRES_IMAGE);
});
