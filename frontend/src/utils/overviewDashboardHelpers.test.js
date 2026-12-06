import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkflowSteps,
  buildKpiSparklines,
  sortRecentRuns,
  splitDatasetCounts,
  buildDataQualitySummary,
  buildComparableRunSparklines,
  describeRmseSortability,
  filterAndSortRuns,
  buildDashboardKpis,
  buildRealActivityTimeline,
} from './overviewDashboardHelpers.js';

test('overviewDashboardHelpers: derives honest 8 workflow step statuses from real data only', () => {
  const emptySteps = buildWorkflowSteps({
    dashboard: { total_forecast_runs: 0, test_evaluation_runs: 0, future_forecast_runs: 0 },
    datasets: [
      { dataset_id: 'demo_retail', is_demo: true, status: 'ready' },
      { dataset_id: 'demo_electricity', is_demo: true, status: 'ready' },
    ],
    latestReport: null,
    drift: { is_comparable_drift: false, evaluated_runs: 0 },
  });

  assert.equal(emptySteps.length, 8);
  assert.equal(emptySteps.every((s) => s.done === false), true);

  const partialSteps = buildWorkflowSteps({
    dashboard: { total_forecast_runs: 3, test_evaluation_runs: 2, future_forecast_runs: 1 },
    datasets: [
      { dataset_id: 'demo_retail', is_demo: true },
      { dataset_id: 'u1', is_demo: false, status: 'preprocessed', features_ready: true },
    ],
    latestReport: {
      dataset_intelligence: { final_forecasting_features_count: 15 },
      explainability: { shap_features: [{ feature: 'lag_1', importance: 0.4 }] },
      forecast_data: { points: [{ timestamp: '2026-01-01', actual: 10, predicted: 11, lower_bound: 8, upper_bound: 14 }] },
    },
    drift: { is_comparable_drift: true, evaluated_runs: 3 },
  });

  assert.equal(partialSteps.every((s) => s.done === true), true);
});

test('overviewDashboardHelpers: separates uploaded datasets from built-in demos', () => {
  const counts = splitDatasetCounts([
    { dataset_id: 'demo_retail' },
    { dataset_id: 'demo_electricity', is_demo: true },
    { dataset_id: 'custom_123', filename: 'store.csv' },
  ]);
  assert.equal(counts.uploadedCount, 1);
  assert.equal(counts.demoCount, 2);
  assert.equal(counts.totalCount, 3);
});

test('overviewDashboardHelpers: builds chronological sparklines and sorts runs cleanly', () => {
  const runs = [
    { run_id: 'r3', timestamp: '2026-12-03T00:00:00Z', domain: 'retail', model: 'xgboost', forecast_type: 'test_evaluation', metrics: { rmse: 15.0, mape: 0.05 }, prediction_count: 40 },
    { run_id: 'r2', timestamp: '2026-12-02T00:00:00Z', domain: 'electricity', model: 'random_forest', forecast_type: 'future', horizon: 7, prediction_count: 7 },
    { run_id: 'r1', timestamp: '2026-12-01T00:00:00Z', domain: 'retail', model: 'arima', forecast_type: 'test_evaluation', metrics: { rmse: 22.0, mape: 0.08 }, prediction_count: 30 },
  ];

  const sparks = buildKpiSparklines(runs);
  assert.deepEqual(sparks.rmseSeries, [22.0, 15.0]);
  assert.deepEqual(sparks.mapeSeries, [8.0, 5.0]);
  assert.deepEqual(sparks.cumulativeRunSeries, [1, 2, 3]);

  const byMetricAsc = sortRecentRuns(runs, 'metric', 'asc');
  assert.deepEqual(byMetricAsc.map((r) => r.run_id), ['r2', 'r3', 'r1']);

  const byModelAsc = sortRecentRuns(runs, 'model', 'asc');
  assert.deepEqual(byModelAsc.map((r) => r.model), ['arima', 'random_forest', 'xgboost']);
});

test('overviewDashboardHelpers: extracts data quality summary from latest report or fallback profile', () => {
  const fromProfile = buildDataQualitySummary({
    latestReport: null,
    fallbackProfile: {
      dataset_name: 'Retail Demo',
      raw_rows: 1000,
      cleaned_rows: 980,
      train_rows: 680,
      validation_rows: 150,
      test_rows: 150,
      final_forecasting_features_count: 15,
      suitability: { status_label: 'Suitable' },
    },
  });
  assert.equal(fromProfile.source, 'profile');
  assert.equal(fromProfile.rawRows, 1000);
  assert.equal(fromProfile.forecastFeatures, 15);
  assert.equal(fromProfile.suitabilityLabel, 'Suitable');
});

test('overviewDashboardHelpers: builds comparable run sparklines only for >= 2 comparable runs', () => {
  const runs = [
    { run_id: 'r4', timestamp: '2026-12-04T00:00:00Z', domain: 'retail', dataset_id: 'demo_retail', model: 'xgboost', geographic_scope: 'All Geographies', forecast_type: 'test_evaluation', metrics: { rmse: 12.5 } },
    { run_id: 'r3', timestamp: '2026-12-03T00:00:00Z', domain: 'retail', dataset_id: 'demo_retail', model: 'xgboost', geographic_scope: 'All Geographies', forecast_type: 'test_evaluation', metrics: { rmse: 15.0 } },
    { run_id: 'r2', timestamp: '2026-12-02T00:00:00Z', domain: 'retail', dataset_id: 'demo_retail', model: 'random_forest', geographic_scope: 'All Geographies', forecast_type: 'test_evaluation', metrics: { rmse: 18.0 } },
    { run_id: 'r1', timestamp: '2026-12-01T00:00:00Z', domain: 'retail', dataset_id: 'demo_retail', model: 'xgboost', geographic_scope: 'All Geographies', forecast_type: 'future', horizon: 7 },
  ];

  const { byRunId } = buildComparableRunSparklines(runs);
  assert.deepEqual(byRunId.get('r4'), [15.0, 12.5]);
  assert.deepEqual(byRunId.get('r3'), [15.0, 12.5]);
  assert.equal(byRunId.has('r2'), false);
  assert.equal(byRunId.has('r1'), false);
});

test('overviewDashboardHelpers: filters, searches, and prevents cross-domain RMSE sorting', () => {
  const runs = [
    { run_id: 'r1', timestamp: '2026-12-01T00:00:00Z', domain: 'retail', dataset_id: 'ds_ret', dataset_name: 'Retail Store A', geographic_scope: 'Agra', model: 'arima', forecast_type: 'test_evaluation', metrics: { rmse: 22.0, mape: 0.08 } },
    { run_id: 'r2', timestamp: '2026-12-03T00:00:00Z', domain: 'electricity', dataset_id: 'ds_elec', dataset_name: 'Grid', geographic_scope: 'All Geographies', model: 'xgboost', forecast_type: 'test_evaluation', metrics: { rmse: 9.0, mape: 0.06 } },
    { run_id: 'r3', timestamp: '2026-12-02T00:00:00Z', domain: 'retail', dataset_id: 'ds_ret', dataset_name: 'Retail Store A', geographic_scope: 'Delhi', model: 'random_forest', forecast_type: 'test_evaluation', metrics: { rmse: 13.0, mape: 0.04 } },
    { run_id: 'r4', timestamp: '2026-12-04T00:00:00Z', domain: 'electricity', dataset_id: 'ds_elec', dataset_name: 'Grid', geographic_scope: 'All Geographies', model: 'sarima', forecast_type: 'future', horizon: 12 },
  ];

  assert.deepEqual(filterAndSortRuns(runs, { filterMode: 'electricity' }).map((r) => r.run_id), ['r4', 'r2']);
  assert.deepEqual(filterAndSortRuns(runs, { filterMode: 'future' }).map((r) => r.run_id), ['r4']);
  assert.deepEqual(filterAndSortRuns(runs, { searchQuery: 'delhi' }).map((r) => r.run_id), ['r3']);

  // On 'All' (mixed domains), Best RMSE sort must be disabled with reason and fallback/grouped ordering never pits Electricity (9.0) vs Retail (13.0)
  assert.equal(describeRmseSortability(runs, 'all').allowed, false);
  assert.match(describeRmseSortability(runs, 'all').reason, /different units|Best MAPE/i);
  const grouped = filterAndSortRuns(runs, { filterMode: 'all', sortBy: 'best_rmse' });
  // Electricity group first (newest r4=Dec 4), sorted inside group [r2 (9.0), r4 (no rmse)], then Retail group [r3 (13.0), r1 (22.0)]
  assert.deepEqual(grouped.map((r) => r.run_id), ['r2', 'r4', 'r3', 'r1']);

  // Same-domain + single-dataset filter enables RMSE sorting cleanly
  const retailOnly = filterAndSortRuns(runs, { filterMode: 'retail', sortBy: 'best_rmse' });
  assert.equal(describeRmseSortability(retailOnly, 'retail').allowed, true);
  assert.deepEqual(retailOnly.map((r) => r.run_id), ['r3', 'r1']);

  // Best MAPE sorts cleanly across domains and leaves future runs at bottom
  assert.deepEqual(filterAndSortRuns(runs, { filterMode: 'all', sortBy: 'best_mape' }).map((r) => r.run_id), ['r3', 'r2', 'r1', 'r4']);
});

test('overviewDashboardHelpers: builds per-domain Best RMSE, excludes future runs from Avg MAPE, and builds real timeline', () => {
  const emptyKpis = buildDashboardKpis({ dashboard: { total_forecast_runs: 0 }, datasets: [], drift: null });
  assert.equal(emptyKpis.length, 5);
  assert.equal(emptyKpis[0].value, '0');
  assert.equal(emptyKpis[1].isEmpty, true);
  assert.equal(emptyKpis[2].value, '—');
  assert.equal(emptyKpis[4].value, 'No Drift Data');

  const dashPayload = {
    total_forecast_runs: 4,
    test_evaluation_runs: 3,
    future_forecast_runs: 1,
    best_rmse_by_domain: {
      retail: { domain: 'retail', rmse: 10.97, split: 'test', model: 'random_forest', dataset_id: 'demo_retail', dataset_name: 'Retail Sales Demo' },
      electricity: { domain: 'electricity', rmse: 22.4, split: 'test', model: 'xgboost', dataset_id: 'demo_electricity', dataset_name: 'Electricity Load Demo' },
    },
    recent_runs: [
      { run_id: 't1', forecast_type: 'test_evaluation', metrics: { mape: 0.04 } },
      { run_id: 't2', forecast_type: 'test_evaluation', metrics: { mape: 0.08 } },
      { run_id: 'f1', forecast_type: 'future', metrics: { mape: 0.99 } },
    ],
  };

  // On 'all', Best RMSE shows two per-domain lines and Avg MAPE excludes future run f1 (mean of 4% & 8% = 6.00% over 2 test runs)
  const kpisAll = buildDashboardKpis({
    dashboard: dashPayload,
    datasets: [{ dataset_id: 'demo_retail', is_demo: true }, { dataset_id: 'u1', is_demo: false, created_at: '2026-12-02T00:00:00Z' }],
    drift: { is_comparable_drift: true, retrain_recommendation: { urgency: 'watch' }, active_group: { label: 'retail / xgboost' } },
    filterMode: 'all',
  });
  assert.equal(kpisAll[1].value, null);
  assert.equal(kpisAll[1].domainLines[0].valueText, '10.97');
  assert.equal(kpisAll[1].domainLines[0].splitLabel, 'test');
  assert.equal(kpisAll[1].domainLines[1].valueText, '22.40');
  assert.equal(kpisAll[2].value, '6.00%');
  assert.equal(kpisAll[2].subtext, 'avg of 2 test runs · test split');
  assert.equal(kpisAll[3].value, '2');
  assert.equal(kpisAll[4].value, 'Watch Closely');

  // When filtered to 'retail', Best RMSE scopes strictly to Retail
  const kpisRetail = buildDashboardKpis({ dashboard: dashPayload, datasets: [], drift: null, filterMode: 'retail' });
  assert.equal(kpisRetail[1].label, 'Best RMSE (Retail)');
  assert.equal(kpisRetail[1].value, '10.97');
  assert.match(kpisRetail[1].subtext, /test split/);

  const timeline = buildRealActivityTimeline({
    runs: [{ run_id: 'r1', timestamp: '2026-12-03T00:00:00Z', domain: 'retail', model: 'xgboost', forecast_type: 'test_evaluation', metrics: { rmse: 11.4 } }],
    datasets: [
      { dataset_id: 'demo_retail', is_demo: true, created_at: '2026-12-01T00:00:00Z' },
      { dataset_id: 'u1', is_demo: false, filename: 'sales.csv', created_at: '2026-12-04T00:00:00Z' },
    ],
    exportEvents: [{ id: 'e1', format: 'pdf', runId: 'r1', timestamp: '2026-12-05T00:00:00Z' }],
  });
  assert.deepEqual(timeline.map((t) => t.kind), ['export', 'dataset', 'forecast']);
});
