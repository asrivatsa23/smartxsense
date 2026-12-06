import React, { useEffect, useState } from 'react';
import {
  ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { fetchDriftMonitoring } from '../../services/mlApi';
import { COLORS, alpha } from '../../styles/theme';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';
import AiSpotSummary from '../llm/AiSpotSummary';

const fmt = (val, decimals = 2) => {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  return Number(val).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const shortTime = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const URGENCY_META = {
  recommended: { label: 'Retrain Recommended', color: COLORS.accent },
  watch: { label: 'Watch Closely', color: COLORS.warning },
  none: { label: 'Stable — No Retrain Needed', color: COLORS.success },
};

/**
 * Rolling-window drift monitoring panel computed from real evaluated history runs.
 */
export default function DriftMonitoringPanel({ onNavigate, refreshSignal = 0 } = {}) {
  const [domainFilter, setDomainFilter] = useState('all');
  const [windowSize, setWindowSize] = useState(3);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [drift, setDrift] = useState(null);

  const loadDrift = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchDriftMonitoring({
        domain: domainFilter === 'all' ? undefined : domainFilter,
        window: windowSize,
        limit: 50,
      });
      setDrift(res);
    } catch (err) {
      setErrorMsg(err?.raw?.message || err?.message || 'Unable to load drift monitoring metrics.');
      setDrift(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDrift();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domainFilter, windowSize, refreshSignal]);

  const summary = drift?.summary || {};
  const rec = drift?.retrain_recommendation || {};
  const urgencyInfo = URGENCY_META[rec.urgency] || URGENCY_META.none;
  const anomalies = drift?.anomalies || [];
  const chartData = (drift?.series || []).map((pt) => ({
    label: `${shortTime(pt.timestamp)} · ${String(pt.model || '').replace(/_/g, ' ')}`,
    rmse: pt.rmse,
    rollingRmse: pt.rolling_rmse,
    isAnomaly: pt.is_anomaly,
  }));

  return (
    <div className="sx-card" aria-label="Drift monitoring panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>Error Drift Monitoring &amp; Retrain Advisory</span>
            {drift && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 9px',
                  borderRadius: 999,
                  background: alpha(urgencyInfo.color, '1A'),
                  color: urgencyInfo.color,
                  border: `1px solid ${alpha(urgencyInfo.color, '44')}`,
                }}
              >
                {urgencyInfo.label}
              </span>
            )}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
            Rolling test error computed strictly from evaluated forecast runs with ground-truth actuals (future runs excluded).
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="sx-segmented" role="group" aria-label="Drift domain filter">
            {[
              { id: 'all', label: 'All Domains' },
              { id: 'retail', label: 'Retail' },
              { id: 'electricity', label: 'Electricity' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`sx-seg-btn ${domainFilter === opt.id ? 'is-active' : ''}`}
                aria-pressed={domainFilter === opt.id}
                onClick={() => setDomainFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Drift rolling window"
            value={windowSize}
            onChange={(e) => setWindowSize(Number(e.target.value))}
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              borderRadius: 8,
              padding: '6px 10px',
              color: COLORS.text.primary,
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            <option value={3}>Window: 3 runs</option>
            <option value={5}>Window: 5 runs</option>
            <option value={7}>Window: 7 runs</option>
          </select>

          <button type="button" className="sx-btn sx-btn-sm" onClick={loadDrift} disabled={loading}>
            {loading ? <RunningLabel label="Checking..." /> : '↻ Check Drift'}
          </button>
        </div>
      </div>

      {loading && !drift && <CardSkeleton height={180} />}

      {!loading && errorMsg && (
        <div style={{ padding: 12, borderRadius: 10, background: alpha(COLORS.accent, '16'), color: COLORS.accent, fontSize: 13 }}>
          {errorMsg}
        </div>
      )}

      {drift && drift.status === 'empty' && (
        <EmptyState
          compact
          icon="∿"
          title="No evaluated forecast runs with ground-truth actuals yet"
          description={drift.message || 'Run a Retail or Electricity test evaluation forecast to populate rolling drift monitoring.'}
          action={
            typeof onNavigate === 'function' ? (
              <button type="button" className="sx-btn sx-btn-primary sx-btn-sm" onClick={() => onNavigate('retail')}>
                Run Test Evaluation →
              </button>
            ) : null
          }
        />
      )}

      {drift && drift.status === 'insufficient_history' && (
        <div style={{ padding: 14, borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, fontSize: 13, color: COLORS.text.secondary }}>
          <strong style={{ color: COLORS.text.primary }}>Insufficient history for rolling drift:</strong> {drift.message}{' '}
          Current single run RMSE: <strong style={{ color: COLORS.primary }}>{fmt(summary.latest_rmse)}</strong>.
        </div>
      )}

      {drift && drift.has_sufficient_data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {[
              { label: 'Evaluated Runs', value: String(drift.evaluated_runs), color: COLORS.primary },
              { label: 'Baseline RMSE', value: fmt(summary.baseline_rmse), color: COLORS.text.primary },
              { label: `Rolling RMSE (w=${drift.effective_window})`, value: fmt(summary.latest_rolling_rmse), color: COLORS.secondary },
              {
                label: 'Rolling Drift',
                value: summary.rolling_drift_pct != null ? `${summary.rolling_drift_pct >= 0 ? '+' : ''}${summary.rolling_drift_pct.toFixed(1)}%` : '—',
                color: (summary.rolling_drift_pct || 0) >= 20 ? COLORS.accent : ((summary.rolling_drift_pct || 0) >= 10 ? COLORS.warning : COLORS.success),
              },
              {
                label: 'Flagged Anomalies',
                value: String(summary.anomaly_count ?? 0),
                color: (summary.anomaly_count || 0) > 0 ? COLORS.warning : COLORS.success,
              },
            ].map((item) => (
              <div key={item.label} style={{ padding: '10px 12px', borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}` }}>
                <div style={{ fontSize: 10.5, color: COLORS.text.muted, textTransform: 'uppercase', fontWeight: 700 }}>{item.label}</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: item.color, marginTop: 4 }}>{item.value}</div>
              </div>
            ))}
          </div>

          {chartData.length > 0 && (
            <ResponsiveContainer width="100%" height={230}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 6, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
                <XAxis dataKey="label" tick={{ fill: COLORS.text.muted, fontSize: 10 }} interval="preserveStartEnd" minTickGap={24} />
                <YAxis tick={{ fill: COLORS.text.muted, fontSize: 10.5 }} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{ background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, fontSize: 12, color: COLORS.text.primary }}
                  formatter={(val, name) => [fmt(val), name]}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: COLORS.text.secondary }} />
                <Line type="monotone" dataKey="rmse" name="Run RMSE" stroke={COLORS.text.secondary} strokeWidth={1.8} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="rollingRmse" name="Rolling Mean RMSE" stroke={COLORS.primary} strokeWidth={2.5} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}

          {anomalies.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.warning }}>
                Flagged Error Anomalies ({anomalies.length})
              </div>
              {anomalies.slice(0, 4).map((anom) => (
                <div
                  key={anom.run_id || anom.timestamp}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: alpha(COLORS.warning, '12'),
                    border: `1px solid ${alpha(COLORS.warning, '44')}`,
                    fontSize: 12,
                    color: COLORS.text.primary,
                  }}
                >
                  <strong>{shortTime(anom.timestamp)} · {anom.domain} · {String(anom.model || '').replace(/_/g, ' ')}</strong>:{' '}
                  {(anom.reasons || []).join('; ')}
                </div>
              ))}
            </div>
          )}

          <AiSpotSummary
            spot="drift_summary"
            title="Drift & Retrain Advisory"
            autoLoad={true}
            params={{
              domain: domainFilter === 'all' ? undefined : domainFilter,
              window: windowSize,
            }}
            signature={`${domainFilter}:${windowSize}:${drift.evaluated_runs}:${summary.latest_rolling_rmse}:${summary.anomaly_count}`}
          />
        </>
      )}
    </div>
  );
}
