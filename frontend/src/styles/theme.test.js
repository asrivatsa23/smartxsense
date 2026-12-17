import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { COLORS, MODEL_COLORS, alpha, modelColor, normalizeModelKey, trendMeta } from './theme.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(here, 'theme.css'), 'utf8');

// ─── alpha() ──────────────────────────────────────────────────────────────────
test('alpha converts legacy hex alpha to a percentage', () => {
  assert.equal(alpha(COLORS.primary, '44'), 'color-mix(in srgb, var(--c-primary) 26.7%, transparent)');
  assert.equal(alpha('red', 'FF'), 'color-mix(in srgb, red 100%, transparent)');
  assert.equal(alpha('red', '00'), 'color-mix(in srgb, red 0%, transparent)');
});

test('alpha accepts fractions and clamps bad input', () => {
  assert.equal(alpha('red', 0.25), 'color-mix(in srgb, red 25%, transparent)');
  assert.equal(alpha('red', 5), 'color-mix(in srgb, red 100%, transparent)');
  assert.equal(alpha('red', 'nope'), 'color-mix(in srgb, red 100%, transparent)');
});

// ─── model colours ────────────────────────────────────────────────────────────
test('model names map to fixed colours', () => {
  assert.equal(normalizeModelKey('Random Forest'), 'random_forest');
  assert.equal(normalizeModelKey('random_forest'), 'random_forest');
  assert.equal(normalizeModelKey('XGBoost'), 'xgboost');
  assert.equal(normalizeModelKey('Trend XGBoost'), 'trend_xgboost');
  assert.equal(normalizeModelKey('CNN-LSTM'), 'cnn_lstm');
  assert.equal(normalizeModelKey('lstm'), 'lstm');
  assert.equal(normalizeModelKey('ARIMA'), 'arima');
  assert.equal(normalizeModelKey('Hybrid'), 'hybrid');
  assert.equal(normalizeModelKey('something_new'), 'other');
  assert.equal(normalizeModelKey(undefined), 'other');
});

test('every model has a distinct colour variable defined in both themes', () => {
  const vars = Object.values(MODEL_COLORS);
  assert.equal(new Set(vars).size, vars.length);
  for (const v of vars) {
    const name = v.slice(4, -1); // var(--x) -> --x
    const defs = css.match(new RegExp(`${name}:`, 'g')) || [];
    assert.ok(defs.length >= 2, `${name} must be defined for dark and light`);
  }
  assert.equal(modelColor('cnn-lstm'), 'var(--m-cnn-lstm)');
});

// ─── trendMeta() ──────────────────────────────────────────────────────────────
test('trendMeta adds an icon, a word and a colour', () => {
  assert.deepEqual(trendMeta(5), { direction: 'up', icon: '▲', label: 'Increase', color: COLORS.success });
  assert.deepEqual(trendMeta(-5), { direction: 'down', icon: '▼', label: 'Decrease', color: COLORS.error });
  assert.equal(trendMeta(0).direction, 'flat');
  assert.equal(trendMeta('abc').direction, 'flat');
});

test('trendMeta flips good/bad when lower is better', () => {
  assert.equal(trendMeta(-3, { higherIsBetter: false }).color, COLORS.success); // error went down
  assert.equal(trendMeta(3, { higherIsBetter: false }).color, COLORS.error);
});

// ─── palette contrast (WCAG) read straight from theme.css ─────────────────────
function themeVars(selectorRegex) {
  const block = css.match(selectorRegex)?.[1] ?? '';
  const out = {};
  for (const [, k, v] of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[k] = v;
  return out;
}
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const themes = {
  dark: { ...themeVars(/:root,\s*:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/) },
  light: { ...themeVars(/:root\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/) },
};

for (const [name, v] of Object.entries(themes)) {
  test(`${name} theme: text is readable (>= 4.5:1) on page, card and inner boxes`, () => {
    for (const text of ['--text-primary', '--text-secondary', '--text-muted']) {
      for (const bg of ['--bg-dark', '--bg-card', '--bg-inner', '--bg-card-hover']) {
        const ratio = contrast(v[text], v[bg]);
        assert.ok(ratio >= 4.5, `${name} ${text} on ${bg} is ${ratio.toFixed(2)}:1`);
      }
    }
  });

  test(`${name} theme: control borders (>= 3:1) and button foregrounds (>= 4.5:1)`, () => {
    for (const bg of ['--bg-dark', '--bg-card', '--bg-inner']) {
      const ratio = contrast(v['--control-border'], v[bg]);
      assert.ok(ratio >= 3, `${name} --control-border on ${bg} is ${ratio.toFixed(2)}:1`);
    }
    const onPrimary = contrast(v['--on-primary'], v['--c-primary']);
    assert.ok(onPrimary >= 4.5, `${name} --on-primary on --c-primary is ${onPrimary.toFixed(2)}:1`);
    const onAccentText = contrast(v['--on-accent'], v['--c-accent-text']);
    assert.ok(onAccentText >= 4.5, `${name} --on-accent on --c-accent-text is ${onAccentText.toFixed(2)}:1`);
    assert.ok(contrast(v['--c-accent'], v['--bg-card']) >= 3, `${name} --c-accent on card must be >= 3:1`);
  });

  test(`${name} theme: text, status and model colours are readable (>= 4.5:1) on card and page`, () => {
    const keys = Object.keys(v).filter((k) => /^--(c-(primary|secondary|accent-text|success|warning|error|neutral)|m-)/.test(k));
    assert.ok(keys.length >= 12, 'expected brand + status + accent-text + error + model colours');
    for (const k of keys) {
      for (const bg of ['--bg-card', '--bg-dark', '--bg-inner']) {
        const ratio = contrast(v[k], v[bg]);
        assert.ok(ratio >= 4.5, `${name} ${k} on ${bg} is ${ratio.toFixed(2)}:1`);
      }
    }
  });
}
