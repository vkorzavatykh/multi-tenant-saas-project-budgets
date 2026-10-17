import { type Page, expect, test as base } from '@playwright/test';

export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8025';

/** Saved sessions of the demo users the journeys act as (auth.setup.ts signs them in). */
export const SESSIONS = {
  'alice.novak@acme-studio.test': '.auth/alice.json',
  'gary.brandt@globex-digital.test': '.auth/gary.json',
} as const;

export const ALICE = SESSIONS['alice.novak@acme-studio.test'];
export const GARY = SESSIONS['gary.brandt@globex-digital.test'];

export function demoPassword(): string {
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password) {
    throw new Error('SEED_DEMO_PASSWORD must be set: it is in .env (cp .env.example .env)');
  }
  return password;
}

// Chromium logs every 4xx answer as a console error, even one the page expects and explains, such as a
// 409 for a currency that can't change any more. Those are left to the journeys' own assertions.
const HANDLED_CLIENT_ERROR =
  /^Failed to load resource: the server responded with a status of 4\d\d\b/;

/**
 * Collects console errors, uncaught exceptions and 5xx answers. A CSP violation is a console error, so a
 * page that breaks the policy fails its journey (docs/security.md §5).
 */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !HANDLED_CLIENT_ERROR.test(message.text())) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  page.on('response', (response) => {
    if (response.status() >= 500) {
      errors.push(`${String(response.status())} ${response.url()}`);
    }
  });
  return errors;
}

/** The test's page, failing the test when the page logged an error. */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = watchConsole(page);
    await use(page);
    expect(errors, 'console errors (CSP violations among them) and server errors').toEqual([]);
  },
});

export { expect };

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('combobox', { name: 'Organisation' })).toBeVisible();
}

interface MailpitSearch {
  messages: { ID: string; Subject: string }[];
}

/** The first link matching the pattern in the newest email to the address, waiting for it to arrive. */
export async function linkFromEmail(to: string, pattern: RegExp): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = (await (
          await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
        ).json()) as MailpitSearch;
        for (const { ID } of search.messages) {
          const message = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${ID}`)).json()) as {
            Text: string;
          };
          link = pattern.exec(message.Text)?.[0];
          if (link) {
            return true;
          }
        }
        return false;
      },
      { message: `an email to ${to} with a link`, timeout: 15_000 },
    )
    .toBe(true);
  return link ?? '';
}
