import React from 'react';
import {
  ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { COLORS, alpha } from '../../styles/theme';
import EmptyState from '../common/EmptyState';
import { CardSkeleton } from '../common/Skeleton';
import AiSpotSummary from '../llm/AiSpotSummary';
import { buildDataQualitySummary, formatMetricNum, formatRunTimestamp } from '../../utils/overviewDashboardHelpers';

const fmtInt = (val) => {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  return Number(val).toLocaleString();
};

/**
 * Two-column analytics section:
 * Left = Latest Forecast chart (actual vs predicted + optional conformal bounds);
 * Right = What Happened grounded AI spot + Data Quality / Preprocessing summary.
 */
export default function LatestForecastAndQualitySection({
  dashboard,
  latestReport,
  fallbackProfile,
  reportLoading,
  onNavigate,
}) {
  const latest = dashboard?.latest_forecast;
  const points = Array.isArray(latestReport?.forecast_data?.points)
    ? latestReport.forecast_data.points
    : [];
  const hasIntervalBand = points.some((p) => p?.lower_bound != null && p?.upper_bound != null);
  const isFuture = latestReport?.forecast_type === 'future' || latest?.forecast_type === 'future';

  const chartData = points.map((p) => ({
    label: formatRunTimestamp(p.timestamp),
    actual: isFuture ? null : p.actual,
    predicted: p.predicted,
    band: p.lower_bound != null && p.upper_bound != null ? [p.lower_bound, p.upper_bound] : null,
  }));

  const quality = buildDataQualitySummary({ latestReport, fallbackProfile });

  return (
    <section aria-label="Latest forecast and dataset quality" className="sx-grid-2-1">
      <div className="sx-card sx-fade-up" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
              Latest forecast
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
              {latest
                ? `${String(latest.domain || '').toUpperCase()} · ${String(latest.model || '').replace(/_/g, ' ')} · ${isFuture ? 'Future horizon (actuals unavailable)' : 'Held-out test evaluation'}`
                : 'Actual vs predicted series from your most recent forecast execution.'}
            </p>
          </div>

          {typeof onNavigate === 'function' && (
            <button
              type="button"
              className="sx-btn sx-btn-primary sx-btn-sm"
              onClick={() => onNavigate('forecast')}
            >
              Open Forecasts →
            </button>
          )}
        </div>

        {reportLoading && !latestReport && <CardSkeleton height={250} />}

        {!reportLoading && (!latest || chartData.length === 0) && (
          <EmptyState
            compact
            icon="↗"
            title="No latest forecast curve to plot"
            description="Run a Retail or Electricity forecast to inspect actual vs predicted series and uncertainty intervals here."
            action={
              typeof onNavigate === 'function' ? (
                <button type="button" className="sx-btn sx-btn-primary sx-btn-sm" onClick={() => onNavigate('retail')}>
                  Start a forecast →
                </button>
              ) : null
            }
          />
        )}

        {chartData.length > 0 && (
          <ResponsiveContainer width="100%" height={270}>
            <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 6, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
              <XAxis dataKey="label" tick={{ fill: COLORS.text.muted, fontSize: 10 }} interval="preserveStartEnd" minTickGap={28} />
              <YAxis tick={{ fill: COLORS.text.muted, fontSize: 10.5 }} domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={{
                  background: COLORS.bg.card,
                  border: `1px solid ${COLORS.bg.border}`,
                  borderRadius: 8,
                  fontSize: 12,
                  color: COLORS.text.primary,
                }}
                formatter={(val, name) => {
                  if (Array.isArray(val)) return [`${formatMetricNum(val[0])} – ${formatMetricNum(val[1])}`, 'Prediction Interval'];
                  return [formatMetricNum(val), name];
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12, color: COLORS.text.secondary }} />
              {hasIntervalBand && (
                <Area
                  type="monotone"
                  dataKey="band"
                  name="Conformal Band"
                  stroke="none"
                  fill={COLORS.primary}
                  fillOpacity={0.14}
                />
              )}
              {!isFuture && (
                <Line
                  type="monotone"
                  dataKey="actual"
                  name="Actual"
                  stroke={COLORS.text.secondary}
                  strokeWidth={2}
                  dot={false}
                />
              )}
              <Line
                type="monotone"
                dataKey="predicted"
                name="Predicted"
                stroke={COLORS.primary}
                strokeWidth={2.4}
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <AiSpotSummary
          spot="dashboard_insight"
          title="What Happened"
          autoLoad={true}
          params={{
            domain: dashboard?.latest_domain || undefined,
            latest_run_id: latest?.run_id || undefined,
          }}
          signature={`${dashboard?.total_forecast_runs ?? 0}:${latest?.run_id || 'empty'}`}
        />

        <div className="sx-card sx-fade-up" aria-label="Data quality and preprocessing summary" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: COLORS.text.primary }}>
                Data Quality &amp; Preprocessing
              </h3>
              <div style={{ marginTop: 3, fontSize: 12, color: COLORS.text.secondary }}>
                {quality ? `${quality.datasetName} (${quality.source === 'latest_run' ? 'latest evaluated dataset' : 'default retail demo profile'})` : 'Dataset preparation stats'}
              </div>
            </div>
            {quality?.suitabilityLabel && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 9px',
                  borderRadius: 999,
                  background: alpha(COLORS.primary, '1A'),
                  color: COLORS.primary,
                  border: `1px solid ${alpha(COLORS.primary, '44')}`,
                }}
              >
                {quality.suitabilityLabel}
              </span>
            )}
          </div>

          {!quality ? (
            <EmptyState
              compact
              icon="⚙"
              title="No preprocessing profile loaded yet"
              description="Upload and preprocess a CSV/Excel dataset or inspect the demo dataset."
            />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 12 }}>
              {[
                { label: 'Raw Rows', value: fmtInt(quality.rawRows) },
                { label: 'Cleaned Rows', value: fmtInt(quality.cleanedRows) },
                {
                  label: 'Train / Val / Test',
                  value: `${fmtInt(quality.trainRows)} / ${fmtInt(quality.valRows)} / ${fmtInt(quality.testRows)}`,
                },
                { label: 'Forecast Features', value: fmtInt(quality.forecastFeatures) },
                { label: 'Duplicates Removed', value: fmtInt(quality.duplicatesRemoved) },
                { label: 'Missing / Excluded', value: `${fmtInt(quality.missingHandled)} / ${fmtInt(quality.excludedFeatures)}` },
              ].map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 9,
                    background: COLORS.bg.inner,
                    border: `1px solid ${COLORS.bg.border}`,
                  }}
                >
                  <div style={{ fontSize: 10.5, color: COLORS.text.muted, textTransform: 'uppercase', fontWeight: 700 }}>
                    {stat.label}
                  </div>
                  <div style={{ marginTop: 3, fontWeight: 800, color: COLORS.text.primary }}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {typeof onNavigate === 'function' && (
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              style={{ marginTop: 12, width: '100%' }}
              onClick={() => onNavigate('retail')}
            >
              Upload / Preprocess Data →
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
