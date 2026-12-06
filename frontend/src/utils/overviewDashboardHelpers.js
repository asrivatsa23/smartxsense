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

export function normalizeMapePct(rawMape) {
  if (rawMape === undefined || rawMape === null || Number.isNaN(Number(rawMape))) return null;
  const num = Number(rawMape);
  if (!Number.isFinite(num) || num < 0) return null;
  return num <= 2.0 ? num * 100.0 : num;
}

export function runComparableGroupKey(run) {
  if (!run) return '';
  const domain = String(run.domain || '').toLowerCase().trim();
  const dataset = String(run.dataset_id || run.features_id || 'default').toLowerCase().trim();
  const model = String(run.model || '').toLowerCase().trim();
  const scope = String(run.geographic_scope || 'All Geographies').toLowerCase().trim();
  return `${domain}|${dataset}|${model}|${scope}`;
}

/**
 * Compute per-group error history (chronological RMSE array) strictly for
 * comparable groups `(domain, dataset, model, scope)` with >= 2 evaluated runs.
 */
export function buildComparableRunSparklines(runs = []) {
  const list = Array.isArray(runs) ? runs : [];
  const groups = new Map();

  for (const run of list) {
    if (!run || run.forecast_type !== 'test_evaluation') continue;
    const rmse = run.metrics?.rmse;
    if (rmse === undefined || rmse === null || !Number.isFinite(Number(rmse))) continue;
    const key = runComparableGroupKey(run);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      runId: run.run_id,
      ts: Date.parse(run.timestamp || '') || 0,
      rmse: Number(rmse),
    });
  }

  const byRunId = new Map();
  const byGroupKey = new Map();
  for (const [key, entries] of groups.entries()) {
    if (entries.length < 2) continue;
    const sorted = [...entries].sort((a, b) => a.ts - b.ts);
    const series = sorted.map((e) => e.rmse);
    byGroupKey.set(key, series);
    for (const entry of sorted) {
      if (entry.runId) byRunId.set(entry.runId, series);
    }
  }
  return { byRunId, byGroupKey };
}

export function runDomainDatasetKey(run) {
  if (!run) return '';
  const dom = String(run.domain || '').toLowerCase().trim();
  const ds = String(run.dataset_id || run.features_id || run.dataset_name || `default_${dom}`).toLowerCase().trim();
  return `${dom}::${ds}`;
}

export function describeRmseSortability(filteredRuns = [], filterMode = 'all') {
  const list = Array.isArray(filteredRuns) ? filteredRuns : [];
  const evaluated = list.filter(
    (r) =>
      r &&
      r.forecast_type === 'test_evaluation' &&
      r.metrics?.rmse !== undefined &&
      r.metrics?.rmse !== null &&
      Number.isFinite(Number(r.metrics.rmse)),
  );
  const singleDomainFilter = filterMode === 'retail' || filterMode === 'electricity';
  const distinctDomains = new Set(evaluated.map((r) => String(r.domain || '').toLowerCase()).filter(Boolean));
  const distinctGroups = new Set(evaluated.map((r) => runDomainDatasetKey(r)));

  if (!singleDomainFilter) {
    return {
      allowed: false,
      reason: 'Best RMSE sort is disabled on All/mixed filters because retail sales and electricity MW use different units. Filter to Retail or Electricity, or use Best MAPE.',
    };
  }
  if (distinctDomains.size > 1) {
    return {
      allowed: false,
      reason: 'Best RMSE sort is disabled across multiple domains. Select Retail or Electricity, or use Best MAPE.',
    };
  }
  if (distinctGroups.size > 1) {
    return {
      allowed: false,
      reason: 'Best RMSE sort is disabled because matching runs span multiple datasets with different scales. Filter to one dataset or use Best MAPE.',
    };
  }
  return {
    allowed: true,
    reason: `Sort ${filterMode} runs by lowest test RMSE within one dataset.`,
  };
}

export function filterAndSortRuns(runs = [], { filterMode = 'all', sortBy = 'newest', searchQuery = '' } = {}) {
  const list = Array.isArray(runs) ? runs : [];
  const query = String(searchQuery || '').trim().toLowerCase();

  const filtered = list.filter((run) => {
    if (!run) return false;
    if (filterMode === 'retail' && String(run.domain || '').toLowerCase() !== 'retail') return false;
    if (filterMode === 'electricity' && String(run.domain || '').toLowerCase() !== 'electricity') return false;
    if (filterMode === 'test_evaluation' && run.forecast_type !== 'test_evaluation') return false;
    if (filterMode === 'future' && run.forecast_type !== 'future') return false;

    if (query) {
      const modelNorm = String(run.model || '').toLowerCase();
      const haystack = [
        modelNorm,
        modelNorm.replace(/_/g, ' '),
        String(run.domain || '').toLowerCase(),
        String(run.dataset_name || '').toLowerCase(),
        String(run.dataset_id || '').toLowerCase(),
        String(run.features_id || '').toLowerCase(),
        String(run.geographic_scope || '').toLowerCase(),
        String(run.run_id || '').toLowerCase(),
      ].join(' ');
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  if (sortBy === 'best_rmse') {
    // Group strictly by (domain, dataset) so RMSE is never compared across domains or datasets.
    const groups = new Map();
    for (const run of filtered) {
      const key = runDomainDatasetKey(run);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(run);
    }

    const orderedGroups = [...groups.values()].map((items) => {
      const newestTs = Math.max(...items.map((r) => Date.parse(r.timestamp || '') || 0));
      const sortedItems = [...items].sort((a, b) => {
        const va = a?.metrics?.rmse !== undefined && a?.metrics?.rmse !== null && Number.isFinite(Number(a.metrics.rmse))
          ? Number(a.metrics.rmse)
          : null;
        const vb = b?.metrics?.rmse !== undefined && b?.metrics?.rmse !== null && Number.isFinite(Number(b.metrics.rmse))
          ? Number(b.metrics.rmse)
          : null;
        if (va === null && vb === null) return (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0);
        if (va === null) return 1;
        if (vb === null) return -1;
        return va - vb;
      });
      return { newestTs, items: sortedItems };
    });

    orderedGroups.sort((a, b) => b.newestTs - a.newestTs);
    return orderedGroups.flatMap((g) => g.items);
  }

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (sortBy === 'best_mape') {
      const ma = normalizeMapePct(a?.metrics?.mape);
      const mb = normalizeMapePct(b?.metrics?.mape);
      if (ma === null && mb === null) return (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0);
      if (ma === null) return 1;
      if (mb === null) return -1;
      return ma - mb;
    }

    return (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0);
  });

  return sorted;
}

function deriveDomainRmseFallback(recentRuns = []) {
  const result = { retail: null, electricity: null };
  for (const dom of ['retail', 'electricity']) {
    const domTest = (Array.isArray(recentRuns) ? recentRuns : [])
      .filter(
        (r) =>
          String(r?.domain || '').toLowerCase() === dom &&
          r?.forecast_type === 'test_evaluation' &&
          r?.metrics?.rmse !== undefined &&
          r?.metrics?.rmse !== null &&
          Number.isFinite(Number(r.metrics.rmse)),
      )
      .sort((a, b) => (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0));
    if (domTest.length === 0) continue;
    const targetDs = runDomainDatasetKey(domTest[0]);
    const scoped = domTest.filter((r) => runDomainDatasetKey(r) === targetDs);
    const best = scoped.reduce((acc, cur) => (Number(cur.metrics.rmse) < Number(acc.metrics.rmse) ? cur : acc), scoped[0]);
    result[dom] = {
      domain: dom,
      rmse: Number(best.metrics.rmse),
      split: 'test',
      model: best.model,
      dataset_id: best.dataset_id || best.features_id || dom,
      dataset_name: best.dataset_name || best.dataset_id || best.features_id || dom,
    };
  }
  return result;
}

export function buildDashboardKpis({ dashboard, datasets, drift, filterMode = 'all' } = {}) {
  const totalRuns = Number(dashboard?.total_forecast_runs || 0);
  const testRuns = Number(dashboard?.test_evaluation_runs || 0);
  const futureRuns = Number(dashboard?.future_forecast_runs || 0);
  const dsCounts = splitDatasetCounts(datasets);

  const byDomain = dashboard?.best_rmse_by_domain || deriveDomainRmseFallback(dashboard?.recent_runs);
  const retailBest = byDomain?.retail || null;
  const elecBest = byDomain?.electricity || null;
  const singleDomain = filterMode === 'retail' || filterMode === 'electricity' ? filterMode : null;
  const activeDomEntry = singleDomain ? byDomain?.[singleDomain] || null : null;

  let bestRmseTile;
  if (singleDomain) {
    const domLabel = singleDomain === 'electricity' ? 'Electricity' : 'Retail';
    bestRmseTile = {
      id: 'best_rmse',
      label: `Best RMSE (${domLabel})`,
      value: activeDomEntry?.rmse !== undefined && activeDomEntry?.rmse !== null
        ? formatMetricNum(activeDomEntry.rmse, 2)
        : '—',
      subtext: activeDomEntry
        ? `${String(activeDomEntry.model || 'model').replace(/_/g, ' ')} · ${activeDomEntry.split || 'test'} split · ${activeDomEntry.dataset_name || activeDomEntry.dataset_id || domLabel}`
        : `No ${domLabel.toLowerCase()} runs scored yet`,
      domainLines: [],
      isEmpty: !activeDomEntry,
    };
  } else {
    const domainLines = ['retail', 'electricity']
      .map((dom) => {
        const entry = dom === 'retail' ? retailBest : elecBest;
        const label = dom === 'retail' ? 'Retail' : 'Electricity';
        if (!entry || entry.rmse === undefined || entry.rmse === null) {
          return { domain: dom, label, valueText: '—', splitLabel: null, tooltip: `No ${label.toLowerCase()} runs yet` };
        }
        return {
          domain: dom,
          label,
          valueText: formatMetricNum(entry.rmse, 2),
          splitLabel: entry.split || 'test',
          tooltip: `${label}: ${String(entry.model || 'model').replace(/_/g, ' ')} on ${entry.dataset_name || entry.dataset_id || label} (${entry.split || 'test'} split)`,
        };
      });
    const anyDom = Boolean(retailBest || elecBest);
    bestRmseTile = {
      id: 'best_rmse',
      label: 'Best RMSE (per domain)',
      value: null,
      domainLines,
      subtext: anyDom ? 'Per domain & latest dataset · units differ' : 'Run a test evaluation to score RMSE',
      isEmpty: !anyDom,
    };
  }

  let avgMapePct = dashboard?.average_mape_pct;
  let mapeCount = Number(dashboard?.mape_sample_count || 0);
  if ((avgMapePct === undefined || avgMapePct === null) && Array.isArray(dashboard?.recent_runs)) {
    const evalMapes = dashboard.recent_runs
      .filter((r) => r?.forecast_type === 'test_evaluation')
      .map((r) => normalizeMapePct(r?.metrics?.mape))
      .filter((v) => v !== null);
    if (evalMapes.length > 0) {
      avgMapePct = evalMapes.reduce((s, v) => s + v, 0) / evalMapes.length;
      mapeCount = evalMapes.length;
    }
  }
  const hasAvgMape = avgMapePct !== undefined && avgMapePct !== null && Number.isFinite(Number(avgMapePct));

  const isComparableDrift = Boolean(drift?.is_comparable_drift);
  const urgency = isComparableDrift ? (drift?.retrain_recommendation?.urgency || 'none') : 'unavailable';
  const retrainLabel = !isComparableDrift
    ? 'No Drift Data'
    : urgency === 'recommended'
      ? 'Retrain Recommended'
      : urgency === 'watch'
        ? 'Watch Closely'
        : 'Stable';
  const activeGroupName = drift?.active_group?.label || null;
  const retrainSubtext = !isComparableDrift
    ? (totalRuns > 0 ? 'Needs >=3 comparable runs' : 'No evaluated series yet')
    : (activeGroupName || drift?.retrain_recommendation?.reason || 'Comparable group monitored');

  return [
    {
      id: 'total_runs',
      label: 'Total runs',
      value: String(totalRuns),
      subtext: totalRuns > 0 ? `${testRuns} test eval · ${futureRuns} future` : 'No forecast runs yet',
      isEmpty: totalRuns === 0,
    },
    bestRmseTile,
    {
      id: 'avg_mape',
      label: 'Average MAPE',
      value: hasAvgMape ? `${Number(avgMapePct).toFixed(2)}%` : '—',
      subtext: hasAvgMape
        ? `avg of ${mapeCount} test run${mapeCount === 1 ? '' : 's'} · test split`
        : 'No test runs yet (future excluded)',
      isEmpty: !hasAvgMape,
    },
    {
      id: 'datasets',
      label: 'Datasets',
      value: String(dsCounts.totalCount),
      subtext: `${dsCounts.uploadedCount} uploaded · ${dsCounts.demoCount} demo${dsCounts.demoCount === 1 ? '' : 's'}`,
      isEmpty: dsCounts.totalCount === 0,
    },
    {
      id: 'retrain_advice',
      label: 'Retrain advice',
      value: retrainLabel,
      subtext: retrainSubtext,
      urgency,
      isEmpty: !isComparableDrift,
    },
  ];
}

/**
 * Merge real persisted runs, uploaded datasets, and real user-triggered export actions
 * in descending chronological order. Zero synthetic or mock timeline entries.
 */
export function buildRealActivityTimeline({ runs = [], datasets = [], exportEvents = [], limit = 12 } = {}) {
  const items = [];

  for (const run of (Array.isArray(runs) ? runs : [])) {
    if (!run || !run.timestamp) continue;
    const modelLabel = String(run.model || 'model').replace(/_/g, ' ');
    const isFuture = run.forecast_type === 'future';
    const metricPart = isFuture
      ? (run.horizon ? `Horizon ${run.horizon} steps` : 'Future projection')
      : (run.metrics?.rmse !== undefined && run.metrics?.rmse !== null ? `RMSE ${formatMetricNum(run.metrics.rmse, 2)}` : 'Test evaluation');
    const dsLabel = run.dataset_name || run.dataset_id || run.features_id || run.domain;
    items.push({
      id: `run-${run.run_id}`,
      kind: isFuture ? 'future' : 'forecast',
      icon: isFuture ? '↗' : '◈',
      title: `${modelLabel} · ${run.domain}`,
      detail: `${dsLabel} · ${metricPart}`,
      timestamp: run.timestamp,
      tsMs: Date.parse(run.timestamp) || 0,
      runId: run.run_id,
    });
  }

  for (const ds of (Array.isArray(datasets) ? datasets : [])) {
    if (!ds || isDemoDatasetItem(ds) || !ds.created_at) continue;
    items.push({
      id: `ds-${ds.dataset_id}`,
      kind: 'dataset',
      icon: '⇪',
      title: `Uploaded ${ds.filename || ds.dataset_id}`,
      detail: `${ds.domain || 'dataset'} · ${ds.status || 'uploaded'}`,
      timestamp: ds.created_at,
      tsMs: Date.parse(ds.created_at) || 0,
      runId: null,
    });
  }

  for (const ev of (Array.isArray(exportEvents) ? exportEvents : [])) {
    if (!ev || !ev.timestamp) continue;
    items.push({
      id: ev.id || `exp-${ev.runId}-${ev.format}-${ev.timestamp}`,
      kind: 'export',
      icon: '⇣',
      title: ev.title || `Exported ${String(ev.format || '').toUpperCase()} report`,
      detail: ev.detail || ev.runId || '',
      timestamp: ev.timestamp,
      tsMs: Date.parse(ev.timestamp) || 0,
      runId: ev.runId || null,
    });
  }

  items.sort((a, b) => b.tsMs - a.tsMs);
  return items.slice(0, limit);
}
