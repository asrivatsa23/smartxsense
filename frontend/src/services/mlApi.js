/**
 * API client service for SmartXSense ML Forecasting and Explainability endpoints.
 */

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

export function getApiDocsUrl() {
  return `${API_BASE_URL}/api/docs`;
}

export const DOMAIN_FEATURE_ARTIFACTS = {
  retail: 'demo_retail',
  electricity: 'demo_electricity',
};

export const FUTURE_HORIZON_PRESETS = {
  retail: [7, 14, 30],
  electricity: [24, 168, 720, 2160],
};

export const FUTURE_SUPPORTED_MODELS = {
  retail: ['random_forest', 'xgboost', 'hybrid'],
  electricity: ['random_forest', 'xgboost', 'trend_xgboost', 'arima', 'sarima', 'hybrid'],
};

async function parseJsonResponse(response) {
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(
      response.ok
        ? 'Received an invalid response from the SmartXSense backend.'
        : `Request failed with status ${response.status}`,
    );
  }
  if (!response.ok || data.status === 'error') {
    if (response.status === 429) {
      const retryAfter = response.headers?.get?.('Retry-After');
      const waitHint = retryAfter ? ` (try again in ~${retryAfter}s)` : '';
      const err = new Error(`Too many forecast requests right now — please wait a moment before retrying${waitHint}.`);
      err.status = 429;
      err.isRateLimit = true;
      err.data = data.data;
      err.raw = data;
      throw err;
    }
    const details = data.errors ? ` ${JSON.stringify(data.errors)}` : '';
    const baseMessage = data.message || `Request failed with status ${response.status}`;
    // Include HTTP status code so the UI can display: "HTTP 500 — ..."
    const statusPrefix = !response.ok ? `HTTP ${response.status} — ` : '';
    const err = new Error(`${statusPrefix}${baseMessage}${details}`);
    err.status = response.status;
    err.data = data.data;
    err.raw = data;
    throw err;
  }
  return data.data;
}


export async function fetchDatasets({ domain } = {}) {
  const params = new URLSearchParams();
  if (domain) params.set('domain', domain);
  const query = params.toString();
  const url = `${API_BASE_URL}/api/v1/datasets${query ? `?${query}` : ''}`;

  const response = await fetch(url);
  return parseJsonResponse(response);
}

export async function uploadDataset({ file, domain }) {
  const form = new FormData();
  form.append('file', file);
  form.append('domain', domain);
  const response = await fetch(`${API_BASE_URL}/api/v1/datasets/upload`, {
    method: 'POST',
    body: form,
  });
  return parseJsonResponse(response);
}

export async function getDatasetDetail({ datasetId, previewRows = 5 }) {
  const response = await fetch(
    `${API_BASE_URL}/api/v1/datasets/${datasetId}?preview_rows=${previewRows}`,
  );
  return parseJsonResponse(response);
}

export async function profileDataset({ datasetId, domain, target } = {}) {
  const response = await fetch(`${API_BASE_URL}/api/v1/datasets/${datasetId}/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain, target }),
  });
  return parseJsonResponse(response);
}

export async function validateDataset({ datasetId, domain }) {
  const response = await fetch(`${API_BASE_URL}/api/v1/datasets/${datasetId}/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schema_type: `${domain}_v1`, strict_mode: true }),
  });
  return parseJsonResponse(response);
}

export async function preprocessDataset({
  datasetId,
  target,
  timeColumn,
  columnMapping,
  datasetRegion,
  customHolidays,
}) {
  const body = {
    generate_lags: false,
    generate_forecast_features: true,
  };
  if (target) body.target = target;
  if (timeColumn) body.time_column = timeColumn;
  if (columnMapping) body.column_mapping = columnMapping;
  if (datasetRegion) body.dataset_region = datasetRegion;
  if (Array.isArray(customHolidays) && customHolidays.length > 0) body.custom_holidays = customHolidays;

  const response = await fetch(`${API_BASE_URL}/api/v1/datasets/${datasetId}/preprocess`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJsonResponse(response);
}

export async function uploadHolidayCalendar({ datasetId = 'demo_retail', file, datasetRegion } = {}) {
  const formData = new FormData();
  formData.append('file', file);
  if (datasetRegion) formData.append('dataset_region', datasetRegion);
  const response = await fetch(`${API_BASE_URL}/api/v1/datasets/${datasetId}/holidays`, {
    method: 'POST',
    body: formData,
  });
  return parseJsonResponse(response);
}

export async function fetchCalendarEffects({
  domain,
  datasetId,
  target,
  location,
  geoFilters,
  featuresDir,
  datasetRegion,
  customHolidays,
}) {
  const payload = { domain };
  if (datasetId) payload.dataset_id = datasetId;
  if (target) payload.target = target;
  if (location) payload.location = location;
  if (geoFilters && Object.keys(geoFilters).length > 0) payload.geo_filters = geoFilters;
  if (featuresDir) payload.features_dir = featuresDir;
  if (datasetRegion) payload.dataset_region = datasetRegion;
  if (Array.isArray(customHolidays)) payload.custom_holidays = customHolidays;

  const response = await fetch(`${API_BASE_URL}/api/v1/forecasting/calendar-effects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(response);
}

export async function fetchDatasetGeography({ datasetId, geoFilters, location } = {}) {
  const payload = { ...(geoFilters || {}) };
  if (location) payload.location = location;
  const response = await fetch(`${API_BASE_URL}/api/v1/datasets/${datasetId}/geography`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(response);
}

export async function runForecast({
  domain,
  model,
  datasetId,
  target,
  location,
  geoFilters,
  featuresDir,
  predictionLimit = 100,
  includeIntervals = true,
  intervalLevel = 0.90,
  selectionMethod,
  forceRetrain = false,
  datasetRegion,
  customHolidays,
}) {
  const isDemo = !datasetId || datasetId.startsWith('demo_');
  const targetFeaturesDir = featuresDir || (isDemo ? (DOMAIN_FEATURE_ARTIFACTS[domain] || DOMAIN_FEATURE_ARTIFACTS.retail) : undefined);
  const body = {
    domain,
    model,
    dataset_id: datasetId,
    dataset: datasetId,
    target,
    location,
    geo_filters: geoFilters,
    features_dir: targetFeaturesDir,
    prediction_limit: predictionLimit,
    include_intervals: includeIntervals,
    interval_level: intervalLevel,
    force_retrain: forceRetrain,
  };
  if (selectionMethod) {
    body.selection_method = selectionMethod;
  }
  if (datasetRegion) body.dataset_region = datasetRegion;
  if (Array.isArray(customHolidays) && customHolidays.length > 0) body.custom_holidays = customHolidays;
  const response = await fetch(`${API_BASE_URL}/api/v1/forecasting/forecast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJsonResponse(response);
}

export async function fetchForecastHistory({ domain, model, limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (domain) params.set('domain', domain);
  if (model) params.set('model', model);
  if (limit != null) params.set('limit', String(limit));
  const query = params.toString();
  const response = await fetch(
    `${API_BASE_URL}/api/v1/forecasting/history${query ? `?${query}` : ''}`,
  );
  return parseJsonResponse(response);
}

export async function runFutureForecast({
  domain,
  model,
  datasetId,
  target,
  location,
  geoFilters,
  horizon,
  featuresDir,
  includeIntervals = true,
  intervalLevel = 0.90,
  datasetRegion,
  customHolidays,
}) {
  const isDemo = !datasetId || datasetId.startsWith('demo_');
  const targetFeaturesDir = featuresDir || (isDemo ? (DOMAIN_FEATURE_ARTIFACTS[domain] || DOMAIN_FEATURE_ARTIFACTS.retail) : undefined);
  const payload = {
    domain,
    model,
    dataset_id: datasetId,
    dataset: datasetId,
    target,
    location,
    geo_filters: geoFilters,
    features_dir: targetFeaturesDir,
    horizon,
    include_intervals: includeIntervals,
    interval_level: intervalLevel,
  };
  if (datasetRegion) payload.dataset_region = datasetRegion;
  if (Array.isArray(customHolidays) && customHolidays.length > 0) payload.custom_holidays = customHolidays;
  const response = await fetch(`${API_BASE_URL}/api/v1/forecasting/future`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(response);
}

export async function runWhatIfScenario({
  domain,
  model,
  datasetId,
  target,
  location,
  geoFilters,
  featuresDir,
  changes = {},
  predictionLimit = 100,
}) {
  const isDemo = !datasetId || datasetId.startsWith('demo_');
  const targetFeaturesDir = featuresDir || (isDemo ? (DOMAIN_FEATURE_ARTIFACTS[domain] || DOMAIN_FEATURE_ARTIFACTS.retail) : undefined);
  const response = await fetch(`${API_BASE_URL}/api/v1/forecasting/whatif`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      domain,
      model,
      dataset_id: datasetId,
      dataset: datasetId,
      target,
      location,
      geo_filters: geoFilters,
      features_dir: targetFeaturesDir,
      changes,
      prediction_limit: predictionLimit,
    }),
  });
  return parseJsonResponse(response);
}

export async function compareModels({ domain, datasetId, target, location, geoFilters, featuresDir, selectionMetric = 'rmse', models }) {
  const isDemo = !datasetId || datasetId.startsWith('demo_');
  const targetFeaturesDir = featuresDir || (isDemo ? (DOMAIN_FEATURE_ARTIFACTS[domain] || DOMAIN_FEATURE_ARTIFACTS.retail) : undefined);
  const body = {
    domain,
    dataset_id: datasetId,
    dataset: datasetId,
    target,
    location,
    geo_filters: geoFilters,
    features_dir: targetFeaturesDir,
    selection_metric: selectionMetric,
  };
  if (models && models.length > 0) {
    body.models = models;
  }
  const response = await fetch(`${API_BASE_URL}/api/v1/forecasting/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJsonResponse(response);
}

export async function explainForecast({ domain, model, datasetId, target, location, geoFilters, featuresDir, explanationType = 'global', method = 'shap', sampleIndex = 0 }) {
  const isDemo = !datasetId || datasetId.startsWith('demo_');
  const targetFeaturesDir = featuresDir || (isDemo ? (DOMAIN_FEATURE_ARTIFACTS[domain] || DOMAIN_FEATURE_ARTIFACTS.retail) : undefined);
  const response = await fetch(`${API_BASE_URL}/api/v1/explainability/explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      domain,
      model,
      dataset_id: datasetId,
      dataset: datasetId,
      target,
      location,
      geo_filters: geoFilters,
      features_dir: targetFeaturesDir,
      explanation_type: explanationType,
      method,
      sample_index: sampleIndex,
    }),
  });
  return parseJsonResponse(response);
}

export async function fetchLlmExplanation({ domain, model, datasetId, target, location, geoFilters, featuresDir }) {
  const isDemo = !datasetId || datasetId.startsWith('demo_');
  const targetFeaturesDir = featuresDir || (isDemo ? (DOMAIN_FEATURE_ARTIFACTS[domain] || DOMAIN_FEATURE_ARTIFACTS.retail) : undefined);
  const response = await fetch(`${API_BASE_URL}/api/v1/explainability/llm-explanation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      domain,
      model,
      dataset_id: datasetId,
      dataset: datasetId,
      target,
      location,
      geo_filters: geoFilters,
      features_dir: targetFeaturesDir,
    }),
  });
  return parseJsonResponse(response);
}



export async function fetchDashboardSummary({ recentLimit = 10 } = {}) {
  const params = new URLSearchParams();
  if (recentLimit != null) params.set('recent_limit', String(recentLimit));
  const response = await fetch(`${API_BASE_URL}/api/v1/dashboard?${params.toString()}`);
  return parseJsonResponse(response);
}

export async function fetchDriftMonitoring({ domain, model, dataset, scope, groupKey, window = 3, limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (domain && domain !== 'all') params.set('domain', domain);
  if (model && model !== 'all') params.set('model', model);
  if (dataset) params.set('dataset', dataset);
  if (scope) params.set('scope', scope);
  if (groupKey) params.set('group_key', groupKey);
  if (window != null) params.set('window', String(window));
  if (limit != null) params.set('limit', String(limit));
  const response = await fetch(`${API_BASE_URL}/api/v1/monitoring/drift?${params.toString()}`);
  return parseJsonResponse(response);
}

export async function fetchModelsCatalog() {
  const response = await fetch(`${API_BASE_URL}/api/v1/dashboard/models`);
  return parseJsonResponse(response);
}

export async function fetchReports({ domain, limit = 20 } = {}) {
  const params = new URLSearchParams();
  if (domain) params.set('domain', domain);
  if (limit != null) params.set('limit', String(limit));
  const query = params.toString();
  const response = await fetch(`${API_BASE_URL}/api/v1/reports${query ? `?${query}` : ''}`);
  return parseJsonResponse(response);
}

export async function fetchReport(runId) {
  const response = await fetch(`${API_BASE_URL}/api/v1/reports/${encodeURIComponent(runId)}`);
  return parseJsonResponse(response);
}

export function getReportPdfUrl(runId) {
  return `${API_BASE_URL}/api/v1/reports/${encodeURIComponent(runId)}/pdf`;
}

export function getReportExportUrl(runId, format = 'csv') {
  return `${API_BASE_URL}/api/v1/reports/${encodeURIComponent(runId)}/export/${encodeURIComponent(format)}`;
}

export async function downloadReportPdf(runId) {
  const url = getReportPdfUrl(runId);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download PDF report (HTTP ${response.status})`);
  }
  const blob = await response.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = `SmartXSense_Report_${runId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(downloadUrl);
}

export async function exportReportData(runId, format = 'csv') {
  const url = getReportExportUrl(runId, format);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to export report as ${format.toUpperCase()} (HTTP ${response.status})`);
  }
  const blob = await response.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = format === 'json' ? `SmartXSense_Report_${runId}.json` : `SmartXSense_Forecast_${runId}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(downloadUrl);
}

export async function fetchSystemSettings() {
  const response = await fetch(`${API_BASE_URL}/api/v1/settings`);
  return parseJsonResponse(response);
}

export async function fetchLlmStatus({ model } = {}) {
  const params = new URLSearchParams();
  if (model) params.set('model', model);
  const query = params.toString();
  const response = await fetch(`${API_BASE_URL}/api/v1/llm/status${query ? `?${query}` : ''}`);
  return parseJsonResponse(response);
}

export async function fetchLlmSuggestions({ domain, datasetId, runId } = {}) {
  const params = new URLSearchParams();
  if (domain) params.set('domain', domain);
  if (datasetId) params.set('dataset_id', datasetId);
  if (runId) params.set('run_id', runId);
  const query = params.toString();
  const response = await fetch(`${API_BASE_URL}/api/v1/llm/suggestions${query ? `?${query}` : ''}`);
  return parseJsonResponse(response);
}

export async function testLlmConnection({ model } = {}) {
  const response = await fetch(`${API_BASE_URL}/api/v1/llm/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(model ? { model } : {}),
  });
  return parseJsonResponse(response);
}

export async function sendLlmChat({ message, history = [], contextRef = null, model } = {}) {
  const body = { message, history };
  if (contextRef) body.context_ref = contextRef;
  if (model) body.model = model;
  const response = await fetch(`${API_BASE_URL}/api/v1/llm/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJsonResponse(response);
}

export async function fetchLlmSpotSummary({ spot, params = {}, forceRegenerate = false } = {}) {
  const response = await fetch(`${API_BASE_URL}/api/v1/llm/spot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spot,
      params,
      force_regenerate: Boolean(forceRegenerate),
    }),
  });
  return parseJsonResponse(response);
}

export async function fetchHealthStatus() {
  const response = await fetch(`${API_BASE_URL}/api/v1/health`);
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('Unable to reach SmartXSense health endpoint.');
  }
  if (!response.ok && !data?.data) {
    throw new Error(data?.message || `Health check failed with status ${response.status}`);
  }
  return data.data || data;
}
