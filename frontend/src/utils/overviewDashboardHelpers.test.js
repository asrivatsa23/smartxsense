import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkflowSteps,
  buildKpiSparklines,
  sortRecentRuns,
  splitDatasetCounts,
  buildDataQualitySummary,
  buildComparableRunSparklines,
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

test('overviewDashboardHelpers: filters, searches, and sorts recent runs', () => {
  const runs = [
    { run_id: 'r1', timestamp: '2026-12-01T00:00:00Z', domain: 'retail', dataset_name: 'Retail Store A', geographic_scope: 'Agra', model: 'arima', forecast_type: 'test_evaluation', metrics: { rmse: 22.0, mape: 0.08 } },
    { run_id: 'r2', timestamp: '2026-12-03T00:00:00Z', domain: 'electricity', dataset_name: 'Grid', geographic_scope: 'All Geographies', model: 'xgboost', forecast_type: 'future', horizon: 12 },
    { run_id: 'r3', timestamp: '2026-12-02T00:00:00Z', domain: 'retail', dataset_name: 'Retail Store A', geographic_scope: 'Delhi', model: 'random_forest', forecast_type: 'test_evaluation', metrics: { rmse: 13.0, mape: 0.04 } },
  ];

  assert.deepEqual(filterAndSortRuns(runs, { filterMode: 'electricity' }).map((r) => r.run_id), ['r2']);
  assert.deepEqual(filterAndSortRuns(runs, { filterMode: 'future' }).map((r) => r.run_id), ['r2']);
  assert.deepEqual(filterAndSortRuns(runs, { searchQuery: 'delhi' }).map((r) => r.run_id), ['r3']);
  assert.deepEqual(filterAndSortRuns(runs, { sortBy: 'best_rmse' }).map((r) => r.run_id), ['r3', 'r1', 'r2']);
  assert.deepEqual(filterAndSortRuns(runs, { sortBy: 'best_mape' }).map((r) => r.run_id), ['r3', 'r1', 'r2']);
});

test('overviewDashboardHelpers: builds exact 5 KPIs and real activity timeline without synthetic entries', () => {
  const emptyKpis = buildDashboardKpis({ dashboard: { total_forecast_runs: 0 }, datasets: [], drift: null });
  assert.equal(emptyKpis.length, 5);
  assert.equal(emptyKpis[0].value, '0');
  assert.equal(emptyKpis[1].value, '—');
  assert.equal(emptyKpis[2].value, '—');
  assert.equal(emptyKpis[4].value, 'No Drift Data');

  const kpis = buildDashboardKpis({
    dashboard: { total_forecast_runs: 4, test_evaluation_runs: 3, future_forecast_runs: 1, best_test_rmse: 11.4, best_test_model: 'xgboost', average_mape_pct: 6.25, mape_sample_count: 3 },
    datasets: [{ dataset_id: 'demo_retail', is_demo: true }, { dataset_id: 'u1', is_demo: false, created_at: '2026-12-02T00:00:00Z' }],
    drift: { is_comparable_drift: true, retrain_recommendation: { urgency: 'watch' }, active_group: { label: 'retail / xgboost' } },
  });
  assert.equal(kpis[1].value, '11.40');
  assert.equal(kpis[2].value, '6.25%');
  assert.equal(kpis[3].value, '2');
  assert.equal(kpis[4].value, 'Watch Closely');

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
