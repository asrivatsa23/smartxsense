import React from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import TrendValue from '../common/TrendValue';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';
import AiSpotSummary from '../llm/AiSpotSummary';
import { customTooltipStyle, formatMape, formatNumber, formatTimestamp } from './forecastFormatters';

/**
 * URL-synced Forecast History table with "Compare Two Runs" side-by-side metrics
 * and overlaid forecast chart.
 */
export default function ForecastHistoryPanel({
  filteredHistoryRuns,
  historyDomainFilter,
  setHistoryDomainFilter,
  historyTypeFilter,
  setHistoryTypeFilter,
  historyLoading,
  historyError,
  compareRunIds,
  setCompareRunIds,
  runCompareLoading,
  runCompareReports,
  setRunCompareReports,
  toggleRunSelection,
  handleCompareTwoRuns,
  loadForecastHistory,
}) {
  return (
    <div className="sx-card" style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0 }}>
            Forecast History
          </h3>
          <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '4px 0 0' }}>
            Select any two runs to compare metrics and forecast series side by side. Filters persist in the URL.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="sx-btn sx-btn-primary sx-btn-sm"
            onClick={handleCompareTwoRuns}
            disabled={compareRunIds.length !== 2 || runCompareLoading}
          >
            {runCompareLoading ? <RunningLabel label="Running..." /> : `Compare Two Runs (${compareRunIds.length}/2)`}
          </button>
          {compareRunIds.length > 0 && (
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              onClick={() => {
                setCompareRunIds([]);
                setRunCompareReports(null);
              }}
            >
              Clear Selection
            </button>
          )}
          <button
            type="button"
            className="sx-btn sx-btn-sm"
            onClick={() => loadForecastHistory({ announce: true })}
            disabled={historyLoading}
          >
            {historyLoading ? <RunningLabel label="Running..." /> : '↻ Refresh History'}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
        <div className="sx-segmented" role="group" aria-label="History domain filter">
          {[
            { id: 'all', label: 'All Domains' },
            { id: 'retail', label: 'Retail' },
            { id: 'electricity', label: 'Electricity' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`sx-seg-btn ${historyDomainFilter === opt.id ? 'is-active' : ''}`}
              aria-pressed={historyDomainFilter === opt.id}
              onClick={() => setHistoryDomainFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="sx-segmented" role="group" aria-label="History forecast type filter">
          {[
            { id: 'all', label: 'All Types' },
            { id: 'test_evaluation', label: 'Test Eval' },
            { id: 'future', label: 'Future' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`sx-seg-btn ${historyTypeFilter === opt.id ? 'is-active' : ''}`}
              aria-pressed={historyTypeFilter === opt.id}
              onClick={() => setHistoryTypeFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {runCompareReports && runCompareReports.length === 2 && (() => {
        const [repA, repB] = runCompareReports;
        const ptsA = repA.forecast_data?.points || [];
        const ptsB = repB.forecast_data?.points || [];
        const maxLen = Math.min(Math.max(ptsA.length, ptsB.length), 60);
        const mergedComparePts = Array.from({ length: maxLen }, (_, idx) => ({
          step: ptsA[idx]?.timestamp ? formatTimestamp(ptsA[idx].timestamp) : (ptsB[idx]?.timestamp ? formatTimestamp(ptsB[idx].timestamp) : `#${idx + 1}`),
          runA: ptsA[idx]?.predicted != null ? Number(ptsA[idx].predicted) : null,
          runB: ptsB[idx]?.predicted != null ? Number(ptsB[idx].predicted) : null,
        }));
        const rmseA = repA.metrics?.rmse;
        const rmseB = repB.metrics?.rmse;
        const maeA = repA.metrics?.mae;
        const maeB = repB.metrics?.mae;
        const rmseDiffPct = rmseA != null && rmseB != null && Math.abs(rmseA) > 1e-9 ? ((rmseB - rmseA) / Math.abs(rmseA)) * 100 : null;
        const maeDiffPct = maeA != null && maeB != null && Math.abs(maeA) > 1e-9 ? ((maeB - maeA) / Math.abs(maeA)) * 100 : null;

        return (
          <div
            aria-label="Run comparison panel"
            style={{
              marginBottom: 18,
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
              <button type="button" className="sx-btn sx-btn-sm" onClick={() => setRunCompareReports(null)}>
                Close Comparison
              </button>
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
                  <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} />
                  <XAxis dataKey="step" tick={{ fill: COLORS.text.muted, fontSize: 10 }} minTickGap={20} />
                  <YAxis tick={{ fill: COLORS.text.muted, fontSize: 10 }} domain={['auto', 'auto']} />
                  <Tooltip contentStyle={customTooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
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
      })()}

      {!historyError && !historyLoading && filteredHistoryRuns.length === 0 && (
        <EmptyState
          compact
          icon="▤"
          title="No matching forecast runs"
          description="Adjust history filters or run a forecast to populate history."
        />
      )}

      {filteredHistoryRuns.length > 0 && (
        <div className="sx-table-wrap">
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: COLORS.text.secondary, textAlign: 'left' }}>
                <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Compare</th>
                <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Time</th>
                <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Domain</th>
                <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Model</th>
                <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Type</th>
                <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Metrics</th>
              </tr>
            </thead>
            <tbody>
              {filteredHistoryRuns.map((run) => {
                const ts = run.timestamp ? new Date(run.timestamp) : null;
                const timeLabel = ts && !Number.isNaN(ts.getTime())
                  ? ts.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                  : '—';
                const typeLabel = run.forecast_type === 'future' ? 'Future Forecast' : 'Test Evaluation';
                const modelLabel = String(run.model || '').replace(/_/g, ' ');
                const isPicked = compareRunIds.includes(run.run_id);
                let metricsLabel = `${run.prediction_count || 0} points`;
                if (run.forecast_type === 'future' && run.horizon != null) {
                  metricsLabel = `Horizon ${run.horizon} · ${run.prediction_count || 0} points`;
                } else if (run.metrics) {
                  const rmse = run.metrics.rmse != null ? `RMSE ${formatNumber(run.metrics.rmse)}` : null;
                  const mape = run.metrics.mape != null ? `MAPE ${formatMape(run.metrics.mape)}` : null;
                  metricsLabel = [rmse, mape].filter(Boolean).join(' · ') || metricsLabel;
                }
                return (
                  <tr key={run.run_id} style={{ color: COLORS.text.primary, background: isPicked ? alpha(COLORS.primary, '12') : 'transparent' }}>
                    <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                      <button
                        type="button"
                        className={`sx-btn sx-btn-sm ${isPicked ? 'sx-btn-primary' : ''}`}
                        aria-pressed={isPicked}
                        aria-label={`Select run ${run.run_id} for comparison`}
                        onClick={() => toggleRunSelection(run.run_id)}
                      >
                        {isPicked ? '✓ Selected' : 'Select'}
                      </button>
                    </td>
                    <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, whiteSpace: 'nowrap' }}>{timeLabel}</td>
                    <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>{run.domain}</td>
                    <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: modelColor(run.model) }} />
                        {modelLabel}
                      </span>
                    </td>
                    <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>{typeLabel}</td>
                    <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.secondary }}>{metricsLabel}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
