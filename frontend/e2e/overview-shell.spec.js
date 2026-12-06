import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, setTheme, navigateSidebar } from './helpers.js';

test('Overview Dashboard redesign: Hero, 8-step guide, KPIs, Latest Forecast, Data Quality, Sortable Runs, Footer, Responsive', async ({ page }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Overview Dashboard' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'SmartXSense' })).toBeVisible();
  await expect(page.getByText('Sign In')).toHaveCount(0);
  await expect(page.getByText('API Online').first()).toBeVisible();

  // Refresh button
  await main.getByRole('button', { name: /Refresh/i }).first().click();
  await expect(page.getByText(/Dashboard summary refreshed/i)).toBeVisible();

  // Ensure at least one forecast run exists so populated KPIs, sparklines, chart & sortable table are verified even on clean DB
  if ((await main.locator('[data-kpi-card="total_runs"]').count()) === 0) {
    await main.getByRole('button', { name: /Start a forecast/i }).click();
    await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
    await navigateSidebar(page, 'dashboard');
    await expect(main.locator('[data-kpi-card="total_runs"]')).toBeVisible();
  }

  // 1. Hero CTAs
  await main.getByRole('button', { name: /Start a forecast/i }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  await main.getByRole('button', { name: 'Try the demo dataset' }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  // 2. 8-Step "How it works" guide (real statuses + button per card)
  const guide = main.getByLabel('How SmartXSense works');
  await expect(guide.getByTestId('workflow-progress-badge')).toContainText(/\/\s*8 steps complete/i);
  const stepExpectations = [
    { btn: 'Go to Upload', heading: 'SmartXSense Forecast Intelligence' },
    { btn: 'Validate Data', heading: 'SmartXSense Forecast Intelligence' },
    { btn: 'Preprocess', heading: 'SmartXSense Forecast Intelligence' },
    { btn: 'View Models', heading: 'AI Models' },
    { btn: 'Run Forecast', heading: 'SmartXSense Forecast Intelligence' },
    { btn: 'Explainability', heading: 'Explainable AI' },
    { btn: 'What-If & Bands', heading: 'SmartXSense Forecast Intelligence' },
    { btn: 'Reports & Export', heading: /Forecast Reports/i },
  ];
  for (const stepCheck of stepExpectations) {
    await guide.getByRole('button', { name: stepCheck.btn }).click();
    await expect(main.getByRole('heading', { name: stepCheck.heading }).first()).toBeVisible();
    await navigateSidebar(page, 'dashboard');
  }

  // 3. KPI row (4 cards + glossary tooltip)
  for (const key of ['total_runs', 'best_model', 'latest_test', 'datasets_uploaded']) {
    await expect(main.locator(`[data-kpi-card="${key}"]`)).toBeVisible();
  }
  const rmseHelp = main.locator('[data-kpi-card="best_model"]').getByRole('button', { name: 'Glossary definition for RMSE' });
  await rmseHelp.focus();
  await expect(page.getByRole('tooltip')).toContainText('Root Mean Squared Error');
  await page.keyboard.press('Escape');

  // 4. Latest Forecast chart + What Happened + Data Quality card
  const forecastSection = main.getByLabel('Latest forecast and dataset quality');
  await expect(forecastSection.getByRole('heading', { name: 'Latest forecast' })).toBeVisible();
  await expect(forecastSection.locator('[data-llm-spot="dashboard_insight"]')).toBeVisible();
  await expect(forecastSection.getByRole('heading', { name: /Data Quality & Preprocessing/i })).toBeVisible();

  await forecastSection.getByRole('button', { name: 'Open Forecasts →' }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  await main.getByLabel('Latest forecast and dataset quality').getByRole('button', { name: /Upload \/ Preprocess Data/i }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  // 5. Sortable Recent Forecast Runs table + Inspect + All Reports CTA
  const recentSection = main.getByLabel('Recent forecast runs');
  await recentSection.getByRole('button', { name: /Model/i }).click();
  await expect(recentSection.locator('th').filter({ hasText: 'Model' })).toHaveAttribute('aria-sort', /ascending|descending/);
  await recentSection.getByRole('button', { name: /Metric \/ Horizon/i }).click();
  await recentSection.getByRole('button', { name: /Time/i }).click();

  await recentSection.getByRole('button', { name: 'Inspect' }).first().click();
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  await main.getByLabel('Recent forecast runs').getByRole('button', { name: 'All Reports →' }).click();
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  // 6. Operational Footer strip links
  const footer = main.getByLabel('Dashboard operational status footer');
  await expect(footer.getByText(/API Online/i)).toBeVisible();
  await expect(footer.getByRole('link', { name: /API Docs/i })).toHaveAttribute('href', /\/api\/docs$/);

  await footer.getByRole('button', { name: 'Settings' }).click();
  await expect(main.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  await main.getByLabel('Dashboard operational status footer').getByRole('button', { name: 'Reports' }).click();
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  // 7. Tablet & Phone responsive overflow checks in dark + light themes
  for (const vp of [
    { width: 768, height: 1024, label: 'tablet' },
    { width: 390, height: 844, label: 'phone' },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ['dark', 'light']) {
      await setTheme(page, theme);
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Horizontal overflow on ${vp.label} (${theme}): ${overflow}px`).toBeLessThanOrEqual(2);
    }
  }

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

test('Phase 7: Drift Monitoring panel & OpenAPI /api/docs explorer', async ({ page, request }) => {
  const guards = attachErrorGuards(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: /Error Drift Monitoring & Retrain Advisory|Run-to-run error trend/i })).toBeVisible();
  await main.getByRole('button', { name: 'Retail', exact: true }).click();
  await main.getByRole('button', { name: 'All Domains', exact: true }).click();
  await main.getByLabel('Drift rolling window').selectOption('5');
  await main.getByRole('button', { name: /Check Drift/i }).click();

  const specRes = await request.get('http://127.0.0.1:5000/api/openapi.json');
  expect(specRes.ok()).toBeTruthy();
  const specJson = await specRes.json();
  expect(specJson.openapi).toBe('3.0.3');
  expect(specJson.paths['/api/v1/monitoring/drift']).toBeTruthy();

  await page.goto('http://127.0.0.1:5000/api/docs');
  await expect(page.getByRole('heading', { name: /SmartXSense/i })).toBeVisible();
  const driftEntry = page.getByText('/api/v1/monitoring/drift', { exact: true });
  await expect(driftEntry).toBeVisible();
  await driftEntry.click();
  await page.getByRole('button', { name: 'Try GET /api/v1/monitoring/drift' }).click();
  await expect(page.getByText(/200 OK/i).first()).toBeVisible();

  assertCleanGuards(guards);
});
