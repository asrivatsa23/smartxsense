/**
 * Pure deterministic analytics helpers for Phase 5 Explainability & Confidence UI.
 * Every calculation transforms real backend SHAP, LIME, and validation error outputs
 * without inventing metrics or missing values.
 */

export const FEATURE_GROUP_META = {
  lags: { id: 'lags', label: 'Lags' },
  rolling_ewma: { id: 'rolling_ewma', label: 'Rolling / EWMA' },
  calendar: { id: 'calendar', label: 'Calendar' },
  holidays: { id: 'holidays', label: 'Holidays' },
  price_promo: { id: 'price_promo', label: 'Price / Promo' },
  other: { id: 'other', label: 'Other' },
};

const GROUP_ORDER = ['lags', 'rolling_ewma', 'calendar', 'holidays', 'price_promo', 'other'];

/**
 * Classify a raw feature name into one of 6 forecasting semantic groups.
 */
export function classifyFeatureGroup(rawName) {
  const s = String(rawName || '').toLowerCase().trim();
  if (/holiday|festival|diwali|eid|xmas|christmas|new_year/.test(s)) {
    return FEATURE_GROUP_META.holidays;
  }
  if (/price|promo|discount|cpi|markdown|offer|elastic/.test(s)) {
    return FEATURE_GROUP_META.price_promo;
  }
  if (/rolling|ewma|ewm|moving_avg|\bma_\d+|\bema\b/.test(s)) {
    return FEATURE_GROUP_META.rolling_ewma;
  }
  if (/(?:^|_)lag(?:_?\d+)?$|_lag_|\bprev_\d+/.test(s)) {
    return FEATURE_GROUP_META.lags;
  }
  if (/day_of_week|dayofweek|is_weekend|weekend|quarter|month|week_of_year|\bweek\b|\bday\b|\byear\b|\bhour\b|\bdow\b|\bwoy\b|\bmoy\b|^sin_|^cos_|season/.test(s)) {
    return FEATURE_GROUP_META.calendar;
  }
  return FEATURE_GROUP_META.other;
}

/**
 * Sum absolute SHAP attributions per feature group strictly from real SHAP values.
 *
 * @param {Array<{ rawFeature?: string, feature?: string, value?: number, absValue?: number }>} attributions
 */
export function groupFeatureAttributions(attributions = []) {
  const buckets = Object.fromEntries(
    GROUP_ORDER.map((id) => [
      id,
      {
        groupId: id,
        label: FEATURE_GROUP_META[id].label,
        importance: 0,
        featureCount: 0,
        topFeatures: [],
      },
    ]),
  );

  for (const item of attributions || []) {
    const raw = item.rawFeature || item.feature || '';
    const absVal = item.absValue != null
      ? Math.abs(Number(item.absValue))
      : Math.abs(Number(item.value ?? item.importance ?? 0));
    if (!Number.isFinite(absVal)) continue;

    const grp = classifyFeatureGroup(raw);
    const bucket = buckets[grp.id];
    bucket.importance += absVal;
    bucket.featureCount += 1;
    bucket.topFeatures.push({ name: item.feature || raw, absValue: absVal });
  }

  return Object.values(buckets)
    .filter((b) => b.featureCount > 0)
    .map((b) => ({
      ...b,
      importance: Number(b.importance.toFixed(6)),
      topFeatures: b.topFeatures.sort((a, c) => c.absValue - a.absValue).slice(0, 4),
    }))
    .sort((a, b) => b.importance - a.importance);
}

/**
 * Extract the underlying feature key from a LIME tabular condition string,
 * e.g. "600.00 < ewma_3 <= 650.00" or "category=Electronics <= 0.00" -> "ewma_3" / "category".
 */
export function extractLimeBaseFeature(ruleText, knownRawFeatures = []) {
  const rawRule = String(ruleText || '').trim();
  const knownLower = new Map(
    (knownRawFeatures || []).map((f) => [String(f).toLowerCase(), String(f)]),
  );

  // Exact or substring match prioritizing longer feature identifiers first
  const sortedKnown = [...knownLower.entries()].sort((a, b) => b[0].length - a[0].length);
  const ruleLower = rawRule.toLowerCase();
  for (const [kLower, kOrig] of sortedKnown) {
    const escaped = kLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[^a-z0-9_])${escaped}(?:$|[^a-z0-9_])`);
    if (re.test(ruleLower)) {
      return kOrig;
    }
  }

  // Fallback parser for conditions like "val1 < feat <= val2" or "feat > val"
  const middle = rawRule.match(/<\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*[<>]=?/);
  if (middle) return middle[1];
  const leading = rawRule.match(/^([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*[=<>!]|\s*$)/);
  if (leading) return leading[1];
  return rawRule.split(/\s+/)[0] || rawRule;
}

function averageRanks(values) {
  const indexed = values.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
  const ranks = new Array(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
      j += 1;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let p = i; p <= j; p += 1) {
      ranks[indexed[p].idx] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

function pearsonCorr(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom < 1e-12) return null;
  return num / denom;
}

/**
 * Compute real Top-K overlap, Spearman rank correlation (on |attribution|),
 * and sign agreement between SHAP local contributions and LIME local weights.
 */
export function computeShapLimeAgreement(shapItems = [], limeItems = [], knownRawFeatures = [], topK = 5) {
  const shapMap = new Map();
  for (const item of shapItems) {
    const key = String(item.rawFeature || item.feature || '').toLowerCase();
    if (!key) continue;
    shapMap.set(key, {
      key,
      label: item.feature || item.rawFeature,
      value: Number(item.value ?? 0),
      absValue: Math.abs(Number(item.value ?? item.absValue ?? 0)),
    });
  }

  // LIME may split categorical one-hot values into multiple rules sharing the same base feature;
  // aggregate signed sums and track maximum/sum absolute magnitude per base feature.
  const limeMap = new Map();
  for (const item of limeItems) {
    const base = extractLimeBaseFeature(item.rawFeature || item.feature, knownRawFeatures);
    const key = String(base).toLowerCase();
    const val = Number(item.value ?? item.weight ?? 0);
    const prev = limeMap.get(key) || { key, label: base, value: 0, absValue: 0 };
    limeMap.set(key, {
      key,
      label: prev.label,
      value: prev.value + val,
      absValue: prev.absValue + Math.abs(val),
    });
  }

  const shapTop = [...shapMap.values()].sort((a, b) => b.absValue - a.absValue).slice(0, topK);
  const limeTop = [...limeMap.values()].sort((a, b) => b.absValue - a.absValue).slice(0, topK);

  const limeTopKeys = new Set(limeTop.map((x) => x.key));
  const sharedTop = shapTop.filter((x) => limeTopKeys.has(x.key)).map((x) => x.label);
  const effectiveK = Math.min(topK, shapTop.length, limeTop.length);

  const commonKeys = [...shapMap.keys()].filter((k) => limeMap.has(k));
  let rankCorrelation = null;
  if (commonKeys.length >= 2) {
    const shapRanks = averageRanks(commonKeys.map((k) => shapMap.get(k).absValue));
    const limeRanks = averageRanks(commonKeys.map((k) => limeMap.get(k).absValue));
    rankCorrelation = pearsonCorr(shapRanks, limeRanks);
  }

  let comparableSigns = 0;
  let sameSign = 0;
  for (const k of commonKeys) {
    const sVal = shapMap.get(k).value;
    const lVal = limeMap.get(k).value;
    if (Math.abs(sVal) > 1e-12 && Math.abs(lVal) > 1e-12) {
      comparableSigns += 1;
      if ((sVal > 0 && lVal > 0) || (sVal < 0 && lVal < 0)) {
        sameSign += 1;
      }
    }
  }

  return {
    effectiveK,
    overlapCount: sharedTop.length,
    overlapPct: effectiveK > 0 ? Math.round((sharedTop.length / effectiveK) * 100) : null,
    sharedTopFeatures: sharedTop,
    commonFeatureCount: commonKeys.length,
    rankCorrelation: rankCorrelation !== null ? Number(rankCorrelation.toFixed(3)) : null,
    signAgreementPct: comparableSigns > 0 ? Math.round((sameSign / comparableSigns) * 100) : null,
  };
}

/**
 * Deterministic plain-English "Why this forecast?" template built strictly from real SHAP values.
 */
export function buildWhyForecastSummary({
  attributions = [],
  isLocal = false,
  sampleTimestamp = null,
  seriesLabel = null,
  sampleIndex = 0,
  model = '',
  targetTransform = 'none',
}) {
  const modelLabel = String(model || 'Model').replace(/_/g, ' ');
  if (!attributions || attributions.length === 0) {
    return {
      headline: `No attribution drivers loaded yet for ${modelLabel}.`,
      upDrivers: [],
      downDrivers: [],
      text: 'Run Explanation to compute the top real SHAP drivers pushing demand up or pulling it down.',
    };
  }

  if (!isLocal) {
    const topGlobal = attributions.slice(0, 3);
    const listStr = topGlobal
      .map((item) => `${item.feature} (${item.absValue.toFixed(4)})`)
      .join(', ');
    return {
      headline: `Top global drivers for ${modelLabel} across the validation set`,
      upDrivers: topGlobal,
      downDrivers: [],
      text: `${listStr} had the highest average |SHAP| impact overall. Switch to SHAP (Local Waterfall) to inspect the exact positive (upward) and negative (downward) drivers for a specific forecast date.`,
    };
  }

  const upDrivers = attributions.filter((a) => a.value > 0).sort((a, b) => b.value - a.value).slice(0, 3);
  const downDrivers = attributions.filter((a) => a.value < 0).sort((a, b) => a.value - b.value).slice(0, 3);
  const tsWithSeries = sampleTimestamp
    ? (seriesLabel ? `${sampleTimestamp} · ${seriesLabel}` : sampleTimestamp)
    : (seriesLabel || null);
  const rowLabel = tsWithSeries ? `${tsWithSeries} (Sample #${sampleIndex})` : `Sample #${sampleIndex}`;
  const upText = upDrivers.length > 0
    ? `Pushed higher by ${upDrivers.map((d) => `${d.feature} (+${d.value.toFixed(4)})`).join(', ')}.`
    : 'No positive upward drivers observed on this sample.';
  const downText = downDrivers.length > 0
    ? `Pulled lower by ${downDrivers.map((d) => `${d.feature} (${d.value.toFixed(4)})`).join(', ')}.`
    : 'No negative downward drivers observed on this sample.';
  const spaceNote = targetTransform === 'log1p' ? ' (contributions measured in log1p model space)' : '';

  return {
    headline: `Why ${modelLabel} produced this forecast for ${rowLabel}`,
    upDrivers,
    downDrivers,
    text: `${upText} ${downText}${spaceNote}`.trim(),
  };
}

/**
 * Deterministic validation-error Confidence fallback matching docs/ML_API_CONTRACT.md.
 * Never invents confidence when validation metrics are missing.
 */
export function deriveConfidenceFromValidation(validationMetrics) {
  const formula = 'High: val error <=10% & R²>=0.75; Medium: <=25% & R²>=0.35; Low: otherwise (Unavailable if missing)';
  if (!validationMetrics || typeof validationMetrics !== 'object') {
    return { level: 'Unavailable', formula, reason: 'Validation metrics are unavailable.' };
  }
  const candidates = [
    ['WAPE', validationMetrics.wape],
    ['MAPE', validationMetrics.mape],
    ['SMAPE', validationMetrics.smape],
  ];
  const found = candidates.find(([, v]) => v != null && Number.isFinite(Number(v)) && Number(v) >= 0);
  if (!found) {
    return { level: 'Unavailable', formula, reason: 'Validation percentage error is missing.' };
  }
  const [metricName, rawVal] = found;
  const num = Number(rawVal);
  const errorPct = num <= 2.0 ? num * 100.0 : num;
  const r2 = validationMetrics.r2 != null && Number.isFinite(Number(validationMetrics.r2))
    ? Number(validationMetrics.r2)
    : null;

  let level = 'Low';
  if (errorPct <= 10.0 && (r2 === null || r2 >= 0.75)) {
    level = 'High';
  } else if (errorPct <= 25.0 && (r2 === null || r2 >= 0.35)) {
    level = 'Medium';
  }

  return {
    level,
    error_metric: metricName,
    error_pct: Number(errorPct.toFixed(2)),
    r2: r2 !== null ? Number(r2.toFixed(4)) : null,
    formula,
    reason: `Validation ${metricName} ${errorPct.toFixed(2)}%${r2 !== null ? `, R² ${r2.toFixed(3)}` : ''}.`,
  };
}
