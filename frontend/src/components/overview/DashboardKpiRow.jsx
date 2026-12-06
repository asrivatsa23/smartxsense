import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { buildDashboardKpis } from '../../utils/overviewDashboardHelpers';

const ACCENTS = {
  total_runs: COLORS.primary,
  best_rmse: COLORS.success,
  avg_mape: COLORS.primary,
  datasets: COLORS.secondary || COLORS.primary,
  retrain_advice: COLORS.primary,
};

function retrainColor(urgency) {
  if (urgency === 'recommended') return COLORS.accent;
  if (urgency === 'watch') return COLORS.warning;
  if (urgency === 'none') return COLORS.success;
  return COLORS.text.secondary;
}

/**
 * Compact 5-tile KPI strip derived strictly from live backend dashboard, dataset, and drift payloads.
 */
export default function DashboardKpiRow({ dashboard, datasets, drift }) {
  const kpis = buildDashboardKpis({ dashboard, datasets, drift });

  return (
    <section className="sx-kpi-grid-5" aria-label="Overview key metrics">
      {kpis.map((tile) => {
        const accent = tile.id === 'retrain_advice' ? retrainColor(tile.urgency) : (ACCENTS[tile.id] || COLORS.primary);
        const isSmallHeadline = tile.id === 'retrain_advice';
        return (
          <div
            key={tile.id}
            data-kpi-id={tile.id}
            className="sx-card sx-fade-up"
            style={{
              padding: '13px 15px',
              borderLeft: `3px solid ${alpha(accent, tile.isEmpty ? '55' : 'CC')}`,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: COLORS.text.muted,
              }}
            >
              {tile.label}
            </span>

            <div
              style={{
                fontSize: isSmallHeadline ? 16 : 24,
                fontWeight: 900,
                fontFamily: isSmallHeadline ? 'inherit' : 'var(--font-mono)',
                color: tile.id === 'retrain_advice' ? accent : (tile.isEmpty ? COLORS.text.muted : COLORS.text.primary),
                letterSpacing: '-0.02em',
                lineHeight: 1.15,
              }}
            >
              {tile.value}
            </div>

            <div
              style={{
                fontSize: 11.5,
                color: COLORS.text.secondary,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={tile.subtext}
            >
              {tile.subtext}
            </div>
          </div>
        );
      })}
    </section>
  );
}
