// Shared design tokens for SmartXSense.
//
// COLORS holds CSS variable references (see theme.css), not hex values, so
// every inline style that uses it follows the active light/dark theme.
// Because values are `var(--x)` strings, the old `${COLORS.x}44` hex-alpha
// trick no longer works; use alpha(COLORS.x, '44') instead.
//
// This file is deliberately free of React/DOM imports so it can be unit tested
// with `node --test`.

export const COLORS = {
  primary: 'var(--c-primary)',
  primaryGlow: 'var(--c-primary-glow)',
  secondary: 'var(--c-secondary)',
  accent: 'var(--c-accent)', // amber: forecast/future lines, what-if line, holiday markers, fills
  accentText: 'var(--c-accent-text)', // dark amber in light mode for small text >= 4.5:1
  success: 'var(--c-success)', // green: increase / good / positive SHAP
  warning: 'var(--c-warning)', // orange: caution / notice
  error: 'var(--c-error)', // red: error / risk / decrease / negative SHAP
  neutral: 'var(--c-neutral)', // teal-grey
  onPrimary: 'var(--on-primary)',
  onAccent: 'var(--on-accent)',
  bg: {
    dark: 'var(--bg-dark)',
    card: 'var(--bg-card)',
    cardHover: 'var(--bg-card-hover)',
    cardHeader: 'var(--bg-card-header)',
    innerBox: 'var(--bg-inner)',
    border: 'var(--bg-border)',
    controlBorder: 'var(--control-border)',
    backdrop: 'var(--bg-backdrop)',
  },
  text: {
    primary: 'var(--text-primary)',
    secondary: 'var(--text-secondary)',
    muted: 'var(--text-muted)',
  },
};

export const FONT = {
  sans: 'var(--font-sans)',
  mono: 'var(--font-mono)',
};

export const SHADOW = {
  card: 'var(--shadow-card)',
  pop: 'var(--shadow-pop)',
  elev: 'var(--shadow-elev)',
};

/**
 * Transparent version of a colour.
 * `amount` is either the two-digit hex alpha used by the old code ('44', '1F')
 * or a fraction between 0 and 1 (0.25).
 * Works for var(--x) references and plain colours alike.
 */
export function alpha(color, amount) {
  let fraction;
  if (typeof amount === 'string' && /^[0-9a-fA-F]{2}$/.test(amount)) {
    fraction = parseInt(amount, 16) / 255;
  } else {
    fraction = Number(amount);
  }
  if (!Number.isFinite(fraction)) fraction = 1;
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 1000) / 10;
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}

// ─── Model colours ────────────────────────────────────────────────────────────
// One fixed colour per model, used in every chart, table and badge.
const MODEL_VARS = {
  random_forest: 'var(--m-random-forest)',
  xgboost: 'var(--m-xgboost)',
  trend_xgboost: 'var(--m-trend-xgboost)',
  arima: 'var(--m-arima)',
  lstm: 'var(--m-lstm)',
  cnn_lstm: 'var(--m-cnn-lstm)',
  hybrid: 'var(--m-hybrid)',
};

export const MODEL_COLORS = { ...MODEL_VARS, other: 'var(--m-other)' };

/** Normalise API/UI model names ("Random Forest", "cnn-lstm", "XGBoost") to a key. */
export function normalizeModelKey(name) {
  const key = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!key) return 'other';
  if (MODEL_VARS[key]) return key;
  // Order matters: check the more specific names first.
  if (key.includes('trend') && key.includes('xgb')) return 'trend_xgboost';
  if (key.includes('cnn')) return 'cnn_lstm';
  if (key.includes('lstm')) return 'lstm';
  if (key.includes('xgb')) return 'xgboost';
  if (key.includes('random') || key === 'rf') return 'random_forest';
  if (key.includes('arima')) return 'arima';
  if (key.includes('hybrid')) return 'hybrid';
  return 'other';
}

export function modelColor(name) {
  return MODEL_COLORS[normalizeModelKey(name)];
}

// ─── Direction cues (never rely on colour alone) ──────────────────────────────
/**
 * Colour + icon + word for a change in value.
 * `higherIsBetter` flips the good/bad colouring (e.g. error metrics: lower is better).
 */
export function trendMeta(delta, { higherIsBetter = true, epsilon = 1e-9 } = {}) {
  const value = Number(delta);
  if (!Number.isFinite(value) || Math.abs(value) <= epsilon) {
    return { direction: 'flat', icon: '▬', label: 'No change', color: COLORS.neutral };
  }
  const up = value > 0;
  const good = up === higherIsBetter;
  return {
    direction: up ? 'up' : 'down',
    icon: up ? '▲' : '▼',
    label: up ? 'Increase' : 'Decrease',
    color: good ? COLORS.success : COLORS.error,
  };
}
