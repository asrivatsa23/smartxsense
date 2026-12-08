import { test, expect } from '@playwright/test';
import path from 'path';
import {
  attachErrorGuards,
  assertCleanGuards,
  cleanupTestArtifacts,
  ensureDomainHistoryRuns,
  setTheme,
  navigateSidebar,
  SCREENSHOT_DIR,
} from './helpers.js';

let activeGuards = null;
test.afterEach(async ({ page }) => {
  await cleanupTestArtifacts(page, activeGuards);
  activeGuards = null;
});

test('Responsive screenshots (desktop + phone, dark + light) with zero horizontal overflow', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await ensureDomainHistoryRuns(page.request, guards, ['retail']);
  await page.goto('/');
  const main = page.getByRole('main');

  const routes = [
    { id: 'home', heading: 'SmartXSense' },
    { id: 'dashboard', heading: 'SmartXSense' },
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
      if (route.id === 'dashboard') {
        await expect(main.getByLabel('How SmartXSense works')).toBeVisible();
        await expect(main.getByLabel('Most recent runs')).toBeVisible();
        await expect(main.getByLabel('Dashboard operational status footer')).toContainText(/API Online/i);
        await expect(main.locator('.sx-skeleton')).toHaveCount(0, { timeout: 60_000 });
      }
      if (['retail', 'electricity', 'forecast'].includes(route.id)) {
        await expect(main.getByRole('button', { name: '⚡ Run Forecast' }).first()).toBeEnabled({ timeout: 90_000 });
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
