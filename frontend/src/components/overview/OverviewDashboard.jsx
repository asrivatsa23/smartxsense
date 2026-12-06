import React, { useEffect, useMemo, useState } from 'react';
import {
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
import LatestForecastAndQualitySection from './LatestForecastAndQualitySection';
import RecentRunsTable from './RecentRunsTable';
import DriftMonitoringPanel from './DriftMonitoringPanel';
import DashboardFooterStrip from './DashboardFooterStrip';

/**
 * Modern analytics Overview Dashboard backed strictly by live SmartXSense APIs.
 */
export default function OverviewDashboard({ onNavigate, onOpenReport, onRunHistoryUpdated } = {}) {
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
  const [refreshTick, setRefreshTick] = useState(0);

  const load = async ({ announce = false } = {}) => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [dashRes, dsRes, healthRes, llmRes] = await Promise.allSettled([
        fetchDashboardSummary({ recentLimit: 25 }),
        fetchDatasets({ limit: 100 }),
        fetchHealthStatus(),
        fetchLlmStatus(),
      ]);

      if (dashRes.status !== 'fulfilled') {
        throw dashRes.reason || new Error('Unable to load dashboard summary.');
      }

      const dashData = dashRes.value;
      setDashboard(dashData);
      setLoading(false);
      if (dsRes.status === 'fulfilled') setDatasets(dsRes.value?.datasets || []);
      if (healthRes.status === 'fulfilled') setHealthStatus(healthRes.value);
      if (llmRes.status === 'fulfilled') setLlmStatus(llmRes.value);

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
        message: err?.message || 'Unable to load dashboard summary.',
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

  const handleStartForecast = () => {
    if (typeof onNavigate === 'function') onNavigate('retail');
  };

  const handleTryDemo = () => {
    showToast({ type: 'info', message: 'Opening Retail Forecasting with demo_retail preloaded.' });
    if (typeof onNavigate === 'function') onNavigate('retail');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <DashboardHero
        loading={loading}
        onRefresh={() => load({ announce: true })}
        onStartForecast={handleStartForecast}
        onTryDemo={handleTryDemo}
      />

      {loading && !dashboard && (
        <>
          <KpiGridSkeleton count={4} />
          <div className="sx-grid-2-1">
            <CardSkeleton height={270} />
            <CardSkeleton height={270} />
          </div>
          <CardSkeleton height={220} />
        </>
      )}

      {!loading && loadFailed && !dashboard && (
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

      {dashboard && (
        <>
          <WorkflowStepperGuide steps={workflowSteps} onNavigate={onNavigate} />

          <DashboardKpiRow
            dashboard={dashboard}
            datasets={datasets}
            onStartForecast={handleStartForecast}
          />

          <LatestForecastAndQualitySection
            dashboard={dashboard}
            latestReport={latestReport}
            fallbackProfile={fallbackProfile}
            reportLoading={reportLoading}
            onNavigate={onNavigate}
          />

          <RecentRunsTable
            runs={(dashboard.recent_runs || []).slice(0, 10)}
            onOpenReport={onOpenReport}
            onNavigate={onNavigate}
          />

          <DriftMonitoringPanel
            onNavigate={onNavigate}
            refreshSignal={refreshTick}
            onDriftChange={setDriftSnapshot}
          />

          <DashboardFooterStrip
            healthStatus={healthStatus}
            llmStatus={llmStatus}
            onNavigate={onNavigate}
          />
        </>
      )}
    </div>
  );
}
