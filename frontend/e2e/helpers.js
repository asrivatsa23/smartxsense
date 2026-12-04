import { expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const SCREENSHOT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots', 'phase-5c');
export const SAMPLE_RETAIL_CSV = path.join(ROOT_DIR, 'sample_data', 'retail_demo_synthetic.csv');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

export function attachErrorGuards(page) {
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

export function assertCleanGuards(guards) {
  expect(guards.pageErrors, `Page errors: ${guards.pageErrors.join('\n')}`).toEqual([]);
  expect(guards.unexpectedHttpErrors, `HTTP >=400 errors: ${guards.unexpectedHttpErrors.join('\n')}`).toEqual([]);
  expect(guards.failedRequests, `Failed requests: ${guards.failedRequests.join('\n')}`).toEqual([]);
  expect(guards.consoleErrors, `Console errors: ${guards.consoleErrors.join('\n')}`).toEqual([]);
}

export async function setTheme(page, targetTheme) {
  const current = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  if (current !== targetTheme) {
    await page.getByRole('button', { name: /Switch to (light|dark) theme/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', targetTheme);
  }
}

export async function navigateSidebar(page, navId) {
  const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
  if (await menuBtn.isVisible()) {
    await menuBtn.click();
  }
  await page.locator(`button[data-nav-id="${navId}"]`).click();
}
