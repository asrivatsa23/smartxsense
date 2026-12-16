import path from 'node:path';
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, cleanupTestArtifacts, navigateSidebar } from './helpers.js';

let activeGuards = null;

test.afterEach(async ({ page }) => {
  if (activeGuards) {
    await cleanupTestArtifacts(page, activeGuards);
    activeGuards = null;
  }
});

test('Calendar & Holiday Effects: region selection, custom holiday upload, What-If dropdown/toggle, and future markers', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await navigateSidebar(page, 'retail');

  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  // Verify Calendar & Holiday Effects panel loads with real sample counts (n=...)
  const calPanel = main.getByTestId('calendar-effects-panel');
  await calPanel.scrollIntoViewIfNeeded();
  await expect(calPanel).toBeVisible();
  await expect(calPanel.getByText(/Weekday \(Non-Holiday\)/i)).toBeVisible();
  await expect(calPanel.getByText(/n=\d+/).first()).toBeVisible();

  // Switch Holiday Region to UK Bank Holidays (2025-2030) cleanly
  await calPanel.getByLabel('Calendar effects region').selectOption('uk');
  await expect(calPanel.getByTestId('calendar-reliability-note')).toBeVisible();

  // Upload a custom holiday CSV cleanly
  const tmpCsv = path.resolve(process.cwd(), 'e2e', '.tmp_custom_holidays.csv');
  fs.writeFileSync(tmpCsv, 'date,name\n2028-12-27,Year End Clearance\n', 'utf-8');
  try {
    await calPanel.getByLabel('Calendar effects custom holiday file').setInputFiles(tmpCsv);
    await expect(calPanel.getByRole('button', { name: /Clear Custom \(1\)/i })).toBeVisible({ timeout: 25_000 });
  } finally {
    fs.rmSync(tmpCsv, { force: true });
  }

  // What-If Scenario Analysis: verify calendar dropdown/toggle controls render and execute cleanly
  const whatIfCard = main.getByLabel('What-If scenario analysis');
  await whatIfCard.scrollIntoViewIfNeeded();
  await expect(whatIfCard.getByLabel('What-If feature')).toBeEnabled({ timeout: 45_000 });

  await whatIfCard.getByLabel('What-If feature').selectOption('is_weekend');
  await expect(whatIfCard.getByLabel('What-If toggle options')).toBeVisible();
  await whatIfCard.getByRole('button', { name: /Weekend \(1\)/i }).click();
  await whatIfCard.getByRole('button', { name: /Run What-If Scenario/i }).click();
  await expect(whatIfCard.getByTestId('whatif-scope-caption')).toContainText(/1 override applied/i, { timeout: 30_000 });

  await whatIfCard.getByLabel('What-If feature').selectOption('day_of_week');
  const dowSelect = whatIfCard.locator('select#whatif-value-input');
  await expect(dowSelect).toBeVisible();
  await dowSelect.selectOption('6');
  await whatIfCard.getByRole('button', { name: /Run What-If Scenario/i }).click();
  await expect(whatIfCard.getByTestId('whatif-scope-caption')).toContainText(/1 override applied/i, { timeout: 30_000 });

  // Future Forecast: run and verify upcoming holiday status chip renders cleanly
  await main.getByLabel('Future forecast model').selectOption('random_forest');
  await main.getByRole('button', { name: 'Run Future Forecast' }).click();
  await expect(main.getByTestId('future-upcoming-holidays')).toBeVisible({ timeout: 60_000 });

  assertCleanGuards(guards);
});
