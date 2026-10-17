import { ALICE, expect, linkFromEmail, test, watchConsole } from './support.js';

test.use({ storageState: ALICE });

test('an invitation is sent, read from Mailpit and accepted', async ({ page, browser }) => {
  const invitee = `e2e-${String(Date.now())}@example.test`;

  // The Acme Studio owner invites a new address as a member.
  await page.goto('/');
  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByLabel('Email', { exact: true }).fill(invitee);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('cell', { name: invitee })).toBeVisible();

  // The invitee opens the link from the email, has no account yet, signs up and confirms the address.
  // Signed out: a new context would otherwise take the test's saved session too.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const guest = await context.newPage();
  const errors = watchConsole(guest);
  await guest.goto(await linkFromEmail(invitee, /http:\/\/[^\s]+\/invitations\/accept\?token=\S+/));
  await expect(guest.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await guest.getByRole('link', { name: 'Create an account' }).click();
  await guest.getByLabel('Name', { exact: true }).fill('Ellis Example');
  await guest.getByLabel('Email').fill(invitee);
  await guest.getByLabel('Password').fill('correct horse battery staple');
  await guest.getByRole('button', { name: 'Create account' }).click();
  await expect(guest.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await guest.goto(await linkFromEmail(invitee, /http:\/\/[^\s]+\/api\/auth\/verify-email\?\S+/));

  // Back at the invitation, signed in: accepting opens Acme Studio.
  await expect(guest.getByRole('heading', { name: 'Join an organisation' })).toBeVisible();
  await guest.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(guest.getByRole('heading', { name: 'Acme Studio' })).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();

  // The owner sees the new member, then removes them, so the demo data stays as seeded.
  await page.reload();
  const row = page.getByRole('row').filter({ hasText: invitee });
  await expect(row).toContainText('member');
  // The confirmation is the page's own modal <dialog>: focus starts on Cancel and Escape cancels.
  await row.getByRole('button', { name: 'Remove' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Ellis Example?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Remove' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);

  // Each step is in the audit log, newest first (AUD-01, AUD-03).
  await page.getByRole('link', { name: 'Audit log' }).click();
  // Its page first: until it has replaced the members page, which has two tables while an invitation is
  // pending, the locator below would match both, and that fails at once instead of waiting.
  await expect(page.getByRole('heading', { name: 'Audit log', level: 1 })).toBeVisible();
  const log = page.getByRole('table');
  await expect(log).toContainText(`Removed ${invitee} (member)`);
  await expect(log).toContainText(`${invitee} accepted the invitation as member`);
  await expect(log).toContainText(`Invited ${invitee} as member`);
});
