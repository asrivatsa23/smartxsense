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

function parseRgb(str) {
  const m = String(str || '').match(/rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+))?\s*\)/i);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function luminance({ r, g, b }) {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function hoverAndInspect(page, locator, { fracX = 0.5, fracY = 0.5 } = {}) {
  const wrap = locator.locator('xpath=ancestor::div[contains(@class,"recharts-wrapper")][1]');
  const tipWrap = wrap.locator('.recharts-tooltip-wrapper');
  await wrap.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  await page.waitForTimeout(600);

  for (let attempt = 0; attempt < 3; attempt++) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('Expected chart element bounding box');
    await page.mouse.move(Math.max(2, box.x - 16), Math.max(2, box.y - 16));
    const tx = box.x + box.width * Math.min(0.85, Math.max(0.15, fracX + attempt * 0.05));
    const ty = box.y + box.height * Math.min(0.85, Math.max(0.15, fracY));
    await page.mouse.move(tx, ty, { steps: 6 });
    try {
      await tipWrap.waitFor({ state: 'visible', timeout: 2500 });
      break;
    } catch (err) {
      if (attempt === 2) throw err;
      await wrap.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      await page.waitForTimeout(400);
    }
  }
  return wrap.evaluate((root) => {
    const tip = root.querySelector('.sx-chart-tooltip');
    const titleEl = root.querySelector('.sx-chart-tooltip-title');
    const labelEl = root.querySelector('.sx-chart-tooltip-label');
    const valEl = root.querySelector('.sx-chart-tooltip-value');
    const cursorEl = root.querySelector('.recharts-tooltip-cursor');
    const bars = Array.from(root.querySelectorAll('.recharts-bar-rectangle path')).map((p) => {
      const r = p.getBoundingClientRect();
      return {
        width: r.width,
        height: r.height,
        opacity: Number(window.getComputedStyle(p).opacity),
        strokeWidth: Number(p.getAttribute('stroke-width') || 0),
      };
    });
    return {
      bg: tip ? window.getComputedStyle(tip).backgroundColor : null,
      titleColor: titleEl ? window.getComputedStyle(titleEl).color : null,
      labelColor: labelEl ? window.getComputedStyle(labelEl).color : null,
      valColor: valEl ? window.getComputedStyle(valEl).color : null,
      titleText: titleEl?.textContent?.trim() || '',
      labelText: labelEl?.textContent?.trim() || '',
      valText: valEl?.textContent?.trim() || '',
      cursorFill: cursorEl ? window.getComputedStyle(cursorEl).fill : null,
      cursorStroke: cursorEl ? window.getComputedStyle(cursorEl).stroke : null,
      cursorDash: cursorEl ? window.getComputedStyle(cursorEl).strokeDasharray : null,
      bars,
    };
  });
}

test('Ocean Teal chart tooltips and cursors follow dark/light theme across bar, line, and XAI charts', async ({ page }) => {
  const guards = attachErrorGuards(page);
  activeGuards = guards;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  for (const theme of ['dark', 'light']) {
    await setTheme(page, theme);

    // 1. Forecasts Compare Models bar chart + line chart
    await navigateSidebar(page, 'forecast');
    const main = page.getByRole('main');
    await expect(main.locator('svg.recharts-surface').first()).toBeVisible({ timeout: 90_000 });
    await expect(main.getByRole('button', { name: /Compare Models/i })).toBeEnabled({ timeout: 90_000 });
    await main.getByRole('button', { name: /Compare Models/i }).click();

    const rankedCard = main.locator('[aria-label="Auto Select explanation"]');
    await expect(rankedCard.locator('.recharts-bar-rectangle').first()).toBeVisible({ timeout: 90_000 });
    const barInfo = await hoverAndInspect(page, rankedCard.locator('.recharts-bar-rectangle').nth(1));

    expect(barInfo.cursorFill).not.toBe('rgb(204, 204, 204)');
    expect(barInfo.cursorFill).toMatch(/rgba\(/);
    expect(barInfo.bars.every((b) => b.opacity > 0.9 && b.width > 0 && b.height > 0)).toBe(true);
    expect(barInfo.bars.some((b) => b.strokeWidth >= 2)).toBe(true);
    expect(barInfo.titleText.length).toBeGreaterThan(0);
    expect(barInfo.labelText).toContain('Val RMSE');
    expect(barInfo.valText.length).toBeGreaterThan(0);

    const bgRgb = parseRgb(barInfo.bg);
    expect(contrastRatio(parseRgb(barInfo.titleColor), bgRgb)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseRgb(barInfo.labelColor), bgRgb)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseRgb(barInfo.valColor), bgRgb)).toBeGreaterThanOrEqual(4.5);

    const lineCard = main.getByText('Actual vs Predicted Demand Series').locator('xpath=ancestor::div[contains(@class,"sx-card")][1]');
    const lineInfo = await hoverAndInspect(page, lineCard.locator('svg.recharts-surface').first(), { fracX: 0.52, fracY: 0.45 });
    expect(lineInfo.cursorStroke).not.toBe('rgb(204, 204, 204)');
    expect(lineInfo.cursorDash).toContain('4');

    // 2. Explainability Global SHAP horizontal bar chart
    await navigateSidebar(page, 'xai');
    await main.getByRole('button', { name: 'SHAP (Global)' }).click();
    await main.getByRole('button', { name: 'Run Explanation' }).click();
    const xaiCard = main.getByText(/Global SHAP Drivers/i).locator('xpath=ancestor::div[contains(@class,"sx-card")][1]');
    await expect(xaiCard.locator('.recharts-bar-rectangle').first()).toBeVisible({ timeout: 60_000 });
    const xaiInfo = await hoverAndInspect(page, xaiCard.locator('.recharts-bar-rectangle').first());
    expect(xaiInfo.cursorFill).not.toBe('rgb(204, 204, 204)');
    const xaiBg = parseRgb(xaiInfo.bg);
    expect(contrastRatio(parseRgb(xaiInfo.titleColor), xaiBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseRgb(xaiInfo.labelColor), xaiBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseRgb(xaiInfo.valColor), xaiBg)).toBeGreaterThanOrEqual(4.5);
  }

  assertCleanGuards(guards);
});
