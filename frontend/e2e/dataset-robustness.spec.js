import path from 'node:path';
import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, navigateSidebar } from './helpers.js';

const MATRIX_DATA_DIR = path.resolve(process.cwd(), '../tests/data');

test('Validate missing-column audit and What-If no-helper banner on date+target CSV', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'retail');
  await expect(main.getByLabel('Upload dataset file')).toBeVisible({ timeout: 60_000 });

  // Track uploaded dataset IDs so we clean up after the test and don't pollute subsequent E2E specs
  const uploadedIds = [];
  page.on('response', async (res) => {
    if (res.url().includes('/api/v1/datasets/upload') && res.status() === 201) {
      try {
        const body = await res.json();
        if (body?.data?.dataset_id) uploadedIds.push(body.data.dataset_id);
      } catch {
        // ignore
      }
    }
  });

  // 1. Validate a CSV missing numeric target -> structured audit shows missing required columns without crashing
  const noNumCsv = path.join(MATRIX_DATA_DIR, 'matrix_20_no_numeric.csv');
  await main.getByLabel('Upload dataset file').setInputFiles(noNumCsv);
  await main.getByRole('button', { name: '1. Upload' }).click();
  await expect(main.getByText(/Uploaded .*matrix_20_no_numeric\.csv/i)).toBeVisible({ timeout: 30_000 });
  await main.getByRole('button', { name: '2. Validate' }).click();

  const auditBox = main.getByTestId('validation-column-audit');
  await expect(auditBox).toBeVisible({ timeout: 30_000 });
  await expect(auditBox.getByText(/Missing Required Columns/i)).toBeVisible();
  await expect(auditBox.getByText(/No valid varying numeric retail target column found/i)).toBeVisible();

  // Clear intentional 422 from network error guard? Wait: attachErrorGuards treats 5xx & console errors, not 422!

  // 2. Upload + Prepare date+target-only CSV -> missing optional helper audit + What-If no-helper message
  const dateTargetCsv = path.join(MATRIX_DATA_DIR, 'matrix_01_date_target_only.csv');
  await main.getByLabel('Upload dataset file').setInputFiles(dateTargetCsv);
  await main.getByRole('button', { name: 'Upload → Validate → Prepare' }).click();

  await expect(main.getByText(/Preprocess completed|Splits Ready/i).first()).toBeVisible({ timeout: 90_000 });
  await expect(auditBox.getByText(/No promotion column found, so promotion effects cannot be analysed/i)).toBeVisible();

  // Wait for initial auto-forecast + What-If load on the date+target CSV
  const whatIfNotice = main.getByTestId('whatif-no-helper-notice');
  await expect(whatIfNotice).toBeVisible({ timeout: 90_000 });
  await expect(whatIfNotice).toContainText(
    'This dataset has no promotion, holiday, price or weather columns to change. Add one to your CSV to use What-If.',
  );

  // Calendar options use plain labels and never list absent helper columns
  const whatIfSelect = main.getByLabel('What-If feature');
  const optionTexts = await whatIfSelect.locator('option').allTextContents();
  expect(optionTexts.join(' | ')).not.toMatch(/\bpromotion\b|\bholiday\b/i);
  expect(optionTexts.join(' | ')).toMatch(/Weekend Flag|Day of Week|Month/i);

  // Only the deliberate 422 /validate check on matrix_20_no_numeric.csv is allowed
  expect(guards.unexpectedHttpErrors).toHaveLength(1);
  expect(guards.unexpectedHttpErrors[0]).toMatch(/^422 .*\/validate$/);
  guards.unexpectedHttpErrors.length = 0;
  const unexpectedConsole = guards.consoleErrors.filter((m) => !m.includes('status of 422'));
  expect(unexpectedConsole).toEqual([]);
  guards.consoleErrors.length = 0;

  assertCleanGuards(guards);

  for (const dsId of uploadedIds) {
    await page.request.delete(`http://127.0.0.1:5000/api/v1/datasets/${dsId}`);
  }
});
