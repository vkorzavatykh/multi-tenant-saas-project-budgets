import { expect, test as setup } from '@playwright/test';
import { demoPassword, SESSIONS } from './support.js';

// Each demo user signs in once and the journeys reuse the session: Better Auth allows three sign-ins per
// ten seconds from one address, and the journeys run together.
for (const [email, file] of Object.entries(SESSIONS)) {
  setup(`sign in ${email}`, async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(demoPassword());
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('combobox', { name: 'Organisation' })).toBeVisible();
    await page.context().storageState({ path: file });
  });
}
