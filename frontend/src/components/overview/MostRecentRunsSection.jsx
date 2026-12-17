import React, { useEffect, useMemo, useRef, useState } from 'react';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';
import RunComparisonView from '../forecasting/RunComparisonView';
import {
  buildComparableRunSparklines,
  describeRmseSortability,
  filterAndSortRuns,
  formatMapePct,
  formatMetricNum,
  formatRunTimestamp,
} from '../../utils/overviewDashboardHelpers';

const FILTER_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'retail', label: 'Retail' },
  { id: 'electricity', label: 'Electricity' },
  { id: 'test_evaluation', label: 'Test runs' },
  { id: 'future', label: 'Future' },
];

function confidenceBadgeMeta(level) {
  const norm = String(level || 'Unavailable');
  if (norm === 'High') return { label: 'High', color: COLORS.success };
  if (norm === 'Medium') return { label: 'Medium', color: COLORS.warning };
  if (norm === 'Low') return { label: 'Low', color: COLORS.error };
  return { label: 'Unavailable', color: COLORS.text.muted };
}

function ComparableSparkline({ values, color }) {
  if (!Array.isArray(values) || values.length < 2) return null;
  const w = 68;
  const h = 22;
  const pad = 2;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`Comparable RMSE history across ${values.length} runs`}
      title={`Comparable RMSE history (${values.length} runs)`}
      style={{ display: 'block', flexShrink: 0 }}
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}

/**
 * Main "Most recent runs" list with domain/type filter pills, sort, search, 2-run comparison,
 * Inspect / Explain / Report (PDF/CSV/JSON) actions, conditional comparable sparklines, and "Show more".
 */
export default function MostRecentRunsSection({
  runs = [],
  filterMode: controlledFilterMode,
  onFilterModeChange,
  onInspect,
  onExplain,
  onExportReport,
  onCompareRuns,
  onStartForecast,
  onViewReports,
}) {
  const [localFilterMode, setLocalFilterMode] = useState('all');
  const filterMode = controlledFilterMode !== undefined ? controlledFilterMode : localFilterMode;
  const setFilterMode = (nextMode) => {
    if (typeof onFilterModeChange === 'function') onFilterModeChange(nextMode);
    else setLocalFilterMode(nextMode);
  };
  const [sortBy, setSortBy] = useState('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(10);
  const [compareIds, setCompareIds] = useState([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareReports, setCompareReports] = useState(null);
  const [openMenuRunId, setOpenMenuRunId] = useState(null);
  const menuContainerRef = useRef(null);

  useEffect(() => {
    const handleOutside = (event) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target)) {
        setOpenMenuRunId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const { byRunId: sparkByRunId } = useMemo(() => buildComparableRunSparklines(runs), [runs]);
  const unSortedFiltered = useMemo(
    () => filterAndSortRuns(runs, { filterMode, sortBy: 'newest', searchQuery }),
    [runs, filterMode, searchQuery],
  );
  const rmseSortability = useMemo(
    () => describeRmseSortability(unSortedFiltered, filterMode),
    [unSortedFiltered, filterMode],
  );

  useEffect(() => {
    if (!rmseSortability.allowed && sortBy === 'best_rmse') {
      setSortBy('newest');
    }
  }, [rmseSortability.allowed, sortBy]);

  const effectiveSortBy = !rmseSortability.allowed && sortBy === 'best_rmse' ? 'newest' : sortBy;
  const filteredRuns = useMemo(
    () => filterAndSortRuns(runs, { filterMode, sortBy: effectiveSortBy, searchQuery }),
    [runs, filterMode, effectiveSortBy, searchQuery],
  );

  const visibleRuns = filteredRuns.slice(0, visibleLimit);
  const hasMore = filteredRuns.length > visibleLimit;

  const toggleCompareId = (runId) => {
    setCompareIds((prev) => {
      if (prev.includes(runId)) return prev.filter((id) => id !== runId);
      if (prev.length >= 2) return prev;
      return [...prev, runId];
    });
  };

  const handleRunCompare = async () => {
    if (compareIds.length !== 2 || typeof onCompareRuns !== 'function') return;
    setCompareLoading(true);
    try {
      const reports = await onCompareRuns(compareIds[0], compareIds[1]);
      if (Array.isArray(reports) && reports.length === 2) {
        setCompareReports(reports);
      }
    } finally {
      setCompareLoading(false);
    }
  };

  return (
    <section
      className="sx-card sx-fade-up"
      aria-label="Most recent runs"
      ref={menuContainerRef}
      style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}
    >
      {/* Header row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: COLORS.text.primary }}>
            Most recent runs
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
            Showing {visibleRuns.length} of {filteredRuns.length} forecast run{filteredRuns.length === 1 ? '' : 's'}
            {runs.length > filteredRuns.length ? ` (${runs.length} total)` : ''}.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="sx-btn sx-btn-primary sx-btn-sm"
            disabled={compareIds.length !== 2 || compareLoading}
            onClick={handleRunCompare}
          >
            {compareLoading ? <RunningLabel label="Comparing..." /> : `Compare selected (${compareIds.length})`}
          </button>
          {compareIds.length > 0 && (
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              onClick={() => {
                setCompareIds([]);
                setCompareReports(null);
              }}
            >
              Clear
            </button>
          )}
          {typeof onViewReports === 'function' && (
            <button type="button" className="sx-btn sx-btn-sm" onClick={onViewReports}>
              All Reports ↗
            </button>
          )}
        </div>
      </div>

      {/* Filter pills + Sort + Search bar */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div className="sx-segmented" role="group" aria-label="Filter recent runs">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`sx-seg-btn ${filterMode === opt.id ? 'is-active' : ''}`}
              aria-pressed={filterMode === opt.id}
              onClick={() => {
                setFilterMode(opt.id);
                setVisibleLimit(10);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', flex: '1 1 240px', justifyContent: 'flex-end' }}>
          <input
            type="search"
            aria-label="Search recent runs"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setVisibleLimit(10);
            }}
            placeholder="Search model, dataset, scope..."
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.controlBorder}`,
              borderRadius: 8,
              padding: '6px 10px',
              fontSize: 12,
              color: COLORS.text.primary,
              minWidth: 160,
              flex: '1 1 160px',
              maxWidth: 240,
            }}
          />

          <div className="sx-segmented" role="group" aria-label="Sort runs by">
            <button
              type="button"
              className={`sx-seg-btn ${effectiveSortBy === 'newest' ? 'is-active' : ''}`}
              aria-pressed={effectiveSortBy === 'newest'}
              onClick={() => setSortBy('newest')}
            >
              Newest
            </button>
            <button
              type="button"
              className={`sx-seg-btn ${effectiveSortBy === 'best_mape' ? 'is-active' : ''}`}
              aria-pressed={effectiveSortBy === 'best_mape'}
              title="Sort across all domains and datasets by MAPE (future runs listed last)"
              onClick={() => setSortBy('best_mape')}
            >
              Best MAPE
            </button>
            <button
              type="button"
              className={`sx-seg-btn ${effectiveSortBy === 'best_rmse' ? 'is-active' : ''}`}
              aria-pressed={effectiveSortBy === 'best_rmse'}
              disabled={!rmseSortability.allowed}
              title={rmseSortability.reason}
              style={!rmseSortability.allowed ? { opacity: 0.48, cursor: 'not-allowed' } : undefined}
              onClick={() => {
                if (rmseSortability.allowed) setSortBy('best_rmse');
              }}
            >
              Best RMSE
            </button>
          </div>
        </div>
      </div>

      {/* Shared two-run comparison view */}
      {compareReports && compareReports.length === 2 && (
        <RunComparisonView
          reports={compareReports}
          onClose={() => setCompareReports(null)}
        />
      )}

      {/* Runs list or Empty state */}
      {runs.length === 0 ? (
        <EmptyState
          compact
          icon="◈"
          title="No forecast runs recorded yet"
          description="Run your first retail or electricity forecast to populate model scores, confidence badges, and comparison history."
          actionLabel="Start a forecast"
          onAction={onStartForecast}
        />
      ) : filteredRuns.length === 0 ? (
        <EmptyState
          compact
          icon="⌕"
          title="No runs match these filters"
          description="Clear the search box or switch back to All to inspect every recorded forecast run."
          actionLabel="Reset filters"
          onAction={() => {
            setFilterMode('all');
            setSearchQuery('');
          }}
        />
      ) : (
        <div className="sx-runs-list" role="list" aria-label="Forecast runs list">
          {visibleRuns.map((run) => {
            const mColor = modelColor(run.model);
            const isFuture = run.forecast_type === 'future';
            const confMeta = confidenceBadgeMeta(run.confidence?.level);
            const isChecked = compareIds.includes(run.run_id);
            const sparkPts = sparkByRunId.get(run.run_id);
            const datasetLabel = run.dataset_name || run.dataset_id || run.features_id || run.domain;
            const scopeLabel = run.geographic_scope || 'All Geographies';
            const isMenuOpen = openMenuRunId === run.run_id;

            return (
              <div
                key={run.run_id}
                role="listitem"
                data-run-id={run.run_id}
                className={`sx-run-row ${isChecked ? 'is-selected' : ''}`}
              >
                <span className="sx-run-accent" aria-hidden="true" style={{ background: mColor }} />

                {/* Top tier: model name + chips on left, meta subtitle on right/below */}
                <div className="sx-run-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: 14,
                        fontWeight: 800,
                        color: COLORS.text.primary,
                        textTransform: 'capitalize',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {String(run.model || 'unknown').replace(/_/g, ' ')}
                    </span>

                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 999,
                        whiteSpace: 'nowrap',
                        background: alpha(isFuture ? COLORS.primary : COLORS.success, '18'),
                        color: isFuture ? COLORS.primary : COLORS.success,
                        border: `1px solid ${alpha(isFuture ? COLORS.primary : COLORS.success, '44')}`,
                      }}
                    >
                      {isFuture ? 'Future' : 'Test'}
                    </span>

                    <span
                      title={run.confidence?.reason || `Confidence: ${confMeta.label}`}
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 999,
                        whiteSpace: 'nowrap',
                        background: alpha(confMeta.color, '18'),
                        color: confMeta.color,
                        border: `1px solid ${alpha(confMeta.color, '44')}`,
                      }}
                    >
                      {confMeta.label} confidence
                    </span>
                  </div>

                  <span style={{ fontSize: 11.5, color: COLORS.text.muted, whiteSpace: 'nowrap' }}>
                    {formatRunTimestamp(run.timestamp)}
                  </span>
                </div>

                {/* Scope & dataset metadata line */}
                <div
                  style={{
                    fontSize: 12,
                    color: COLORS.text.secondary,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ textTransform: 'capitalize', fontWeight: 600, color: COLORS.text.primary }}>
                    {run.domain}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }} title={datasetLabel}>
                    {datasetLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{scopeLabel}</span>
                </div>

                {/* Bottom tier: Metrics + conditional comparable sparkline on left, actions on right */}
                <div className="sx-run-bottom">
                  <div className="sx-run-metrics">
                    {isFuture ? (
                      <div style={{ fontSize: 12, color: COLORS.text.secondary, fontFamily: 'var(--font-mono)' }}>
                        Horizon {run.horizon ?? run.prediction_count ?? '—'} · {run.prediction_count || 0} pts
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 14, alignItems: 'center', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                        <div>
                          <span style={{ color: COLORS.text.muted, fontSize: 10, display: 'block', fontFamily: 'inherit' }}>RMSE</span>
                          <strong style={{ color: COLORS.text.primary }}>{formatMetricNum(run.metrics?.rmse, 2)}</strong>
                        </div>
                        <div>
                          <span style={{ color: COLORS.text.muted, fontSize: 10, display: 'block', fontFamily: 'inherit' }}>MAPE</span>
                          <strong style={{ color: COLORS.text.primary }}>{formatMapePct(run.metrics?.mape)}</strong>
                        </div>
                        <div>
                          <span style={{ color: COLORS.text.muted, fontSize: 10, display: 'block', fontFamily: 'inherit' }}>R²</span>
                          <strong style={{ color: COLORS.text.primary }}>{formatMetricNum(run.metrics?.r2, 3)}</strong>
                        </div>
                      </div>
                    )}

                    <ComparableSparkline values={sparkPts} color={mColor} />
                  </div>

                  <div className="sx-run-actions">
                    <button
                      type="button"
                      className="sx-btn sx-btn-sm"
                      onClick={() => onInspect?.(run.run_id)}
                    >
                      Inspect
                    </button>

                    <button
                      type="button"
                      className="sx-btn sx-btn-sm"
                      onClick={() => onExplain?.(run)}
                    >
                      Explain
                    </button>

                    <div className="sx-report-dropdown">
                      <button
                        type="button"
                        className="sx-btn sx-btn-sm"
                        aria-expanded={isMenuOpen}
                        aria-haspopup="menu"
                        onClick={() => setOpenMenuRunId(isMenuOpen ? null : run.run_id)}
                      >
                        Report ▾
                      </button>
                      {isMenuOpen && (
                        <div className="sx-report-menu" role="menu" aria-label={`Export options for run ${run.run_id}`}>
                          {['pdf', 'csv', 'json'].map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              role="menuitem"
                              className="sx-btn sx-btn-sm"
                              style={{ width: '100%', justifyContent: 'flex-start' }}
                              onClick={() => {
                                setOpenMenuRunId(null);
                                onExportReport?.(run, fmt);
                              }}
                            >
                              Export {fmt.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '4px 8px',
                        borderRadius: 7,
                        border: `1px solid ${isChecked ? COLORS.primary : COLORS.bg.controlBorder}`,
                        background: isChecked ? alpha(COLORS.primary, '16') : COLORS.bg.dark,
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: isChecked ? COLORS.primary : COLORS.text.secondary,
                        cursor: compareIds.length >= 2 && !isChecked ? 'not-allowed' : 'pointer',
                        opacity: compareIds.length >= 2 && !isChecked ? 0.5 : 1,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Compare run ${run.run_id}`}
                        checked={isChecked}
                        disabled={compareIds.length >= 2 && !isChecked}
                        onChange={() => toggleCompareId(run.run_id)}
                      />
                      Compare
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Show more / Show less footer */}
      {(hasMore || visibleLimit > 10) && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10, paddingTop: 4 }}>
          {hasMore && (
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              onClick={() => setVisibleLimit((prev) => prev + 10)}
            >
              Show more ({Math.min(10, filteredRuns.length - visibleLimit)} more available)
            </button>
          )}
          {visibleLimit > 10 && (
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              onClick={() => setVisibleLimit(10)}
            >
              Show fewer
            </button>
          )}
        </div>
      )}
    </section>
  );
}
