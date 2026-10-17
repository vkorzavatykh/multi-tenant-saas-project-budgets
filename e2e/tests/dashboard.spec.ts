import { demoPassword, expect, signIn, test } from './support.js';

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
});
