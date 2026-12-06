/**
 * Pure data transformation helpers for the redesigned Overview Dashboard.
 * Derives every status, KPI, sparkline, and sort order strictly from real API payloads.
 */

export function formatMapePct(val) {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  const pct = num < 50 ? num * 100 : num;
  return `${pct.toFixed(2)}%`;
}

export function formatMetricNum(val, decimals = 2) {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  return Number(val).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatRunTimestamp(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isDemoDatasetItem(item) {
  if (!item) return false;
  if (item.is_demo) return true;
  return item.dataset_id === 'demo_retail' || item.dataset_id === 'demo_electricity';
}

export function splitDatasetCounts(datasets = []) {
  const list = Array.isArray(datasets) ? datasets : [];
  const uploaded = list.filter((d) => !isDemoDatasetItem(d));
  const demos = list.filter((d) => isDemoDatasetItem(d));
  return {
    uploaded,
    demos,
    uploadedCount: uploaded.length,
    demoCount: demos.length,
    totalCount: list.length,
  };
}

export function buildWorkflowSteps({ dashboard, datasets, latestReport, drift } = {}) {
  const totalRuns = Number(dashboard?.total_forecast_runs || 0);
  const testRuns = Number(dashboard?.test_evaluation_runs || 0);
  const futureRuns = Number(dashboard?.future_forecast_runs || 0);
  const { uploaded } = splitDatasetCounts(datasets);

  const latestIntel = latestReport?.dataset_intelligence || null;
  const latestExp = latestReport?.explainability || null;
  const latestPoints = Array.isArray(latestReport?.forecast_data?.points)
    ? latestReport.forecast_data.points
    : [];

  const anyValidated = uploaded.some((d) =>
    ['validated', 'preprocessed'].includes(String(d?.status || '').toLowerCase()),
  );
  const anyPreprocessed = uploaded.some((d) => Boolean(d?.features_ready));
  const hasForecastFeatures = Number(latestIntel?.final_forecasting_features_count || 0) > 0;
  const hasExplained = Boolean(
    latestExp?.shap_features ||
      latestExp?.shap_explanation ||
      latestExp?.lime_explanation ||
      latestExp?.ai_explanation,
  );
  const hasIntervalBounds = latestPoints.some(
    (p) => p?.lower_bound !== undefined && p?.lower_bound !== null && p?.upper_bound !== undefined && p?.upper_bound !== null,
  );
  const hasDriftActive = Boolean(drift?.is_comparable_drift && Number(drift?.evaluated_runs || 0) >= 3);

  return [
    {
      step: 1,
      id: 'upload',
      icon: '⇪',
      title: 'Upload data',
      description: 'Upload a Retail or Electricity CSV/Excel file or start with demo data.',
      done: uploaded.length > 0 || totalRuns > 0,
      targetPage: 'retail',
      actionLabel: 'Go to Upload',
    },
    {
      step: 2,
      id: 'validate',
      icon: '✓',
      title: 'Validate',
      description: 'Verify timestamp, demand target, and domain schema rules.',
      done: anyValidated || totalRuns > 0,
      targetPage: 'retail',
      actionLabel: 'Validate Data',
    },
    {
      step: 3,
      id: 'preprocess',
      icon: '⚙',
      title: 'Preprocess',
      description: 'Deduplicate rows, fill gaps, and engineer lag, rolling, and calendar features.',
      done: anyPreprocessed || hasForecastFeatures || totalRuns > 0,
      targetPage: 'retail',
      actionLabel: 'Preprocess',
    },
    {
      step: 4,
      id: 'model',
      icon: '◈',
      title: 'Choose a model',
      description: 'Use Auto Select on validation RMSE or pick any of 11 models.',
      done: totalRuns > 0,
      targetPage: 'models',
      actionLabel: 'View Models',
    },
    {
      step: 5,
      id: 'forecast',
      icon: '↗',
      title: 'Forecast',
      description: 'Score held-out test accuracy and project multi-step future demand.',
      done: testRuns > 0 || futureRuns > 0,
      targetPage: 'forecast',
      actionLabel: 'Run Forecast',
    },
    {
      step: 6,
      id: 'explain',
      icon: '◎',
      title: 'Explain',
      description: 'Inspect SHAP waterfalls, LIME rules, and plain-text prediction drivers.',
      done: hasExplained,
      targetPage: 'xai',
      actionLabel: 'Explainability',
    },
    {
      step: 7,
      id: 'whatif_intervals',
      idAlt: 'intervals',
      icon: '≈',
      title: 'Test what-if & intervals',
      description: 'Check non-causal feature shifts and 80%/90% conformal uncertainty bands.',
      done: hasIntervalBounds,
      targetPage: 'forecast',
      actionLabel: 'What-If & Bands',
    },
    {
      step: 8,
      id: 'monitor_reports',
      icon: '▤',
      title: 'Monitor drift & export',
      description: 'Track grouped error drift (>=3 runs) and export PDF, CSV, or JSON.',
      done: hasDriftActive,
      targetPage: 'reports',
      actionLabel: 'Reports & Export',
    },
  ];
}

export function buildKpiSparklines(recentRuns = []) {
  const chronological = [...(Array.isArray(recentRuns) ? recentRuns : [])].reverse();
  const rmseSeries = chronological
    .filter((r) => r?.metrics?.rmse !== undefined && r?.metrics?.rmse !== null && !Number.isNaN(Number(r.metrics.rmse)))
    .map((r) => Number(r.metrics.rmse));
  const mapeSeries = chronological
    .filter((r) => r?.metrics?.mape !== undefined && r?.metrics?.mape !== null && !Number.isNaN(Number(r.metrics.mape)))
    .map((r) => {
      const n = Number(r.metrics.mape);
      return n < 50 ? Number((n * 100).toFixed(2)) : Number(n.toFixed(2));
    });
  const pointSeries = chronological
    .filter((r) => r?.prediction_count !== undefined && r?.prediction_count !== null && !Number.isNaN(Number(r.prediction_count)))
    .map((r) => Number(r.prediction_count));
  const cumulativeRunSeries = chronological.map((_, idx) => idx + 1);

  return {
    rmseSeries,
    mapeSeries,
    pointSeries,
    cumulativeRunSeries,
  };
}

export function sortRecentRuns(runs = [], sortBy = 'timestamp', sortDir = 'desc') {
  const list = [...(Array.isArray(runs) ? runs : [])];
  const dir = sortDir === 'asc' ? 1 : -1;

  const getMetricValue = (r) => {
    if (r?.metrics?.rmse !== undefined && r?.metrics?.rmse !== null) return Number(r.metrics.rmse);
    if (r?.horizon !== undefined && r?.horizon !== null) return Number(r.horizon);
    return null;
  };

  list.sort((a, b) => {
    if (sortBy === 'metric') {
      const va = getMetricValue(a);
      const vb = getMetricValue(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * dir;
    }
    const rawA = String(a?.[sortBy] || '').toLowerCase();
    const rawB = String(b?.[sortBy] || '').toLowerCase();
    if (rawA < rawB) return -1 * dir;
    if (rawA > rawB) return 1 * dir;
    return 0;
  });

  return list;
}

export function buildDataQualitySummary({ latestReport, fallbackProfile } = {}) {
  const intel = latestReport?.dataset_intelligence;
  if (intel && typeof intel === 'object') {
    return {
      source: 'latest_run',
      datasetName: intel.dataset_name || intel.dataset_id || 'Latest Dataset',
      rawRows: intel.original_row_count,
      cleanedRows: intel.cleaned_row_count,
      trainRows: intel.training_observations,
      valRows: intel.validation_observations,
      testRows: intel.test_observations,
      duplicatesRemoved: intel.duplicate_rows_removed,
      duplicateTimestamps: intel.duplicate_timestamps_count,
      missingHandled: intel.missing_values_handled,
      excludedFeatures: intel.excluded_features_count,
      forecastFeatures: intel.final_forecasting_features_count,
      suitabilityLabel: intel.suitability_label || intel.suitability_status || null,
    };
  }

  if (fallbackProfile && typeof fallbackProfile === 'object') {
    const cleanSum = fallbackProfile.cleaning_summary || {};
    const suit = fallbackProfile.suitability || {};
    return {
      source: 'profile',
      datasetName: fallbackProfile.dataset_name || fallbackProfile.dataset_id || 'Demo Dataset',
      rawRows: fallbackProfile.raw_rows ?? cleanSum.raw_row_count,
      cleanedRows: fallbackProfile.cleaned_rows ?? cleanSum.final_cleaned_rows,
      trainRows: fallbackProfile.train_rows,
      valRows: fallbackProfile.validation_rows,
      testRows: fallbackProfile.test_rows,
      duplicatesRemoved: fallbackProfile.duplicate_rows_removed ?? cleanSum.exact_duplicates_removed,
      duplicateTimestamps: fallbackProfile.duplicate_timestamps_count ?? cleanSum.duplicate_timestamps_count,
      missingHandled: fallbackProfile.missing_values_handled ?? cleanSum.missing_values_handled,
      excludedFeatures: fallbackProfile.excluded_features_count ?? cleanSum.excluded_features_count,
      forecastFeatures: fallbackProfile.final_forecasting_features_count,
      suitabilityLabel: suit.status_label || suit.classification || null,
    };
  }

  return null;
}
