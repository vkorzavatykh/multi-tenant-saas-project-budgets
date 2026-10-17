import { expect, GARY, test } from './support.js';

test.use({ storageState: GARY });

// Fixed external IDs: the first run creates the two entries, every later run finds them unchanged
// (IMP-02), so the demo data barely moves.
const CSV = [
  'external_id,date,person_email,project_code,hours,description',
  'E2E-1,2026-10-01,frank.moreau@globex-digital.test,SHOP-10,0.25,Browser journey',
  'E2E-2,2026-10-02,frank.moreau@globex-digital.test,SHOP-10,0.25,Browser journey',
  'E2E-3,2026-10-02,frank.moreau@globex-digital.test,NOPE-1,0.25,Unknown project',
].join('\n');

test('a CSV uploaded in the browser is imported by the worker, with its rejected row explained', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Imports' }).click();

  await page.getByLabel('Source').fill('e2e');
  // As a browser with Excel installed labels a .csv file; the page sends it as text/csv.
  await page.getByLabel('File').setInputFiles({
    name: 'e2e.csv',
    mimeType: 'application/vnd.ms-excel',
    buffer: Buffer.from(CSV),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('link', { name: 'follow it here' }).click();

  // The page follows the import until the worker has finished it.
  await expect(page.getByRole('heading', { name: /e2e\.csv/ })).toContainText('Done', {
    timeout: 30_000,
  });
  await expect(page.getByText(/2 (created|unchanged)/)).toBeVisible();
  await expect(page.getByText(/1 rejected/)).toBeVisible();
  await expect(page.getByRole('cell', { name: 'UNKNOWN_PROJECT' })).toBeVisible();

  // TEN-06: the file comes back through the API, as uploaded.
  const href = await page.getByRole('link', { name: 'Download the file' }).getAttribute('href');
  const download = await page.request.get(href ?? '');
  expect(download.status()).toBe(200);
  expect(download.headers()['content-type']).toBe('text/csv; charset=utf-8');
  expect(await download.text()).toBe(CSV);
});
