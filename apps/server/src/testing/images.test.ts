import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { MAILPIT_IMAGE } from './mailpit.js';

it('integration tests run the same Mailpit image as Docker Compose', async () => {
  const compose = await readFile(
    new URL('../../../../docker-compose.yml', import.meta.url),
    'utf8',
  );

  expect(/^\s+image: (axllent\/mailpit:\S+)$/m.exec(compose)?.[1]).toBe(MAILPIT_IMAGE);
});
