import { expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const SCREENSHOT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots', 'phase-7');
export const SAMPLE_RETAIL_CSV = path.join(ROOT_DIR, 'sample_data', 'retail_demo_synthetic.csv');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

export function attachErrorGuards(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const unexpectedHttpErrors = [];
  const applicability400s = [];
  const failedRequests = [];
  const createdDatasetIds = new Set();
  const createdRunIds = new Set();
  const _pendingTracks = [];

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
  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    const method = res.request().method();
    if (method === 'POST' && status === 201 && url.includes('/api/v1/datasets/upload')) {
      _pendingTracks.push(
        res.json().then((body) => {
          const id = body?.data?.dataset_id;
          if (id) createdDatasetIds.add(id);
        }).catch(() => {}),
      );
    }
    if (method === 'POST' && status === 200 && (url.includes('/api/v1/forecasting/forecast') || url.includes('/api/v1/forecasting/future'))) {
      _pendingTracks.push(
        res.json().then((body) => {
          const runId = body?.data?.history?.run_id;
          if (runId) createdRunIds.add(runId);
        }).catch(() => {}),
      );
    }
    if (status === 400 && (url.includes('/api/v1/forecasting/') || url.includes('/api/v1/explainability/'))) {
      applicability400s.push(`${status} ${url}`);
      return;
    }
    if (status >= 400) {
      unexpectedHttpErrors.push(`${status} ${url}`);
    }
  });
  page.on('requestfailed', (req) => {
    const reason = req.failure()?.errorText || 'failed';
    if (!reason.includes('ERR_ABORTED')) {
      failedRequests.push(`${reason} ${req.url()}`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    unexpectedHttpErrors,
    applicability400s,
    failedRequests,
    createdDatasetIds,
    createdRunIds,
    _pendingTracks,
  };
}

export async function ensureDomainHistoryRuns(request, guards, domains = ['retail', 'electricity']) {
  const histRes = await request.get('http://127.0.0.1:5000/api/v1/forecasting/history?limit=30');
  const histBody = histRes.ok() ? await histRes.json().catch(() => ({})) : {};
  const existing = new Set((histBody?.data?.runs || []).map((r) => String(r.domain || '').toLowerCase()));
  for (const domain of domains) {
    if (!existing.has(domain)) {
      const fcRes = await request.post('http://127.0.0.1:5000/api/v1/forecasting/forecast', {
        data: {
          domain,
          model: 'random_forest',
          dataset_id: domain === 'electricity' ? 'demo_electricity' : 'demo_retail',
          n_estimators: 8,
        },
      });
      if (fcRes.ok()) {
        const fcBody = await fcRes.json().catch(() => ({}));
        const runId = fcBody?.data?.history?.run_id;
        if (runId && guards?.createdRunIds) guards.createdRunIds.add(runId);
      }
    }
  }
}

export async function cleanupTestArtifacts(page, guards) {
  if (!guards) return;
  if (Array.isArray(guards._pendingTracks) && guards._pendingTracks.length > 0) {
    await Promise.allSettled(guards._pendingTracks);
    guards._pendingTracks.length = 0;
  }
  for (const runId of guards.createdRunIds || []) {
    try {
      await page.request.delete(`http://127.0.0.1:5000/api/v1/forecasting/history/${runId}`);
    } catch {
      // ignore cleanup failures after page teardown
    }
  }
  for (const dsId of guards.createdDatasetIds || []) {
    try {
      await page.request.delete(`http://127.0.0.1:5000/api/v1/datasets/${dsId}`);
    } catch {
      // ignore cleanup failures after page teardown
    }
  }
  guards.createdRunIds?.clear?.();
  guards.createdDatasetIds?.clear?.();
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
