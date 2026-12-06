import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';

/**
 * Top overview header + modern SmartXSense hero banner with direct entry CTAs.
 */
export default function DashboardHero({ loading, onRefresh, onStartForecast, onTryDemo }) {
  return (
    <section aria-label="Overview hero" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="sx-page-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
            Overview Dashboard
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
            Live operational analytics, workflow progress, explainability, and grouped drift monitoring.
          </p>
        </div>
        <button
          type="button"
          className="sx-btn"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? <RunningLabel label="Refreshing..." /> : '↻ Refresh'}
        </button>
      </div>

      <div
        className="sx-card sx-fade-up"
        style={{
          padding: 24,
          background: `linear-gradient(135deg, ${COLORS.bg.card}, ${alpha(COLORS.primary, '12')})`,
          borderColor: alpha(COLORS.primary, '44'),
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 20,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 460px', minWidth: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                background: alpha(COLORS.primary, '1A'),
                color: COLORS.primary,
                border: `1px solid ${alpha(COLORS.primary, '44')}`,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
              }}
            >
              Demand Analytics Platform
            </span>
          </div>
          <h1 style={{ margin: 0, fontSize: 30, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.03em' }}>
            SmartXSense
          </h1>
          <p style={{ margin: '8px 0 14px', fontSize: 14, color: COLORS.text.secondary, lineHeight: 1.55, maxWidth: 660 }}>
            Explainable demand forecasting for retail and electricity — built on chronological splits, validation-selected models, and grounded local AI commentary.
          </p>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[
              { title: 'Forecast', detail: '11 models across test & future horizons' },
              { title: 'Explain', detail: 'SHAP, LIME & non-causal sensitivity checks' },
              { title: 'Monitor', detail: 'Conformal bands & grouped rolling drift' },
            ].map((item) => (
              <div
                key={item.title}
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: COLORS.bg.inner,
                  border: `1px solid ${COLORS.bg.border}`,
                  fontSize: 12,
                }}
              >
                <strong style={{ color: COLORS.primary }}>{item.title}:</strong>{' '}
                <span style={{ color: COLORS.text.secondary }}>{item.detail}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="sx-btn sx-btn-primary"
            onClick={onStartForecast}
          >
            Start a forecast →
          </button>
          <button
            type="button"
            className="sx-btn"
            onClick={onTryDemo}
          >
            Try the demo dataset
          </button>
        </div>
      </div>
    </section>
  );
}
