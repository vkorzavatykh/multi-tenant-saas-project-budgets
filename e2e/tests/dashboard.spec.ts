import { demoPassword, expect, GARY, signIn, test } from './support.js';

// The figures the seed's integration test asserts for WEB-01 (runbook §3).
test('a seeded owner signs in and the dashboard shows the expected consumption', async ({
  page,
}) => {
  await signIn(page, 'alice.novak@acme-studio.test', demoPassword());

  await expect(page.getByRole('heading', { name: 'Acme Studio' })).toBeVisible();
  const web = page.getByRole('row').filter({ hasText: 'WEB-01 · Website relaunch' });
  await expect(web).toContainText('€74,758.75');
  await expect(web).toContainText('75%');
  await expect(web).toContainText('€100,000.00');
  // Archived projects aren't on the dashboard; Globex Digital's never are (TEN-03).
  await expect(page.getByRole('main')).not.toContainText('OPS-04');
  await expect(page.getByRole('main')).not.toContainText('SHOP-10');

  await web.getByRole('link').click();
  const figures = page.getByRole('region', { name: 'Budget and consumption' });
  await expect(figures).toContainText('€74,758.75');
  await expect(figures).toContainText('€25,241.25');
  await expect(figures).toContainText('853.00 h');
  await expect(page.getByRole('table', { name: 'Consumption per week' })).toBeAttached();

  // A deep link survives a reload: nginx serves index.html for the app's paths.
  await page.reload();
  await expect(page.getByRole('heading', { name: /WEB-01 · Website relaunch/ })).toBeVisible();

  // Acme Studio has rates, so its currency is fixed: the API refuses and the page says why.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByLabel('Time zone')).toHaveValue('Europe/Warsaw');
  await page.getByLabel('Currency').selectOption('USD');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('The currency can’t change any more')).toBeVisible();
});

test.describe('as the Globex Digital owner', () => {
  test.use({ storageState: GARY });

  test('the Globex Digital owner sees none of Acme Studio’s data (TEN-03)', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Globex Digital' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'SHOP-10' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Organisation' }).locator('option')).toHaveText(
      ['Globex Digital', 'New organisation…'],
    );
    // Every page of the organisation, as its dashboard's path starts them all.
    const dashboard = new URL(page.url()).pathname;
    for (const path of ['', '/projects?status=all', '/clients', '/people']) {
      await page.goto(`${dashboard}${path}`);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('main')).not.toContainText(/Acme|WEB-01|Bluefin|Anna Berg/);
    }
  });
});
