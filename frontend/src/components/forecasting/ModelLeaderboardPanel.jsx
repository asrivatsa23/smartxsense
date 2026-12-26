import React from 'react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import {
  CHART_AXIS_TICK,
  CHART_CATEGORY_TICK,
  CHART_GRID_PROPS,
  ChartTooltip,
  getChartTooltipProps,
} from '../charts/chartTheme';
import { formatMape, formatNumber } from './forecastFormatters';

/**
 * Validation-only Model Leaderboard bar chart and ranking table with Run Model buttons.
 */
export default function ModelLeaderboardPanel({
  domain,
  compareData,
  compareLoading,
  setModel,
  handleRunForecast,
  handleCompareModels,
}) {
  return (
    <div className="sx-card" style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0 }}>
              Model Leaderboard (Validation Metrics Only)
            </h3>
            <span style={{ background: alpha(COLORS.success, '22'), color: COLORS.success, border: `1px solid ${alpha(COLORS.success, '44')}`, borderRadius: 6, padding: '2px 8px', fontSize: 10, fontWeight: 700 }}>
              Selected on Validation Set
            </span>
            {compareData?.benchmark_execution && (
              <span
                style={{
                  background: compareData.benchmark_execution.reused ? alpha(COLORS.primary, '22') : alpha(COLORS.warning, '22'),
                  color: compareData.benchmark_execution.reused ? COLORS.primary : COLORS.warning,
                  border: `1px solid ${alpha(compareData.benchmark_execution.reused ? COLORS.primary : COLORS.warning, '44')}`,
                  borderRadius: 6,
                  padding: '2px 8px',
                  fontSize: 10,
                  fontWeight: 700,
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {compareData.benchmark_execution.reused ? 'Benchmark Reused' : 'Benchmark Computed'} ({compareData.benchmark_execution.execution_time_ms} ms)
              </span>
            )}
          </div>
          <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '4px 0 0' }}>
            Model recommendation is determined strictly by validation performance to ensure unbiased evaluation.
          </p>
        </div>
        {typeof handleCompareModels === 'function' && (
          <button
            type="button"
            className="sx-btn sx-btn-sm"
            onClick={handleCompareModels}
            disabled={compareLoading}
          >
            {compareLoading ? <RunningLabel label="Comparing..." /> : '▥ Compare Models'}
          </button>
        )}
      </div>

      {compareLoading && !compareData && <CardSkeleton height={240} />}

      {compareData?.ranking ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ background: COLORS.bg.dark, borderRadius: 12, padding: '16px 20px', border: `1px solid ${COLORS.bg.border}` }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginBottom: 2 }}>
              Validation RMSE by Candidate Model (Lower is Better)
            </div>
            <div style={{ fontSize: 11, color: COLORS.text.muted, marginBottom: 12 }}>
              Validation split RMSE used for adaptive model selection
            </div>
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={compareData.ranking} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="model" tick={CHART_CATEGORY_TICK} tickFormatter={(m) => m.replace('_', ' ').toUpperCase()} />
                <YAxis tick={CHART_AXIS_TICK} />
                <Tooltip
                  {...getChartTooltipProps('bar')}
                  content={<ChartTooltip />}
                  labelFormatter={(m) => String(m || '').replace(/_/g, ' ').toUpperCase()}
                  formatter={(val) => [formatNumber(val), 'Val RMSE']}
                />
                <Bar dataKey="validation_metrics.rmse" name="Val RMSE" radius={[4, 4, 0, 0]} maxBarSize={72}>
                  {compareData.ranking.map((entry) => (
                    <Cell
                      key={entry.model}
                      fill={modelColor(entry.model)}
                      stroke={entry.model === compareData.recommended_model ? COLORS.text.primary : 'none'}
                      strokeWidth={entry.model === compareData.recommended_model ? 2 : 0}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="sx-table-wrap">
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.muted }}>
                  <th style={{ padding: '10px 12px' }}>Rank</th>
                  <th style={{ padding: '10px 12px' }}>Model</th>
                  <th style={{ padding: '10px 12px' }}>Val RMSE</th>
                  <th style={{ padding: '10px 12px' }}>Val MAE</th>
                  <th style={{ padding: '10px 12px' }}>Val MAPE</th>
                  <th style={{ padding: '10px 12px' }}>Val R²</th>
                  <th style={{ padding: '10px 12px', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {compareData.ranking.map((row) => {
                  const isRec = row.model === compareData.recommended_model;
                  return (
                    <tr
                      key={row.model}
                      style={{
                        borderBottom: `1px solid ${alpha(COLORS.bg.border, '33')}`,
                        background: isRec ? alpha(COLORS.primary, '12') : 'transparent',
                      }}
                    >
                      <td style={{ padding: '12px', fontWeight: 700, color: isRec ? COLORS.primary : COLORS.text.primary }}>
                        #{row.rank}
                      </td>
                      <td style={{ padding: '12px', fontWeight: 600, color: COLORS.text.primary, textTransform: 'capitalize' }}>
                        <span
                          aria-hidden="true"
                          style={{
                            display: 'inline-block',
                            width: 10,
                            height: 10,
                            borderRadius: 3,
                            background: modelColor(row.model),
                            marginRight: 8,
                          }}
                        />
                        {row.model.replace('_', ' ')}
                        {isRec && (
                          <span
                            style={{
                              marginLeft: 8,
                              background: alpha(COLORS.success, '22'),
                              color: COLORS.success,
                              border: `1px solid ${alpha(COLORS.success, '44')}`,
                              borderRadius: 6,
                              padding: '2px 8px',
                              fontSize: 10,
                              fontWeight: 700,
                            }}
                          >
                            RECOMMENDED WINNER
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '12px', fontFamily: 'var(--font-mono)', color: COLORS.text.primary, fontWeight: 700 }}>
                        {formatNumber(row.validation_metrics?.rmse)}
                      </td>
                      <td style={{ padding: '12px', fontFamily: 'var(--font-mono)', color: COLORS.text.secondary }}>
                        {formatNumber(row.validation_metrics?.mae)}
                      </td>
                      <td style={{ padding: '12px', fontFamily: 'var(--font-mono)', color: COLORS.text.secondary }}>
                        {formatMape(row.validation_metrics?.mape)}
                      </td>
                      <td style={{ padding: '12px', fontFamily: 'var(--font-mono)', color: COLORS.text.secondary }}>
                        {formatNumber(row.validation_metrics?.r2, 3)}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="sx-btn sx-btn-sm"
                          onClick={() => {
                            setModel(row.model);
                            handleRunForecast(row.model, domain);
                          }}
                        >
                          Run Model
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div
          data-testid="model-comparison-empty"
          style={{ padding: '20px 0', color: COLORS.text.muted, fontSize: 13 }}
        >
          Run a forecast to see how the models compare.
        </div>
      )}
    </div>
  );
}
