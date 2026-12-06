import React, { useId } from 'react';
import { COLORS, alpha } from '../../styles/theme';
import EmptyState from '../common/EmptyState';
import GlossaryTerm from '../common/GlossaryTerm';
import {
  buildKpiSparklines,
  formatMapePct,
  formatMetricNum,
  splitDatasetCounts,
} from '../../utils/overviewDashboardHelpers';

function MiniSparkline({ values = [], label }) {
  const gradId = useId();
  if (!Array.isArray(values) || values.length < 2) {
    return (
      <div style={{ fontSize: 11, color: COLORS.text.muted, marginTop: 8 }}>
        Trend builds after 2+ runs
      </div>
    );
  }

  const width = 104;
  const height = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((v, idx) => {
    const x = (idx / Math.max(values.length - 1, 1)) * (width - 4) + 2;
    const y = height - 4 - ((v - min) / span) * (height - 8);
    return { x, y };
  });
  const linePts = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPts = `2,${height - 2} ${linePts} ${width - 2},${height - 2}`;

  return (
    <svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      style={{ display: 'block', marginTop: 8, overflow: 'visible' }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={COLORS.primary} stopOpacity="0.28" />
          <stop offset="100%" stopColor={COLORS.primary} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon points={areaPts} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={COLORS.primary}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePts}
      />
      <circle
        cx={coords[coords.length - 1].x}
        cy={coords[coords.length - 1].y}
        r="2.6"
        fill={COLORS.primary}
      />
    </svg>
  );
}

/**
 * Live 4-card KPI row with real run-history sparklines and honest empty state when 0 runs exist.
 */
export default function DashboardKpiRow({ dashboard, datasets = [], onStartForecast }) {
  const totalRuns = Number(dashboard?.total_forecast_runs || 0);
  const testRuns = Number(dashboard?.test_evaluation_runs || 0);
  const futureRuns = Number(dashboard?.future_forecast_runs || 0);
  const { uploadedCount, demoCount } = splitDatasetCounts(datasets);

  if (totalRuns === 0) {
    return (
      <section aria-label="Key performance indicators">
        <EmptyState
          compact
          icon="↗"
          title="No forecast metrics yet"
          description={`Run your first Retail or Electricity forecast to populate KPI cards and trend sparklines (${uploadedCount} user dataset(s) uploaded, ${demoCount} built-in demo dataset(s) ready).`}
          action={
            typeof onStartForecast === 'function' ? (
              <button type="button" className="sx-btn sx-btn-primary sx-btn-sm" onClick={onStartForecast}>
                Start a forecast →
              </button>
            ) : null
          }
        />
      </section>
    );
  }

  const sparks = buildKpiSparklines(dashboard?.recent_runs || []);
  const latestTestMetrics = dashboard?.latest_test_metrics || dashboard?.latest_metrics || {};
  const bestModel = dashboard?.best_model ? String(dashboard.best_model).replace(/_/g, ' ') : '—';
  const bestValRmse = dashboard?.best_val_rmse;

  const cards = [
    {
      key: 'total_runs',
      label: <span>Total Runs</span>,
      headline: totalRuns.toLocaleString(),
      subtext: `${testRuns} test eval · ${futureRuns} future`,
      sparkValues: sparks.cumulativeRunSeries,
      sparkLabel: 'Run activity trend sparkline',
    },
    {
      key: 'best_model',
      label: (
        <span>
          Best Model (<GlossaryTerm term="RMSE" label="Val RMSE" />)
        </span>
      ),
      headline: bestModel,
      subtext: bestValRmse != null ? `Validation RMSE ${formatMetricNum(bestValRmse)}` : 'Run Auto Select to rank models',
      sparkValues: sparks.rmseSeries,
      sparkLabel: 'Validation and test RMSE sparkline',
      capitalize: true,
    },
    {
      key: 'latest_test',
      label: (
        <span>
          Latest Test (<GlossaryTerm term="MAPE" label="MAPE" /> / <GlossaryTerm term="RMSE" label="RMSE" />)
        </span>
      ),
      headline: formatMapePct(latestTestMetrics.mape),
      subtext: `RMSE ${formatMetricNum(latestTestMetrics.rmse)}`,
      sparkValues: sparks.mapeSeries,
      sparkLabel: 'Test MAPE sparkline',
    },
    {
      key: 'datasets_uploaded',
      label: <span>Datasets Uploaded</span>,
      headline: String(uploadedCount),
      subtext: `${demoCount} built-in demo datasets ready`,
      sparkValues: sparks.pointSeries,
      sparkLabel: 'Forecast sample volume sparkline',
    },
  ];

  return (
    <section aria-label="Key performance indicators" className="sx-kpi-grid">
      {cards.map((card) => (
        <div
          key={card.key}
          data-kpi-card={card.key}
          className="sx-card sx-card-interactive sx-fade-up"
          style={{
            padding: 18,
            borderTop: `2px solid ${alpha(COLORS.primary, '66')}`,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700 }}>
              {card.label}
            </div>
            <div
              style={{
                marginTop: 8,
                fontSize: 26,
                fontWeight: 900,
                color: COLORS.primary,
                letterSpacing: '-0.02em',
                textTransform: card.capitalize ? 'capitalize' : 'none',
                lineHeight: 1.15,
              }}
            >
              {card.headline}
            </div>
            <div style={{ marginTop: 4, fontSize: 12, color: COLORS.text.secondary }}>
              {card.subtext}
            </div>
          </div>
          <MiniSparkline values={card.sparkValues} label={card.sparkLabel} />
        </div>
      ))}
    </section>
  );
}
