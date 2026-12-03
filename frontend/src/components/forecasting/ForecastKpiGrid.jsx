import React from 'react';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { deriveConfidenceFromValidation } from '../../utils/explainabilityAnalytics';
import GlossaryTerm from '../common/GlossaryTerm';
import TrendValue from '../common/TrendValue';
import { formatMape, formatNumber, formatTimestamp } from './forecastFormatters';

/**
 * Forecast summary banners, Export menu (CSV/JSON/Chart PNG/Copy Summary),
 * 6 honest KPI tiles (clearly distinguishing future rollout h+1 vs held-out test steps),
 * and test-period interpretation banner.
 */
export default function ForecastKpiGrid({
  domain,
  forecastData,
  futureData,
  compareData,
  chartLength,
  activeModelKey,
  forecastLoading,
  exportMenuRef,
  exportMenuOpen,
  setExportMenuOpen,
  exportStatus,
  handleExport,
  handleExportChartPng,
  handleCopySummary,
}) {
  const nextFuture = futureData && futureData.domain === domain && futureData.predictions?.[0];
  const testPreds = forecastData?.predictions || [];
  const latestTestPt = testPreds.length > 0 ? testPreds[testPreds.length - 1] : null;
  const prevTestPt = testPreds.length > 1 ? testPreds[testPreds.length - 2] : null;

  // Strictly separate real out-of-sample future h+1 rollout vs held-out test period final point
  const hasRealFuture = Boolean(nextFuture && nextFuture.predicted != null);
  const primaryValue = hasRealFuture
    ? Number(nextFuture.predicted)
    : (latestTestPt ? Number(latestTestPt.predicted) : null);
  const primaryTs = hasRealFuture ? nextFuture.timestamp : latestTestPt?.timestamp;
  const baseCompareVal = hasRealFuture
    ? (latestTestPt?.actual ?? latestTestPt?.predicted ?? null)
    : (prevTestPt?.predicted ?? null);
  const periodChangePct =
    primaryValue != null && baseCompareVal != null && Math.abs(Number(baseCompareVal)) > 1e-9
      ? ((primaryValue - Number(baseCompareVal)) / Math.abs(Number(baseCompareVal))) * 100
      : null;

  const bestModelName =
    compareData?.recommended_model ||
    forecastData?.selected_model ||
    (activeModelKey !== 'auto_select' ? activeModelKey : null);

  const confidenceInfo =
    forecastData?.confidence ||
    deriveConfidenceFromValidation(forecastData?.validation_metrics);
  const confColor =
    confidenceInfo.level === 'High'
      ? COLORS.success
      : confidenceInfo.level === 'Medium'
      ? COLORS.warning
      : confidenceInfo.level === 'Low'
      ? COLORS.accent
      : COLORS.text.muted;

  return (
    <>
      {forecastData?.dataset_context && (
        <div
          className="sx-card"
          style={{
            border: `1px solid ${alpha(COLORS.primary, '44')}`,
            borderRadius: 12,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', minWidth: 0, maxWidth: '100%' }}>
            <span style={{ fontSize: 20 }}>📋</span>
            <div style={{ minWidth: 0, maxWidth: '100%' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>
                Forecast Summary Context: {forecastData.dataset_context.dataset_name}
              </div>
              <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 2, overflowWrap: 'anywhere' }}>
                Dataset ID: <strong style={{ color: COLORS.primary, fontFamily: 'var(--font-mono)' }}>{forecastData.dataset_context.dataset_id}</strong> | Hash: <strong style={{ color: COLORS.secondary, fontFamily: 'var(--font-mono)' }}>{forecastData.dataset_context.dataset_hash}</strong> | Target: <strong style={{ color: COLORS.primary }}>{forecastData.dataset_context.target}</strong> | Scope: <strong style={{ color: COLORS.success }}>{forecastData.dataset_context.geography_label}</strong> {forecastData.dataset_context.rows_used > 0 ? `(${formatNumber(forecastData.dataset_context.rows_used, 0)} rows used)` : ''}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: COLORS.text.secondary }}>
              Model: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{forecastData.dataset_context.model}</strong>
            </span>
            <span
              style={{
                background: forecastData.dataset_context.artifact_reused ? alpha(COLORS.success, '22') : alpha(COLORS.warning, '22'),
                color: forecastData.dataset_context.artifact_reused ? COLORS.success : COLORS.warning,
                border: `1px solid ${alpha(forecastData.dataset_context.artifact_reused ? COLORS.success : COLORS.warning, '44')}`,
                padding: '2px 8px',
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {forecastData.dataset_context.artifact_reused ? '⚡ Artifact Reused' : '🏋️ Model Trained'}
            </span>
          </div>
        </div>
      )}

      {forecastData && (
        <div style={{ background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 14, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, minWidth: 0, maxWidth: '100%' }}>
          <div>
            <span style={{ fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
              {domain === 'retail' ? 'Retail Sales Demand Forecast' : 'Electricity System Load Forecast'}
            </span>
            <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 2 }}>
              Target Variable: <span style={{ color: COLORS.primary, fontWeight: 700 }}>{forecastData.target}</span> • Dataset: <span style={{ color: COLORS.text.primary }}>Demo Dataset ({domain})</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, color: modelColor(activeModelKey), padding: '4px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
              Model: {forecastData.model?.replace('_', ' ').toUpperCase()}
            </span>
            <span style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, color: COLORS.success, padding: '4px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
              {forecastData.prediction_count || chartLength} Forecast Points
            </span>
            <span
              aria-label="Forecast confidence badge"
              title={`${confidenceInfo.reason || ''} (${confidenceInfo.formula})`}
              style={{
                background: alpha(confColor, '1A'),
                border: `1px solid ${alpha(confColor, '4D')}`,
                color: confColor,
                padding: '4px 12px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              Confidence: {confidenceInfo.level}
              {confidenceInfo.error_pct != null ? ` (${confidenceInfo.error_metric} ${confidenceInfo.error_pct}%)` : ''}
            </span>
            <div ref={exportMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                onClick={() => setExportMenuOpen((prev) => !prev)}
              >
                Export ▾
              </button>
              {exportMenuOpen && (
                <div
                  role="menu"
                  aria-label="Export forecast menu"
                  className="sx-card"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    minWidth: 185,
                    zIndex: 55,
                    padding: 6,
                    boxShadow: 'var(--shadow-pop)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => handleExport('test', 'csv')}>
                    Download CSV
                  </button>
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => handleExport('test', 'json')}>
                    Download JSON
                  </button>
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={handleExportChartPng}>
                    Download Chart PNG
                  </button>
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={handleCopySummary}>
                    Copy Summary
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {exportStatus && (
        <div style={{ fontSize: 12, color: COLORS.text.secondary, padding: '0 4px' }}>
          {exportStatus}
        </div>
      )}

      <div className="sx-kpi-grid">
        {[
          {
            label: hasRealFuture ? 'Next-Period Forecast' : 'Latest Test Prediction',
            value: primaryValue != null ? formatNumber(primaryValue) : '—',
            sub: hasRealFuture
              ? `Future rollout (h+1)${primaryTs ? ` · ${formatTimestamp(primaryTs)}` : ''}`
              : (primaryTs ? `Held-out test step · ${formatTimestamp(primaryTs)} (run Future Forecast for h+1)` : 'Run a forecast'),
            desc: hasRealFuture
              ? 'Out-of-sample h+1 demand from Future Forecast.'
              : 'Final predicted observation inside held-out test split (not a future rollout).',
            color: modelColor(activeModelKey),
          },
          {
            label: hasRealFuture ? 'Period Change' : 'Test Step Change',
            value: periodChangePct != null ? <TrendValue value={Number(periodChangePct)} suffix="%" /> : '—',
            sub: baseCompareVal != null
              ? `${hasRealFuture ? 'Vs latest historical/test' : 'Vs prior test step'}: ${formatNumber(baseCompareVal)}`
              : 'Run forecast to compute delta',
            desc: hasRealFuture
              ? 'Percent change from last observed test step to future h+1 forecast.'
              : 'Percent change across final two held-out test predictions.',
            color: periodChangePct == null ? COLORS.text.muted : (periodChangePct >= 0 ? COLORS.success : COLORS.accent),
          },
          {
            label: (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <GlossaryTerm term="MAPE" />
                <span>/</span>
                <GlossaryTerm term="RMSE" />
              </span>
            ),
            value: forecastData?.test_metrics
              ? `${formatMape(forecastData.test_metrics.mape)} / ${formatNumber(forecastData.test_metrics.rmse)}`
              : '—',
            sub: forecastData?.baseline_metrics ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <GlossaryTerm term="Baseline Value" label={`Baseline RMSE: ${formatNumber(forecastData.baseline_metrics.rmse)}`} />
                {forecastData.improvement_pct != null && (
                  <TrendValue value={Number(forecastData.improvement_pct)} suffix="% vs baseline" />
                )}
              </span>
            ) : null,
            desc: 'Held-out test split percentage error & root mean squared error.',
            color: COLORS.secondary,
          },
          {
            label: 'Best Model',
            value: bestModelName ? String(bestModelName).replace(/_/g, ' ') : '—',
            sub: compareData?.recommended_model
              ? `Validation RMSE winner (${formatNumber(compareData?.ranking?.[0]?.validation_metrics?.rmse)})`
              : 'Click Compare Models for validation ranking',
            desc: 'Lowest validation-split RMSE candidate or active selected model.',
            color: bestModelName ? modelColor(bestModelName) : COLORS.primary,
          },
          {
            label: 'MAE',
            value: formatNumber(forecastData?.test_metrics?.mae),
            sub: forecastData?.test_metrics ? 'Held-out test split' : null,
            desc: 'Mean absolute error on held-out test observations.',
            color: COLORS.primary,
          },
          {
            label: 'R² Score',
            value: formatNumber(forecastData?.test_metrics?.r2, 4),
            sub: forecastData?.test_metrics
              ? `Held-out test · SMAPE ${formatMape(forecastData.test_metrics.smape)} · WAPE ${formatMape(forecastData.test_metrics.wape)}`
              : null,
            desc: 'Held-out variance explained (1.0 = perfect fit) with SMAPE/WAPE.',
            color: (forecastData?.test_metrics?.r2 ?? 0) < 0 ? COLORS.accent : COLORS.warning,
          },
        ].map((m, idx) => (
          <div key={idx} className="sx-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                  {m.label}
                </span>
                <span style={{ fontSize: 11, color: COLORS.text.muted }} title={m.desc}>ℹ</span>
              </div>
              <div style={{ fontSize: 19, fontWeight: 800, color: m.color, fontFamily: 'var(--font-mono)', margin: '6px 0', textTransform: 'capitalize' }}>
                {forecastLoading ? '…' : m.value}
              </div>
              {m.sub && (
                <div style={{ fontSize: 10.5, color: COLORS.text.muted, marginTop: 2 }}>{m.sub}</div>
              )}
            </div>
            <div style={{ fontSize: 10, color: COLORS.text.muted, marginTop: 6, lineHeight: 1.35 }}>
              {m.desc}
            </div>
          </div>
        ))}
      </div>

      <div style={{ fontSize: 11, color: COLORS.text.muted, marginTop: -6, marginBottom: 8, fontStyle: 'italic' }}>
        * Note: Zero-actual targets are excluded from MAPE denominator to avoid division by zero; SMAPE and WAPE remain defined at zero actuals.
      </div>

      {forecastData?.test_metrics && (
        <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 12, padding: '12px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 13, color: COLORS.text.secondary }}>
            📊 <strong style={{ color: COLORS.text.primary }}>Performance Interpretation (Held-Out Test Set):</strong> Test MAPE is <span style={{ color: COLORS.success, fontWeight: 700 }}>{formatMape(forecastData.test_metrics.mape)}</span> with R² of <span style={{ color: COLORS.warning, fontWeight: 700 }}>{formatNumber(forecastData.test_metrics.r2, 4)}</span>.
          </div>
          <span style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Evaluation Split: Held-Out Test Data
          </span>
        </div>
      )}
    </>
  );
}
