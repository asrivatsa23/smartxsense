import React, { useEffect, useState } from 'react';
import { fetchDashboardSummary } from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { useToast } from '../common/ToastContext';
import { KpiGridSkeleton, CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';
import AiSpotSummary from '../llm/AiSpotSummary';
import DriftMonitoringPanel from './DriftMonitoringPanel';

const formatMape = (val) => {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  const pct = num < 50 ? num * 100 : num;
  return `${pct.toFixed(2)}%`;
};

const formatNumber = (val, decimals = 2) => {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  return Number(val).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const formatTime = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function OverviewDashboard({ onNavigate, onOpenReport, onRunHistoryUpdated } = {}) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [data, setData] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const load = async ({ announce = false } = {}) => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetchDashboardSummary({ recentLimit: 10 });
      setData(res);
      setRefreshTick((t) => t + 1);
      if (announce) {
        showToast({ type: 'success', message: 'Dashboard summary refreshed from live history.' });
        if (typeof onRunHistoryUpdated === 'function') onRunHistoryUpdated();
      }
    } catch (err) {
      setLoadFailed(true);
      setData(null);
      showToast({
        type: 'error',
        title: 'Dashboard Load Failed',
        message: err.message || 'Unable to load dashboard summary.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const latest = data?.latest_forecast;
  const metrics = data?.latest_metrics || {};
  const domainDist = data?.domain_distribution || {};
  const latestModelColor = data?.latest_model ? modelColor(data.latest_model) : COLORS.success;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="sx-page-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
            Overview Dashboard
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
            Live operational summary from forecast history and evaluated model runs.
          </p>
        </div>
        <button
          type="button"
          className="sx-btn"
          onClick={() => load({ announce: true })}
          disabled={loading}
        >
          {loading ? <RunningLabel label="Running..." /> : '↻ Refresh'}
        </button>
      </div>

      {loading && !data && (
        <>
          <KpiGridSkeleton count={6} />
          <div className="sx-grid-2-1">
            <CardSkeleton height={260} />
            <CardSkeleton height={260} />
          </div>
        </>
      )}

      {!loading && loadFailed && !data && (
        <EmptyState
          icon="!"
          title="Unable to reach backend dashboard endpoint"
          description="Verify that the SmartXSense API is running, then try refreshing."
          action={
            <button type="button" className="sx-btn sx-btn-primary" onClick={() => load({ announce: true })}>
              Retry Dashboard Load
            </button>
          }
        />
      )}

      {data && (
        <>
          <div className="sx-kpi-grid">
            {[
              { label: 'Total Forecast Runs', value: data.total_forecast_runs ?? 0, color: COLORS.primary },
              { label: 'Latest Domain', value: data.latest_domain || '—', color: COLORS.secondary },
              {
                label: 'Latest Model',
                value: (data.latest_model || '—').replace(/_/g, ' '),
                color: latestModelColor,
              },
              { label: 'Latest RMSE', value: formatNumber(metrics.rmse), color: COLORS.warning },
              { label: 'Latest MAPE', value: formatMape(metrics.mape), color: COLORS.accent },
              { label: 'Future Forecasts', value: data.future_forecast_runs ?? 0, color: COLORS.success },
            ].map((card) => (
              <div key={card.label} className="sx-card sx-card-interactive" style={{ padding: 16 }}>
                <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700 }}>
                  {card.label}
                </div>
                <div style={{ marginTop: 8, fontSize: 22, fontWeight: 800, color: card.color, textTransform: 'capitalize' }}>
                  {card.value}
                </div>
              </div>
            ))}
          </div>

          <AiSpotSummary
            spot="dashboard_insight"
            title="What Happened"
            autoLoad={true}
            params={{
              domain: data.latest_domain || undefined,
              latest_run_id: latest?.run_id || undefined,
            }}
            signature={`${data.total_forecast_runs ?? 0}:${latest?.run_id || 'empty'}`}
          />

          <DriftMonitoringPanel onNavigate={onNavigate} refreshSignal={refreshTick} />

          <div className="sx-grid-2-1">
            <div className="sx-card" style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, color: COLORS.text.primary }}>Recent Forecast Runs</div>
                {typeof onNavigate === 'function' && (
                  <button type="button" className="sx-btn sx-btn-sm" onClick={() => onNavigate('reports')}>
                    All Reports →
                  </button>
                )}
              </div>
              {(data.recent_runs || []).length === 0 ? (
                <EmptyState
                  compact
                  icon="↗"
                  title="No forecast runs recorded yet"
                  description="Launch a Retail or Electricity forecast to populate evaluation metrics and audit runs."
                  action={
                    typeof onNavigate === 'function' ? (
                      <button type="button" className="sx-btn sx-btn-primary sx-btn-sm" onClick={() => onNavigate('retail')}>
                        Start Retail Forecast →
                      </button>
                    ) : null
                  }
                />
              ) : (
                <div className="sx-table-wrap">
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ color: COLORS.text.secondary, textAlign: 'left' }}>
                        <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>Time</th>
                        <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>Domain</th>
                        <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>Model</th>
                        <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>Type</th>
                        <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>Metric / Horizon</th>
                        <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textAlign: 'right' }}>Audit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent_runs.map((run) => {
                        const mColor = modelColor(run.model);
                        return (
                          <tr key={run.run_id}>
                            <td style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, whiteSpace: 'nowrap' }}>
                              {formatTime(run.timestamp)}
                            </td>
                            <td style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>
                              {run.domain}
                            </td>
                            <td style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <span style={{ width: 8, height: 8, borderRadius: '50%', background: mColor, flexShrink: 0 }} />
                                <span>{String(run.model || '').replace(/_/g, ' ')}</span>
                              </span>
                            </td>
                            <td style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                              {run.forecast_type === 'future' ? 'Future' : 'Test'}
                            </td>
                            <td style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                              {run.metrics?.rmse != null
                                ? `RMSE ${formatNumber(run.metrics.rmse)}`
                                : (run.horizon != null ? `h=${run.horizon}` : '—')}
                            </td>
                            <td style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textAlign: 'right' }}>
                              {typeof onOpenReport === 'function' && (
                                <button
                                  type="button"
                                  className="sx-btn sx-btn-sm"
                                  onClick={() => onOpenReport(run.run_id)}
                                >
                                  Inspect
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="sx-card" style={{ padding: 18 }}>
              <div style={{ fontWeight: 700, marginBottom: 12, color: COLORS.text.primary }}>Domain Distribution</div>
              {Object.keys(domainDist).length === 0 ? (
                <EmptyState
                  compact
                  icon="◪"
                  title="No domain activity yet"
                  description="Domain run counts appear automatically after your first forecast."
                />
              ) : (
                Object.entries(domainDist).map(([domainName, count]) => (
                  <div
                    key={domainName}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '8px 0',
                      borderBottom: `1px solid ${COLORS.bg.border}`,
                      fontSize: 13,
                    }}
                  >
                    <span style={{ textTransform: 'capitalize', color: COLORS.text.secondary }}>{domainName}</span>
                    <span style={{ fontWeight: 700, color: COLORS.primary }}>{count}</span>
                  </div>
                ))
              )}

              {latest && (
                <div style={{ marginTop: 18, padding: 12, borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontWeight: 700, marginBottom: 8, color: COLORS.text.primary, fontSize: 13 }}>Latest Run</div>
                  <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.65 }}>
                    <div>Type: <strong style={{ color: COLORS.text.primary }}>{latest.forecast_type}</strong></div>
                    <div>Artifact: <strong style={{ color: COLORS.text.primary }}>{latest.artifact_source || '—'}</strong></div>
                    <div>Features: <strong style={{ color: COLORS.text.primary }}>{latest.features_id || '—'}</strong></div>
                    <div>Points: <strong style={{ color: COLORS.text.primary }}>{latest.prediction_count ?? '—'}</strong></div>
                  </div>
                </div>
              )}

              {typeof onNavigate === 'function' && (
                <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="sx-btn sx-btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => onNavigate('forecast')}
                  >
                    Open Forecasts →
                  </button>
                  <button
                    type="button"
                    className="sx-btn"
                    onClick={() => onNavigate('xai')}
                  >
                    Explainability
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
