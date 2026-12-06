import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { CardSkeleton } from '../common/Skeleton';
import EmptyState from '../common/EmptyState';
import AiSpotSummary from '../llm/AiSpotSummary';
import DriftMonitoringPanel from './DriftMonitoringPanel';
import {
  buildDataQualitySummary,
  buildRealActivityTimeline,
  formatRunTimestamp,
} from '../../utils/overviewDashboardHelpers';

function QualityStat({ label, value }) {
  return (
    <div
      style={{
        padding: '9px 11px',
        borderRadius: 10,
        background: COLORS.bg.inner,
        border: `1px solid ${COLORS.bg.border}`,
      }}
    >
      <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', color: COLORS.text.muted }}>
        {label}
      </div>
      <div style={{ fontSize: 13.5, fontWeight: 800, fontFamily: 'var(--font-mono)', color: COLORS.text.primary, marginTop: 2 }}>
        {value !== undefined && value !== null ? String(value) : '—'}
      </div>
    </div>
  );
}

/**
 * Right-hand Dashboard column housing:
 * 1) "Latest run at a glance" (What Happened AI spot with 1-line scope caption)
 * 2) Data Quality & Preprocessing summary
 * 3) Real Activity Timeline (runs, uploads, client exports — never fake)
 * 4) Grouped Drift Monitoring panel
 */
export default function DashboardRightRail({
  latestForecast,
  latestReport,
  fallbackProfile,
  reportLoading,
  runs = [],
  datasets = [],
  exportEvents = [],
  refreshTick = 0,
  onNavigate,
  onOpenReport,
  onDriftChange,
}) {
  const quality = buildDataQualitySummary({ latestReport, fallbackProfile });
  const timeline = buildRealActivityTimeline({ runs, datasets, exportEvents, limit: 10 });
  const splitLabel = quality && (quality.trainRows || quality.valRows || quality.testRows)
    ? `${quality.trainRows ?? 0} / ${quality.valRows ?? 0} / ${quality.testRows ?? 0}`
    : '—';

  return (
    <aside className="sx-dash-right-rail" aria-label="Insights, quality, timeline and drift" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. Latest run at a glance */}
      {latestForecast?.run_id ? (
        <AiSpotSummary
          spot="dashboard_insight"
          title="Latest run at a glance"
          autoLoad={true}
          params={{ run_id: latestForecast.run_id }}
          signature={latestForecast.run_id}
        />
      ) : (
        <div className="sx-card" style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 800, color: COLORS.text.primary }}>
            Latest run at a glance
          </h3>
          <EmptyState
            compact
            icon="◎"
            title="No run summary yet"
            description="Run a forecast to generate a grounded What Happened summary here."
          />
        </div>
      )}

      {/* 2. Data Quality & Preprocessing */}
      <div className="sx-card sx-fade-up" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: COLORS.text.primary }}>
              Data Quality & Preprocessing
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
              {quality ? `${quality.datasetName} (${quality.source === 'latest_run' ? 'latest run' : 'dataset profile'})` : 'Preprocessing & split integrity'}
            </p>
          </div>
          {quality?.suitabilityLabel && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                padding: '2px 9px',
                borderRadius: 999,
                background: alpha(COLORS.success, '1A'),
                color: COLORS.success,
                border: `1px solid ${alpha(COLORS.success, '44')}`,
              }}
            >
              {quality.suitabilityLabel}
            </span>
          )}
        </div>

        {reportLoading && !quality ? (
          <CardSkeleton lines={3} />
        ) : quality ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <QualityStat label="Raw → Clean Rows" value={`${quality.rawRows ?? '—'} → ${quality.cleanedRows ?? '—'}`} />
            <QualityStat label="Train / Val / Test" value={splitLabel} />
            <QualityStat label="Duplicates Dropped" value={quality.duplicatesRemoved ?? 0} />
            <QualityStat label="Engineered Features" value={quality.forecastFeatures ?? '—'} />
          </div>
        ) : (
          <EmptyState
            compact
            icon="⚙"
            title="No preprocessing profile yet"
            description="Upload or profile a dataset on the Forecasting page to inspect cleaning statistics."
          />
        )}
      </div>

      {/* 3. Real Activity Timeline */}
      <div className="sx-card sx-fade-up" aria-label="Recent activity timeline" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: COLORS.text.primary }}>
            Activity timeline
          </h3>
          <span style={{ fontSize: 11, color: COLORS.text.muted, fontWeight: 700 }}>
            {timeline.length} real event{timeline.length === 1 ? '' : 's'}
          </span>
        </div>

        {timeline.length === 0 ? (
          <EmptyState
            compact
            icon="◷"
            title="No recorded activity yet"
            description="Runs, dataset uploads, and report exports will appear here chronologically."
          />
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {timeline.map((item) => (
              <li
                key={item.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 10,
                  background: COLORS.bg.inner,
                  border: `1px solid ${COLORS.bg.border}`,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 7,
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    background: alpha(COLORS.primary, '18'),
                    color: COLORS.primary,
                    fontSize: 12,
                    fontWeight: 800,
                  }}
                >
                  {item.icon}
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: COLORS.text.primary, textTransform: 'capitalize' }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: COLORS.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.detail}
                  </div>
                  <div style={{ fontSize: 10.5, color: COLORS.text.muted, marginTop: 2 }}>
                    {formatRunTimestamp(item.timestamp)}
                  </div>
                </div>
                {item.runId && typeof onOpenReport === 'function' && (
                  <button
                    type="button"
                    className="sx-btn sx-btn-sm"
                    onClick={() => onOpenReport(item.runId)}
                  >
                    View
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 4. Drift Monitoring */}
      <DriftMonitoringPanel
        onNavigate={onNavigate}
        refreshSignal={refreshTick}
        onDriftChange={onDriftChange}
      />
    </aside>
  );
}
