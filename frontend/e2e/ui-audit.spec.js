import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots', 'phase-5c');
const SAMPLE_RETAIL_CSV = path.join(ROOT_DIR, 'sample_data', 'retail_demo_synthetic.csv');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function attachErrorGuards(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const unexpectedHttpErrors = [];
  const applicability400s = [];
  const failedRequests = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (txt.includes('status of 400')) return;
      consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', async (res) => {
    const status = res.status();
    if (status === 400 && (res.url().includes('/api/v1/forecasting/') || res.url().includes('/api/v1/explainability/'))) {
      applicability400s.push(`${status} ${res.url()}`);
      return;
    }
    if (status >= 400) {
      unexpectedHttpErrors.push(`${status} ${res.url()}`);
    }
  });
  page.on('requestfailed', (req) => {
    const reason = req.failure()?.errorText || 'failed';
    if (!reason.includes('ERR_ABORTED')) {
      failedRequests.push(`${reason} ${req.url()}`);
    }
  });

  return { consoleErrors, pageErrors, unexpectedHttpErrors, applicability400s, failedRequests };
}

function assertCleanGuards(guards) {
  expect(guards.pageErrors, `Page errors: ${guards.pageErrors.join('\n')}`).toEqual([]);
  expect(guards.unexpectedHttpErrors, `HTTP >=400 errors: ${guards.unexpectedHttpErrors.join('\n')}`).toEqual([]);
  expect(guards.failedRequests, `Failed requests: ${guards.failedRequests.join('\n')}`).toEqual([]);
  expect(guards.consoleErrors, `Console errors: ${guards.consoleErrors.join('\n')}`).toEqual([]);
}

async function setTheme(page, targetTheme) {
  const current = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  if (current !== targetTheme) {
    await page.getByRole('button', { name: /Switch to (light|dark) theme/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', targetTheme);
  }
}

async function navigateSidebar(page, navId) {
  const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
  if (await menuBtn.isVisible()) {
    await menuBtn.click();
  }
  await page.locator(`button[data-nav-id="${navId}"]`).click();
}

test('Overview Dashboard page: no login, Refresh, Inspect, and navigation CTAs', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Overview Dashboard' })).toBeVisible();
  await expect(page.getByText('Sign In')).toHaveCount(0);
  await expect(page.getByText('API Online')).toBeVisible();

  await main.getByRole('button', { name: /Refresh/i }).first().click();
  await expect(page.getByText(/Dashboard summary refreshed/i)).toBeVisible();
  if ((await main.getByRole('button', { name: 'Inspect' }).count()) > 0) {
    await main.getByRole('button', { name: 'Inspect' }).first().click();
    await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
    await navigateSidebar(page, 'dashboard');
  }
  await main.getByRole('button', { name: 'Open Forecasts →' }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');
  await main.getByRole('button', { name: 'All Reports →' }).click();
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();

  assertCleanGuards(guards);
});

test('TopBar & Shell controls: Quick Search, Activity drawer, Theme toggle, Collapse sidebar', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  const searchBox = page.getByRole('searchbox', { name: /Quick search/i });
  await searchBox.fill('Explain');
  await expect(page.getByRole('option', { name: /Explainability/i })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(searchBox).toHaveValue('');

  await searchBox.fill('Settings');
  await page.getByRole('option', { name: /Settings/i }).click();
  await expect(main.getByRole('heading', { name: 'Settings' })).toBeVisible();

  await page.getByRole('button', { name: 'Toggle recent activity panel' }).click();
  const activityDialog = page.getByRole('dialog', { name: /Live Activity/i });
  await expect(activityDialog).toBeVisible();
  await activityDialog.getByRole('button', { name: 'Refresh' }).click();
  await activityDialog.getByRole('button', { name: 'Close activity panel' }).click();
  await expect(activityDialog).toHaveCount(0);

  await setTheme(page, 'light');
  await setTheme(page, 'dark');

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();

  assertCleanGuards(guards);
});

test('Home page: loads hero cards and Explore Explainability CTA', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'home');
  await expect(main.getByRole('heading', { name: 'SmartXSense' })).toBeVisible();
  await main.getByRole('button', { name: 'Explore Explainability' }).click();
  await expect(main.getByRole('heading', { name: 'Explainable AI' })).toBeVisible();

  assertCleanGuards(guards);
});

test('Explainability Studio (Phase 5): Why Forecast, Grouped SHAP, Local Waterfall + Timestamp, LIME, SHAP vs LIME, Glossary', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'xai');
  await expect(main.getByRole('heading', { name: 'Explainable AI' })).toBeVisible();

  // "Why this forecast?" always renders even before first run
  await expect(main.getByLabel('Why this forecast summary')).toBeVisible();

  // Keyboard-accessible glossary tooltip (SHAP) opens on focus and dismisses with Escape
  const shapGlossaryBtn = main.getByRole('button', { name: 'Glossary definition for SHAP' });
  await shapGlossaryBtn.focus();
  await expect(page.getByRole('tooltip')).toContainText('SHapley Additive exPlanations');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);

  // Switch domain & inspect dataset selector
  await main.getByRole('group', { name: 'Explainability domain' }).getByRole('button', { name: 'Electricity' }).click();
  await expect(main.locator('select[aria-label="Explainability dataset"]')).toContainText(/demo_electricity|Electricity/i);
  await main.getByRole('group', { name: 'Explainability domain' }).getByRole('button', { name: 'Retail' }).click();
  await expect(main.locator('select[aria-label="Explainability dataset"]')).toContainText(/demo_retail|Retail/i);

  // Hybrid Ensemble disables Tabular LIME & SHAP vs LIME cleanly
  await main.getByRole('button', { name: 'Hybrid Ensemble' }).click();
  await expect(main.getByRole('button', { name: 'LIME (Local Sample)' })).toBeDisabled();
  await expect(main.getByRole('button', { name: 'SHAP vs LIME' })).toBeDisabled();

  // Global SHAP on XGBoost + Grouped Feature Importance toggle
  await main.getByRole('button', { name: 'XGBoost', exact: true }).click();
  await main.getByRole('button', { name: 'SHAP (Global)' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByText('EXPLANATION SUMMARY')).toBeVisible();
  await expect(main.getByText(/Features Verified:/i)).toBeVisible();
  await expect(main.locator('svg.recharts-surface').first()).toBeVisible();

  await main.getByRole('group', { name: 'Feature grouping toggle' }).getByRole('button', { name: 'Feature Groups' }).click();
  await expect(main.getByLabel('Grouped feature importance panel')).toBeVisible();
  await expect(main.getByLabel('Grouped feature importance panel')).toContainText(/Lags|Rolling \/ EWMA|Price \/ Promo/i);
  await main.getByRole('group', { name: 'Feature grouping toggle' }).getByRole('button', { name: 'Individual Features' }).click();

  // Local SHAP Waterfall + real timestamp in Sample Picker & Waterfall title + log1p reconstruction
  await main.getByRole('button', { name: 'Random Forest', exact: true }).click();
  await main.getByRole('button', { name: 'SHAP (Local Waterfall)' }).click();
  await main.getByRole('button', { name: 'Next sample' }).click();
  await expect(main.locator('input[aria-label="Validation sample index"]')).toHaveValue('1');
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByRole('heading', { name: /Local SHAP Waterfall — Sample #1 \(/i })).toBeVisible();
  await expect(main.getByRole('heading', { name: /Electronics · Mumbai/i })).toBeVisible();
  await expect(main.locator('select[aria-label="Validation sample date"]')).toContainText('#1 —');
  await expect(main.locator('select[aria-label="Validation sample date"]')).toContainText('Electronics · Mumbai');
  await expect(main.getByText(/Base Value E\[f\(x\)\]/i)).toBeVisible();
  await expect(main.getByText(/expm1\(Reconstructed\)/i)).toBeVisible();
  await expect(main.getByText(/Sample #1 Prediction/i)).toBeVisible();
  await expect(main.getByLabel('Why this forecast summary')).toContainText(/Pushed higher by/i);

  // LIME Local Sample
  await main.getByRole('button', { name: 'LIME (Local Sample)' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByText(/LIME Local Intercept/i)).toBeVisible();

  // SHAP vs LIME side-by-side comparison with overlap & rank correlation
  await main.getByRole('button', { name: 'SHAP vs LIME' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByRole('heading', { name: /SHAP vs LIME Comparison — Sample #1/i })).toBeVisible();
  await expect(main.getByText(/Top-\d+ Overlap:/i)).toBeVisible();
  await expect(main.getByText(/Rank Corr \(ρ\):/i)).toBeVisible();

  // Optional AI Narrative button only when active provider is reachable; otherwise hidden with inline template notice
  const aiBtn = main.getByRole('button', { name: /AI Narrative/i });
  if ((await aiBtn.count()) > 0 && (await aiBtn.isVisible())) {
    await aiBtn.click();
    await expect(main.getByText(/AI Forecast Explanation/i)).toBeVisible({ timeout: 60_000 });
  } else {
    await expect(main.getByText(/GROQ_API_KEY/i)).toBeVisible();
  }

  assertCleanGuards(guards);
});

test('AI Models catalog: filter pills, Refresh, and Forecast with Random Forest', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'models');
  await expect(main.getByRole('heading', { name: 'AI Models' })).toBeVisible();

  await main.getByRole('button', { name: 'Explainable Only' }).click();
  await main.getByRole('group', { name: 'Filter models by domain' }).getByRole('button', { name: 'Electricity', exact: true }).click();
  await main.getByRole('group', { name: 'Filter models by domain' }).getByRole('button', { name: 'All Domains', exact: true }).click();
  await main.getByRole('button', { name: 'Explainable Only' }).click();
  await main.getByRole('button', { name: /Refresh/i }).click();
  await main.getByRole('button', { name: /Forecast with Random Forest/i }).click();

  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });

  assertCleanGuards(guards);
});

test('Forecasting Upload, Preprocess, Dataset/Geography controls, Honest KPIs, Leaderboard, Compare & Exports', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'retail');
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  // Honest KPI labeling before future rollout
  await expect(main.getByText('Latest Test Prediction', { exact: true })).toBeVisible();
  await expect(main.getByText('Test Step Change', { exact: true })).toBeVisible();

  // Upload -> Validate -> Preprocess sample_data/retail_demo_synthetic.csv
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

  // Geographic scope + Active Dataset switches
  const geoSelect = main.locator('select[aria-label="Specific geographic location"]');
  if (await geoSelect.isVisible() && (await geoSelect.locator('option').count()) > 2) {
    await geoSelect.selectOption({ index: 2 });
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    await main.getByRole('button', { name: /Reset to All Geographies|Clear Selection/i }).click();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  }
  const stateSelect = main.locator('select[aria-label="State filter"]');
  if (await stateSelect.isVisible() && (await stateSelect.locator('option').count()) > 1) {
    await stateSelect.selectOption({ index: 1 });
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    await stateSelect.selectOption('');
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  }
  const dsSelect = main.locator('select[aria-label="Active dataset"]');
  const dsValues = await dsSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
  if (dsValues.includes('demo_retail') && dsValues.length > 1) {
    const uploadedId = dsValues.find((v) => v !== 'demo_retail');
    await dsSelect.selectOption('demo_retail');
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    await dsSelect.selectOption(uploadedId);
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  }

  // Run two models (RF + XGBoost), compare Leaderboard & Compare Two Runs
  const [rfResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/forecast') && r.request().method() === 'POST'),
    main.locator('button[data-model-pill="random_forest"]').click(),
  ]);
  const rfJson = (await rfResp.json()).data;
  expect(rfJson.test_metrics.rmse).toBeGreaterThan(0);
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  const [xgbResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/forecast') && r.request().method() === 'POST'),
    main.locator('button[data-model-pill="xgboost"]').click(),
  ]);
  const xgbJson = (await xgbResp.json()).data;
  expect(xgbJson.test_metrics.rmse).toBeGreaterThan(0);
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  const [cmpResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/compare') && r.request().method() === 'POST'),
    main.getByRole('button', { name: /Compare Models/i }).click(),
  ]);
  const cmpData = (await cmpResp.json()).data;
  await expect(main.getByLabel('Auto Select explanation')).toBeVisible();
  await expect(main.getByLabel('Auto Select explanation')).toContainText(/validation RMSE/i);
  await expect(main.getByLabel('Forecast confidence badge')).toContainText(/Confidence:\s*(High|Medium|Low)/i);

  // Glossary tooltip keyboard check on MAPE
  await main.getByRole('button', { name: 'Glossary definition for MAPE' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Mean Absolute Percentage Error');
  await page.keyboard.press('Escape');

  await expect(main.getByText('Model Leaderboard (Validation Metrics Only)')).toBeVisible();
  const lbTable = main.getByRole('table').filter({ hasText: 'Val RMSE' });
  await expect(lbTable).toContainText(Number(cmpData.ranking[0].validation_metrics.rmse).toFixed(2));
  await expect(lbTable).not.toContainText('Test RMSE');

  // Range toggle + ReferenceLine + Real Future Forecast shifts KPI tile to Next-Period Forecast
  const rangeGroup = main.getByRole('group', { name: 'Forecast chart date range' });
  await rangeGroup.getByRole('button', { name: '30d' }).click();
  expect(page.url()).toContain('range=30d');
  await rangeGroup.getByRole('button', { name: 'All' }).click();
  await expect(main.locator('.recharts-reference-line').first()).toBeVisible();

  await main.getByRole('button', { name: '7d', exact: true }).nth(1).click();
  await main.getByRole('button', { name: 'Run Future Forecast' }).click();
  await expect(page.getByText(/Generated \d+-step future forecast/i)).toBeVisible({ timeout: 35_000 });
  await expect(main.getByText('Next-Period Forecast', { exact: true })).toBeVisible();
  await expect(main.getByText('Period Change', { exact: true })).toBeVisible();

  // Exports (CSV, JSON, Chart PNG, Copy Summary)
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

  // URL-synced History filters & Compare Two Runs matching live /api/v1/reports/<id>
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

test('Forecasting Model Pills (all 11 on Retail + Trend XGBoost on Electricity + Stepper)', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'retail');
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  const allModelPills = [
    'auto_select',
    'random_forest',
    'xgboost',
    'trend_xgboost',
    'hybrid',
    'arima',
    'sarima',
    'lstm',
    'cnn_lstm',
    'naive',
    'seasonal_naive',
  ];

  for (const modelKey of allModelPills) {
    await main.locator(`button[data-model-pill="${modelKey}"]`).click();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });
    const hasChart = (await main.locator('svg.recharts-surface').count()) > 0;
    const hasInlineNotice = (await main.getByText(/N\/A —|not applicable|No Applicable Forecasting Model|⚠/i).count()) > 0;
    expect(hasChart || hasInlineNotice, `Model pill ${modelKey} produced neither chart nor inline message`).toBe(true);
  }

  await main.getByRole('group', { name: 'Target domain toggle' }).getByRole('button', { name: 'Electricity Load' }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  await main.locator('button[data-model-pill="trend_xgboost"]').click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });
  await expect(main.locator('svg.recharts-surface').first()).toBeVisible();

  for (const stepName of ['Upload', 'Validate', 'Choose model', 'Forecast', 'Explain']) {
    await main.getByRole('navigation', { name: 'Forecasting workflow steps' }).getByRole('button', { name: new RegExp(stepName, 'i') }).click();
  }

  assertCleanGuards(guards);
});

test('Reports & Settings pages: filtering, PDF/CSV/JSON downloads, and System Settings refresh', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'reports');
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await main.getByRole('button', { name: /Refresh Reports/i }).click();
  await main.getByRole('button', { name: 'retail', exact: true }).click();
  await main.getByRole('button', { name: 'all', exact: true }).click();
  await main.getByRole('button', { name: 'Test Eval', exact: true }).click();
  await main.getByRole('button', { name: 'All', exact: true }).click();

  const [pdfDl] = await Promise.all([page.waitForEvent('download'), main.getByRole('button', { name: /Download PDF Report/i }).click()]);
  expect(pdfDl.suggestedFilename()).toContain('.pdf');

  const [csvDl] = await Promise.all([page.waitForEvent('download'), main.getByRole('button', { name: 'Export CSV' }).click()]);
  expect(csvDl.suggestedFilename()).toContain('.csv');

  const [jsonDl] = await Promise.all([page.waitForEvent('download'), main.getByRole('button', { name: 'Export JSON' }).click()]);
  expect(jsonDl.suggestedFilename()).toContain('.json');

  await navigateSidebar(page, 'settings');
  await expect(main.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await main.getByRole('button', { name: /Refresh/i }).click();
  await expect(page.getByText(/System capabilities/i)).toBeVisible();

  assertCleanGuards(guards);
});

test('Ask SmartXSense chat drawer & Settings LLM status (mocked Ollama online + stopped fallback)', async ({ page }) => {
  const guards = attachErrorGuards(page);
  let llmOnline = true;

  await page.route('**/api/v1/llm/status**', async (route) => {
    const body = llmOnline
      ? {
          status: 'success',
          code: 200,
          data: {
            provider: 'ollama',
            configured_provider: 'auto',
            model: 'qwen3.5:4b',
            reachable: true,
            ollama_running: true,
            model_installed: true,
            models_installed: ['qwen3.5:4b', 'llama3.2:3b'],
            groq_configured: false,
            ollama_base_url: 'http://localhost:11434',
            timeout_seconds: 120,
            suggested_command: null,
            setup_steps: [],
            spots: [
              { id: 'preprocessing_summary', name: 'Preprocessing Summary', page: 'Forecasting -> Upload & Preprocess', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic count/split template' },
              { id: 'compare_winner', name: 'Why Winner Won', page: 'Forecasting -> Compare Models / Auto Select', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic validation-RMSE comparison' },
              { id: 'history_diff', name: 'Run Comparison Summary', page: 'Forecasting -> History -> Compare Two Runs', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic settings & metric delta summary' },
              { id: 'dashboard_insight', name: 'What Happened Insight', page: 'Overview Dashboard (below KPIs)', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic latest-run & KPI digest' },
              { id: 'xai_explanation', name: 'XAI Local SHAP Narrative', page: 'Explainable AI -> Why This Forecast', endpoint: 'POST /api/v1/explainability/explain', cache: 'Per explanation response', fallback: 'Deterministic top-driver SHAP summary' },
              { id: 'why_this_forecast', name: 'Forecast Driver Summary', page: 'Forecasting -> AI Summary', endpoint: 'POST /api/v1/forecasting/forecast', cache: 'Saved inside forecast artifact', fallback: 'Deterministic driver & metric summary' },
              { id: 'report_executive_summary', name: 'Report Executive Summary', page: 'Reports -> Detail & PDF Export', endpoint: 'POST /api/v1/reports/generate', cache: 'Saved inside report artifact', fallback: 'Deterministic metrics executive summary' },
              { id: 'chat_assistant', name: 'Ask SmartXSense Chat Drawer', page: 'Global Floating Drawer', endpoint: 'POST /api/v1/llm/chat', cache: 'Per session conversation', fallback: 'Grounded read-only notice when offline' },
            ],
            message: 'Connected to local Ollama (qwen3.5:4b).',
          },
        }
      : {
          status: 'success',
          code: 200,
          data: {
            provider: 'none',
            configured_provider: 'auto',
            model: null,
            reachable: false,
            ollama_running: false,
            model_installed: false,
            models_installed: [],
            groq_configured: false,
            ollama_base_url: 'http://localhost:11434',
            timeout_seconds: 120,
            suggested_command: 'ollama pull qwen3.5:4b',
            setup_steps: [
              '1. Install Ollama from https://ollama.com/download',
              '2. Start server: ollama serve',
              '3. Pull model: ollama pull qwen3.5:4b',
            ],
            spots: [
              { id: 'preprocessing_summary', name: 'Preprocessing Summary', page: 'Forecasting -> Upload & Preprocess', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic count/split template' },
              { id: 'compare_winner', name: 'Why Winner Won', page: 'Forecasting -> Compare Models / Auto Select', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic validation-RMSE comparison' },
              { id: 'history_diff', name: 'Run Comparison Summary', page: 'Forecasting -> History -> Compare Two Runs', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic settings & metric delta summary' },
              { id: 'dashboard_insight', name: 'What Happened Insight', page: 'Overview Dashboard (below KPIs)', endpoint: 'POST /api/v1/llm/spot', cache: 'Per run / context hash', fallback: 'Deterministic latest-run & KPI digest' },
            ],
            message: 'Ollama is not running at http://localhost:11434.',
          },
        };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.route('**/api/v1/llm/suggestions**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          suggested_questions: ['How accurate was the latest Random Forest retail forecast?'],
          context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
        },
      }),
    });
  });

  await page.route('**/api/v1/llm/chat', async (route) => {
    await new Promise((r) => setTimeout(r, 250));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          reply: 'Random Forest scored RMSE 38.89 and MAPE 7.98% on the retail dataset.',
          provider: 'ollama',
          model: 'qwen3.5:4b',
          response_time_ms: 210,
          grounding_check: { passed: true, flagged: false, checked_count: 2, ungrounded_numbers: [] },
          suggested_questions: ['How accurate was the latest Random Forest retail forecast?'],
          context_summary: { domain: 'retail', model: 'random_forest', has_forecast_data: true },
        },
      }),
    });
  });

  await page.route('**/api/v1/llm/test', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          provider: 'ollama',
          model: 'qwen3.5:4b',
          reachable: true,
          ollama_running: true,
          model_installed: true,
          models_installed: ['qwen3.5:4b', 'llama3.2:3b'],
          sample_reply: 'OK',
          response_time_ms: 145,
          message: 'Successfully verified ollama (qwen3.5:4b) in 145 ms.',
        },
      }),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?page=settings');

  const main = page.getByRole('main');
  await expect(main.getByLabel('LLM provider settings')).toBeVisible();
  await expect(main.getByLabel('LLM provider settings')).toContainText('qwen3.5:4b');
  await expect(main.getByLabel('Ollama model')).toContainText('qwen3.5:4b');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('Connected LLM Spots (8)');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('Preprocessing Summary');
  await expect(main.getByTestId('settings-llm-spots')).toContainText('What Happened Insight');
  await main.getByRole('button', { name: 'Test connection' }).click();
  await expect(main.getByLabel('LLM provider settings').getByRole('status')).toContainText(/Successfully verified ollama \(qwen3\.5:4b\)/i);

  // Open floating Ask SmartXSense drawer, send a question, observe Thinking... and answer
  await page.getByRole('button', { name: 'Ask SmartXSense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask SmartXSense Assistant' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Ask SmartXSense a question').fill('What was the RMSE?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText(/Thinking\.\.\./i).first()).toBeVisible();
  await expect(dialog.getByText(/Random Forest scored RMSE 38\.89 and MAPE 7\.98%/i)).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-desktop-dark.png') });

  // Clear chat resets conversation back to suggestions
  await dialog.getByRole('button', { name: 'Clear chat' }).click();
  await expect(dialog.getByText('Suggested Questions')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close Ask SmartXSense' }).click();

  // Simulate Ollama stopped -> Send button hides and setup instructions display inline
  llmOnline = false;
  await main.getByRole('button', { name: /Refresh/i }).click();
  await expect(main.getByLabel('LLM provider settings')).toContainText(/Offline \/ Unavailable/i);
  await expect(main.getByText('Local Ollama Setup Steps')).toBeVisible();

  await page.getByRole('button', { name: 'Ask SmartXSense' }).click();
  await expect(dialog.getByText(/AI chat unavailable \(provider: none\)/i)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Send' })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, 'light');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-offline-phone-light.png') });

  assertCleanGuards(guards);
});

test('Phase 5C grounded LLM spots (Dashboard, Preprocess, Compare Winner, History Diff + Regenerate)', async ({ page }) => {
  const guards = attachErrorGuards(page);
  const spotCalls = [];

  await page.route('**/api/v1/llm/spot', async (route) => {
    const reqBody = JSON.parse(route.request().postData() || '{}');
    spotCalls.push(reqBody);
    await new Promise((r) => setTimeout(r, 80));
    const texts = {
      dashboard_insight: 'What happened: Random Forest delivered RMSE 38.89 and MAPE 7.98% across retail test runs.',
      preprocessing_summary: 'Preprocessed retail_demo_synthetic.csv with zero dropped rows, zero duplicates, and no imputation.',
      compare_winner: 'Random Forest won strictly on validation RMSE (34.12 vs runner-up 37.80), leaving test split untouched.',
      history_diff: 'Comparing Random Forest vs XGBoost: XGBoost changed validation selection and shifted RMSE cleanly.',
    };
    const regenTag = reqBody.force_regenerate ? ' (Regenerated)' : '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        code: 200,
        data: {
          spot: reqBody.spot,
          text: `${texts[reqBody.spot] || 'Grounded summary'}${regenTag}`,
          ai_written: true,
          provider: 'ollama',
          model: 'qwen3.5:4b',
          fallback_used: false,
          fallback_reason: null,
          cached: !reqBody.force_regenerate,
          response_time_ms: 95,
          grounding_check: { passed: true, flagged: false, checked_count: 2, ungrounded_numbers: [] },
          claim_check: { passed: true, flagged: false, violations: [] },
          context_key: 'e2e_mock_ctx',
        },
      }),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await navigateSidebar(page, 'dashboard');

  // 1. Overview Dashboard: What Happened + Regenerate
  const dashSpot = main.locator('[data-llm-spot="dashboard_insight"]');
  await expect(dashSpot).toBeVisible();
  await expect(dashSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(dashSpot).toContainText('RMSE 38.89');
  await dashSpot.getByRole('button', { name: 'Regenerate What Happened' }).click();
  await expect(dashSpot).toContainText('(Regenerated)');

  // 2. Forecasting -> Preprocess ("Summarize preprocessing") + Regenerate
  await navigateSidebar(page, 'retail');
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });

  await main.locator('input[aria-label="Upload dataset file"]').setInputFiles(SAMPLE_RETAIL_CSV);
  await main.locator('select[aria-label="Upload domain"]').selectOption('retail');
  await main.getByRole('button', { name: '1. Upload' }).click();
  await expect(main.getByText(/Uploaded retail_demo_synthetic\.csv/i).first()).toBeVisible();
  await main.getByRole('button', { name: '2. Validate' }).click();
  await expect(main.getByText(/validation: passed/i)).toBeVisible();
  await main.getByRole('button', { name: '3. Preprocess' }).click();
  await expect(main.getByLabel('What preprocessing did')).toBeVisible();

  const prepSpot = main.locator('[data-llm-spot="preprocessing_summary"]');
  await expect(prepSpot).toBeVisible();
  await prepSpot.getByRole('button', { name: 'Summarize preprocessing' }).click();
  await expect(prepSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(prepSpot).toContainText('zero dropped rows');
  await prepSpot.getByRole('button', { name: 'Regenerate Preprocessing Summary' }).click();
  await expect(prepSpot).toContainText('(Regenerated)');

  // 3. Compare Models -> Why Winner Won + Regenerate
  await main.getByRole('button', { name: /Compare Models/i }).click();
  const cmpSpot = main.locator('[data-llm-spot="compare_winner"]');
  await expect(cmpSpot).toBeVisible({ timeout: 45_000 });
  await expect(cmpSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(cmpSpot).toContainText('validation RMSE');
  await cmpSpot.getByRole('button', { name: 'Regenerate Why Winner Won (Validation Metrics)' }).click();
  await expect(cmpSpot).toContainText('(Regenerated)');

  // 4. Forecast History -> Compare Two Runs -> Run Comparison Summary + Regenerate
  await main.locator('button[data-model-pill="xgboost"]').click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });
  const selectRunBtns = main.getByRole('button', { name: /^Select run .* for comparison$/ });
  expect(await selectRunBtns.count()).toBeGreaterThanOrEqual(2);
  await selectRunBtns.nth(0).click();
  await selectRunBtns.nth(1).click();
  await main.getByRole('button', { name: /Compare Two Runs \(2\/2\)/i }).click();

  const histSpot = main.locator('[data-llm-spot="history_diff"]');
  await expect(histSpot).toBeVisible();
  await expect(histSpot).toContainText('AI-written · ollama (qwen3.5:4b)');
  await expect(histSpot).toContainText('Comparing Random Forest vs XGBoost');
  await histSpot.getByRole('button', { name: 'Regenerate Run Comparison Summary' }).click();
  await expect(histSpot).toContainText('(Regenerated)');

  const regenCalls = spotCalls.filter((c) => c.force_regenerate === true);
  expect(regenCalls.map((c) => c.spot).sort()).toEqual([
    'compare_winner',
    'dashboard_insight',
    'history_diff',
    'preprocessing_summary',
  ]);

  assertCleanGuards(guards);
});

test('Responsive screenshots (desktop + phone, dark + light) with zero horizontal overflow', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.goto('/');
  const main = page.getByRole('main');

  const routes = [
    { id: 'home', heading: 'SmartXSense' },
    { id: 'dashboard', heading: 'Overview Dashboard' },
    { id: 'retail', heading: 'SmartXSense Forecast Intelligence' },
    { id: 'electricity', heading: 'SmartXSense Forecast Intelligence' },
    { id: 'forecast', heading: 'SmartXSense Forecast Intelligence' },
    { id: 'xai', heading: 'Explainable AI' },
    { id: 'models', heading: 'AI Models' },
    { id: 'reports', heading: /Forecast Reports/i },
    { id: 'settings', heading: 'Settings' },
  ];

  for (const vp of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'phone', width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const route of routes) {
      await setTheme(page, 'dark');
      await navigateSidebar(page, route.id);
      await expect(main.getByRole('heading', { name: route.heading }).first()).toBeVisible();
      if (['retail', 'electricity', 'forecast'].includes(route.id)) {
        await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
        await expect(main.locator('svg.recharts-surface').first()).toBeVisible();
      }
      if (route.id === 'xai') {
        await main.getByRole('button', { name: 'SHAP vs LIME' }).click();
        await main.getByRole('button', { name: 'Run Explanation' }).first().click();
        await expect(main.getByRole('heading', { name: /SHAP vs LIME Comparison/i })).toBeVisible();
      }
      if (route.id === 'models') {
        await expect(main.getByText(/Showing \d+ of \d+ registered models/i)).toBeVisible();
      }
      if (route.id === 'reports') {
        await expect(main.getByRole('button', { name: /Download PDF Report/i })).toBeVisible();
      }
      if (route.id === 'settings') {
        await expect(main.getByText('System Information')).toBeVisible();
      }
      const closeButtons = page.getByRole('button', { name: 'Dismiss notification' });
      while ((await closeButtons.count()) > 0) {
        await closeButtons.first().click();
      }
      await page.waitForTimeout(200);
      if (vp.name === 'phone') {
        const overflowInfo = await page.evaluate(() => {
          const vw = window.innerWidth;
          const overflow = document.documentElement.scrollWidth - vw;
          const offenders = Array.from(document.querySelectorAll('*'))
            .filter((el) => el.getBoundingClientRect().right > vw + 2)
            .slice(0, 5)
            .map((el) => `${el.tagName}.${el.className || ''}(right=${Math.round(el.getBoundingClientRect().right)}):${(el.textContent || '').slice(0, 35)}`);
          return { overflow, offenders };
        });
        expect(overflowInfo.overflow, `Horizontal overflow on ${route.id} (dark) at phone width: ${overflowInfo.offenders.join(' | ')}`).toBeLessThanOrEqual(2);
      }
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${route.id}-${vp.name}-dark.png`),
        fullPage: true,
      });

      await setTheme(page, 'light');
      await page.waitForTimeout(200);
      if (vp.name === 'phone') {
        const overflowInfo = await page.evaluate(() => {
          const vw = window.innerWidth;
          const overflow = document.documentElement.scrollWidth - vw;
          const offenders = Array.from(document.querySelectorAll('*'))
            .filter((el) => el.getBoundingClientRect().right > vw + 2)
            .slice(0, 5)
            .map((el) => `${el.tagName}.${el.className || ''}(right=${Math.round(el.getBoundingClientRect().right)}):${(el.textContent || '').slice(0, 35)}`);
          return { overflow, offenders };
        });
        expect(overflowInfo.overflow, `Horizontal overflow on ${route.id} (light) at phone width: ${overflowInfo.offenders.join(' | ')}`).toBeLessThanOrEqual(2);
      }
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${route.id}-${vp.name}-light.png`),
        fullPage: true,
      });
    }
  }

  assertCleanGuards(guards);
});
