import React from 'react';
import { COLORS } from '../../styles/theme';

export const EXPLAINABLE_TREE_MODELS = ['random_forest', 'xgboost', 'trend_xgboost', 'hybrid'];

export const MODEL_PILL_OPTIONS = [
  { key: 'auto_select', label: 'Auto Select', title: 'Select best candidate by validation RMSE' },
  { key: 'random_forest', label: 'Random Forest', title: 'Tree Ensemble (TreeSHAP supported)' },
  { key: 'xgboost', label: 'XGBoost', title: 'Gradient Boosted Trees (TreeSHAP supported)' },
  { key: 'trend_xgboost', label: 'Trend XGBoost', title: 'Piecewise Trend + Detrending (TreeSHAP supported)' },
  { key: 'hybrid', label: 'Hybrid', title: 'Validation-weighted ensemble (TreeSHAP supported)' },
  { key: 'arima', label: 'ARIMA', title: 'Statistical autoregressive baseline' },
  { key: 'sarima', label: 'SARIMA', title: 'Seasonal ARIMA baseline' },
  { key: 'lstm', label: 'LSTM', title: 'PyTorch Deep Sequence model' },
  { key: 'cnn_lstm', label: 'CNN-LSTM', title: 'Deep Hybrid Sequence model' },
  { key: 'naive', label: 'Naive', title: 'Reference persistence baseline' },
  { key: 'seasonal_naive', label: 'Seasonal Naive', title: 'Periodic reference baseline' },
];

export const DOMAIN_CONTEXTS = {
  retail: 'Forecasting retail sales demand using historical sales, pricing, economic indicators, calendar signals, and lag features.',
  electricity: 'Forecasting electricity grid demand using temporal patterns, historical load, and rolling aggregate features.',
};

export const customTooltipStyle = {
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--bg-border)',
  borderRadius: 10,
  color: 'var(--text-primary)',
  fontSize: 13,
  padding: '12px 16px',
  boxShadow: 'var(--shadow-pop)',
};

export const formatTimestamp = (ts) => {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return String(ts);
  }
};

export const formatNumber = (val, decimals = 2) => {
  if (val === undefined || val === null || isNaN(val) || !Number.isFinite(Number(val))) return '—';
  return Number(val).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

export const formatMape = (val) => {
  if (val === undefined || val === null || isNaN(val) || !Number.isFinite(Number(val))) return '—';
  const num = Number(val);
  const pct = num < 50 ? num * 100 : num;
  return `${pct.toFixed(2)}%`;
};

export const formatFeatureName = (name) => {
  if (!name) return '';
  const dictionary = {
    city_tier: 'City Tier',
    cpi_clothing: 'CPI Clothing',
    cpi_combined: 'CPI Combined',
    city: 'City',
    category: 'Product Category',
    temperature_c: 'Temperature (°C)',
    humidity: 'Humidity (%)',
    demand_mw: 'Demand (MW)',
    sales: 'Sales Units',
    rolling_mean_7: 'Rolling Mean (7d)',
    rolling_mean_30: 'Rolling Mean (30d)',
    lag_1: 'Lag 1',
    lag_7: 'Lag 7',
    day_of_week: 'Day of Week',
    is_weekend: 'Weekend Flag',
    holiday_flag: 'Holiday Flag',
  };
  if (dictionary[name]) return dictionary[name];

  return String(name)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

function cleanHeadingText(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/\*\*\*/g, '')
    .replace(/\*\*/g, '')
    .replace(/(^|\s)\*([^*]+)\*(\s|$)/g, '$1$2$3')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function renderInlineMarkdown(text, keyPrefix = 'inline') {
  if (typeof text !== 'string' || !text) return text;

  const tokenRegex = /(\*\*\*(?!\s)[^*]+?(?<!\s)\*\*\*|\*\*(?!\s)[^*]+?(?<!\s)\*\*|\*(?!\s)[^*]+?(?<!\s)\*|`[^`]+`)/g;
  const elements = [];
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(text.slice(lastIndex, match.index).replace(/\*\*/g, ''));
    }

    const token = match[0];
    const key = `${keyPrefix}-${match.index}`;

    if (token.startsWith('***') && token.endsWith('***')) {
      elements.push(
        <strong key={key} style={{ fontWeight: 700, fontStyle: 'italic', color: COLORS.text.primary }}>
          {token.slice(3, -3)}
        </strong>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      elements.push(
        <strong key={key} style={{ fontWeight: 700, color: COLORS.text.primary }}>
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      elements.push(
        <em key={key} style={{ fontStyle: 'italic' }}>
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      elements.push(
        <code
          key={key}
          style={{
            fontFamily: 'var(--font-mono)',
            background: 'var(--bg-inner)',
            border: '1px solid var(--bg-border)',
            padding: '1px 5px',
            borderRadius: 4,
            fontSize: '0.9em',
          }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    elements.push(text.slice(lastIndex).replace(/\*\*/g, ''));
  }

  return elements.length > 0 ? elements : text.replace(/\*\*/g, '');
}

/**
 * Render a markdown-formatted LLM explanation (with ### headings, bullets, and inline emphasis)
 * as styled React elements.
 */
export function renderMarkdownExplanation(text) {
  if (!text) return null;
  const lines = text.split('\n');
  const elements = [];
  let currentParagraphLines = [];

  const flushParagraph = (key) => {
    if (currentParagraphLines.length > 0) {
      const joined = currentParagraphLines.join(' ').trim();
      if (joined) {
        elements.push(
          <p key={`p-${key}`} style={{ margin: '0 0 6px 0', lineHeight: 1.65, color: COLORS.text.primary }}>
            {renderInlineMarkdown(joined, `p-${key}`)}
          </p>,
        );
      }
      currentParagraphLines = [];
    }
  };

  lines.forEach((line, idx) => {
    const headingMatch = line.match(/^\s*#{1,4}\s+(.+)/);
    const standaloneHeadingMatch = !headingMatch && line.match(
      /^\s*(?:[^\w\s]+\s*)?\*\*(Situation|Why\s*(?:\/|or)?\s*Possible Causes|Recommended Actions\s*(?:\/|and|&)?\s*Remedies|Precautions|AI Forecast Summary)\*\*:?\s*$/i,
    );
    const bulletMatch = line.match(/^\s*[-*•]\s+(.+)/);
    const numberedMatch = line.match(/^\s*(\d+\.)\s+(.+)/);

    if (headingMatch || standaloneHeadingMatch) {
      flushParagraph(idx);
      const headingRaw = headingMatch ? headingMatch[1] : standaloneHeadingMatch[0];
      elements.push(
        <div
          key={`h-${idx}`}
          style={{
            fontSize: 13,
            fontWeight: 800,
            color: COLORS.primary,
            marginTop: elements.length > 0 ? 14 : 0,
            marginBottom: 6,
            fontFamily: 'var(--font-sans)',
            letterSpacing: '0.01em',
          }}
        >
          {cleanHeadingText(headingRaw)}
        </div>,
      );
    } else if (bulletMatch) {
      flushParagraph(idx);
      elements.push(
        <div key={`b-${idx}`} style={{ display: 'flex', gap: 6, marginBottom: 4, color: COLORS.text.primary, fontSize: 14, lineHeight: 1.6 }}>
          <span style={{ color: COLORS.primary, flexShrink: 0 }}>•</span>
          <span>{renderInlineMarkdown(bulletMatch[1], `b-${idx}`)}</span>
        </div>,
      );
    } else if (numberedMatch) {
      flushParagraph(idx);
      elements.push(
        <div key={`num-${idx}`} style={{ display: 'flex', gap: 6, marginBottom: 4, color: COLORS.text.primary, fontSize: 14, lineHeight: 1.6 }}>
          <span style={{ color: COLORS.primary, fontWeight: 700, flexShrink: 0, minWidth: 18 }}>{numberedMatch[1]}</span>
          <span>{renderInlineMarkdown(numberedMatch[2], `num-${idx}`)}</span>
        </div>,
      );
    } else if (line.trim() === '') {
      flushParagraph(idx);
    } else {
      currentParagraphLines.push(line.trim());
    }
  });
  flushParagraph('end');
  return elements;
}
