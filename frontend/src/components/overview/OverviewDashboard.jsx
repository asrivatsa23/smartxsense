import React, { useEffect, useMemo, useState } from 'react';
import {
  downloadReportPdf,
  exportReportData,
  fetchDashboardSummary,
  fetchDatasets,
  fetchHealthStatus,
  fetchLlmStatus,
  fetchReport,
  profileDataset,
} from '../../services/mlApi';
import { useToast } from '../common/ToastContext';
import { KpiGridSkeleton, CardSkeleton } from '../common/Skeleton';
import EmptyState from '../common/EmptyState';
import { buildWorkflowSteps } from '../../utils/overviewDashboardHelpers';
import DashboardHero from './DashboardHero';
import WorkflowStepperGuide from './WorkflowStepperGuide';
import DashboardKpiRow from './DashboardKpiRow';
import MostRecentRunsSection from './MostRecentRunsSection';
import DashboardRightRail from './DashboardRightRail';
import DashboardFooterStrip from './DashboardFooterStrip';

/**
 * Modern recent-runs-first Overview Dashboard backed strictly by live SmartXSense APIs.
 */
export default function OverviewDashboard({ onNavigate, onOpenReport, onExplainRun, onRunHistoryUpdated } = {}) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dashboard, setDashboard] = useState(null);
  const [datasets, setDatasets] = useState([]);
  const [latestReport, setLatestReport] = useState(null);
  const [fallbackProfile, setFallbackProfile] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [healthStatus, setHealthStatus] = useState(null);
  const [llmStatus, setLlmStatus] = useState(null);
  const [driftSnapshot, setDriftSnapshot] = useState(null);
  const [filterMode, setFilterMode] = useState('all');
  const [exportEvents, setExportEvents] = useState([]);
  const [refreshTick, setRefreshTick] = useState(0);

  const load = async ({ announce = false } = {}) => {
    setLoading(true);
    setLoadFailed(false);
    try {
      fetchDatasets({ limit: 100 })
        .then((dsRes) => setDatasets(dsRes?.datasets || []))
        .catch(() => {});
      fetchHealthStatus()
        .then((healthRes) => setHealthStatus(healthRes))
        .catch(() => {});
      fetchLlmStatus()
        .then((llmRes) => setLlmStatus(llmRes))
        .catch(() => {});

      const dashData = await fetchDashboardSummary({ recentLimit: 50 });
      setDashboard(dashData);
      setLoading(false);

      const latestRunId = dashData?.latest_forecast?.run_id;
      if (latestRunId) {
        setReportLoading(true);
        try {
          const rep = await fetchReport(latestRunId);
          setLatestReport(rep);
          if (!rep?.dataset_intelligence) {
            try {
              const prof = await profileDataset({ datasetId: 'demo_retail', domain: 'retail' });
              setFallbackProfile(prof);
            } catch {
              setFallbackProfile(null);
            }
          }
        } catch {
          setLatestReport(null);
        } finally {
          setReportLoading(false);
        }
      } else {
        setLatestReport(null);
        try {
          const prof = await profileDataset({ datasetId: 'demo_retail', domain: 'retail' });
          setFallbackProfile(prof);
        } catch {
          setFallbackProfile(null);
        }
      }

      setRefreshTick((t) => t + 1);
      if (announce) {
        showToast({ type: 'success', message: 'Dashboard summary refreshed from live history.' });
        if (typeof onRunHistoryUpdated === 'function') onRunHistoryUpdated();
      }
    } catch (err) {
      setLoadFailed(true);
      setDashboard(null);
      showToast({
        type: 'error',
        title: 'Dashboard Load Failed',
        message: err?.raw?.message || err?.message || 'Unable to load dashboard summary.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const workflowSteps = useMemo(
    () =>
      buildWorkflowSteps({
        dashboard,
        datasets,
        latestReport,
        drift: driftSnapshot,
      }),
    [dashboard, datasets, latestReport, driftSnapshot],
  );

  const handleCompareRuns = async (runIdA, runIdB) => {
    try {
      const [repA, repB] = await Promise.all([fetchReport(runIdA), fetchReport(runIdB)]);
      return [repA, repB];
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Comparison Failed',
        message: err?.raw?.message || err?.message || 'Unable to load both run reports.',
      });
      return null;
    }
  };

  const handleExportReport = async (run, format) => {
    if (!run?.run_id) return;
    try {
      const fmtLower = String(format || 'pdf').toLowerCase();
      if (fmtLower === 'pdf') {
        await downloadReportPdf(run.run_id);
      } else {
        await exportReportData(run.run_id, fmtLower);
      }
      const nowIso = new Date().toISOString();
      setExportEvents((prev) => [
        {
          id: `exp-${run.run_id}-${fmtLower}-${nowIso}`,
          format: fmtLower,
          runId: run.run_id,
          title: `Exported ${fmtLower.toUpperCase()} report`,
          detail: `${String(run.model || 'run').replace(/_/g, ' ')} · ${run.domain}`,
          timestamp: nowIso,
        },
        ...prev,
      ]);
      showToast({
        type: 'success',
        message: `Downloaded ${fmtLower.toUpperCase()} report for run ${run.run_id.slice(0, 8)}.`,
      });
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Export Failed',
        message: err?.raw?.message || err?.message || `Unable to export ${format} report.`,
      });
    }
  };

  const handleExplainRun = (run) => {
    if (typeof onExplainRun === 'function') {
      onExplainRun(run);
    } else if (typeof onNavigate === 'function') {
      onNavigate('xai');
    }
  };

  const runs = dashboard?.recent_runs || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <DashboardHero
        loading={loading}
        onRefresh={() => load({ announce: true })}
        onStartForecast={() => onNavigate?.('retail')}
        onTryDemo={() => onNavigate?.('retail')}
      />

      <WorkflowStepperGuide steps={workflowSteps} onNavigate={onNavigate} />

      {loading ? (
        <>
          <KpiGridSkeleton count={5} />
          <div className="sx-dash-main-grid">
            <CardSkeleton lines={6} />
            <CardSkeleton lines={6} />
          </div>
        </>
      ) : loadFailed || !dashboard ? (
        <EmptyState
          icon="!"
          title="Could not load dashboard summary"
          description="Verify that the backend service is running on port 5000 and click Retry."
          actionLabel="Retry Dashboard Load"
          onAction={() => load({ announce: true })}
        />
      ) : (
        <>
          <DashboardKpiRow
            dashboard={dashboard}
            datasets={datasets}
            drift={driftSnapshot}
            filterMode={filterMode}
          />

          <div className="sx-dash-main-grid">
            <MostRecentRunsSection
              runs={runs}
              filterMode={filterMode}
              onFilterModeChange={setFilterMode}
              onInspect={(runId) => onOpenReport?.(runId)}
              onExplain={handleExplainRun}
              onExportReport={handleExportReport}
              onCompareRuns={handleCompareRuns}
              onStartForecast={() => onNavigate?.('retail')}
              onViewReports={() => onNavigate?.('reports')}
            />

            <DashboardRightRail
              latestForecast={dashboard.latest_forecast}
              latestReport={latestReport}
              fallbackProfile={fallbackProfile}
              reportLoading={reportLoading}
              runs={runs}
              datasets={datasets}
              exportEvents={exportEvents}
              refreshTick={refreshTick}
              onNavigate={onNavigate}
              onOpenReport={onOpenReport}
              onDriftChange={setDriftSnapshot}
            />
          </div>
        </>
      )}

      <DashboardFooterStrip
        healthStatus={healthStatus}
        llmStatus={llmStatus}
        onNavigate={onNavigate}
      />
    </div>
  );
}
