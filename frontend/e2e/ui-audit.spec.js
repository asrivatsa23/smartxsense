import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots', 'phase-3');
const SAMPLE_RETAIL_CSV = path.join(ROOT_DIR, 'sample_data', 'retail_demo_synthetic.csv');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function attachErrorGuards(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  const failedRequests = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpErrors.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on('requestfailed', (req) => {
    const reason = req.failure()?.errorText || 'failed';
    // Ignore aborted requests cancelled intentionally when switching domains rapidly
    if (!reason.includes('ERR_ABORTED')) {
      failedRequests.push(`${reason} ${req.url()}`);
    }
  });

  return { consoleErrors, pageErrors, httpErrors, failedRequests };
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

test('Phase 3 full UI button audit, smoke flow, and responsive screenshots', async ({ page }) => {
  const guards = attachErrorGuards(page);

  console.log('[E2E] Opening app root...');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Opens straight to Dashboard with zero login prompt
  await expect(page.getByRole('heading', { name: 'Overview Dashboard' })).toBeVisible();
  console.log('[E2E] Dashboard visible');
  await expect(page.getByText('Sign In')).toHaveCount(0);
  await expect(page.getByText('API Online')).toBeVisible();

  // Dashboard buttons: Refresh, Open Forecasts, Inspect, All Reports
  await page.getByRole('button', { name: /Refresh/i }).first().click();
  await expect(page.getByText(/Dashboard summary refreshed/i)).toBeVisible();
  if ((await page.getByRole('button', { name: 'Inspect' }).count()) > 0) {
    await page.getByRole('button', { name: 'Inspect' }).first().click();
    await expect(page.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
    await navigateSidebar(page, 'dashboard');
  }
  await page.getByRole('button', { name: 'Open Forecasts →' }).click();
  await expect(page.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');
  await page.getByRole('button', { name: 'All Reports →' }).click();
  await expect(page.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  // 2. TopBar Controls: Quick Search, Activity Panel, Sidebar collapse, Theme Toggle
  const searchBox = page.getByRole('searchbox', { name: /Quick search/i });
  await searchBox.fill('Explain');
  await expect(page.getByRole('option', { name: /Explainability/i })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(searchBox).toHaveValue('');

  await searchBox.fill('Settings');
  await page.getByRole('option', { name: /Settings/i }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  // Settings Refresh
  await page.getByRole('button', { name: /Refresh/i }).click();
  await expect(page.getByText(/System capabilities refreshed/i)).toBeVisible();

  // API Online button & Activity Panel
  await page.getByRole('button', { name: 'Toggle recent activity panel' }).click();
  const activityDialog = page.getByRole('dialog', { name: /Live Activity/i });
  await expect(activityDialog).toBeVisible();
  await activityDialog.getByRole('button', { name: 'Refresh' }).click();
  await activityDialog.getByRole('button', { name: 'Close activity panel' }).click();
  await expect(activityDialog).toHaveCount(0);

  // Sidebar collapse & expand
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();

  // 3. Home page buttons
  await navigateSidebar(page, 'home');
  await expect(page.getByRole('heading', { name: 'SmartXSense' })).toBeVisible();
  await page.getByRole('button', { name: 'Explore Explainability' }).click();
  await expect(page.getByRole('heading', { name: 'Explainable AI' })).toBeVisible();

  // 4. Explainability page controls (SHAP + LIME + inline sequence exclusion check)
  const main = page.getByRole('main');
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

  // 6. Forecasting page: Real smoke test + Stepper + Segmented Toggle + Model Pills + Exports + History + Benchmark + Future
  await page.locator('input[aria-label="Upload dataset file"]').setInputFiles(SAMPLE_RETAIL_CSV);
  await page.locator('select[aria-label="Upload domain"]').selectOption('retail');

  await page.getByRole('button', { name: '1. Upload' }).click();
  await expect(page.getByText(/Uploaded retail_demo_synthetic\.csv/i).first()).toBeVisible();

  await page.getByRole('button', { name: '2. Validate' }).click();
  await expect(page.getByText(/validation: passed/i)).toBeVisible();

  await page.getByRole('button', { name: '3. Preprocess' }).click();
  await expect(page.getByText(/features_ready: yes/i)).toBeVisible();

  // Select Random Forest pill & run forecast
  await page.locator('button[data-model-pill="random_forest"]').click();
  await expect(page.getByText('Actual vs Predicted Demand Series (Held-Out Test Set)')).toBeVisible();
  await expect(page.locator('svg.recharts-surface').first()).toBeVisible();

  // Retrain + Compare + SHAP + Future Forecast + Exports + History
  await page.getByRole('button', { name: /Retrain/i }).click();
  await expect(page.locator('svg.recharts-surface').first()).toBeVisible();

  await main.getByRole('button', { name: /Compare Models/i }).click();
  await expect(main.getByText('RECOMMENDED WINNER', { exact: true })).toBeVisible();

  await main.getByRole('button', { name: /Recompute SHAP/i }).click();
  await expect(main.getByText('Attribution Summary:').first()).toBeVisible();

  await main.getByRole('button', { name: '7d' }).click();
  await main.getByRole('button', { name: 'Run Future Forecast' }).click();
  await expect(page.getByText(/Generated \d+-step future forecast/i)).toBeVisible();
  await expect(main.getByText(/Last historical:/i)).toBeVisible();

  const [testCsv] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('button', { name: 'Export CSV' }).first().click(),
  ]);
  expect(testCsv.suggestedFilename()).toContain('.csv');

  const [futureJson] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('button', { name: 'Export JSON' }).nth(1).click(),
  ]);
  expect(futureJson.suggestedFilename()).toContain('.json');

  await main.getByRole('button', { name: /Refresh History/i }).click();
  await main.getByRole('button', { name: 'Use Demo Dataset' }).click();
  await expect(main.getByText(/Retail Sales Demand Forecast/i).first()).toBeVisible();

  // Stepper navigation click checks
  for (const stepName of ['Upload', 'Validate', 'Choose model', 'Forecast', 'Explain']) {
    await main.getByRole('navigation', { name: 'Forecasting workflow steps' }).getByRole('button', { name: new RegExp(stepName, 'i') }).click();
  }

  // Domain segmented toggle check
  await main.getByRole('group', { name: 'Target domain toggle' }).getByRole('button', { name: 'Electricity Load' }).click();
  await expect(main.getByText(/Electricity System Load Forecast/i)).toBeVisible();
  await main.getByRole('group', { name: 'Target domain toggle' }).getByRole('button', { name: 'Retail Demand' }).click();
  await expect(main.getByText(/Retail Sales Demand Forecast/i)).toBeVisible();

  // 7. Reports page controls & downloads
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

  // 8. Capture Screenshots of EVERY page in light & dark, desktop & phone width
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
        await expect(main.getByRole('button', { name: '⚡ Run Forecast' })).toBeEnabled({ timeout: 45_000 });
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
      // Dismiss active toasts before clean full-page screenshot
      const closeButtons = page.getByRole('button', { name: 'Dismiss notification' });
      while ((await closeButtons.count()) > 0) {
        await closeButtons.first().click();
      }
      await page.waitForTimeout(250);
      if (vp.name === 'phone') {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `Horizontal overflow on ${route.id} (dark) at phone width`).toBeLessThanOrEqual(2);
      }
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${route.id}-${vp.name}-dark.png`),
        fullPage: true,
      });

      await setTheme(page, 'light');
      await page.waitForTimeout(250);
      if (vp.name === 'phone') {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (overflow > 2) {
          const offenders = await page.evaluate(() =>
            Array.from(document.querySelectorAll('*'))
              .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
              .slice(0, 6)
              .map((el) => `${el.tagName}.${el.className}:${Math.round(el.getBoundingClientRect().right)}`)
          );
          console.log(`[E2E] Overflow offenders on ${route.id} (light):`, offenders);
        }
        expect(overflow, `Horizontal overflow on ${route.id} (light) at phone width`).toBeLessThanOrEqual(2);
      }
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `${route.id}-${vp.name}-light.png`),
        fullPage: true,
      });
    }
  }

  // Verify zero console errors, zero uncaught page errors, zero 4xx/5xx HTTP errors, zero failed requests
  expect(guards.consoleErrors, `Console errors: ${guards.consoleErrors.join('\n')}`).toEqual([]);
  expect(guards.pageErrors, `Page errors: ${guards.pageErrors.join('\n')}`).toEqual([]);
  expect(guards.httpErrors, `HTTP errors: ${guards.httpErrors.join('\n')}`).toEqual([]);
  expect(guards.failedRequests, `Failed requests: ${guards.failedRequests.join('\n')}`).toEqual([]);
});
