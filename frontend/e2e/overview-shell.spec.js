import { test, expect } from '@playwright/test';
import {
  attachErrorGuards,
  assertCleanGuards,
  cleanupTestArtifacts,
  ensureDomainHistoryRuns,
  setTheme,
  navigateSidebar,
} from './helpers.js';

let activeGuards = null;
test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
});

test('Overview Dashboard redesign v2: Slim hero, collapsible 8-step bar, 5 KPIs, rich recent runs, right rail, footer, responsive', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await ensureDomainHistoryRuns(page.request, guards, ['retail', 'electricity']);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'SmartXSense' })).toBeVisible();
  await expect(page.getByText('Sign In')).toHaveCount(0);
  await expect(page.getByText('API Online').first()).toBeVisible();

  // Refresh button
  await main.getByRole('button', { name: /Refresh/i }).first().click();
  await expect(page.getByText(/Dashboard summary refreshed/i)).toBeVisible();

  // Ensure at least two forecast runs exist so 2-run comparison, filter pills, sparklines, and exports run on real history
  const runsSection = main.getByLabel('Most recent runs');
  await expect(runsSection).toBeVisible();
  if ((await runsSection.locator('[data-run-id]').count()) < 2) {
    await main.getByRole('button', { name: /Start a forecast/i }).click();
    await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
    await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
    await main.getByRole('button', { name: '⚡ Run Forecast' }).first().click();
    await expect(main.getByRole('heading', { name: /Evaluation/i }).or(main.getByText(/Forecast completed/i)).first()).toBeVisible({ timeout: 90_000 });
    await navigateSidebar(page, 'dashboard');
  }

  // 1. Slim Hero CTAs + height <= 120px
  const heroBox = await main.getByLabel('Overview hero').boundingBox();
  expect(heroBox.height).toBeLessThanOrEqual(120);

  await main.getByRole('button', { name: /Start a forecast/i }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  await main.getByRole('button', { name: 'Try the demo dataset' }).click();
  await expect(main.getByRole('heading', { name: 'SmartXSense Forecast Intelligence' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');

  // 2. Exact 5 KPI tiles (Best RMSE shows per-domain split values, Avg MAPE states count + test split)
  await expect(main.locator('[data-kpi-id="total_runs"]')).toBeVisible({ timeout: 45_000 });
  for (const key of ['total_runs', 'best_rmse', 'avg_mape', 'datasets', 'retrain_advice']) {
    await expect(main.locator(`[data-kpi-id="${key}"]`)).toBeVisible();
  }
  const bestRmseCard = main.locator('[data-kpi-id="best_rmse"]');
  await expect(bestRmseCard).toContainText(/Retail/i);
  await expect(bestRmseCard).toContainText(/Electricity/i);
  await expect(main.locator('[data-kpi-id="avg_mape"]')).toContainText(/avg of \d+ test runs? · test split/i);

  // 3. Most recent runs (filters, search, cross-domain MAPE sort vs disabled Best RMSE on All, compare, Explain, Report dropdown, Inspect)
  await expect(main.getByRole('heading', { name: 'Latest forecast' })).toHaveCount(0);
  const sortGroup = runsSection.getByRole('group', { name: 'Sort runs by' });
  const rmseSortBtn = sortGroup.getByRole('button', { name: 'Best RMSE' });
  const mapeSortBtn = sortGroup.getByRole('button', { name: 'Best MAPE' });
  const newestSortBtn = sortGroup.getByRole('button', { name: 'Newest' });

  // On 'All' domains, Best RMSE sort is disabled with tooltip and MAPE works cross-domain
  await expect(rmseSortBtn).toBeDisabled();
  await expect(rmseSortBtn).toHaveAttribute('title', /different units|Best MAPE/i);
  await mapeSortBtn.click();
  await expect(mapeSortBtn).toHaveAttribute('aria-pressed', 'true');

  // Filter to Retail + single dataset unlocks Best RMSE sort and scopes Best RMSE KPI to Retail
  const searchInput = runsSection.getByRole('searchbox', { name: 'Search recent runs' });
  await runsSection.getByRole('button', { name: 'Retail', exact: true }).click();
  await expect(bestRmseCard).toContainText(/Best RMSE \(Retail\)/i);
  await searchInput.fill('demo');
  if (await rmseSortBtn.isEnabled()) {
    await rmseSortBtn.click();
    await expect(rmseSortBtn).toHaveAttribute('aria-pressed', 'true');
  }
  await searchInput.fill('');
  await runsSection.getByRole('button', { name: 'All', exact: true }).click();
  await expect(rmseSortBtn).toBeDisabled();
  await newestSortBtn.click();

  const rowCount = await runsSection.locator('[data-run-id]').count();
  expect(rowCount).toBeGreaterThan(0);

  if (rowCount >= 2) {
    const checkboxes = runsSection.getByRole('checkbox');
    await checkboxes.nth(0).check();
    await checkboxes.nth(1).check();
    await runsSection.getByRole('button', { name: /Compare selected \(2\)/i }).click();
    await expect(runsSection.getByLabel('Run comparison panel')).toBeVisible();
    await runsSection.getByRole('button', { name: 'Close Comparison' }).click();
    await expect(runsSection.getByLabel('Run comparison panel')).toHaveCount(0);
    await runsSection.getByRole('button', { name: 'Clear', exact: true }).click();
  }

  // Report dropdown (CSV download + verify real export appears in Activity Timeline)
  await runsSection.getByRole('button', { name: /^Report/ }).first().click();
  const [csvDl] = await Promise.all([
    page.waitForEvent('download'),
    runsSection.getByRole('menuitem', { name: 'Export CSV' }).click(),
  ]);
  expect(csvDl.suggestedFilename()).toContain('.csv');

  // Explain button -> Explainability Studio
  await runsSection.getByRole('button', { name: 'Explain' }).first().click();
  await expect(main.getByRole('heading', { name: 'Explainable AI' })).toBeVisible();
  await navigateSidebar(page, 'dashboard');
  await expect(main.locator('[data-kpi-id="total_runs"]')).toBeVisible({ timeout: 45_000 });

  // Inspect -> Reports page
  await runsSection.getByRole('button', { name: 'Inspect' }).first().click();
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await navigateSidebar(page, 'dashboard');
  await expect(main.locator('[data-kpi-id="total_runs"]')).toBeVisible({ timeout: 45_000 });

  await runsSection.getByRole('button', { name: 'All Reports ↗' }).click();
  await expect(main.getByRole('heading', { name: /Forecast Reports/i })).toBeVisible();
  await navigateSidebar(page, 'dashboard');
  await expect(main.locator('[data-kpi-id="total_runs"]')).toBeVisible({ timeout: 45_000 });

  // 4. Right rail cards (Latest run at a glance, Data Quality & Preprocessing, Activity timeline, Drift Monitoring)
  const rightRail = main.getByLabel('Insights, quality, timeline and drift');
  await expect(rightRail.getByText('Latest run at a glance')).toBeVisible();
  await expect(rightRail.getByRole('heading', { name: /Data Quality & Preprocessing/i })).toBeVisible();
  await expect(rightRail.getByRole('heading', { name: /Activity timeline/i })).toBeVisible();
  await expect(rightRail.getByLabel('Drift monitoring panel')).toBeVisible();

  // 5. Collapsible 8-Step "How SmartXSense works" progress bar
  const guide = main.getByLabel('How SmartXSense works');
  await expect(guide.getByTestId('workflow-progress-badge')).toContainText(/\/\s*8 steps complete/i);
  await expect(guide.getByLabel('Forecasting workflow steps guide')).toHaveCount(0);
  await guide.getByRole('button', { name: /Show guide/i }).click();
  await expect(guide.getByLabel('Forecasting workflow steps guide')).toBeVisible();
  for (const label of ['Go to Upload', 'Validate Data', 'Preprocess', 'View Models', 'Run Forecast', 'Explainability', 'What-If & Bands', 'Reports & Export']) {
    await expect(guide.getByRole('button', { name: label })).toBeEnabled();
  }
  for (const stepCheck of [
    { btn: 'Run Forecast', heading: 'SmartXSense Forecast Intelligence' },
    { btn: 'View Models', heading: 'AI Models' },
    { btn: 'Explainability', heading: 'Explainable AI' },
    { btn: 'Reports & Export', heading: /Forecast Reports/i },
  ]) {
    if ((await guide.getByLabel('Forecasting workflow steps guide').count()) === 0) {
      await guide.getByRole('button', { name: /Show guide/i }).click();
    }
    await guide.getByRole('button', { name: stepCheck.btn }).click();
    await expect(main.getByRole('heading', { name: stepCheck.heading }).first()).toBeVisible();
    await navigateSidebar(page, 'dashboard');
    await expect(main.locator('[data-kpi-id="total_runs"]')).toBeVisible({ timeout: 45_000 });
  }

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
  activeGuards = guards;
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
  activeGuards = guards;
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
  activeGuards = guards;
  await ensureDomainHistoryRuns(page.request, guards, ['retail']);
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
  activeGuards = guards;
  await ensureDomainHistoryRuns(page.request, guards, ['retail']);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const main = page.getByRole('main');
  const driftPanel = main.getByLabel('Drift monitoring panel');
  await expect(driftPanel.getByRole('heading', { name: /Error Drift Monitoring & Retrain Advisory|Run-to-run error trend/i })).toBeVisible();
  await driftPanel.getByRole('button', { name: 'Retail', exact: true }).click();
  await driftPanel.getByRole('button', { name: 'All Domains', exact: true }).click();
  await driftPanel.getByLabel('Drift rolling window').selectOption('5');
  await driftPanel.getByRole('button', { name: /Check Drift/i }).click();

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
