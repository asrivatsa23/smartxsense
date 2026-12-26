import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHART_BAR_CURSOR,
  CHART_GRID_PROPS,
  CHART_LEGEND_STYLE,
  CHART_LINE_CURSOR,
  CHART_TOOLTIP_CONTENT_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_VALUE_STYLE,
  getChartTooltipProps,
} from './chartTokens.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const themeCss = fs.readFileSync(path.resolve(here, '../../styles/theme.css'), 'utf8');

function parseThemeVars(cssText) {
  const darkBlockMatch = cssText.match(/:root,\s*:root\[data-theme='dark'\]\s*\{([\s\S]*?)\}/);
  const lightBlockMatch = cssText.match(/:root\[data-theme='light'\]\s*\{([\s\S]*?)\}/);
  assert.ok(darkBlockMatch && lightBlockMatch, 'theme.css must define both dark and light token blocks');

  const extract = (block) => {
    const map = {};
    for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      map[m[1]] = m[2].trim();
    }
    return map;
  };
  return {
    dark: extract(darkBlockMatch[1]),
    light: extract(lightBlockMatch[1]),
  };
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '').trim();
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance([r, g, b]) {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('shared bar and line cursor tokens avoid default solid gray and stay in Ocean Teal bounds', () => {
  assert.equal(CHART_BAR_CURSOR.fill, 'var(--chart-bar-cursor)');
  assert.equal(CHART_BAR_CURSOR.stroke, 'none');
  assert.equal(CHART_LINE_CURSOR.stroke, 'var(--chart-line-cursor)');
  assert.equal(CHART_LINE_CURSOR.strokeDasharray, '4 4');

  const vars = parseThemeVars(themeCss);
  for (const mode of ['dark', 'light']) {
    const cursorVal = vars[mode]['--chart-bar-cursor'];
    assert.ok(cursorVal && cursorVal.startsWith('rgba('), `${mode} --chart-bar-cursor must use rgba()`);
    assert.ok(!cursorVal.includes('#ccc'), `${mode} bar cursor must not use #ccc`);
    const alphaMatch = cursorVal.match(/,\s*([0-9.]+)\s*\)$/);
    assert.ok(alphaMatch, `${mode} bar cursor must include alpha`);
    const alphaVal = Number(alphaMatch[1]);
    if (mode === 'dark') {
      assert.ok(alphaVal >= 0.08 && alphaVal <= 0.12, `dark bar cursor alpha ${alphaVal} must be in 8-12%`);
    } else {
      assert.ok(alphaVal >= 0.06 && alphaVal <= 0.10, `light bar cursor alpha ${alphaVal} must be in 6-10%`);
    }
  }
});

test('getChartTooltipProps explicitly sets contentStyle, labelStyle, itemStyle and cursor per chart type', () => {
  const barProps = getChartTooltipProps('bar');
  assert.equal(barProps.cursor, CHART_BAR_CURSOR);
  assert.equal(barProps.contentStyle, CHART_TOOLTIP_CONTENT_STYLE);
  assert.equal(barProps.labelStyle, CHART_TOOLTIP_LABEL_STYLE);
  assert.equal(barProps.itemStyle, CHART_TOOLTIP_ITEM_STYLE);
  assert.deepEqual(barProps.position, { y: 2 });

  const lineProps = getChartTooltipProps('line');
  assert.equal(lineProps.cursor, CHART_LINE_CURSOR);
  assert.equal(lineProps.contentStyle, CHART_TOOLTIP_CONTENT_STYLE);
  assert.equal(lineProps.labelStyle, CHART_TOOLTIP_LABEL_STYLE);
  assert.equal(lineProps.itemStyle, CHART_TOOLTIP_ITEM_STYLE);

  assert.equal(CHART_TOOLTIP_VALUE_STYLE.color, 'var(--text-primary)');
  assert.equal(CHART_TOOLTIP_VALUE_STYLE.fontWeight, 700);
  assert.equal(CHART_GRID_PROPS.stroke, 'var(--bg-border)');
  assert.equal(CHART_LEGEND_STYLE.color, 'var(--text-secondary)');
});

test('tooltip text tokens achieve >= 4.5:1 contrast against tooltip card surface in both dark and light themes', () => {
  const vars = parseThemeVars(themeCss);
  for (const mode of ['dark', 'light']) {
    const bg = vars[mode]['--bg-card'];
    const titleRatio = contrastRatio(vars[mode]['--text-primary'], bg);
    const labelRatio = contrastRatio(vars[mode]['--text-muted'], bg);
    const secondaryRatio = contrastRatio(vars[mode]['--text-secondary'], bg);

    assert.ok(titleRatio >= 4.5, `${mode} tooltip title/value contrast ${titleRatio.toFixed(2)}:1 must be >= 4.5:1`);
    assert.ok(labelRatio >= 4.5, `${mode} tooltip muted label contrast ${labelRatio.toFixed(2)}:1 must be >= 4.5:1`);
    assert.ok(secondaryRatio >= 4.5, `${mode} legend contrast ${secondaryRatio.toFixed(2)}:1 must be >= 4.5:1`);
  }
});
