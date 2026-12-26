import React from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import TrendValue from '../common/TrendValue';
import AiSpotSummary from '../llm/AiSpotSummary';
import {
  CHART_AXIS_TICK,
  CHART_GRID_PROPS,
  CHART_LEGEND_STYLE,
  ChartTooltip,
  getChartTooltipProps,
} from '../charts/chartTheme';
import { formatMape, formatNumber, formatTimestamp } from './forecastFormatters';

/**
 * Side-by-side comparison table, overlaid forecast chart, and AI diff summary
 * for two forecast history runs fetched from `/api/v1/reports/<run_id>`.
 */
export default function RunComparisonView({ reports, onClose }) {
  if (!Array.isArray(reports) || reports.length !== 2) return null;

  const [repA, repB] = reports;
  const ptsA = repA.forecast_data?.points || [];
  const ptsB = repB.forecast_data?.points || [];
  const maxLen = Math.min(Math.max(ptsA.length, ptsB.length), 60);
  const mergedComparePts = Array.from({ length: maxLen }, (_, idx) => ({
    step: ptsA[idx]?.timestamp
      ? formatTimestamp(ptsA[idx].timestamp)
      : (ptsB[idx]?.timestamp ? formatTimestamp(ptsB[idx].timestamp) : `#${idx + 1}`),
    runA: ptsA[idx]?.predicted != null ? Number(ptsA[idx].predicted) : null,
    runB: ptsB[idx]?.predicted != null ? Number(ptsB[idx].predicted) : null,
  }));

  const rmseA = repA.metrics?.rmse;
  const rmseB = repB.metrics?.rmse;
  const maeA = repA.metrics?.mae;
  const maeB = repB.metrics?.mae;
  const rmseDiffPct = rmseA != null && rmseB != null && Math.abs(rmseA) > 1e-9
    ? ((rmseB - rmseA) / Math.abs(rmseA)) * 100
    : null;
  const maeDiffPct = maeA != null && maeB != null && Math.abs(maeA) > 1e-9
    ? ((maeB - maeA) / Math.abs(maeA)) * 100
    : null;

  return (
    <div
      aria-label="Run comparison panel"
      style={{
        padding: 16,
        borderRadius: 12,
        background: COLORS.bg.dark,
        border: `1px solid ${alpha(COLORS.primary, '55')}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ fontSize: 14, fontWeight: 800, color: COLORS.text.primary }}>
          Comparing Two Forecast Runs
        </div>
        {typeof onClose === 'function' && (
          <button type="button" className="sx-btn sx-btn-sm" onClick={onClose}>
            Close Comparison
          </button>
        )}
      </div>

      <div className="sx-table-wrap">
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr style={{ borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.muted, textAlign: 'left' }}>
              <th style={{ padding: '8px 10px' }}>Metric</th>
              <th style={{ padding: '8px 10px', color: modelColor(repA.model), textTransform: 'capitalize' }}>
                Run A: {String(repA.model || '').replace(/_/g, ' ')} ({repA.domain})
              </th>
              <th style={{ padding: '8px 10px', color: modelColor(repB.model), textTransform: 'capitalize' }}>
                Run B: {String(repB.model || '').replace(/_/g, ' ')} ({repB.domain})
              </th>
              <th style={{ padding: '8px 10px' }}>Delta (B vs A)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>RMSE</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(rmseA)}</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(rmseB)}</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                {rmseDiffPct != null ? <TrendValue value={rmseDiffPct} higherIsBetter={false} suffix="%" /> : '—'}
              </td>
            </tr>
            <tr>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>MAE</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(maeA)}</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(maeB)}</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                {maeDiffPct != null ? <TrendValue value={maeDiffPct} higherIsBetter={false} suffix="%" /> : '—'}
              </td>
            </tr>
            <tr>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>MAPE / R²</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatMape(repA.metrics?.mape)} / {formatNumber(repA.metrics?.r2, 3)}</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatMape(repB.metrics?.mape)} / {formatNumber(repB.metrics?.r2, 3)}</td>
              <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.muted }}>
                {ptsA.length} pts vs {ptsB.length} pts
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {mergedComparePts.length > 0 && (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={mergedComparePts} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
            <CartesianGrid {...CHART_GRID_PROPS} />
            <XAxis dataKey="step" tick={{ ...CHART_AXIS_TICK, fontSize: 10 }} minTickGap={20} />
            <YAxis tick={{ ...CHART_AXIS_TICK, fontSize: 10 }} domain={['auto', 'auto']} />
            <Tooltip
              {...getChartTooltipProps('line')}
              content={<ChartTooltip />}
              formatter={(val, name) => [formatNumber(val), name]}
            />
            <Legend wrapperStyle={CHART_LEGEND_STYLE} />
            <Line type="monotone" dataKey="runA" name={`Run A: ${String(repA.model || '').replace(/_/g, ' ')}`} stroke={modelColor(repA.model)} strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="runB" name={`Run B: ${String(repB.model || '').replace(/_/g, ' ')}`} stroke={modelColor(repB.model)} strokeWidth={2} strokeDasharray="5 3" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      )}

      <AiSpotSummary
        spot="history_diff"
        title="Run Comparison Summary"
        autoLoad={true}
        params={{
          run_id_a: repA.run_id,
          run_id_b: repB.run_id,
        }}
        signature={`${repA.run_id}::${repB.run_id}`}
      />
    </div>
  );
}
