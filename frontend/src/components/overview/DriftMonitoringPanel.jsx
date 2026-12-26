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
  recommended: { label: 'Retrain Recommended', color: COLORS.error },
  watch: { label: 'Watch Closely', color: COLORS.warning },
  none: { label: 'Stable — No Retrain Needed', color: COLORS.success },
};

/**
 * Grouped rolling-window drift monitoring panel computed strictly within comparable
 * `(domain, dataset, model, scope)` groups with >= 3 evaluated runs.
 */
export default function DriftMonitoringPanel({ onNavigate, refreshSignal = 0, onDriftChange } = {}) {
  const [domainFilter, setDomainFilter] = useState('all');
  const [selectedGroupKey, setSelectedGroupKey] = useState('');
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
        groupKey: selectedGroupKey || undefined,
        window: windowSize,
        limit: 50,
      });
      setDrift(res);
      if (typeof onDriftChange === 'function') onDriftChange(res);
    } catch (err) {
      setErrorMsg(err?.raw?.message || err?.message || 'Unable to load drift monitoring metrics.');
      setDrift(null);
      if (typeof onDriftChange === 'function') onDriftChange(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDrift();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domainFilter, selectedGroupKey, windowSize, refreshSignal]);

  const summary = drift?.summary || {};
  const rec = drift?.retrain_recommendation || {};
  const isComparableDrift = Boolean(drift?.is_comparable_drift);
  const activeGroup = drift?.active_group || null;
  const availableGroups = drift?.available_groups || [];
  const urgencyInfo = isComparableDrift
    ? (URGENCY_META[rec.urgency] || URGENCY_META.none)
    : {
        label: drift?.status === 'non_comparable_trend' ? 'Mixed Settings — Not Drift' : 'No Drift / Retrain Advice',
        color: COLORS.text.secondary,
      };
  const anomalies = isComparableDrift ? (drift?.anomalies || []) : [];
  const chartData = (drift?.series || []).map((pt) => ({
    label: `${shortTime(pt.timestamp)} · ${String(pt.model || '').replace(/_/g, ' ')}`,
    rmse: pt.rmse,
    rollingRmse: isComparableDrift ? pt.rolling_rmse : null,
    isAnomaly: pt.is_anomaly,
  }));

  const headingTitle = drift?.panel_title || 'Error Drift Monitoring & Retrain Advisory';

  return (
    <div className="sx-card" aria-label="Drift monitoring panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>{headingTitle}</span>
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
            Drift is computed strictly within identical (domain, dataset, model, scope) groups having at least 3 evaluated test runs (future forecasts excluded).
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
                onClick={() => {
                  setDomainFilter(opt.id);
                  setSelectedGroupKey('');
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {availableGroups.length > 0 && (
            <select
              aria-label="Drift comparison group"
              value={selectedGroupKey || activeGroup?.group_key || ''}
              onChange={(e) => setSelectedGroupKey(e.target.value)}
              style={{
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.controlBorder}`,
                borderRadius: 8,
                padding: '6px 10px',
                color: COLORS.text.primary,
                fontSize: 12,
                fontWeight: 700,
                width: '100%',
                maxWidth: 280,
                minWidth: 0,
              }}
            >
              {!activeGroup && <option value="">All Mixed Settings ({drift?.total_evaluated_runs || 0} runs)</option>}
              {availableGroups.map((grp) => (
                <option key={grp.group_key} value={grp.group_key}>
                  {grp.group_label} ({grp.run_count}{grp.drift_eligible ? ' · Drift OK' : ' · <3 runs'})
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Drift rolling window"
            value={windowSize}
            onChange={(e) => setWindowSize(Number(e.target.value))}
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.controlBorder}`,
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

      {activeGroup && (
        <div
          data-testid="drift-group-caption"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 8,
            background: COLORS.bg.dark,
            border: `1px solid ${COLORS.bg.border}`,
            fontSize: 12,
            color: COLORS.text.secondary,
          }}
        >
          <span style={{ fontWeight: 700, color: COLORS.text.primary }}>Comparison Group:</span>
          <span style={{ color: COLORS.primary, fontWeight: 700 }}>{activeGroup.group_label}</span>
          <span>· {activeGroup.run_count} comparable run(s)</span>
          {(drift?.excluded_other_group_runs || 0) > 0 && (
            <span>· {drift.excluded_other_group_runs} run(s) from different settings excluded</span>
          )}
        </div>
      )}

      {loading && !drift && <CardSkeleton height={180} />}

      {!loading && errorMsg && (
        <div style={{ padding: 12, borderRadius: 10, background: alpha(COLORS.error, '16'), color: COLORS.error, fontSize: 13 }}>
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
              <button type="button" className="sx-btn sx-btn-primary sx-btn-sm" onClick={() => onNavigate('domains')}>
                Run Test Evaluation →
              </button>
            ) : null
          }
        />
      )}

      {drift && (drift.status === 'insufficient_history' || drift.status === 'non_comparable_trend') && (
        <>
          <div style={{ padding: 14, borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, fontSize: 13, color: COLORS.text.secondary }}>
            <strong style={{ color: COLORS.text.primary }}>
              {drift.status === 'non_comparable_trend'
                ? 'Run-to-run error trend (different settings, not drift):'
                : 'Insufficient comparable runs for drift:'}
            </strong>{' '}
            {drift.message}{' '}
            Latest run RMSE: <strong style={{ color: COLORS.primary }}>{fmt(summary.latest_rmse)}</strong>.
          </div>

          {chartData.length > 0 && (
            <ResponsiveContainer width="100%" height={210}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 6, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
                <XAxis dataKey="label" tick={{ fill: COLORS.text.muted, fontSize: 10 }} interval="preserveStartEnd" minTickGap={24} />
                <YAxis tick={{ fill: COLORS.text.muted, fontSize: 10.5 }} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{ background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, fontSize: 12, color: COLORS.text.primary }}
                  formatter={(val, name) => [fmt(val), name]}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: COLORS.text.secondary }} />
                <Line type="monotone" dataKey="rmse" name="Run RMSE (different settings)" stroke={COLORS.text.secondary} strokeWidth={1.8} dot={{ r: 3, fill: COLORS.text.secondary, strokeWidth: 0 }} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </>
      )}

      {drift && isComparableDrift && drift.has_sufficient_data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {[
              { label: 'Comparable Runs', value: String(drift.evaluated_runs), color: COLORS.primary },
              { label: 'Group Baseline RMSE', value: fmt(summary.baseline_rmse), color: COLORS.text.primary },
              { label: `Rolling RMSE (w=${drift.effective_window})`, value: fmt(summary.latest_rolling_rmse), color: COLORS.secondary },
              {
                label: 'Rolling Drift',
                value: summary.rolling_drift_pct != null ? `${summary.rolling_drift_pct >= 0 ? '+' : ''}${summary.rolling_drift_pct.toFixed(1)}%` : '—',
                color: (summary.rolling_drift_pct || 0) >= 20 ? COLORS.error : ((summary.rolling_drift_pct || 0) >= 10 ? COLORS.warning : COLORS.success),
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
                <Line type="monotone" dataKey="rmse" name="Run RMSE" stroke={COLORS.accent} strokeWidth={2.5} strokeDasharray="5 3" dot={{ r: 3, fill: COLORS.accent, strokeWidth: 0 }} />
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
                  <strong>{shortTime(anom.timestamp)} · {anom.domain} · {anom.dataset_id} · {String(anom.model || '').replace(/_/g, ' ')} ({anom.scope})</strong>:{' '}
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
              group_key: activeGroup?.group_key || selectedGroupKey || undefined,
              window: windowSize,
            }}
            signature={`${activeGroup?.group_key || domainFilter}:${windowSize}:${drift.evaluated_runs}:${summary.latest_rolling_rmse}:${summary.anomaly_count}`}
          />
        </>
      )}
    </div>
  );
}
