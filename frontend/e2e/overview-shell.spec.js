import { test, expect } from '@playwright/test';
import { attachErrorGuards, assertCleanGuards, setTheme, navigateSidebar } from './helpers.js';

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
