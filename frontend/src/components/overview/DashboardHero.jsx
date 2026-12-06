import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';

/**
 * Slim top banner (~80px) keeping primary forecast & demo entry buttons plus manual refresh.
 */
export default function DashboardHero({ loading, onRefresh, onStartForecast, onTryDemo }) {
  return (
    <section
      aria-label="Overview hero"
      className="sx-card sx-dash-hero-slim sx-fade-up"
      style={{
        background: `linear-gradient(135deg, ${COLORS.bg.card}, ${alpha(COLORS.primary, '12')})`,
        borderColor: alpha(COLORS.primary, '44'),
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: '1 1 320px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
            SmartXSense
          </h1>
          <span
            style={{
              padding: '2px 9px',
              borderRadius: 999,
              fontSize: 10.5,
              fontWeight: 700,
              background: alpha(COLORS.primary, '1A'),
              color: COLORS.primary,
              border: `1px solid ${alpha(COLORS.primary, '44')}`,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            Forecast · Explain · Monitor
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 12.5, color: COLORS.text.secondary, lineHeight: 1.4 }}>
          Explainable retail and electricity demand forecasting with chronological splits and grouped drift monitoring.
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className="sx-btn sx-btn-primary sx-btn-sm"
          onClick={onStartForecast}
        >
          Start a forecast →
        </button>
        <button
          type="button"
          className="sx-btn sx-btn-sm"
          onClick={onTryDemo}
        >
          Try the demo dataset
        </button>
        <button
          type="button"
          className="sx-btn sx-btn-sm"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? <RunningLabel label="Refreshing..." /> : '↻ Refresh'}
        </button>
      </div>
    </section>
  );
}
