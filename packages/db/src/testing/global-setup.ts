import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../migrate.js';

/** The same image as the postgres service in docker-compose.yml. */
export const POSTGRES_IMAGE = 'postgres:18.6-trixie';

const initScript = fileURLToPath(new URL('../../docker/initdb/10-roles.sh', import.meta.url));

/**
 * Starts a container, retrying up to three times when Docker is slow to bind its ports: Testcontainers
 * waits a fixed 10 seconds for that, which a busy Docker Desktop sometimes misses. Any other failure is
 * thrown at once.
 */
export async function startContainer<T>(start: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await start();
    } catch (error) {
      const slowPorts =
        error instanceof Error && error.message.includes('container ports to be bound');
      if (!slowPorts || attempt === 3) {
        throw error;
      }
    }
  }
}

declare module 'vitest' {
  export interface ProvidedContext {
    /** Connection strings for a migrated database, one per role (ADR-007). */
    databaseUrls: { owner: string; runtime: string };
  }
}

/**
 * Starts one PostgreSQL container for the integration test run: the init script creates the roles, as
 * it does in Docker Compose, and the migrations are applied as app_owner.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const passwords = {
    owner: randomBytes(16).toString('hex'),
    runtime: randomBytes(16).toString('hex'),
  };

  const container = await startContainer(() =>
    new PostgreSqlContainer(POSTGRES_IMAGE)
      .withDatabase('project_budgets')
      .withEnvironment({
        APP_OWNER_PASSWORD: passwords.owner,
        APP_RUNTIME_PASSWORD: passwords.runtime,
      })
      .withStartupTimeout(120_000)
      .withCopyFilesToContainer([
        { source: initScript, target: '/docker-entrypoint-initdb.d/10-roles.sh', mode: 0o755 },
      ])
      .start(),
  );

  const urlFor = (role: 'app_owner' | 'app_runtime', password: string): string => {
    const url = new URL(container.getConnectionUri());
    url.username = role;
    url.password = password;
    return url.toString();
  };

  const owner = urlFor('app_owner', passwords.owner);
  await runMigrations(owner);
  project.provide('databaseUrls', { owner, runtime: urlFor('app_runtime', passwords.runtime) });

  return async () => {
    await container.stop();
  };
}
