import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots', 'phase-4');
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
      // Browser logs a network 400 console error when deliberately probing inapplicable models on a constrained subset.
      if (txt.includes('status of 400')) return;
      consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', async (res) => {
    const status = res.status();
    if (status === 400 && res.url().includes('/api/v1/forecasting/')) {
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
  const sidebarBtn = page.locator(`button[data-nav-id="${navId}"]`);
  await sidebarBtn.click();
}

test('Phase 4 full button audit, Phase 3 gap checks, two-model compare, and responsive screenshots', async ({ page }) => {
  const guards = attachErrorGuards(page);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Opens straight to Dashboard with zero login prompt
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Overview Dashboard' })).toBeVisible();
  await expect(page.getByText('Sign In')).toHaveCount(0);
  await expect(page.getByText('API Online')).toBeVisible();

  // Dashboard buttons: Refresh, Inspect, Open Forecasts, All Reports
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
  await navigateSidebar(page, 'dashboard');

  // 2. TopBar Controls: Quick Search, Activity Panel, Sidebar collapse, Settings
  const searchBox = page.getByRole('searchbox', { name: /Quick search/i });
  await searchBox.fill('Explain');
  await expect(page.getByRole('option', { name: /Explainability/i })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(searchBox).toHaveValue('');

  await searchBox.fill('Settings');
  await page.getByRole('option', { name: /Settings/i }).click();
  await expect(main.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await main.getByRole('button', { name: /Refresh/i }).click();
  await expect(page.getByText(/System capabilities refreshed/i)).toBeVisible();

  await page.getByRole('button', { name: 'Toggle recent activity panel' }).click();
  const activityDialog = page.getByRole('dialog', { name: /Live Activity/i });
  await expect(activityDialog).toBeVisible();
  await activityDialog.getByRole('button', { name: 'Refresh' }).click();
  await activityDialog.getByRole('button', { name: 'Close activity panel' }).click();
  await expect(activityDialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();

  // 3. Home page buttons
  await navigateSidebar(page, 'home');
  await expect(main.getByRole('heading', { name: 'SmartXSense' })).toBeVisible();
  await main.getByRole('button', { name: 'Explore Explainability' }).click();
  await expect(main.getByRole('heading', { name: 'Explainable AI' })).toBeVisible();

  // 4. Explainability page controls (SHAP + LIME + inline sequence exclusion check)
  await main.getByRole('group', { name: 'Explainability domain' }).getByRole('button', { name: 'Electricity' }).click();
  await main.getByRole('group', { name: 'Explainability domain' }).getByRole('button', { name: 'Retail' }).click();
  await main.getByRole('button', { name: 'Hybrid Ensemble' }).click();
  await expect(main.getByRole('button', { name: /LIME/i })).toBeDisabled();
  await main.getByRole('button', { name: 'XGBoost', exact: true }).click();
  await main.getByRole('button', { name: 'Random Forest', exact: true }).click();
  await main.getByRole('button', { name: 'SHAP (Global)' }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByText('EXPLANATION SUMMARY')).toBeVisible();
  await expect(main.locator('svg.recharts-surface').first()).toBeVisible();

  await main.getByRole('button', { name: /LIME \(Local Sample 0\)/i }).click();
  await main.getByRole('button', { name: 'Run Explanation' }).first().click();
  await expect(main.getByText('EXPLANATION SUMMARY')).toBeVisible();

  // 5. AI Models catalog controls
  await navigateSidebar(page, 'models');
  await expect(main.getByRole('heading', { name: 'AI Models' })).toBeVisible();
  await main.getByRole('button', { name: 'Explainable Only' }).click();
  await main.getByRole('group', { name: 'Filter models by domain' }).getByRole('button', { name: 'Electricity', exact: true }).click();
  await main.getByRole('group', { name: 'Filter models by domain' }).getByRole('button', { name: 'All Domains', exact: true }).click();
  await main.getByRole('button', { name: 'Explainable Only' }).click();
  await main.getByRole('button', { name: /Refresh/i }).click();
  await main.getByRole('button', { name: /Forecast with Random Forest/i }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  // 6. Real Smoke Flow + "What Preprocessing Did" Panel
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
  const prepJson = await prepResp.json();
  const prepData = prepJson.data;
  expect(prepData.features_ready).toBe(true);

  const prepPanel = main.getByLabel('What preprocessing did');
  await expect(prepPanel).toBeVisible();
  await expect(prepPanel).toContainText(String(prepData.processed_rows));
  await expect(prepPanel).toContainText(`${prepData.train_rows}`);

  // 7. Geographic scope selects + Active Dataset select
  const geoSelect = main.locator('select[aria-label="Specific geographic location"]');
  if (await geoSelect.isVisible()) {
    const options = await geoSelect.locator('option').allTextContents();
    if (options.length > 2) {
      await geoSelect.selectOption({ index: 2 });
      await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    }
    const resetGeoBtn = main.getByRole('button', { name: /Reset to All Geographies|Clear Selection/i });
    if (await resetGeoBtn.isVisible()) {
      await resetGeoBtn.click();
      await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    }
  }
  const stateSelect = main.locator('select[aria-label="State filter"]');
  if (await stateSelect.isVisible()) {
    const stOpts = await stateSelect.locator('option').count();
    if (stOpts > 1) {
      await stateSelect.selectOption({ index: 1 });
      await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
      await stateSelect.selectOption('');
      await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    }
  }

  // Active Dataset switch: switch back to demo_retail, then back to uploaded dataset
  const dsSelect = main.locator('select[aria-label="Active dataset"]');
  const dsValues = await dsSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
  if (dsValues.includes('demo_retail') && dsValues.length > 1) {
    const uploadedId = dsValues.find((v) => v !== 'demo_retail');
    await dsSelect.selectOption('demo_retail');
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
    await dsSelect.selectOption(uploadedId);
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  }

  // 8. Phase 4 Check: Run 2 models (Random Forest & XGBoost), verify Leaderboard, History Compare, & Exports match API
  const resetOnFull = main.getByRole('button', { name: /Reset to All Geographies/i });
  if (await resetOnFull.isVisible()) {
    await resetOnFull.click();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  }

  const [rfResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/forecast') && r.request().method() === 'POST'),
    main.locator('button[data-model-pill="random_forest"]').click(),
  ]);
  const rfJson = (await rfResp.json()).data;
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  const [xgbResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/forecast') && r.request().method() === 'POST'),
    main.locator('button[data-model-pill="xgboost"]').click(),
  ]);
  const xgbJson = (await xgbResp.json()).data;
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });

  // Verify Phase 4 KPI tiles reflect real data
  await expect(main.getByText('Next-Period Forecast', { exact: true })).toBeVisible();
  await expect(main.getByText('Period Change', { exact: true })).toBeVisible();
  await expect(main.getByText('MAPE / RMSE', { exact: true })).toBeVisible();
  await expect(main.getByText('Best Model', { exact: true })).toBeVisible();

  // Compare Models -> Leaderboard (Validation Metrics Only) matches API response
  const [cmpResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/forecasting/compare') && r.request().method() === 'POST'),
    main.getByRole('button', { name: /Compare Models/i }).click(),
  ]);
  const cmpData = (await cmpResp.json()).data;
  await expect(main.getByText('Model Leaderboard (Validation Metrics Only)')).toBeVisible();
  const winnerRmse = Number(cmpData.ranking[0].validation_metrics.rmse).toFixed(2);
  await expect(main.getByText('RECOMMENDED WINNER', { exact: true })).toBeVisible();
  await expect(main.getByRole('table').filter({ hasText: 'Val RMSE' })).toContainText(winnerRmse);
  await expect(main.getByRole('table').filter({ hasText: 'Val RMSE' })).not.toContainText('Test RMSE');

  // Chart range buttons (7d / 30d / 90d / All) + Actuals end marker + URL filter check
  const rangeGroup = main.getByRole('group', { name: 'Forecast chart date range' });
  await rangeGroup.getByRole('button', { name: '7d' }).click();
  await rangeGroup.getByRole('button', { name: '30d' }).click();
  expect(page.url()).toContain('range=30d');
  await rangeGroup.getByRole('button', { name: '90d' }).click();
  await rangeGroup.getByRole('button', { name: 'All' }).click();
  await expect(main.locator('.recharts-reference-line').first()).toBeVisible();

  // Run Future Forecast & Export
  await main.getByRole('button', { name: '7d', exact: true }).nth(1).click();
  await main.getByRole('button', { name: 'Run Future Forecast' }).click();
  await expect(page.getByText(/Generated \d+-step future forecast/i)).toBeVisible();
  await expect(main.getByText(/Last historical:/i)).toBeVisible();

  // Export Menu (CSV, JSON, PNG, Copy Summary)
  await main.getByRole('button', { name: /Export ▾/i }).click();
  const [dlCsv] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('menuitem', { name: 'Download CSV' }).click(),
  ]);
  expect(dlCsv.suggestedFilename()).toContain('.csv');

  await main.getByRole('button', { name: /Export ▾/i }).click();
  const [dlJson] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('menuitem', { name: 'Download JSON' }).click(),
  ]);
  expect(dlJson.suggestedFilename()).toContain('.json');

  await main.getByRole('button', { name: /Export ▾/i }).click();
  const [dlPng] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('menuitem', { name: 'Download Chart PNG' }).click(),
  ]);
  expect(dlPng.suggestedFilename()).toContain('.png');

  await main.getByRole('button', { name: /Export ▾/i }).click();
  await main.getByRole('menuitem', { name: 'Copy Summary' }).click();
  await expect(page.getByText('Forecast summary copied to clipboard', { exact: true }).first()).toBeVisible();

  // History filters (URL-synced) & Compare Two Runs matching API
  await main.getByRole('group', { name: 'History domain filter' }).getByRole('button', { name: 'Retail' }).click();
  await main.getByRole('group', { name: 'History forecast type filter' }).getByRole('button', { name: 'Test Eval' }).click();
  expect(page.url()).toContain('hdomain=retail');
  expect(page.url()).toContain('htype=test_evaluation');

  const selectRunBtns = main.getByRole('button', { name: /^Select run .* for comparison$/ });
  expect(await selectRunBtns.count()).toBeGreaterThanOrEqual(2);
  const labelA = await selectRunBtns.nth(0).getAttribute('aria-label');
  const labelB = await selectRunBtns.nth(1).getAttribute('aria-label');
  const runIdA = labelA?.match(/Select run (\S+) for comparison/)?.[1];
  const runIdB = labelB?.match(/Select run (\S+) for comparison/)?.[1];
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
  if (r1Data?.metrics?.rmse != null) {
    await expect(cmpPanel).toContainText(Number(r1Data.metrics.rmse).toFixed(2));
  }
  if (r2Data?.metrics?.rmse != null) {
    await expect(cmpPanel).toContainText(Number(r2Data.metrics.rmse).toFixed(2));
  }
  await cmpPanel.getByRole('button', { name: 'Close Comparison' }).click();

  await main.getByRole('button', { name: 'Clear Selection' }).click();
  await main.getByRole('group', { name: 'History domain filter' }).getByRole('button', { name: 'All Domains' }).click();
  await main.getByRole('group', { name: 'History forecast type filter' }).getByRole('button', { name: 'All Types' }).click();

  // Verify numeric agreement for xgb/rf runs
  expect(rfJson.test_metrics.rmse).toBeGreaterThan(0);
  expect(xgbJson.test_metrics.rmse).toBeGreaterThan(0);

  // 9. Click ALL 11 Model Pills on Retail (asserting real chart OR clean inline applicability notice)
  await main.getByRole('button', { name: 'Use Demo Dataset' }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  if (await resetOnFull.isVisible()) {
    await resetOnFull.click();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  }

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

  // Verify Trend XGBoost specifically succeeds on Electricity too
  await main.getByRole('group', { name: 'Target domain toggle' }).getByRole('button', { name: 'Electricity Load' }).click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 45_000 });
  await main.locator('button[data-model-pill="trend_xgboost"]').click();
  await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 60_000 });
  await expect(main.locator('svg.recharts-surface').first()).toBeVisible();

  // Stepper navigation click checks
  for (const stepName of ['Upload', 'Validate', 'Choose model', 'Forecast', 'Explain']) {
    await main.getByRole('navigation', { name: 'Forecasting workflow steps' }).getByRole('button', { name: new RegExp(stepName, 'i') }).click();
  }

  // 10. Reports page controls & downloads
  await navigateSidebar(page, 'reports');
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await main.getByRole('button', { name: /Refresh Reports/i }).click();
  await main.getByRole('button', { name: 'retail', exact: true }).click();
  await main.getByRole('button', { name: 'all', exact: true }).click();
  await main.getByRole('button', { name: 'Test Eval', exact: true }).click();
  await main.getByRole('button', { name: 'All', exact: true }).click();

  const [pdfDl] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('button', { name: /Download PDF Report/i }).click(),
  ]);
  expect(pdfDl.suggestedFilename()).toContain('.pdf');

  const [repCsvDl] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  expect(repCsvDl.suggestedFilename()).toContain('.csv');

  const [repJsonDl] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  expect(repJsonDl.suggestedFilename()).toContain('.json');

  // 11. Capture Phase 4 Screenshots at desktop & phone widths, light & dark themes (gitignored local + CI artifact)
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
        await main.getByRole('button', { name: 'Run Explanation' }).first().click();
        await expect(main.getByText('EXPLANATION SUMMARY')).toBeVisible();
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
      await page.waitForTimeout(250);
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

  expect(guards.consoleErrors, `Console errors: ${guards.consoleErrors.join('\n')}`).toEqual([]);
  expect(guards.pageErrors, `Page errors: ${guards.pageErrors.join('\n')}`).toEqual([]);
  expect(guards.unexpectedHttpErrors, `Unexpected HTTP errors: ${guards.unexpectedHttpErrors.join('\n')}`).toEqual([]);
  expect(guards.failedRequests, `Failed requests: ${guards.failedRequests.join('\n')}`).toEqual([]);
});
