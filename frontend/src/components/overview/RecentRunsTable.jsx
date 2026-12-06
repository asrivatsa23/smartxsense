import React, { useMemo, useState } from 'react';
import { COLORS, modelColor } from '../../styles/theme';
import EmptyState from '../common/EmptyState';
import GlossaryTerm from '../common/GlossaryTerm';
import { formatMetricNum, formatRunTimestamp, sortRecentRuns } from '../../utils/overviewDashboardHelpers';

/**
 * Sortable recent forecast runs table with Inspect report actions.
 */
export default function RecentRunsTable({ runs = [], onOpenReport, onNavigate }) {
  const [sortBy, setSortBy] = useState('timestamp');
  const [sortDir, setSortDir] = useState('desc');

  const sortedRuns = useMemo(() => sortRecentRuns(runs, sortBy, sortDir), [runs, sortBy, sortDir]);

  const handleToggleSort = (col) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'metric' ? 'asc' : 'desc');
    }
  };

  const sortIndicator = (col) => {
    if (sortBy !== col) return '↕';
    return sortDir === 'asc' ? '↑' : '↓';
  };

  return (
    <section className="sx-card sx-fade-up" aria-label="Recent forecast runs" style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
            Recent Forecast Runs
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
            Click column headers to sort or click Inspect to open the full audit report.
          </p>
        </div>
        {typeof onNavigate === 'function' && (
          <button type="button" className="sx-btn sx-btn-sm" onClick={() => onNavigate('reports')}>
            All Reports →
          </button>
        )}
      </div>

      {sortedRuns.length === 0 ? (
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
                {[
                  { key: 'timestamp', label: 'Time' },
                  { key: 'domain', label: 'Domain' },
                  { key: 'model', label: 'Model' },
                  { key: 'forecast_type', label: 'Type' },
                  { key: 'metric', label: 'Metric / Horizon', glossary: 'RMSE' },
                ].map((col) => (
                  <th
                    key={col.key}
                    aria-sort={sortBy === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <button
                        type="button"
                        onClick={() => handleToggleSort(col.key)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          color: sortBy === col.key ? COLORS.primary : COLORS.text.secondary,
                          font: 'inherit',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <span>{col.label}</span>
                        <span aria-hidden="true" style={{ fontSize: 11 }}>{sortIndicator(col.key)}</span>
                      </button>
                      {col.glossary && <GlossaryTerm term={col.glossary} iconOnly />}
                    </span>
                  </th>
                ))}
                <th style={{ padding: '8px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textAlign: 'right' }}>
                  Audit
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRuns.map((run) => {
                const mColor = modelColor(run.model);
                return (
                  <tr key={run.run_id}>
                    <td style={{ padding: '9px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, whiteSpace: 'nowrap' }}>
                      {formatRunTimestamp(run.timestamp)}
                    </td>
                    <td style={{ padding: '9px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>
                      {run.domain}
                    </td>
                    <td style={{ padding: '9px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: mColor, flexShrink: 0 }} />
                        <span>{String(run.model || '').replace(/_/g, ' ')}</span>
                      </span>
                    </td>
                    <td style={{ padding: '9px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                      {run.forecast_type === 'future' ? 'Future' : 'Test'}
                    </td>
                    <td style={{ padding: '9px 6px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                      {run.metrics?.rmse != null
                        ? `RMSE ${formatMetricNum(run.metrics.rmse)}`
                        : (run.horizon != null ? `h=${run.horizon}` : '—')}
                    </td>
                    <td style={{ padding: '9px 6px', borderBottom: `1px solid ${COLORS.bg.border}`, textAlign: 'right' }}>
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
    </section>
  );
}
