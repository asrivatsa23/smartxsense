import { test, expect } from '@playwright/test';
import {
  attachErrorGuards,
  assertCleanGuards,
  cleanupTestArtifacts,
  navigateSidebar,
  setTheme,
} from './helpers.js';

let activeGuards = null;
test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
});

test('Merged Domains navigation: single sidebar item, switch persistence, legacy URL redirects, keyboard nav, and uninterrupted per-domain state', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Sidebar shows ONE "Domains" item and ZERO separate "Retail" or "Electricity" sidebar items (expanded + collapsed)
  const nav = page.getByRole('navigation');
  await expect(nav.locator('button[data-nav-id="domains"]')).toHaveCount(1);
  await expect(nav.locator('button[data-nav-id="retail"]')).toHaveCount(0);
  await expect(nav.locator('button[data-nav-id="electricity"]')).toHaveCount(0);
  await expect(nav.getByRole('button', { name: 'Domains' })).toBeVisible();

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(nav.locator('button[data-nav-id="domains"]')).toHaveAttribute('title', 'Domains');
  await page.getByRole('button', { name: 'Expand sidebar' }).click();

  // 2. Old routes redirect cleanly to Domains with the matching domain selected
  await page.goto('/?page=electricity');
  await expect(page).toHaveURL(/page=domains/);
  await expect(page).toHaveURL(/domain=electricity/);
  const main = page.getByRole('main');
  await expect(main.getByRole('tab', { name: /Electricity/i })).toHaveAttribute('aria-selected', 'true');
  await expect(nav.locator('button[data-nav-id="domains"]')).toHaveAttribute('aria-current', 'page');

  await page.goto('/retail');
  await expect(page).toHaveURL(/page=domains/);
  await expect(page).toHaveURL(/domain=retail/);
  await expect(main.getByRole('tab', { name: /Retail/i })).toHaveAttribute('aria-selected', 'true');

  // 3. Keyboard accessibility (ArrowRight / ArrowLeft) + localStorage persistence across reload
  const switcher = main.getByTestId('domains-switcher');
  const retailTab = switcher.getByRole('tab', { name: /Retail/i });
  const elecTab = switcher.getByRole('tab', { name: /Electricity/i });
  await retailTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(elecTab).toHaveAttribute('aria-selected', 'true');
  await expect(elecTab).toBeFocused();
  await expect(page).toHaveURL(/domain=electricity/);

  // Navigate to Dashboard, then click sidebar "Domains" -> remembers Electricity
  await navigateSidebar(page, 'dashboard');
  await navigateSidebar(page, 'domains');
  await expect(elecTab).toHaveAttribute('aria-selected', 'true');

  // Full page reload without explicit &domain= still remembers Electricity
  await page.goto('/?page=domains');
  await expect(main.getByRole('tab', { name: /Electricity/i })).toHaveAttribute('aria-selected', 'true');

  // Switch back to Retail via ArrowLeft
  await elecTab.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(retailTab).toHaveAttribute('aria-selected', 'true');

  // 4. Deep links from Home ("Open Domains") & Dashboard ("Start a forecast →") land on Domains
  await navigateSidebar(page, 'home');
  await main.getByRole('button', { name: 'Open Domains' }).click();
  await expect(main.getByTestId('domains-switcher')).toBeVisible();

  await navigateSidebar(page, 'dashboard');
  await main.getByRole('button', { name: /Start a forecast/i }).click();
  await expect(main.getByTestId('domains-switcher')).toBeVisible();

  // 5. In-flight & per-domain state preservation across Retail <-> Electricity switch
  await retailTab.click();
  const retailPanel = main.locator('#domain-tabpanel-retail');
  await expect(retailPanel.locator('svg.recharts-surface').first()).toBeVisible({ timeout: 90_000 });
  await expect(retailPanel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });

  // Delay the upcoming retail XGBoost forecast slightly so switching happens strictly while in-flight
  let delayedRetailCallDone = false;
  await page.route('**/api/v1/forecasting/forecast', async (route) => {
    const raw = route.request().postData() || '{}';
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      body = {};
    }
    if (body.domain === 'retail' && body.model === 'xgboost') {
      await new Promise((r) => setTimeout(r, 1200));
      const resp = await route.fetch();
      const status = resp.status();
      delayedRetailCallDone = status === 200;
      await route.fulfill({ response: resp });
      return;
    }
    await route.continue();
  });

  // Trigger XGBoost on Retail and immediately switch to Electricity before Retail finishes
  await retailPanel.locator('button[data-model-pill="xgboost"]').click();
  await elecTab.click();

  const elecPanel = main.locator('#domain-tabpanel-electricity');
  await expect(elecPanel.locator('svg.recharts-surface').first()).toBeVisible({ timeout: 90_000 });
  await expect(elecPanel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  await elecPanel.locator('button[data-model-pill="random_forest"]').click();
  await expect(elecPanel.locator('button[data-model-pill="random_forest"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(elecPanel.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
  await expect(elecPanel.locator('svg.recharts-surface').first()).toBeVisible();

  // Wait for delayed Retail request to complete cleanly in background, then switch back to Retail
  await expect.poll(() => delayedRetailCallDone, { timeout: 25_000 }).toBe(true);
  await retailTab.click();
  await expect(retailPanel.locator('button[data-model-pill="xgboost"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(retailPanel.getByText(/Retail Sales Demand Forecast/i).first()).toBeVisible();
  await expect(retailPanel.locator('svg.recharts-surface').first()).toBeVisible();

  // Switching back to Electricity keeps its Random Forest selection and chart too
  await elecTab.click();
  await expect(elecPanel.locator('button[data-model-pill="random_forest"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(elecPanel.getByText(/Electricity System Load Forecast/i).first()).toBeVisible();

  await page.unroute('**/api/v1/forecasting/forecast');

  // 6. Phone viewport (390px) switch fits without horizontal overflow in dark & light themes
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['dark', 'light']) {
    await setTheme(page, theme);
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `Phone overflow in ${theme}: ${overflow}`).toBeLessThanOrEqual(1);
    const swBox = await switcher.boundingBox();
    expect(swBox && swBox.x + swBox.width <= 390, 'Domain switcher overflows 390px viewport').toBe(true);
  }

  assertCleanGuards(guards);
});
