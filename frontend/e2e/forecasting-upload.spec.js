import { test, expect } from '@playwright/test';
import {
  attachErrorGuards,
  assertCleanGuards,
  cleanupTestArtifacts,
  navigateSidebar,
  SAMPLE_RETAIL_CSV,
} from './helpers.js';

let activeGuards = null;
test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
});

test('Forecasting Upload, Preprocess, Dataset/Geography controls, Honest KPIs, Leaderboard, Compare & Exports', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'forecast');
  await main.getByRole('tab', { name: 'Retail' }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  await expect(main.getByText('Latest Test Prediction', { exact: true })).toBeVisible();
  await expect(main.getByText('Test Step Change', { exact: true })).toBeVisible();

  await main.locator('input[aria-label="Upload dataset file"]').setInputFiles(SAMPLE_RETAIL_CSV);
  await main.locator('select[aria-label="Upload domain"]').selectOption('retail');
  await main.getByRole('button', { name: '1. Upload' }).click();
  await expect(main.getByText(/Uploaded retail_demo_synthetic\.csv/i).first()).toBeVisible();
  await main.getByRole('button', { name: '2. Validate' }).click();
  await expect(main.getByText(/validation: passed/i)).toBeVisible();

  const [prepResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/preprocess') && r.request().method() === 'POST'),
    main.getByRole('button', { name: '3. Preprocess' }).click(),
  ]);
  const prepData = (await prepResp.json()).data;
  expect(prepData.features_ready).toBe(true);
  const prepPanel = main.getByLabel('What preprocessing did');
  await expect(prepPanel).toBeVisible();
  await expect(prepPanel).toContainText(String(prepData.processed_rows));

  const geoSelect = main.locator('select[aria-label="Specific geographic location"]');
  if (await geoSelect.isVisible() && (await geoSelect.locator('option').count()) > 2) {
    await geoSelect.selectOption({ index: 2 });
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
    await main.getByRole('button', { name: /Reset to All Geographies|Clear Selection/i }).click();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  }
  const stateSelect = main.locator('select[aria-label="State filter"]');
  if (await stateSelect.isVisible() && (await stateSelect.locator('option').count()) > 1) {
    await stateSelect.selectOption({ index: 1 });
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
    await stateSelect.selectOption('');
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  }
  const dsSelect = main.locator('select[aria-label="Active dataset"]');
  const dsValues = await dsSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
  if (dsValues.includes('demo_retail') && dsValues.length > 1) {
    const uploadedId = dsValues.find((v) => v !== 'demo_retail');
    await dsSelect.selectOption('demo_retail');
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
    await dsSelect.selectOption(uploadedId);
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  }

  const [rfResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/forecast') && r.request().method() === 'POST'),
    main.locator('button[data-model-pill="random_forest"]').click(),
  ]);
  const rfJson = (await rfResp.json()).data;
  expect(rfJson.test_metrics.rmse).toBeGreaterThan(0);
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  const [xgbResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/forecast') && r.request().method() === 'POST'),
    main.locator('button[data-model-pill="xgboost"]').click(),
  ]);
  const xgbJson = (await xgbResp.json()).data;
  expect(xgbJson.test_metrics.rmse).toBeGreaterThan(0);
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  const [cmpResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/compare') && r.request().method() === 'POST'),
    main.getByRole('button', { name: /Compare Models/i }).click(),
  ]);
  const cmpData = (await cmpResp.json()).data;
  await expect(main.getByLabel('Auto Select explanation')).toBeVisible();
  await expect(main.getByLabel('Auto Select explanation')).toContainText(/validation RMSE/i);
  await expect(main.getByLabel('Forecast confidence badge')).toContainText(/Confidence:\s*(High|Medium|Low)/i);

  await main.getByRole('button', { name: 'Glossary definition for MAPE' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Mean Absolute Percentage Error');
  await page.keyboard.press('Escape');

  await expect(main.getByText('Model Leaderboard (Validation Metrics Only)')).toBeVisible();
  const lbTable = main.getByRole('table').filter({ hasText: 'Val RMSE' });
  await expect(lbTable).toContainText(Number(cmpData.ranking[0].validation_metrics.rmse).toFixed(2));
  await expect(lbTable).not.toContainText('Test RMSE');

  const rangeGroup = main.getByRole('group', { name: 'Forecast chart date range' });
  await rangeGroup.getByRole('button', { name: '30d' }).click();
  expect(page.url()).toContain('range=30d');
  await rangeGroup.getByRole('button', { name: 'All' }).click();
  await expect(main.locator('.recharts-reference-line').first()).toBeVisible();

  await main.getByRole('button', { name: '7d', exact: true }).nth(1).click();
  await main.getByRole('button', { name: 'Run Future Forecast' }).click();
  await expect(page.getByText(/Generated \d+-step future forecast/i)).toBeVisible({ timeout: 65_000 });
  await expect(main.getByText(/one-step validation residuals/i).first()).toBeVisible();
  await expect(main.getByText('Next-Period Forecast', { exact: true })).toBeVisible();
  await expect(main.getByText('Period Change', { exact: true })).toBeVisible();

  await main.getByRole('button', { name: /Export ▾/i }).click();
  const [dlCsv] = await Promise.all([page.waitForEvent('download'), main.getByRole('menuitem', { name: 'Download CSV' }).click()]);
  expect(dlCsv.suggestedFilename()).toContain('.csv');

  await main.getByRole('button', { name: /Export ▾/i }).click();
  const [dlJson] = await Promise.all([page.waitForEvent('download'), main.getByRole('menuitem', { name: 'Download JSON' }).click()]);
  expect(dlJson.suggestedFilename()).toContain('.json');

  await main.getByRole('button', { name: /Export ▾/i }).click();
  const [dlPng] = await Promise.all([page.waitForEvent('download'), main.getByRole('menuitem', { name: 'Download Chart PNG' }).click()]);
  expect(dlPng.suggestedFilename()).toContain('.png');

  await main.getByRole('button', { name: /Export ▾/i }).click();
  await main.getByRole('menuitem', { name: 'Copy Summary' }).click();
  await expect(page.getByText('Forecast summary copied to clipboard', { exact: true }).first()).toBeVisible();

  await main.getByRole('group', { name: 'History domain filter' }).getByRole('button', { name: 'Retail' }).click();
  await main.getByRole('group', { name: 'History forecast type filter' }).getByRole('button', { name: 'Test Eval' }).click();
  expect(page.url()).toContain('hdomain=retail');
  expect(page.url()).toContain('htype=test_evaluation');

  const selectRunBtns = main.getByRole('button', { name: /^Select run .* for comparison$/ });
  expect(await selectRunBtns.count()).toBeGreaterThanOrEqual(2);
  const runIdA = (await selectRunBtns.nth(0).getAttribute('aria-label'))?.match(/Select run (\S+) for comparison/)?.[1];
  const runIdB = (await selectRunBtns.nth(1).getAttribute('aria-label'))?.match(/Select run (\S+) for comparison/)?.[1];
  await selectRunBtns.nth(0).click();
  await selectRunBtns.nth(1).click();

  const [rep1, rep2] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/v1/reports/${runIdA}`) && r.request().method() === 'GET'),
    page.waitForResponse((r) => r.url().includes(`/api/v1/reports/${runIdB}`) && r.request().method() === 'GET'),
    main.getByRole('button', { name: /Compare Two Runs \(2\/2\)/i }).click(),
  ]);
  const r1Data = (await rep1.json()).data;
  const r2Data = (await rep2.json()).data;
  const cmpPanel = main.getByLabel('Run comparison panel');
  await expect(cmpPanel).toBeVisible();
  if (r1Data?.metrics?.rmse != null) await expect(cmpPanel).toContainText(Number(r1Data.metrics.rmse).toFixed(2));
  if (r2Data?.metrics?.rmse != null) await expect(cmpPanel).toContainText(Number(r2Data.metrics.rmse).toFixed(2));
  await cmpPanel.getByRole('button', { name: 'Close Comparison' }).click();

  assertCleanGuards(guards);
});
