import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// The journeys run against the Compose stack (`docker compose up --build`), as a user would see it: the
// built web app behind nginx with its security headers, the API, PostgreSQL with the demo seed, and
// Mailpit. The demo password comes from the repository's .env, like the seed's.
const env = new URL('../.env', import.meta.url);
if (existsSync(env)) {
  process.loadEnvFile(env);
}

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    // Amounts and dates are formatted for this locale, so the expected texts are fixed.
    locale: 'en-GB',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'sessions', testMatch: /auth\.setup\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['sessions'],
    },
  ],
});
