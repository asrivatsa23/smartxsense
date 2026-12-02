import React from 'react';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import TrendValue from '../common/TrendValue';
import { formatFeatureName, renderMarkdownExplanation } from './forecastFormatters';

/**
 * AI Forecast Explanation card (LLM / deterministic narrative + structured cards)
 * and Hybrid Ensemble inverse-RMSE component weights card.
 */
export default function AiExplanationCard({ forecastData }) {
  const summary = forecastData?.llm_explanation?.structured_summary;
  const baselineImp = summary?.performance_summary?.baseline_improvement_pct;

  return (
    <>
      {forecastData?.llm_explanation && (
        <div
          className="sx-card"
          style={{
            border: `1px solid ${alpha(COLORS.primary, '66')}`,
            borderRadius: 16,
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            boxShadow: `0 8px 32px ${alpha(COLORS.primary, '15')}`,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 22 }}>🤖</span>
              <h3 style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, margin: 0, fontFamily: 'var(--font-sans)' }}>
                AI Explanation
              </h3>
            </div>
          </div>

          <div
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              borderRadius: 12,
              padding: 18,
              fontSize: 14,
              color: COLORS.text.primary,
              lineHeight: 1.6,
            }}
          >
            {renderMarkdownExplanation(forecastData.llm_explanation.explanation)}
          </div>

          {summary && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginTop: 4 }}>
              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', marginBottom: 4 }}>
                  Selected Forecast Model
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>
                  {summary.selected_model?.replace('_', ' ').toUpperCase()}
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 4 }}>
                  Basis: {summary.selection_reason}
                </div>
              </div>

              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.success, textTransform: 'uppercase', marginBottom: 4 }}>
                  Performance Summary
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                  R²: <strong style={{ color: COLORS.text.primary }}>{summary.performance_summary?.r2_description}</strong>
                  <br />
                  Baseline Imp:{' '}
                  {baselineImp != null
                    ? <TrendValue value={Number(baselineImp)} suffix="%" />
                    : <strong>N/A</strong>}
                </div>
              </div>

              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.warning, textTransform: 'uppercase', marginBottom: 4 }}>
                  Important Signals (SHAP)
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                  {summary.important_drivers?.length > 0
                    ? summary.important_drivers.map(formatFeatureName).join(', ')
                    : (['random_forest', 'xgboost', 'trend_xgboost', 'hybrid'].includes((forecastData?.model || '').toLowerCase())
                      ? 'Historical demand signals & lag features'
                      : 'TreeSHAP feature attribution is available for tree and hybrid models')}
                </div>
              </div>

              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.secondary, textTransform: 'uppercase', marginBottom: 4 }}>
                  Data Quality &amp; Reliability
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.4 }}>
                  {summary.data_quality_warnings?.slice(0, 3).map((w, idx) => (
                    <div key={idx}>✓ {w}</div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {forecastData?.model === 'hybrid' && forecastData?.weights && (
        <div className="sx-card" style={{ padding: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary, marginBottom: 4 }}>
            Ensemble Component Weights (Validation Derived)
          </div>
          <div style={{ fontSize: 12, color: COLORS.text.secondary, marginBottom: 14 }}>
            Hybrid ensemble weights are derived automatically from inverse validation RMSE performance.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            {Object.entries(forecastData.weights).map(([comp, w]) => {
              const pct = Number(w) * 100;
              return (
                <div key={comp} style={{ background: COLORS.bg.dark, borderRadius: 10, padding: '10px 14px', border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: COLORS.text.primary, marginBottom: 6 }}>
                    <span style={{ textTransform: 'capitalize' }}>{comp.replace('_', ' ')}</span>
                    <span style={{ color: modelColor(comp), fontFamily: 'var(--font-mono)' }}>{pct.toFixed(1)}%</span>
                  </div>
                  <div style={{ background: COLORS.bg.border, height: 6, borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: modelColor(comp), borderRadius: 3 }} />
                  </div>
                </div>
              );
            })}
          </div>
          {forecastData.adaptive_selection && (
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: alpha(COLORS.primary, '10'), border: `1px solid ${alpha(COLORS.primary, '33')}`, color: COLORS.text.secondary, fontSize: 13 }}>
              <strong style={{ color: COLORS.primary }}>Validation-only adaptive decision:</strong>{' '}
              {forecastData.adaptive_selection.selection_reason}
              <div style={{ marginTop: 4 }}>
                Selected model:{' '}
                <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>
                  {forecastData.selected_model?.replace('_', ' ')}
                </strong>. Held-out test metrics are reported only after this decision.
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
