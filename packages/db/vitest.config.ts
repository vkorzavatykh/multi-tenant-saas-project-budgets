import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.integration.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['src/**/*.integration.test.ts'],
          // Starts PostgreSQL in Docker (Testcontainers) and applies the migrations once per run.
          globalSetup: ['src/testing/global-setup.ts'],
          hookTimeout: 120_000,
          // As in apps/server: under a parallel `pnpm verify`, catalogue queries can take seconds.
          testTimeout: 30_000,
        },
      },
    ],
  },
});
