import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ComposedChart, Area, LineChart, Line, BarChart, Bar, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  ReferenceLine, Brush
} from 'recharts';
import {
  runForecast,
  compareModels,
  explainForecast,
  runFutureForecast,
  fetchForecastHistory,
  fetchReport,
  fetchDatasets,
  profileDataset,
  fetchDatasetGeography,
  FUTURE_HORIZON_PRESETS,
  FUTURE_SUPPORTED_MODELS,
  DOMAIN_FEATURE_ARTIFACTS,
  uploadDataset,
  getDatasetDetail,
  validateDataset,
  preprocessDataset,
} from '../../services/mlApi';
import {
  exportChartContainerPng,
  exportFutureForecastCsv,
  exportFutureForecastJson,
  exportTestForecastCsv,
  exportTestForecastJson,
  formatForecastSummaryText,
} from '../../utils/forecastExport';
import {
  isApplicabilityNaError,
  parseApplicabilityDetails,
  formatUserFacingError,
} from '../../utils/applicabilityPresentation';
import { COLORS, alpha, modelColor } from "../../styles/theme";
import TrendValue from "../common/TrendValue";
import { useToast } from "../common/ToastContext";
import { RunningLabel } from "../common/Spinner";
import { CardSkeleton, KpiGridSkeleton } from "../common/Skeleton";
import EmptyState from "../common/EmptyState";

const EXPLAINABLE_TREE_MODELS = ['random_forest', 'xgboost', 'trend_xgboost', 'hybrid'];

const MODEL_PILL_OPTIONS = [
  { key: 'auto_select', label: 'Auto Select', title: 'Select best candidate by validation RMSE' },
  { key: 'random_forest', label: 'Random Forest', title: 'Tree Ensemble (TreeSHAP supported)' },
  { key: 'xgboost', label: 'XGBoost', title: 'Gradient Boosted Trees (TreeSHAP supported)' },
  { key: 'trend_xgboost', label: 'Trend XGBoost', title: 'Piecewise Trend + Detrending (TreeSHAP supported)' },
  { key: 'hybrid', label: 'Hybrid', title: 'Validation-weighted ensemble (TreeSHAP supported)' },
  { key: 'arima', label: 'ARIMA', title: 'Statistical autoregressive baseline' },
  { key: 'sarima', label: 'SARIMA', title: 'Seasonal ARIMA baseline' },
  { key: 'lstm', label: 'LSTM', title: 'PyTorch Deep Sequence model' },
  { key: 'cnn_lstm', label: 'CNN-LSTM', title: 'Deep Hybrid Sequence model' },
  { key: 'naive', label: 'Naive', title: 'Reference persistence baseline' },
  { key: 'seasonal_naive', label: 'Seasonal Naive', title: 'Periodic reference baseline' },
];


const customTooltipStyle = {
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--bg-border)',
  borderRadius: 10,
  color: 'var(--text-primary)',
  fontSize: 13,
  padding: '12px 16px',
  boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
};

const formatTimestamp = (ts) => {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch (e) {
    return String(ts);
  }
};

const formatNumber = (val, decimals = 2) => {
  if (val === undefined || val === null || isNaN(val)) return '—';
  return Number(val).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const formatMape = (val) => {
  if (val === undefined || val === null || isNaN(val)) return '—';
  const num = Number(val);
  const pct = num < 50 ? num * 100 : num;
  return `${pct.toFixed(2)}%`;
};

const formatFeatureName = (name) => {
  if (!name) return '';
  const dictionary = {
    city_tier: 'City Tier',
    cpi_clothing: 'CPI Clothing',
    cpi_combined: 'CPI Combined',
    city: 'City',
    category: 'Product Category',
    temperature_c: 'Temperature (°C)',
    humidity: 'Humidity (%)',
    demand_mw: 'Demand (MW)',
    sales: 'Sales Units',
    rolling_mean_7: 'Rolling Mean (7d)',
    rolling_mean_30: 'Rolling Mean (30d)',
    lag_1: 'Lag 1',
    lag_7: 'Lag 7',
    day_of_week: 'Day of Week',
    is_weekend: 'Weekend Flag',
    holiday_flag: 'Holiday Flag',
  };
  if (dictionary[name]) return dictionary[name];

  return String(name)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

const DOMAIN_CONTEXTS = {
  retail: 'Forecasting retail sales demand using historical sales, pricing, economic indicators, calendar signals, and lag features.',
  electricity: 'Forecasting electricity grid demand using temporal patterns, historical load, and rolling aggregate features.',
};

/**
 * Clean markdown emphasis and backticks from heading text, preserving emojis and titles.
 */
function cleanHeadingText(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/\*\*\*/g, '')
    .replace(/\*\*/g, '')
    .replace(/(^|\s)\*([^*]+)\*(\s|$)/g, '$1$2$3')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/**
 * Render inline markdown (bold, italic, code) into styled React elements.
 * Transforms **text** to visually emphasized bold text and *text* to italic,
 * preventing literal markdown asterisks from appearing in the UI while
 * preserving mathematical notation (e.g. 2 * 3).
 */
function renderInlineMarkdown(text, keyPrefix = 'inline') {
  if (typeof text !== 'string' || !text) return text;

  // Match inline markdown tokens:
  // 1. ***bold italic***
  // 2. **bold**
  // 3. *italic* (non-whitespace bounded to prevent matching arithmetic multiplication like `2 * 3`)
  // 4. `inline code`
  const tokenRegex = /(\*\*\*(?!\s)[^*]+?(?<!\s)\*\*\*|\*\*(?!\s)[^*]+?(?<!\s)\*\*|\*(?!\s)[^*]+?(?<!\s)\*|`[^`]+`)/g;

  const elements = [];
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const rawChunk = text.slice(lastIndex, match.index);
      // Clean any accidental dangling unclosed ** markers in raw text chunk
      elements.push(rawChunk.replace(/\*\*/g, ''));
    }

    const token = match[0];
    const key = `${keyPrefix}-${match.index}`;

    if (token.startsWith('***') && token.endsWith('***')) {
      elements.push(
        <strong key={key} style={{ fontWeight: 700, fontStyle: 'italic', color: COLORS.text.primary }}>
          {token.slice(3, -3)}
        </strong>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      elements.push(
        <strong key={key} style={{ fontWeight: 700, color: COLORS.text.primary }}>
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      elements.push(
        <em key={key} style={{ fontStyle: 'italic' }}>
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      elements.push(
        <code
          key={key}
          style={{
            fontFamily: "var(--font-mono)",
            background: 'rgba(255, 255, 255, 0.08)',
            padding: '1px 5px',
            borderRadius: 4,
            fontSize: '0.9em',
          }}
        >
          {token.slice(1, -1)}
        </code>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    const trailingChunk = text.slice(lastIndex);
    elements.push(trailingChunk.replace(/\*\*/g, ''));
  }

  return elements.length > 0 ? elements : text.replace(/\*\*/g, '');
}

/**
 * Render a markdown-formatted LLM explanation (with ### headings, bullets, and inline emphasis)
 * as styled React elements. Prevents raw ### and ** characters from appearing literally in the UI.
 */
function renderMarkdownExplanation(text) {
  if (!text) return null;
  const lines = text.split('\n');
  const elements = [];
  let currentParagraphLines = [];

  const flushParagraph = (key) => {
    if (currentParagraphLines.length > 0) {
      const joined = currentParagraphLines.join(' ').trim();
      if (joined) {
        elements.push(
          <p key={`p-${key}`} style={{ margin: '0 0 6px 0', lineHeight: 1.65, color: COLORS.text.primary }}>
            {renderInlineMarkdown(joined, `p-${key}`)}
          </p>
        );
      }
      currentParagraphLines = [];
    }
  };

  lines.forEach((line, idx) => {
    const headingMatch = line.match(/^\s*#{1,4}\s+(.+)/);
    const standaloneHeadingMatch = !headingMatch && line.match(/^\s*(?:[^\w\s]+\s*)?\*\*(Situation|Why\s*(?:\/|or)?\s*Possible Causes|Recommended Actions\s*(?:\/|and|&)?\s*Remedies|Precautions|AI Forecast Summary)\*\*:?\s*$/i);
    const bulletMatch = line.match(/^\s*[-*•]\s+(.+)/);
    const numberedMatch = line.match(/^\s*(\d+\.)\s+(.+)/);

    if (headingMatch || standaloneHeadingMatch) {
      flushParagraph(idx);
      const headingRaw = headingMatch ? headingMatch[1] : standaloneHeadingMatch[0];
      const headingText = cleanHeadingText(headingRaw);
      elements.push(
        <div key={`h-${idx}`} style={{
          fontSize: 13,
          fontWeight: 800,
          color: COLORS.primary,
          marginTop: elements.length > 0 ? 14 : 0,
          marginBottom: 6,
          fontFamily: "var(--font-sans)",
          letterSpacing: '0.01em',
        }}>
          {headingText}
        </div>
      );
    } else if (bulletMatch) {
      flushParagraph(idx);
      elements.push(
        <div key={`b-${idx}`} style={{ display: 'flex', gap: 6, marginBottom: 4, color: COLORS.text.primary, fontSize: 14, lineHeight: 1.6 }}>
          <span style={{ color: COLORS.primary, flexShrink: 0 }}>•</span>
          <span>{renderInlineMarkdown(bulletMatch[1], `b-${idx}`)}</span>
        </div>
      );
    } else if (numberedMatch) {
      flushParagraph(idx);
      elements.push(
        <div key={`num-${idx}`} style={{ display: 'flex', gap: 6, marginBottom: 4, color: COLORS.text.primary, fontSize: 14, lineHeight: 1.6 }}>
          <span style={{ color: COLORS.primary, fontWeight: 700, flexShrink: 0, minWidth: 18 }}>{numberedMatch[1]}</span>
          <span>{renderInlineMarkdown(numberedMatch[2], `num-${idx}`)}</span>
        </div>
      );
    } else if (line.trim() === '') {
      flushParagraph(idx);
    } else {
      currentParagraphLines.push(line.trim());
    }
  });
  flushParagraph('end');
  return elements;
}


export default function ForecastDashboard({
  initialDomain = 'retail',
  initialModel = 'auto_select',
  navigationNonce = 0,
  onNavigateXai,
} = {}) {
  const { showToast } = useToast();
  const [domain, setDomain] = useState(initialDomain);
  const [model, setModel] = useState(initialModel || 'auto_select');

  // State Management
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastStage, setForecastStage] = useState('');
  const [forecastData, setForecastData] = useState(null);
  const [forecastError, setForecastError] = useState(null);


  const [compareLoading, setCompareLoading] = useState(false);
  const [compareData, setCompareData] = useState(null);
  const [compareError, setCompareError] = useState(null);

  const [autoSelectedModel, setAutoSelectedModel] = useState(null);
  const [autoSelectReason, setAutoSelectReason] = useState(null);

  const [explainLoading, setExplainLoading] = useState(false);
  const [explainData, setExplainData] = useState(null);
  const [explainError, setExplainError] = useState(null);

  const [futureModel, setFutureModel] = useState('random_forest');
  const [futureHorizon, setFutureHorizon] = useState(
    FUTURE_HORIZON_PRESETS[initialDomain]?.[0] || 7
  );
  const [futureLoading, setFutureLoading] = useState(false);
  const [futureData, setFutureData] = useState(null);
  const [futureError, setFutureError] = useState(null);

  const [customFeaturesDir, setCustomFeaturesDir] = useState(null);
  const [uploadedDatasetId, setUploadedDatasetId] = useState(null);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadDomain, setUploadDomain] = useState(initialDomain);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadStepBusy, setUploadStepBusy] = useState('');
  const [uploadError, setUploadError] = useState(null);
  const [uploadInfo, setUploadInfo] = useState(null);
  const [uploadValidation, setUploadValidation] = useState(null);
  const [uploadProcess, setUploadProcess] = useState(null);

  const sectionUploadRef = useRef(null);
  const sectionModelRef = useRef(null);
  const sectionForecastRef = useRef(null);
  const sectionExplainRef = useRef(null);
  const forecastChartWrapRef = useRef(null);
  const exportMenuRef = useRef(null);
  const didMountRef = useRef(false);

  // URL-synced Phase 4 Dashboard controls
  const initialQuery = useMemo(() => {
    if (typeof window === 'undefined') {
      return { range: 'all', hdomain: 'all', htype: 'all' };
    }
    const p = new URLSearchParams(window.location.search);
    const r = p.get('range');
    const hd = p.get('hdomain');
    const ht = p.get('htype');
    return {
      range: ['7d', '30d', '90d', 'all'].includes(r) ? r : 'all',
      hdomain: ['all', 'retail', 'electricity'].includes(hd) ? hd : 'all',
      htype: ['all', 'test_evaluation', 'future'].includes(ht) ? ht : 'all',
    };
  }, []);

  const [chartRange, setChartRange] = useState(initialQuery.range);
  const [brushWindow, setBrushWindow] = useState({ startIndex: undefined, endIndex: undefined });
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const [historyDomainFilter, setHistoryDomainFilter] = useState(initialQuery.hdomain);
  const [historyTypeFilter, setHistoryTypeFilter] = useState(initialQuery.htype);
  const [compareRunIds, setCompareRunIds] = useState([]);
  const [runCompareLoading, setRunCompareLoading] = useState(false);
  const [runCompareReports, setRunCompareReports] = useState(null);

  // Persistent Dataset Registry State
  const [datasetsList, setDatasetsList] = useState([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState(null);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [datasetsError, setDatasetsError] = useState(null);

  // Dataset Intelligence Profile State
  const [datasetProfile, setDatasetProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState(null);
  const [selectedTargetOverride, setSelectedTargetOverride] = useState(null);

  // Geographic Scope State
  const [geoMeta, setGeoMeta] = useState(null);
  const [geoFilters, setGeoFilters] = useState({ country: '', state: '', district: '', region: '', city: '', location: '' });
  const [selectedLocation, setSelectedLocation] = useState('');
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState(null);

  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRuns, setHistoryRuns] = useState([]);
  const [historyError, setHistoryError] = useState(null);
  const [exportStatus, setExportStatus] = useState(null);
  const domainRequestToken = useRef(0);

  const loadDatasets = async (targetDomain = domain, autoSelectId = null) => {
    setDatasetsLoading(true);
    setDatasetsError(null);
    try {
      const res = await fetchDatasets({ domain: targetDomain });
      const list = Array.isArray(res?.datasets) ? res.datasets : [];
      setDatasetsList(list);

      let nextSelectedId = autoSelectId;
      if (!nextSelectedId && selectedDatasetId && list.some((d) => d.dataset_id === selectedDatasetId)) {
        nextSelectedId = selectedDatasetId;
      }
      if (!nextSelectedId && list.length > 0) {
        nextSelectedId = list[0].dataset_id;
      }
      setSelectedDatasetId(nextSelectedId || null);
      if (nextSelectedId) {
        loadDatasetProfile(nextSelectedId, targetDomain);
        loadDatasetGeography(nextSelectedId, { country: '', state: '', district: '', region: '', city: '', location: '' });
      }
      return list;
    } catch (err) {
      console.error('Failed to load dataset registry:', err);
      setDatasetsError(err.message || 'Unable to load dataset registry.');
      setDatasetsList([]);
      return [];
    } finally {
      setDatasetsLoading(false);
    }
  };

  const loadDatasetProfile = async (dsId = selectedDatasetId, targetDomain = domain, targetOverride = null) => {
    if (!dsId) {
      setDatasetProfile(null);
      return;
    }
    setProfileLoading(true);
    setProfileError(null);
    try {
      const res = await profileDataset({
        datasetId: dsId,
        domain: targetDomain,
        target: targetOverride,
      });
      setDatasetProfile(res);
      if (res?.selected_target && !targetOverride) {
        setSelectedTargetOverride(res.selected_target);
      }
    } catch (err) {
      console.error('Dataset profile error:', err);
      setProfileError(err.message || 'Unable to profile dataset schema.');
      setDatasetProfile(null);
    } finally {
      setProfileLoading(false);
    }
  };

  const loadDatasetGeography = async (dsId = selectedDatasetId, filters = geoFilters, loc = selectedLocation) => {
    if (!dsId) {
      setGeoMeta(null);
      return;
    }
    setGeoLoading(true);
    setGeoError(null);
    try {
      const activeLoc = loc !== undefined ? loc : selectedLocation;
      const res = await fetchDatasetGeography({
        datasetId: dsId,
        geoFilters: filters,
        location: activeLoc || undefined,
      });
      setGeoMeta(res);
      return res;
    } catch (err) {
      console.error('Dataset geography error:', err);
      setGeoError(err.message || 'Unable to fetch geographic metadata.');
      setGeoMeta(null);
    } finally {
      setGeoLoading(false);
    }
  };


  const getActiveFeaturesDir = (override, activeDsId = selectedDatasetId) => {
    if (override !== undefined) return override;
    const dsObj = datasetsList.find((d) => d.dataset_id === activeDsId);
    if (dsObj && dsObj.features_dir) {
      return dsObj.features_dir;
    }
    return undefined;
  };

  const handleExport = (kind, format) => {
    setExportStatus(null);
    setExportMenuOpen(false);
    try {
      let filename;
      if (kind === 'test') {
        if (!forecastData) throw new Error('Run a forecast before exporting.');
        filename = format === 'csv'
          ? exportTestForecastCsv(forecastData)
          : exportTestForecastJson(forecastData);
      } else {
        if (!futureData) throw new Error('Run a future forecast before exporting.');
        filename = format === 'csv'
          ? exportFutureForecastCsv(futureData)
          : exportFutureForecastJson(futureData);
      }
      setExportStatus(`Downloaded ${filename}`);
      showToast({ type: 'success', message: `Downloaded ${filename}` });
    } catch (err) {
      console.error('Export error:', err);
      const msg = err.message || 'Export failed.';
      setExportStatus(msg);
      showToast({ type: 'error', title: 'Export Failed', message: msg });
    }
  };

  const handleExportChartPng = async () => {
    setExportMenuOpen(false);
    try {
      const mName = String(forecastData?.model || model || 'forecast').replace(/[^a-z0-9_-]+/gi, '_');
      const filename = `smartxsense_${domain}_${mName}_chart.png`;
      await exportChartContainerPng(forecastChartWrapRef.current, filename);
      setExportStatus(`Downloaded ${filename}`);
      showToast({ type: 'success', message: `Downloaded ${filename}` });
    } catch (err) {
      const msg = err.message || 'Chart PNG export failed.';
      setExportStatus(msg);
      showToast({ type: 'error', title: 'PNG Export Failed', message: msg });
    }
  };

  const handleCopySummary = async () => {
    setExportMenuOpen(false);
    try {
      const summaryText = formatForecastSummaryText({
        forecastData,
        futureData,
        compareData,
        domain,
      });
      let copied = false;
      if (navigator?.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(summaryText);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied) {
        const ta = document.createElement('textarea');
        ta.value = summaryText;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      }
      if (!copied) {
        throw new Error('Clipboard access is restricted by browser settings.');
      }
      setExportStatus('Forecast summary copied to clipboard');
      showToast({ type: 'success', message: 'Forecast summary copied to clipboard.' });
    } catch (err) {
      const msg = err.message || 'Unable to copy forecast summary.';
      setExportStatus(msg);
      showToast({ type: 'error', title: 'Copy Failed', message: msg });
    }
  };

  useEffect(() => {
    const closeExport = (e) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', closeExport);
    return () => document.removeEventListener('mousedown', closeExport);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (chartRange === 'all') params.delete('range');
    else params.set('range', chartRange);
    if (historyDomainFilter === 'all') params.delete('hdomain');
    else params.set('hdomain', historyDomainFilter);
    if (historyTypeFilter === 'all') params.delete('htype');
    else params.set('htype', historyTypeFilter);
    params.set('domain', domain);
    if (model && model !== 'auto_select') params.set('model', model);
    else params.delete('model');
    const q = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}`);
  }, [chartRange, historyDomainFilter, historyTypeFilter, domain, model]);

  const toggleRunSelection = (runId) => {
    setCompareRunIds((prev) => {
      if (prev.includes(runId)) return prev.filter((id) => id !== runId);
      if (prev.length >= 2) return [prev[1], runId];
      return [...prev, runId];
    });
  };

  const handleCompareTwoRuns = async () => {
    if (compareRunIds.length !== 2) {
      showToast({ type: 'warning', message: 'Select two history runs to compare.' });
      return;
    }
    setRunCompareLoading(true);
    try {
      const [repA, repB] = await Promise.all([
        fetchReport(compareRunIds[0]),
        fetchReport(compareRunIds[1]),
      ]);
      setRunCompareReports([repA, repB]);
      showToast({
        type: 'success',
        message: `Comparing ${String(repA.model || '').replace(/_/g, ' ')} vs ${String(repB.model || '').replace(/_/g, ' ')}.`,
      });
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Run Comparison Failed',
        message: err.message || 'Unable to load both selected forecast runs.',
      });
    } finally {
      setRunCompareLoading(false);
    }
  };

  const loadForecastHistory = async ({ announce = false } = {}) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetchForecastHistory({ limit: 20 });
      setHistoryRuns(Array.isArray(res?.runs) ? res.runs : []);
      if (announce) {
        showToast({ type: 'success', message: 'Forecast history refreshed.' });
      }
    } catch (err) {
      console.error('History load error:', err);
      const msg = err.message || 'Unable to load forecast history.';
      setHistoryError(msg);
      setHistoryRuns([]);
      if (announce) {
        showToast({ type: 'error', title: 'History Load Failed', message: msg });
      }
    } finally {
      setHistoryLoading(false);
    }
  };

  // Initial forecast on mount: loads datasets and runs initial model
  useEffect(() => {
    const init = async () => {
      const startModel = initialModel || 'auto_select';
      const list = await loadDatasets(initialDomain);
      const defaultDs = list[0];
      if (defaultDs?.dataset_id) {
        await handleDatasetChange(defaultDs.dataset_id, initialDomain, startModel);
      }
      loadForecastHistory();
      didMountRef.current = true;
    };
    init();
  }, []);

  // Sync state when navigating explicitly between Retail / Electricity / Models catalog
  useEffect(() => {
    if (!didMountRef.current) return;
    handleDomainSwitch(initialDomain, initialModel || 'auto_select');
  }, [initialDomain, initialModel, navigationNonce]);

  // Clear stale state when domain changes
  const handleDomainSwitch = async (newDomain, preferredModel = 'auto_select') => {
    if (!['retail', 'electricity'].includes(newDomain)) return;
    domainRequestToken.current += 1;
    setDomain(newDomain);
    setModel(preferredModel);
    setUploadDomain(newDomain);
    setGeoFilters({ country: '', state: '', district: '', region: '', city: '', location: '' });
    setSelectedLocation('');
    setForecastData(null);
    setCompareData(null);
    setExplainData(null);
    setAutoSelectedModel(null);
    setForecastError(null);
    setCompareError(null);
    setExplainError(null);
    setFutureData(null);
    setFutureError(null);
    setFutureModel('random_forest');
    setFutureHorizon(FUTURE_HORIZON_PRESETS[newDomain]?.[0] || 7);
    setCustomFeaturesDir(null);

    const list = await loadDatasets(newDomain);
    const defaultDs = list[0];
    if (defaultDs?.dataset_id) {
      await handleDatasetChange(defaultDs.dataset_id, newDomain, preferredModel);
    }
  };

  // Unified dynamic dataset change handler
  const handleDatasetChange = async (selectedId, newDomain = undefined, modelOverride = undefined) => {
    const targetDomain = newDomain || domain;
    const targetModel = modelOverride || 'auto_select';
    if (!selectedId) return;
    domainRequestToken.current += 1;
    const requestToken = domainRequestToken.current;

    // Step 1: Wipe all old state and graph immediately
    setSelectedDatasetId(selectedId);
    setModel(targetModel);
    setCustomFeaturesDir(null);
    setGeoMeta(null);
    setForecastData(null);
    setCompareData(null);
    setExplainData(null);
    setFutureData(null);
    setAutoSelectedModel(null);
    setAutoSelectReason(null);
    setForecastError(null);
    setCompareError(null);
    setExplainError(null);
    setFutureError(null);
    setGeoFilters({ country: '', state: '', district: '', region: '', city: '', location: '' });
    setSelectedLocation('');
    setForecastLoading(true);

    // Step 2: Load profile & geography for new dataset
    loadDatasetProfile(selectedId, targetDomain);

    try {
      const geoRes = await fetchDatasetGeography({
        datasetId: selectedId,
        geoFilters: {},
      });
      if (requestToken !== domainRequestToken.current) return;
      setGeoMeta(geoRes);

      let targetLoc = '';
      let targetFilters = { country: '', state: '', district: '', region: '', city: '', location: '' };

      if (geoRes?.has_geography && geoRes?.available_locations?.length > 0) {
        if (geoRes?.dataset_format === 'wide_multiseries') {
          // For wide-format multi-series datasets, default to valid national/group aggregate
          setSelectedLocation('');
          setGeoFilters(targetFilters);
          handleRunForecast(targetModel, targetDomain, undefined, false, targetFilters, '', geoRes, selectedId);
        } else {
          // Automatically select the FIRST available location from the newly selected row-based dataset
          targetLoc = geoRes.available_locations[0];
          targetFilters = { ...targetFilters, location: targetLoc };
          setSelectedLocation(targetLoc);
          setGeoFilters(targetFilters);
          const locGeo = await loadDatasetGeography(selectedId, targetFilters, targetLoc);
          handleRunForecast(targetModel, targetDomain, undefined, false, targetFilters, targetLoc, locGeo, selectedId);
        }
      } else {
        setSelectedLocation('');
        setGeoFilters(targetFilters);
        handleRunForecast(targetModel, targetDomain, undefined, false, targetFilters, '', geoRes, selectedId);
      }
    } catch (err) {
      console.error('Failed to resolve geography on dataset change:', err);
      if (requestToken !== domainRequestToken.current) return;
      setSelectedLocation('');
      handleRunForecast(targetModel, targetDomain, undefined, false, {}, '', null, selectedId);
    }
  };

  // Location switch runner: immediately clears old location forecast and runs new forecast
  const handleLocationChange = async (nextFilters, locLabel = '') => {
    setGeoFilters(nextFilters);
    setSelectedLocation(locLabel);
    setForecastData(null);
    setCompareData(null);
    setExplainData(null);
    setFutureData(null);
    setForecastError(null);
    setAutoSelectedModel(null);
    setAutoSelectReason(null);
    const freshGeo = await loadDatasetGeography(selectedDatasetId, nextFilters, locLabel);
    handleRunForecast(model, domain, undefined, false, nextFilters, locLabel, freshGeo, selectedDatasetId);
  };


  // Primary forecast runner
  const handleRunForecast = async (
    targetModel = model,
    targetDomain = domain,
    featuresDirOverride = undefined,
    forceRetrain = false,
    overrideGeoFilters = undefined,
    overrideLocation = undefined,
    overrideGeoMeta = undefined,
    overrideDatasetId = undefined,
  ) => {
    const requestToken = domainRequestToken.current;
    const activeDatasetId = overrideDatasetId !== undefined ? overrideDatasetId : selectedDatasetId;
    const activeGeo = overrideGeoFilters !== undefined ? overrideGeoFilters : geoFilters;
    const activeLoc = overrideLocation !== undefined ? overrideLocation : selectedLocation;
    const activeGeoMeta = overrideGeoMeta !== undefined ? overrideGeoMeta : geoMeta;

    setForecastLoading(true);
    setForecastError(null);
    setExplainData(null);
    setExplainError(null);
    setForecastData(null); // Clear previous graph immediately
    setAutoSelectedModel(null);
    setAutoSelectReason(null);

    let actualModel = targetModel;
    let recModel = null;
    const activeFeaturesDir = getActiveFeaturesDir(featuresDirOverride);

    try {
      // Auto Select workflow
      if (targetModel === 'auto_select') {
        setCompareLoading(true);
        try {
          const compResult = await compareModels({
            domain: targetDomain,
            datasetId: activeDatasetId,
            target: selectedTargetOverride,
            location: activeLoc || undefined,
            geoFilters: activeGeo,
            featuresDir: activeFeaturesDir,
          });
          if (requestToken !== domainRequestToken.current) return;
          setCompareData(compResult);
          actualModel = compResult.recommended_model;
          if (!actualModel) {
            throw new Error('No eligible models available for comparison on this dataset.');
          }
          recModel = actualModel;
          setAutoSelectedModel(recModel);
        } catch (err) {
          if (!isApplicabilityNaError(err.message)) {
            console.error('Auto-select comparison failed:', err);
          }
          if (requestToken !== domainRequestToken.current) return;
          if (isApplicabilityNaError(err.message)) {
            const details = parseApplicabilityDetails(err.message, err.data || activeGeoMeta);
            setAutoSelectedModel('n/a');
            setAutoSelectReason(details);
            setForecastError(null);
            showToast({
              type: 'warning',
              title: 'Limited Training History',
              message: details?.criterion || 'Not enough observations for auto-selected models at this scope.',
            });
            return;
          }
          setAutoSelectedModel(null);
          setAutoSelectReason(null);
          const errMsg = err.message || 'Auto Select comparison failed. Please verify backend service.';
          setForecastError(errMsg);
          showToast({ type: 'error', title: 'Auto Select Failed', message: errMsg });
          return;
        } finally {
          setCompareLoading(false);
        }
      } else {
        setAutoSelectedModel(null);
        setAutoSelectReason(null);
      }

      // Execute forecast call
      const res = await runForecast({
        domain: targetDomain,
        model: actualModel,
        datasetId: activeDatasetId,
        target: selectedTargetOverride,
        location: activeLoc || undefined,
        geoFilters: activeGeo,
        featuresDir: activeFeaturesDir,
        predictionLimit: 100,
        selectionMethod: targetModel === 'auto_select' ? 'validation_rmse' : undefined,
        forceRetrain,
      });

      if (requestToken !== domainRequestToken.current) return;
      setForecastData(res);
      loadForecastHistory();
      showToast({
        type: 'success',
        message: `${String(res.model || actualModel).replace(/_/g, ' ')} forecast completed (${res.prediction_count ?? res.predictions?.length ?? 0} points).`,
      });

      // Trigger SHAP explainability for all supported tree/hybrid models
      if (EXPLAINABLE_TREE_MODELS.includes(actualModel)) {
        if (targetDomain === 'electricity') {
          if (res?.feature_importances && Object.keys(res.feature_importances).length > 0) {
            setExplainData({
              model: actualModel,
              domain: targetDomain,
              method: 'native',
              feature_importance: res.feature_importances,
              dataset_context: res.dataset_context,
              natural_language_explanation: 'Model-native feature importances (Gini/gain importance) computed during training. Detailed SHAP TreeExplainer values can be computed on demand below.',
              is_native: true,
            });
          }
        } else {
          fetchExplainability(targetDomain, actualModel, activeFeaturesDir, activeGeo, activeLoc, activeDatasetId);
        }
      }
    } catch (err) {
      const isExpectedApplicability = isApplicabilityNaError(err.message);
      if (!isExpectedApplicability) {
        console.error('Forecast error:', err);
      }
      const formatted = isExpectedApplicability
        ? formatUserFacingError(err.message, err.data || activeGeoMeta, activeLoc)
        : (err.message || 'Forecast request failed. Please verify backend service.');
      setForecastError(formatted);
      showToast({ type: 'error', title: 'Forecast Failed', message: formatted });
    } finally {
      setForecastLoading(false);
    }
  };

  // Model comparison runner
  const handleCompareModels = async () => {
    const requestToken = domainRequestToken.current;
    setCompareLoading(true);
    setCompareError(null);
    try {
      const res = await compareModels({
        domain,
        datasetId: selectedDatasetId,
        target: selectedTargetOverride,
        location: selectedLocation || undefined,
        geoFilters,
        featuresDir: getActiveFeaturesDir(),
      });
      if (requestToken === domainRequestToken.current) {
        setCompareData(res);
        showToast({
          type: 'success',
          message: res?.recommended_model
            ? `Benchmark complete — recommended winner: ${res.recommended_model.replace(/_/g, ' ')}.`
            : 'Model benchmark completed.',
        });
      }
    } catch (err) {
      console.error('Comparison error:', err);
      const msg = isApplicabilityNaError(err.message)
        ? formatUserFacingError(err.message, err.data || geoMeta, selectedLocation)
        : (err.message || 'Model comparison request failed. Please verify backend service.');
      setCompareError(msg);
      showToast({ type: 'error', title: 'Benchmark Failed', message: msg });
    } finally {
      setCompareLoading(false);
    }
  };

  // Explainability runner
  const fetchExplainability = async (
    expDomain,
    expModel,
    featuresDirOverride = undefined,
    expGeo = geoFilters,
    expLoc = selectedLocation,
    expDatasetId = undefined,
    announce = false,
  ) => {
    if (!EXPLAINABLE_TREE_MODELS.includes(expModel)) {
      const msg = `TreeSHAP explainability applies only to tree/hybrid models (${EXPLAINABLE_TREE_MODELS.join(', ')}).`;
      setExplainError(msg);
      if (announce) showToast({ type: 'warning', message: msg });
      return;
    }
    const requestToken = domainRequestToken.current;
    setExplainLoading(true);
    setExplainError(null);
    try {
      const res = await explainForecast({
        domain: expDomain,
        model: expModel,
        datasetId: expDatasetId || selectedDatasetId,
        target: selectedTargetOverride,
        location: expLoc || undefined,
        geoFilters: expGeo,
        featuresDir: getActiveFeaturesDir(featuresDirOverride),
        explanationType: 'global',
        method: 'shap',
      });
      if (requestToken === domainRequestToken.current) {
        setExplainData(res);
        if (announce) showToast({ type: 'success', message: `SHAP attributions updated for ${expModel.replace(/_/g, ' ')}.` });
      }
    } catch (err) {
      console.error('Explainability error:', err);
      const msg = err.message || 'Explainability request failed for this model.';
      setExplainError(msg);
      if (announce) showToast({ type: 'error', title: 'Explainability Failed', message: msg });
    } finally {
      setExplainLoading(false);
    }
  };

  const futureSupportedModels = FUTURE_SUPPORTED_MODELS[domain] || [];
  const isFutureModelSupported = futureSupportedModels.includes(futureModel);

  const handleRunFutureForecast = async () => {
    const requestToken = domainRequestToken.current;
    if (!isFutureModelSupported) {
      const msg = `Future forecasting is not currently supported for model ${futureModel}.`;
      setFutureError(msg);
      showToast({ type: 'warning', message: msg });
      return;
    }
    setFutureLoading(true);
    setFutureError(null);
    try {
      const res = await runFutureForecast({
        domain,
        model: futureModel,
        datasetId: selectedDatasetId,
        target: selectedTargetOverride,
        location: selectedLocation || undefined,
        geoFilters,
        horizon: Number(futureHorizon),
        featuresDir: getActiveFeaturesDir(),
      });
      if (requestToken !== domainRequestToken.current) return;
      setFutureData(res);
      loadForecastHistory();
      showToast({
        type: 'success',
        message: `Generated ${res.horizon}-step future forecast using ${futureModel.replace(/_/g, ' ')}.`,
      });
    } catch (err) {
      console.error('Future forecast error:', err);
      const msg = err.message || 'Future forecast request failed. Please verify backend service.';
      setFutureError(msg);
      showToast({ type: 'error', title: 'Future Forecast Failed', message: msg });
    } finally {
      setFutureLoading(false);
    }
  };


  const handleUseDemoDataset = () => {
    setCustomFeaturesDir(null);
    setUploadedDatasetId(null);
    setUploadInfo(null);
    setUploadValidation(null);
    setUploadProcess(null);
    setUploadError(null);
    setUploadFile(null);
    const demoId = domain === 'retail' ? 'demo_retail' : 'demo_electricity';
    setSelectedDatasetId(demoId);
    showToast({ type: 'info', message: `Switched back to built-in ${domain} demo dataset.` });
    handleRunForecast(model, domain, demoId);
  };

  const handleUploadStep = async () => {
    if (!uploadFile) {
      const msg = 'Please select a CSV or Excel file to upload.';
      setUploadError(msg);
      showToast({ type: 'warning', message: msg });
      return null;
    }
    setUploadLoading(true);
    setUploadStepBusy('upload');
    setUploadError(null);
    setUploadInfo(null);
    setUploadValidation(null);
    setUploadProcess(null);
    try {
      const uploaded = await uploadDataset({
        file: uploadFile,
        domain: uploadDomain,
      });
      const detail = await getDatasetDetail({
        datasetId: uploaded.dataset_id,
        previewRows: 5,
      });
      setUploadedDatasetId(uploaded.dataset_id);
      setUploadInfo({ ...uploaded, columns: detail.columns, preview: detail.preview });
      showToast({ type: 'success', message: `Uploaded ${uploaded.filename} (${uploaded.row_count} rows).` });
      return uploaded.dataset_id;
    } catch (err) {
      console.error('Upload step error:', err);
      const msg = err.message || 'Dataset upload failed.';
      setUploadError(msg);
      showToast({ type: 'error', title: 'Upload Failed', message: msg });
      return null;
    } finally {
      setUploadLoading(false);
      setUploadStepBusy('');
    }
  };

  const handleValidateStep = async (datasetIdOverride = null) => {
    const targetId = datasetIdOverride || uploadedDatasetId || selectedDatasetId;
    if (!targetId) {
      const msg = 'Upload or choose a dataset before validating.';
      setUploadError(msg);
      showToast({ type: 'warning', message: msg });
      return null;
    }
    setUploadLoading(true);
    setUploadStepBusy('validate');
    setUploadError(null);
    try {
      const validation = await validateDataset({
        datasetId: targetId,
        domain: uploadDomain,
      });
      setUploadValidation(validation);
      showToast({
        type: validation.is_valid ? 'success' : 'warning',
        message: validation.is_valid ? 'Dataset validation passed.' : 'Dataset validation found issues.',
      });
      return validation;
    } catch (err) {
      console.error('Validate step error:', err);
      const msg = err.message || 'Dataset validation failed.';
      setUploadError(msg);
      showToast({ type: 'error', title: 'Validation Failed', message: msg });
      return null;
    } finally {
      setUploadLoading(false);
      setUploadStepBusy('');
    }
  };

  const handlePreprocessStep = async (datasetIdOverride = null) => {
    const targetId = datasetIdOverride || uploadedDatasetId || selectedDatasetId;
    if (!targetId) {
      const msg = 'Upload or choose a dataset before preprocessing.';
      setUploadError(msg);
      showToast({ type: 'warning', message: msg });
      return null;
    }
    setUploadLoading(true);
    setUploadStepBusy('preprocess');
    setUploadError(null);
    try {
      const processed = await preprocessDataset({
        datasetId: targetId,
      });
      setUploadProcess(processed);
      if (!processed.features_ready || !processed.features_dir) {
        throw new Error(
          processed.features_error
            || 'Upload cleaned successfully, but forecasting feature splits could not be generated. Use a longer time series.',
        );
      }
      setCustomFeaturesDir(processed.features_dir);
      setDomain(uploadDomain);
      setFutureHorizon(FUTURE_HORIZON_PRESETS[uploadDomain]?.[0] || 7);
      await loadDatasets(uploadDomain, targetId);
      await handleDatasetChange(targetId, uploadDomain, model || 'auto_select');
      showToast({ type: 'success', message: 'Preprocess completed — dataset activated for forecasting.' });
      return processed;
    } catch (err) {
      console.error('Preprocess step error:', err);
      const msg = err.message || 'Dataset preprocessing failed.';
      setUploadError(msg);
      showToast({ type: 'error', title: 'Preprocess Failed', message: msg });
      return null;
    } finally {
      setUploadLoading(false);
      setUploadStepBusy('');
    }
  };

  const handleUploadAndPrepare = async () => {
    if (!uploadFile) {
      const msg = 'Please select a CSV or Excel file to upload.';
      setUploadError(msg);
      showToast({ type: 'warning', message: msg });
      return;
    }
    const dsId = await handleUploadStep();
    if (!dsId) return;
    const val = await handleValidateStep(dsId);
    if (!val) return;
    await handlePreprocessStep(dsId);
  };

  // Prepare chart series from predictions[]
  const chartData = forecastData?.predictions?.map((item) => {
    const act = item.actual !== undefined && item.actual !== null ? Number(item.actual) : null;
    const pred = item.predicted !== undefined && item.predicted !== null ? Number(item.predicted) : null;
    const lower = item.lower_bound != null ? Number(item.lower_bound) : (item.lower != null ? Number(item.lower) : null);
    const upper = item.upper_bound != null ? Number(item.upper_bound) : (item.upper != null ? Number(item.upper) : null);
    const absErr = act !== null && pred !== null ? Math.abs(act - pred) : null;
    return {
      rawTimestamp: item.timestamp,
      timestamp: formatTimestamp(item.timestamp),
      actual: act,
      predicted: pred,
      futurePredicted: null,
      intervalBand: lower !== null && upper !== null ? [lower, upper] : null,
      lowerBound: lower,
      upperBound: upper,
      absError: absErr,
    };
  }) || [];

  const futureChartData = futureData?.predictions?.map((item) => {
    const lower = item.lower_bound != null ? Number(item.lower_bound) : (item.lower != null ? Number(item.lower) : null);
    const upper = item.upper_bound != null ? Number(item.upper_bound) : (item.upper != null ? Number(item.upper) : null);
    return {
      rawTimestamp: item.timestamp,
      timestamp: formatTimestamp(item.timestamp),
      predicted: item.predicted !== undefined && item.predicted !== null ? Number(item.predicted) : null,
      lowerBound: lower,
      upperBound: upper,
    };
  }) || [];

  const unifiedSeries = useMemo(() => {
    const base = [...chartData];
    if (futureData && futureData.domain === domain && futureChartData.length > 0) {
      futureChartData.forEach((fp) => {
        base.push({
          rawTimestamp: fp.rawTimestamp,
          timestamp: fp.timestamp,
          actual: null,
          predicted: null,
          futurePredicted: fp.predicted,
          intervalBand: fp.lowerBound !== null && fp.upperBound !== null ? [fp.lowerBound, fp.upperBound] : null,
          lowerBound: fp.lowerBound,
          upperBound: fp.upperBound,
          absError: null,
        });
      });
    }
    return base;
  }, [chartData, futureData, domain, futureChartData]);

  const rangedSeries = useMemo(() => {
    if (chartRange === 'all' || unifiedSeries.length === 0) return unifiedSeries;
    const days = chartRange === '7d' ? 7 : chartRange === '30d' ? 30 : 90;
    const lastTs = new Date(unifiedSeries[unifiedSeries.length - 1]?.rawTimestamp).getTime();
    if (!Number.isFinite(lastTs)) {
      return unifiedSeries.slice(-days);
    }
    const cutoff = lastTs - days * 86_400_000;
    const filtered = unifiedSeries.filter((pt) => {
      const t = new Date(pt.rawTimestamp).getTime();
      return !Number.isFinite(t) || t >= cutoff;
    });
    return filtered.length > 0 ? filtered : unifiedSeries;
  }, [unifiedSeries, chartRange]);

  useEffect(() => {
    setBrushWindow({ startIndex: undefined, endIndex: undefined });
  }, [chartRange, forecastData, futureData, domain]);

  const lastActualPoint = useMemo(() => {
    for (let i = rangedSeries.length - 1; i >= 0; i -= 1) {
      if (rangedSeries[i].actual !== null && rangedSeries[i].actual !== undefined) {
        return rangedSeries[i];
      }
    }
    return null;
  }, [rangedSeries]);

  const hasChartIntervals = useMemo(
    () => rangedSeries.some((pt) => pt.lowerBound !== null && pt.upperBound !== null),
    [rangedSeries],
  );

  const filteredHistoryRuns = useMemo(() => (
    historyRuns.filter((run) => {
      if (historyDomainFilter !== 'all' && String(run.domain || '').toLowerCase() !== historyDomainFilter) {
        return false;
      }
      if (historyTypeFilter !== 'all' && run.forecast_type !== historyTypeFilter) {
        return false;
      }
      return true;
    })
  ), [historyRuns, historyDomainFilter, historyTypeFilter]);

  const activeModelKey = (forecastData?.model && forecastData.model !== 'auto_select'
    ? forecastData.model
    : (autoSelectedModel && autoSelectedModel !== 'n/a' ? autoSelectedModel : model));

  const activeModelDisplay = autoSelectedModel
    ? (autoSelectedModel === 'n/a' ? 'Auto Select (N/A — No Applicable Model)' : `${autoSelectedModel.replace(/_/g, ' ')} (Auto Selected)`)
    : (forecastData?.model || model).replace(/_/g, ' ');

  const isExplainableModel = EXPLAINABLE_TREE_MODELS.includes(forecastData?.model || activeModelKey);

  const workflowSteps = [
    {
      id: 'upload',
      num: '1',
      label: 'Upload',
      done: Boolean(uploadInfo || selectedDatasetId),
      detail: uploadInfo?.filename || (selectedDatasetId ? 'Demo / Active' : 'Select file'),
      action: () => sectionUploadRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }),
    },
    {
      id: 'validate',
      num: '2',
      label: 'Validate',
      done: Boolean(uploadValidation?.is_valid || datasetProfile),
      detail: uploadValidation ? (uploadValidation.is_valid ? 'Passed' : 'Warnings') : (datasetProfile ? 'Profiled' : 'Pending'),
      action: () => sectionUploadRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }),
    },
    {
      id: 'model',
      num: '3',
      label: 'Choose model',
      done: Boolean(model),
      detail: activeModelDisplay,
      action: () => sectionModelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }),
    },
    {
      id: 'forecast',
      num: '4',
      label: 'Forecast',
      done: Boolean(forecastData),
      detail: forecastData ? `${forecastData.prediction_count ?? chartData.length} pts` : 'Not run',
      action: () => sectionForecastRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
    },
    {
      id: 'explain',
      num: '5',
      label: 'Explain',
      done: Boolean(explainData),
      detail: isExplainableModel ? (explainData ? 'SHAP ready' : 'Pending') : 'Not TreeSHAP',
      action: () => sectionExplainRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22, minWidth: 0, maxWidth: '100%' }}>
      {/* ─── Workflow Stepper ─── */}
      <div className="sx-stepper" role="navigation" aria-label="Forecasting workflow steps">
        {workflowSteps.map((step) => {
          const isCurrent =
            (step.id === 'forecast' && forecastLoading)
            || (step.id === 'explain' && explainLoading)
            || (step.id === 'upload' && uploadStepBusy === 'upload')
            || (step.id === 'validate' && uploadStepBusy === 'validate');
          return (
            <button
              key={step.id}
              type="button"
              onClick={step.action}
              className={`sx-step-btn ${isCurrent ? 'is-current' : step.done ? 'is-done' : ''}`}
            >
              <span
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 12,
                  fontWeight: 800,
                  flexShrink: 0,
                  background: step.done ? alpha(COLORS.success, '24') : alpha(COLORS.primary, '1A'),
                  color: step.done ? COLORS.success : COLORS.primary,
                  border: `1px solid ${step.done ? alpha(COLORS.success, '55') : alpha(COLORS.primary, '44')}`,
                }}
              >
                {step.done ? '✓' : step.num}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: COLORS.text.primary }}>{step.label}</div>
                <div style={{ fontSize: 11, color: COLORS.text.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textTransform: 'capitalize' }}>
                  {step.detail}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* ─── 1. Control Header & Domain Context ─── */}
      <div
        ref={sectionModelRef}
        className="sx-card"
        style={{
          padding: 22,
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 800, margin: 0, color: COLORS.text.primary, fontFamily: "var(--font-sans)", letterSpacing: '-0.02em' }}>
              SmartXSense Forecast Intelligence
            </h1>
            <p style={{ fontSize: 13, color: COLORS.text.secondary, margin: '4px 0 0', maxWidth: 800, lineHeight: 1.5 }}>
              {DOMAIN_CONTEXTS[domain]}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="sx-btn sx-btn-primary"
              onClick={() => handleRunForecast(model, domain)}
              disabled={forecastLoading || compareLoading}
            >
              {forecastLoading ? <RunningLabel label="Running..." /> : '⚡ Run Forecast'}
            </button>
            <button
              type="button"
              className="sx-btn"
              onClick={() => handleRunForecast(model, domain, undefined, true)}
              disabled={forecastLoading || compareLoading}
              title="Force fresh model retraining and update artifact"
            >
              {forecastLoading ? <RunningLabel label="Running..." /> : '↻ Retrain'}
            </button>
            <button
              type="button"
              className="sx-btn"
              onClick={handleCompareModels}
              disabled={compareLoading}
            >
              {compareLoading ? <RunningLabel label="Running..." /> : '▥ Compare Models'}
            </button>
          </div>
        </div>

        {/* Domain Segmented Toggle + Dataset + Status */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, alignItems: 'start' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Target Domain
            </div>
            <div className="sx-segmented" role="group" aria-label="Target domain toggle">
              {[
                { id: 'retail', label: 'Retail Demand' },
                { id: 'electricity', label: 'Electricity Load' },
              ].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`sx-seg-btn ${domain === d.id ? 'is-active' : ''}`}
                  aria-pressed={domain === d.id}
                  onClick={() => handleDomainSwitch(d.id, model)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {/* Dataset Selector */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Active Dataset {datasetsLoading && '(Loading...)'}
            </label>
            <select
              aria-label="Active dataset"
              value={selectedDatasetId || ''}
              onChange={(e) => handleDatasetChange(e.target.value)}
              disabled={datasetsLoading || datasetsList.length === 0}
              style={{
                width: '100%',
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.border}`,
                borderRadius: 10,
                padding: '10px 14px',
                color: COLORS.text.primary,
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              {datasetsList.length === 0 ? (
                <option value="">No datasets available</option>
              ) : (
                datasetsList.map((d) => {
                  let suffix = d.is_demo ? '(Demo)' : '';
                  if (!d.is_demo && d.dataset_id) {
                    const hashPrefix = d.content_hash
                      ? `#${d.content_hash.slice(0, 6)}`
                      : d.dataset_id.slice(0, 8);
                    suffix = `(Uploaded ${hashPrefix})`;
                  }
                  return (
                    <option key={d.dataset_id} value={d.dataset_id}>
                      {d.filename || d.dataset_id} {suffix}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {/* Active Status Display */}
          <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: '10px 14px', border: `1px solid ${COLORS.bg.border}`, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Dataset &amp; Artifact Status</div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: COLORS.text.primary, marginTop: 4, fontFamily: "var(--font-mono)" }}>
              {(() => {
                const activeDs = datasetsList.find((d) => d.dataset_id === selectedDatasetId);
                if (activeDs) {
                  return `${activeDs.filename} ${activeDs.is_demo ? '(Demo)' : '(Uploaded)'}`;
                }
                return customFeaturesDir ? 'Uploaded Dataset' : `Demo Dataset: ${domain.toUpperCase()}`;
              })()}
            </div>
            <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 3, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>
                Active Model:{' '}
                <span style={{ color: modelColor(activeModelKey), fontWeight: 700, textTransform: 'capitalize' }}>
                  {activeModelDisplay}
                </span>
              </span>
              {forecastData?.execution && (
                <span style={{ fontSize: 11, color: forecastData.execution.artifact_reused ? COLORS.success : COLORS.warning, fontWeight: 700 }}>
                  {forecastData.execution.artifact_reused ? 'Artifact Reused' : 'Model Trained'} ({forecastData.execution.execution_time_ms} ms)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Pill Model Selector */}
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Forecasting Model
          </div>
          <div className="sx-pill-group" role="group" aria-label="Forecasting model selector">
            {MODEL_PILL_OPTIONS.map((opt) => {
              const color = opt.key === 'auto_select' ? COLORS.primary : modelColor(opt.key);
              const selected = model === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  data-model-pill={opt.key}
                  className={`sx-pill ${selected ? 'is-active' : ''}`}
                  aria-pressed={selected}
                  title={opt.title}
                  onClick={() => {
                    setModel(opt.key);
                    handleRunForecast(opt.key, domain);
                  }}
                  style={{
                    borderColor: selected ? color : undefined,
                    background: selected ? alpha(color, '1C') : undefined,
                  }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dataset Intelligence Profile Card */}
        {selectedDatasetId && (
          <div
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              borderRadius: 12,
              padding: 16,
              marginTop: 4,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 18 }}>🧠</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>Dataset Intelligence</span>
                <span style={{ fontSize: 12, color: COLORS.text.muted }}>Automated schema inspection & suitability score</span>
              </div>
              {datasetProfile && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: COLORS.text.secondary }}>Domain Fit:</span>
                  <span
                    style={{
                      background:
                        datasetProfile.confidence_label === 'High'
                          ? alpha(COLORS.success, '22')
                          : datasetProfile.confidence_label === 'Medium'
                          ? alpha(COLORS.warning, '22')
                          : alpha(COLORS.accent, '22'),
                      color:
                        datasetProfile.confidence_label === 'High'
                          ? COLORS.success
                          : datasetProfile.confidence_label === 'Medium'
                          ? COLORS.warning
                          : COLORS.accent,
                      border: `1px solid ${alpha(datasetProfile.confidence_label === 'High'
                          ? COLORS.success
                          : datasetProfile.confidence_label === 'Medium'
                          ? COLORS.warning
                          : COLORS.accent, '44')}`,
                      borderRadius: 6,
                      padding: '2px 8px',
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                    }}
                  >
                    {domain} — {datasetProfile.confidence_label} ({Math.round(datasetProfile.confidence * 100)}%)
                  </span>
                </div>
              )}
            </div>

            {profileLoading ? (
              <div style={{ fontSize: 13, color: COLORS.text.muted, padding: '8px 0' }}>
                Analyzing dataset schema and profiling features...
              </div>
            ) : profileError ? (
              <div style={{ fontSize: 13, color: COLORS.accent, padding: '6px 0' }}>{profileError}</div>
            ) : datasetProfile ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {/* Compact Data Quality & Readiness Summary Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Rows & Columns</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                      {formatNumber(datasetProfile.row_count, 0)} rows × {datasetProfile.column_count} cols
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Date Column</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary, marginTop: 2 }}>
                      📅 {datasetProfile.time_column || 'None Detected'}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Target Column</div>
                    {datasetProfile.target_candidates && datasetProfile.target_candidates.length > 1 ? (
                      <select
                        value={selectedTargetOverride || datasetProfile.selected_target || ''}
                        onChange={(e) => {
                          const target = e.target.value;
                          setSelectedTargetOverride(target);
                          loadDatasetProfile(selectedDatasetId, domain, target);
                        }}
                        style={{
                          width: '100%',
                          background: COLORS.bg.dark,
                          border: `1px solid ${COLORS.primary}`,
                          color: COLORS.success,
                          fontWeight: 700,
                          fontSize: 12,
                          borderRadius: 6,
                          padding: '2px 4px',
                          marginTop: 2,
                          outline: 'none',
                        }}
                      >
                        {datasetProfile.target_candidates.map((t) => (
                          <option key={t} value={t}>
                            🎯 {t}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.success, marginTop: 2 }}>
                        🎯 {datasetProfile.selected_target || 'None Detected'}
                      </div>
                    )}
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Unique Timestamps</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                      ⏱️ {formatNumber(datasetProfile.unique_timestamps || datasetProfile.suitability?.unique_timestamps || 0, 0)}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Duplicates Removed</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                      🧹 {formatNumber(datasetProfile.duplicate_rows_removed || datasetProfile.duplicate_rows || 0, 0)}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Timestamps Handled</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                      🔄 {formatNumber(datasetProfile.duplicate_timestamps_count || 0, 0)}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Missing Imputed</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                      ✨ {formatNumber(datasetProfile.missing_values_handled || 0, 0)}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Excluded Features</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.warning, marginTop: 2 }}>
                      🛡️ {datasetProfile.excluded_features_count ?? datasetProfile.ignored_columns?.length ?? 0}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Forecast Features</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary, marginTop: 2 }}>
                      📊 {datasetProfile.final_forecasting_features_count ?? 0}
                    </div>
                  </div>

                  <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Suitability Status</div>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color:
                          (datasetProfile.suitability?.classification || (datasetProfile.suitable ? 'SUITABLE' : 'UNSUITABLE')) === 'SUITABLE'
                            ? COLORS.success
                            : (datasetProfile.suitability?.classification === 'SUITABLE_WITH_WARNINGS' ? COLORS.warning : COLORS.accent),
                        marginTop: 2,
                      }}
                    >
                      {datasetProfile.suitability?.status_label || (datasetProfile.suitable ? '✓ Fully Suitable' : '⚠️ Unsuitable')}
                    </div>
                  </div>
                </div>

                {/* Explanation & Warnings/Reasons */}
                <div style={{ background: COLORS.bg.card, borderRadius: 8, padding: 12, border: `1px solid ${COLORS.bg.border}`, fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                  <div style={{ fontWeight: 600, color: COLORS.text.primary, marginBottom: 4 }}>
                    {datasetProfile.explanation}
                  </div>
                  {datasetProfile.suitability?.warnings?.length > 0 && (
                    <div style={{ color: COLORS.warning, marginTop: 4 }}>
                      ⚠️ <strong>Warnings:</strong> {datasetProfile.suitability.warnings.join(' | ')}
                    </div>
                  )}
                  {datasetProfile.suitability?.reasons?.length > 0 && (
                    <div style={{ color: COLORS.accent, marginTop: 4 }}>
                      ⛔ <strong>Unsuitability Reasons:</strong> {datasetProfile.suitability.reasons.join(' | ')}
                    </div>
                  )}
                </div>
              </div>
            ) : null}


          </div>
        )}

        {/* Geographic Scope Card */}
        {selectedDatasetId && geoMeta && (
          <div
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              borderRadius: 12,
              padding: 16,
              marginTop: 4,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 18 }}>🌍</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>Geographic Scope</span>
                <span style={{ fontSize: 12, color: COLORS.text.muted }}>Cascading location filters</span>
              </div>
              {geoMeta.has_geography ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {geoMeta.unit && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.secondary, background: alpha(COLORS.secondary, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.secondary, '44')}` }}>
                      ⚡ {geoMeta.unit_label || (geoMeta.unit === 'Unspecified in source' ? 'Electricity Demand (unit unspecified)' : `Unit: ${geoMeta.unit}`)}
                    </span>
                  )}
                  {geoMeta.allow_aggregate === false && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.warning, background: alpha(COLORS.warning, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.warning, '44')}` }} title={geoMeta.aggregation_disabled_reason}>
                      ⚠️ Aggregation Disabled: {geoMeta.aggregation_disabled_reason || 'Incompatible series'}
                    </span>
                  )}
                  {geoMeta.coverage_meta?.coverage_pct !== undefined && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.accent, background: alpha(COLORS.accent, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.accent, '44')}` }}>
                      📈 {geoMeta.coverage_meta.coverage_pct}% Coverage ({geoMeta.coverage_meta.included_count} series)
                    </span>
                  )}
                  {selectedLocation && (
                    <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.success, background: alpha(COLORS.success, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                      📍 Active: {selectedLocation}
                    </span>
                  )}
                  <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, background: alpha(COLORS.primary, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.primary, '44')}` }}>
                    📊 {formatNumber(geoMeta.filtered_rows, 0)} records {selectedLocation ? `(${geoMeta.training_rows ?? (geoMeta.filtered_rows ? Math.floor(geoMeta.filtered_rows * 0.70) : 0)} training obs.)` : ''} / {formatNumber(geoMeta.total_rows, 0)} total
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
                  ℹ️ Geographic filtering is not applicable for this dataset.
                </div>
              )}
            </div>

            {geoMeta.has_geography ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
                {/* Direct / Quick Location Selector */}
                {geoMeta.available_locations?.length > 0 && (
                  <div style={{ background: COLORS.bg.card, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                      <label style={{ fontSize: 11, fontWeight: 800, color: COLORS.primary, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        🎯 SELECT SPECIFIC LOCATION / PLACE
                      </label>
                      {selectedLocation && (
                        <button
                          type="button"
                          onClick={() => handleLocationChange({ country: '', state: '', district: '', region: '', city: '', location: '' }, '')}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: COLORS.accent,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          {geoMeta.dataset_format === 'wide_multiseries' ? (geoMeta.allow_aggregate === false ? 'Clear Selection' : 'Reset to Aggregate') : 'Reset to All Geographies'}
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Specific geographic location"
                      value={selectedLocation || ''}
                      onChange={(e) => {
                        const loc = e.target.value;
                        if (!loc) {
                          handleLocationChange({ country: '', state: '', district: '', region: '', city: '', location: '' }, '');
                        } else {
                          handleLocationChange({ ...geoFilters, location: loc }, loc);
                        }
                      }}
                      style={{
                        width: '100%',
                        background: COLORS.bg.dark,
                        border: `1px solid ${selectedLocation ? COLORS.primary : COLORS.bg.border}`,
                        borderRadius: 8,
                        padding: '8px 12px',
                        color: COLORS.text.primary,
                        fontSize: 13,
                        fontWeight: 700,
                      }}
                    >
                      <option value="" disabled={geoMeta.allow_aggregate === false}>
                        {geoMeta.dataset_format === 'wide_multiseries'
                          ? (geoMeta.allow_aggregate === false
                              ? `⚠️ Aggregate Disabled (${geoMeta.aggregation_disabled_reason || 'Incompatible series'})`
                              : (geoMeta.aggregate_label ? `-- ${geoMeta.aggregate_label} --` : '-- All (Aggregate) --'))
                          : '-- All Geographies (Global Dataset) --'}
                      </option>
                      {geoMeta.available_locations.map((loc) => (
                        <option key={loc} value={loc}>📍 {loc}</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Dynamic Hierarchy Filters derived from dataset schema */}
                {geoMeta.hierarchy_levels && geoMeta.hierarchy_levels.length > 0 ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                    {geoMeta.hierarchy_levels.map((lvl) => (
                      <div key={lvl.level_key}>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4, textTransform: 'uppercase' }}>
                          {lvl.label}
                        </label>
                        <select
                          aria-label={`Geographic filter ${lvl.label}`}
                          value={geoFilters[lvl.level_key] || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = { ...geoFilters, [lvl.level_key]: val };
                            handleLocationChange(next, val || '');
                          }}
                          style={{
                            width: '100%',
                            background: COLORS.bg.card,
                            border: `1px solid ${COLORS.bg.border}`,
                            borderRadius: 8,
                            padding: '6px 10px',
                            color: COLORS.text.primary,
                            fontSize: 12,
                          }}
                        >
                          <option value="">All {lvl.label}s</option>
                          {lvl.values?.map((v) => (
                            <option key={v} value={v}>{v}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                    {geoMeta.levels?.countries?.length > 0 && (
                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>COUNTRY</label>
                        <select
                          value={geoFilters.country || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = { country: val, state: '', district: '', region: '', city: '', location: '' };
                            handleLocationChange(next, val);
                          }}
                          style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                        >
                          <option value="">All Countries</option>
                          {geoMeta.levels.countries.map((c) => (<option key={c} value={c}>{c}</option>))}
                        </select>
                      </div>
                    )}
                    {geoMeta.levels?.states?.length > 0 && (
                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>STATE</label>
                        <select
                          aria-label="State filter"
                          value={geoFilters.state || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = { ...geoFilters, state: val, district: '', region: '', city: '', location: '' };
                            handleLocationChange(next, val || geoFilters.country || '');
                          }}
                          style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                        >
                          <option value="">All States</option>
                          {geoMeta.levels.states.map((s) => (<option key={s} value={s}>{s}</option>))}
                        </select>
                      </div>
                    )}
                    {geoMeta.levels?.districts?.length > 0 && (
                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>DISTRICT</label>
                        <select
                          value={geoFilters.district || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = { ...geoFilters, district: val, city: '', location: '' };
                            handleLocationChange(next, val || geoFilters.state || '');
                          }}
                          style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                        >
                          <option value="">All Districts</option>
                          {geoMeta.levels.districts.map((d) => (<option key={d} value={d}>{d}</option>))}
                        </select>
                      </div>
                    )}
                    {geoMeta.levels?.regions?.length > 0 && (
                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>REGION</label>
                        <select
                          value={geoFilters.region || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = { ...geoFilters, region: val, city: '', location: '' };
                            handleLocationChange(next, val || geoFilters.state || '');
                          }}
                          style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                        >
                          <option value="">All Regions</option>
                          {geoMeta.levels.regions.map((r) => (<option key={r} value={r}>{r}</option>))}
                        </select>
                      </div>
                    )}
                    {geoMeta.levels?.cities?.length > 0 && (
                      <div>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>CITY / AREA</label>
                        <select
                          aria-label="City filter"
                          value={geoFilters.city || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = { ...geoFilters, city: val, location: '' };
                            handleLocationChange(next, val || geoFilters.district || geoFilters.state || '');
                          }}
                          style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                        >
                          <option value="">All Cities</option>
                          {geoMeta.levels.cities.map((ci) => (<option key={ci} value={ci}>{ci}</option>))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: COLORS.text.secondary, background: COLORS.bg.card, padding: 12, borderRadius: 8, border: `1px solid ${COLORS.bg.border}`, marginTop: 8 }}>
                ℹ️ <strong>Dataset contains no geographic columns.</strong> The forecasting pipeline, model selection, SHAP attribution, and charts are computed across the full dataset without geographic subdivision.
              </div>
            )}
          </div>
        )}



        {/* Dataset Upload (optional — demo datasets remain default) */}
        <div
          ref={sectionUploadRef}
          style={{ marginTop: 4, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 12, padding: 16 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>Dataset Upload &amp; Preparation</div>
              <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 2 }}>
                Upload a CSV/Excel file, validate schema, preprocess feature splits, or reset to built-in demo datasets.
              </div>
            </div>
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              onClick={handleUseDemoDataset}
              disabled={uploadLoading}
            >
              Use Demo Dataset
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'end' }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6 }}>FILE</label>
              <input
                type="file"
                aria-label="Upload dataset file"
                accept=".csv,.xlsx"
                onChange={(e) => {
                  setUploadFile(e.target.files?.[0] || null);
                  setUploadedDatasetId(null);
                  setUploadInfo(null);
                  setUploadValidation(null);
                  setUploadProcess(null);
                  setUploadError(null);
                }}
                style={{ width: '100%', color: COLORS.text.secondary, fontSize: 12 }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6 }}>DOMAIN</label>
              <select
                aria-label="Upload domain"
                value={uploadDomain}
                onChange={(e) => setUploadDomain(e.target.value)}
                style={{
                  width: '100%',
                  background: COLORS.bg.card,
                  border: `1px solid ${COLORS.bg.border}`,
                  borderRadius: 8,
                  padding: '8px 10px',
                  color: COLORS.text.primary,
                  fontSize: 13,
                }}
              >
                <option value="retail">Retail</option>
                <option value="electricity">Electricity</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => handleUploadStep()}
                disabled={uploadLoading || !uploadFile}
              >
                {uploadStepBusy === 'upload' ? <RunningLabel label="Running..." /> : '1. Upload'}
              </button>
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => handleValidateStep()}
                disabled={uploadLoading || (!uploadedDatasetId && !selectedDatasetId)}
              >
                {uploadStepBusy === 'validate' ? <RunningLabel label="Running..." /> : '2. Validate'}
              </button>
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => handlePreprocessStep()}
                disabled={uploadLoading || (!uploadedDatasetId && !selectedDatasetId)}
              >
                {uploadStepBusy === 'preprocess' ? <RunningLabel label="Running..." /> : '3. Preprocess'}
              </button>
              <button
                type="button"
                className="sx-btn sx-btn-primary sx-btn-sm"
                onClick={handleUploadAndPrepare}
                disabled={uploadLoading || !uploadFile}
              >
                {uploadLoading && !uploadStepBusy ? <RunningLabel label="Running..." /> : 'Upload → Validate → Prepare'}
              </button>
            </div>
          </div>
          {uploadFile && (
            <div style={{ marginTop: 10, fontSize: 12, color: COLORS.text.secondary }}>
              Selected: <strong style={{ color: COLORS.text.primary }}>{uploadFile.name}</strong>
              {' · '}{(uploadFile.size / 1024).toFixed(1)} KB
            </div>
          )}
          {uploadInfo && (
            <div style={{ marginTop: 10, fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.6 }}>
              Uploaded <strong style={{ color: COLORS.text.primary }}>{uploadInfo.filename}</strong>
              {' · '}rows {uploadInfo.row_count}
              {' · '}cols {uploadInfo.column_count}
              {uploadInfo.columns?.length ? ` · columns: ${uploadInfo.columns.slice(0, 8).join(', ')}${uploadInfo.columns.length > 8 ? '…' : ''}` : ''}
              {uploadValidation ? ` · validation: ${uploadValidation.is_valid ? 'passed' : 'failed'}` : ''}
              {uploadProcess ? ` · features_ready: ${uploadProcess.features_ready ? 'yes' : 'no'}` : ''}
              {customFeaturesDir ? ` · active features_dir set` : ''}
            </div>
          )}

          {uploadProcess && (
            <div
              aria-label="What preprocessing did"
              style={{
                marginTop: 14,
                padding: 14,
                borderRadius: 10,
                background: COLORS.bg.card,
                border: `1px solid ${alpha(COLORS.success, '44')}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: COLORS.text.primary }}>
                  What Preprocessing Did
                </span>
                <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: uploadProcess.features_ready ? COLORS.success : COLORS.warning, fontWeight: 700 }}>
                  {uploadProcess.features_ready ? 'Splits Ready' : 'Cleaning Complete'}
                </span>
              </div>

              <div className="sx-kpi-grid">
                {[
                  {
                    label: 'Processed Rows',
                    value: uploadInfo?.row_count != null
                      ? `${formatNumber(uploadProcess.processed_rows, 0)} (from ${formatNumber(uploadInfo.row_count, 0)} raw)`
                      : formatNumber(uploadProcess.processed_rows, 0),
                  },
                  {
                    label: 'Train / Val / Test',
                    value: `${formatNumber(uploadProcess.train_rows, 0)} / ${formatNumber(uploadProcess.validation_rows, 0)} / ${formatNumber(uploadProcess.test_rows, 0)}`,
                  },
                  {
                    label: 'Target & Time',
                    value: `${uploadProcess.target || '—'} · ${uploadProcess.time_column || '—'}`,
                  },
                  {
                    label: 'Engineered Features',
                    value: `${(uploadProcess.feature_names || []).length} features`,
                  },
                ].map((stat) => (
                  <div key={stat.label} style={{ background: COLORS.bg.dark, padding: '8px 10px', borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                    <div style={{ fontSize: 10, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{stat.label}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.text.primary, marginTop: 3 }}>{stat.value}</div>
                  </div>
                ))}
              </div>

              {uploadProcess.feature_report && (
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.55, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                  {Array.isArray(uploadProcess.feature_report.series_columns) && uploadProcess.feature_report.series_columns.length > 0 && (
                    <span>Series grouping: <strong style={{ color: COLORS.text.primary }}>{uploadProcess.feature_report.series_columns.join(', ')}</strong></span>
                  )}
                  {Array.isArray(uploadProcess.feature_report.excluded_columns) && uploadProcess.feature_report.excluded_columns.length > 0 && (
                    <span>Excluded leakage cols: <strong style={{ color: COLORS.warning }}>{uploadProcess.feature_report.excluded_columns.join(', ')}</strong></span>
                  )}
                  {uploadProcess.feature_report.duplicate_timestamps_removed != null && (
                    <span>Duplicates removed: <strong style={{ color: COLORS.text.primary }}>{uploadProcess.feature_report.duplicate_timestamps_removed}</strong></span>
                  )}
                  {uploadProcess.feature_report.rows_missing_history != null && (
                    <span>Warm-up lag rows: <strong style={{ color: COLORS.text.primary }}>{uploadProcess.feature_report.rows_missing_history}</strong></span>
                  )}
                </div>
              )}

              {Array.isArray(uploadProcess.feature_names) && uploadProcess.feature_names.length > 0 && (
                <div className="sx-pill-group">
                  {uploadProcess.feature_names.slice(0, 14).map((fname) => (
                    <span
                      key={fname}
                      style={{
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                        padding: '2px 8px',
                        borderRadius: 6,
                        background: COLORS.bg.dark,
                        border: `1px solid ${COLORS.bg.border}`,
                        color: COLORS.text.secondary,
                      }}
                    >
                      {fname}
                    </span>
                  ))}
                  {uploadProcess.feature_names.length > 14 && (
                    <span style={{ fontSize: 11, color: COLORS.text.muted }}>+{uploadProcess.feature_names.length - 14} more</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ─── Auto Select Explanation Banner ─── */}
        {autoSelectedModel && autoSelectedModel !== 'n/a' && (
          <div style={{ background: alpha(COLORS.success, '15'), border: `1px solid ${alpha(COLORS.success, '44')}`, borderRadius: 10, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 14 }}>
            <span style={{ fontSize: 24 }}>🏆</span>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.success }}>
                Auto Select Recommendation: <span style={{ textTransform: 'capitalize' }}>{autoSelectedModel.replace('_', ' ')}</span>
              </div>
              <div style={{ fontSize: 13, color: COLORS.text.primary, marginTop: 2, lineHeight: 1.4 }}>
                SmartXSense compared candidate models using validation RMSE and selected <strong>{autoSelectedModel.replace('_', ' ').toUpperCase()}</strong> as the best-performing candidate. The held-out test set remains reserved strictly for final evaluation.
              </div>
            </div>
          </div>
        )}

        {autoSelectedModel === 'n/a' && (
          <div style={{ background: alpha(COLORS.warning, '15'), border: `1px solid ${alpha(COLORS.warning, '44')}`, borderRadius: 10, padding: '14px 18px', display: 'flex', alignItems: 'flex-start', gap: 14 }}>
            <span style={{ fontSize: 24, lineHeight: 1 }}>⚠️</span>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.warning }}>
                Auto Select: N/A — No Applicable Forecasting Model
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.text.primary, marginTop: 4, lineHeight: 1.4 }}>
                {autoSelectReason?.criterion ||
                  `${autoSelectReason?.training_observations ?? geoMeta?.training_observations ?? geoMeta?.training_rows ?? (geoMeta?.filtered_rows ? Math.floor(geoMeta.filtered_rows * 0.70) : 0)} usable training observations available; minimum model requirements are not met.`}
              </div>
              <div style={{ fontSize: 12, color: COLORS.text.secondary || 'var(--text-secondary)', marginTop: 4, lineHeight: 1.4 }}>
                {autoSelectReason?.explanation ||
                  'Forecasting cannot be performed for the selected location because the available training history does not satisfy the minimum requirements of the applicable models.'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Presentation-Safe Error Alert */}
      {forecastError && (
        <div style={{ background: alpha(COLORS.accent, '18'), border: `1px solid ${alpha(COLORS.accent, '44')}`, borderRadius: 12, padding: '16px 20px', color: COLORS.accent, fontSize: 14, fontWeight: 600 }}>
          ⚠️ {formatUserFacingError(forecastError, geoMeta, selectedLocation)}
        </div>
      )}

      {/* ─── Forecast Summary Context Banner ─── */}
      {forecastData?.dataset_context && (
        <div
          className="sx-card"
          style={{
            border: `1px solid ${alpha(COLORS.primary, '44')}`,
            borderRadius: 12,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', minWidth: 0, maxWidth: '100%' }}>
            <span style={{ fontSize: 20 }}>📋</span>
            <div style={{ minWidth: 0, maxWidth: '100%' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>
                Forecast Summary Context: {forecastData.dataset_context.dataset_name}
              </div>
              <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 2, overflowWrap: 'anywhere' }}>
                Dataset ID: <strong style={{ color: COLORS.primary, fontFamily: "var(--font-mono)" }}>{forecastData.dataset_context.dataset_id}</strong> | Hash: <strong style={{ color: COLORS.secondary, fontFamily: "var(--font-mono)" }}>{forecastData.dataset_context.dataset_hash}</strong> | Target: <strong style={{ color: COLORS.primary }}>{forecastData.dataset_context.target}</strong> | Scope: <strong style={{ color: COLORS.success }}>{forecastData.dataset_context.geography_label}</strong> {forecastData.dataset_context.rows_used > 0 ? `(${formatNumber(forecastData.dataset_context.rows_used, 0)} rows used)` : ''}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: COLORS.text.secondary }}>Model: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{forecastData.dataset_context.model}</strong></span>
            <span
              style={{
                background: forecastData.dataset_context.artifact_reused ? alpha(COLORS.success, '22') : alpha(COLORS.warning, '22'),
                color: forecastData.dataset_context.artifact_reused ? COLORS.success : COLORS.warning,
                border: `1px solid ${alpha(forecastData.dataset_context.artifact_reused ? COLORS.success : COLORS.warning, '44')}`,
                padding: '2px 8px',
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {forecastData.dataset_context.artifact_reused ? '⚡ Artifact Reused' : '🏋️ Model Trained'}
            </span>
          </div>
        </div>
      )}

      {/* ─── 2. Compact Forecast Summary Header ─── */}
      {forecastData && (
        <div style={{ background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 14, padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, minWidth: 0, maxWidth: '100%' }}>
          <div>
            <span style={{ fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
              {domain === 'retail' ? 'Retail Sales Demand Forecast' : 'Electricity System Load Forecast'}
            </span>
            <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 2 }}>
              Target Variable: <span style={{ color: COLORS.primary, fontWeight: 700 }}>{forecastData.target}</span> • Dataset: <span style={{ color: COLORS.text.primary }}>Demo Dataset ({domain})</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, color: modelColor(activeModelKey), padding: '4px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, fontFamily: "var(--font-mono)" }}>
              Model: {forecastData.model?.replace('_', ' ').toUpperCase()}
            </span>
            <span style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, color: COLORS.success, padding: '4px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, fontFamily: "var(--font-mono)" }}>
              {forecastData.prediction_count || chartData.length} Forecast Points
            </span>
            <div ref={exportMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                onClick={() => setExportMenuOpen((prev) => !prev)}
              >
                Export ▾
              </button>
              {exportMenuOpen && (
                <div
                  role="menu"
                  aria-label="Export forecast menu"
                  className="sx-card"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    minWidth: 185,
                    zIndex: 55,
                    padding: 6,
                    boxShadow: 'var(--shadow-pop)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => handleExport('test', 'csv')}>
                    Download CSV
                  </button>
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => handleExport('test', 'json')}>
                    Download JSON
                  </button>
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={handleExportChartPng}>
                    Download Chart PNG
                  </button>
                  <button type="button" role="menuitem" className="sx-btn sx-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={handleCopySummary}>
                    Copy Summary
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {exportStatus && (
        <div style={{ fontSize: 12, color: COLORS.text.secondary, padding: '0 4px' }}>
          {exportStatus}
        </div>
      )}

      {/* ─── 3. Phase 4 KPI Tiles & Accuracy Summary ─── */}
      {(() => {
        const nextFuture = futureData && futureData.domain === domain && futureData.predictions?.[0];
        const testPreds = forecastData?.predictions || [];
        const latestTestPt = testPreds.length > 0 ? testPreds[testPreds.length - 1] : null;
        const prevTestPt = testPreds.length > 1 ? testPreds[testPreds.length - 2] : null;

        const nextPeriodValue = nextFuture ? Number(nextFuture.predicted) : (latestTestPt ? Number(latestTestPt.predicted) : null);
        const nextPeriodTs = nextFuture ? nextFuture.timestamp : latestTestPt?.timestamp;
        const nextPeriodSource = nextFuture ? 'Future rollout (h+1)' : (latestTestPt ? 'Latest test horizon' : 'Run a forecast');

        const baseCompareVal = nextFuture
          ? (latestTestPt?.actual ?? latestTestPt?.predicted ?? null)
          : (prevTestPt?.predicted ?? null);
        const periodChangePct =
          nextPeriodValue != null && baseCompareVal != null && Math.abs(Number(baseCompareVal)) > 1e-9
            ? ((nextPeriodValue - Number(baseCompareVal)) / Math.abs(Number(baseCompareVal))) * 100
            : null;

        const bestModelName = compareData?.recommended_model || forecastData?.selected_model || (activeModelKey !== 'auto_select' ? activeModelKey : null);

        return (
          <div className="sx-kpi-grid">
            {[
              {
                label: 'Next-Period Forecast',
                value: nextPeriodValue != null ? formatNumber(nextPeriodValue) : '—',
                sub: nextPeriodTs ? `${nextPeriodSource} · ${formatTimestamp(nextPeriodTs)}` : nextPeriodSource,
                desc: 'Predicted demand at next forecast horizon step.',
                color: modelColor(activeModelKey),
              },
              {
                label: 'Period Change',
                value: periodChangePct != null ? <TrendValue value={Number(periodChangePct)} suffix="%" /> : '—',
                sub: baseCompareVal != null ? `Prior period: ${formatNumber(baseCompareVal)}` : 'Run forecast to compute delta',
                desc: 'Percent change relative to preceding demand observation/step.',
                color: periodChangePct == null ? COLORS.text.muted : (periodChangePct >= 0 ? COLORS.success : COLORS.accent),
              },
              {
                label: 'MAPE / RMSE',
                value: forecastData?.test_metrics
                  ? `${formatMape(forecastData.test_metrics.mape)} / ${formatNumber(forecastData.test_metrics.rmse)}`
                  : '—',
                sub: forecastData?.baseline_metrics ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                    <span>Baseline RMSE: {formatNumber(forecastData.baseline_metrics.rmse)}</span>
                    {forecastData.improvement_pct != null && (
                      <TrendValue value={Number(forecastData.improvement_pct)} suffix="% vs baseline" />
                    )}
                  </span>
                ) : null,
                desc: 'Held-out percentage error and root mean squared error.',
                color: COLORS.secondary,
              },
              {
                label: 'Best Model',
                value: bestModelName ? String(bestModelName).replace(/_/g, ' ') : '—',
                sub: compareData?.recommended_model
                  ? `Validation RMSE winner (${formatNumber(compareData?.ranking?.[0]?.validation_metrics?.rmse)})`
                  : 'Click Compare Models for full ranking',
                desc: 'Optimal model chosen from validation metrics or active selection.',
                color: bestModelName ? modelColor(bestModelName) : COLORS.primary,
              },
              {
                label: 'MAE',
                value: formatNumber(forecastData?.test_metrics?.mae),
                desc: 'Mean absolute error on held-out test observations.',
                color: COLORS.primary,
              },
              {
                label: 'R² Score',
                value: formatNumber(forecastData?.test_metrics?.r2, 4),
                sub: forecastData?.test_metrics ? `SMAPE ${formatMape(forecastData.test_metrics.smape)} · WAPE ${formatMape(forecastData.test_metrics.wape)}` : null,
                desc: 'Explained variance (1.0 = perfect fit) with SMAPE/WAPE.',
                color: (forecastData?.test_metrics?.r2 ?? 0) < 0 ? COLORS.accent : COLORS.warning,
              },
            ].map((m, idx) => (
              <div key={idx} className="sx-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                      {m.label}
                    </span>
                    <span style={{ fontSize: 11, color: COLORS.text.muted }} title={m.desc}>ℹ</span>
                  </div>
                  <div style={{ fontSize: 19, fontWeight: 800, color: m.color, fontFamily: 'var(--font-mono)', margin: '6px 0', textTransform: 'capitalize' }}>
                    {forecastLoading ? '…' : m.value}
                  </div>
                  {m.sub && (
                    <div style={{ fontSize: 10.5, color: COLORS.text.muted, marginTop: 2 }}>{m.sub}</div>
                  )}
                </div>
                <div style={{ fontSize: 10, color: COLORS.text.muted, marginTop: 6, lineHeight: 1.35 }}>
                  {m.desc}
                </div>
              </div>
            ))}
          </div>
        );
      })()}
      <div style={{ fontSize: 11, color: COLORS.text.muted, marginTop: -6, marginBottom: 8, fontStyle: 'italic' }}>
        * Note: MAPE can become unstable when actual demand values are zero or very small. SMAPE and WAPE are therefore also reported.
      </div>


      {/* ─── Performance Interpretation Banner ─── */}
      {forecastData?.test_metrics && (
        <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 12, padding: '12px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 13, color: COLORS.text.secondary }}>
            📊 <strong style={{ color: COLORS.text.primary }}>Performance Interpretation (Held-Out Test Set):</strong> Test MAPE is <span style={{ color: COLORS.success, fontWeight: 700 }}>{formatMape(forecastData.test_metrics.mape)}</span> with R² of <span style={{ color: COLORS.warning, fontWeight: 700 }}>{formatNumber(forecastData.test_metrics.r2, 4)}</span>.
          </div>
          <span style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Evaluation Split: Held-Out Test Data
          </span>
        </div>
      )}

      {/* ─── AI Explanation / Explainable AI Section ─── */}
      {forecastData?.llm_explanation && (
        <div
          className="sx-card"
          style={{
            border: `1px solid ${alpha(COLORS.primary, '66')}`,
            borderRadius: 16,
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            boxShadow: `0 8px 32px ${alpha(COLORS.primary, '15')}`,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 22 }}>🤖</span>
              <h3 style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, margin: 0, fontFamily: "var(--font-sans)" }}>
                AI Explanation
              </h3>
            </div>
          </div>

          {/* Natural Language Explanation Text — rendered as structured sections */}
          <div
            style={{
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              borderRadius: 12,
              padding: 18,
              fontSize: 14,
              color: COLORS.text.primary,
              lineHeight: 1.6,
            }}
          >
            {renderMarkdownExplanation(forecastData.llm_explanation.explanation)}
          </div>


          {/* Structured Summary Cards */}
          {forecastData.llm_explanation.structured_summary && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginTop: 4 }}>
              {/* Selected Forecast Model */}
              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', marginBottom: 4 }}>
                  Selected Forecast Model
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>
                  {forecastData.llm_explanation.structured_summary.selected_model?.replace('_', ' ').toUpperCase()}
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 4 }}>
                  Basis: {forecastData.llm_explanation.structured_summary.selection_reason}
                </div>
              </div>

              {/* Performance Summary */}
              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.success, textTransform: 'uppercase', marginBottom: 4 }}>
                  Performance Summary
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                  R²: <strong style={{ color: COLORS.text.primary }}>{forecastData.llm_explanation.structured_summary.performance_summary?.r2_description}</strong>
                  <br />
                  Baseline Imp: {forecastData.llm_explanation.structured_summary.performance_summary?.baseline_improvement_pct != null
                    ? <TrendValue value={Number(forecastData.llm_explanation.structured_summary.performance_summary.baseline_improvement_pct)} suffix="%" />
                    : <strong>N/A</strong>}
                </div>
              </div>

              {/* Important Drivers */}
              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.warning, textTransform: 'uppercase', marginBottom: 4 }}>
                  Important Signals (SHAP)
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                  {forecastData.llm_explanation.structured_summary.important_drivers?.length > 0
                    ? forecastData.llm_explanation.structured_summary.important_drivers.map(formatFeatureName).join(', ')
                    : (['random_forest', 'xgboost'].includes((forecastData?.model || '').toLowerCase())
                        ? 'Historical demand signals & lag features'
                        : 'SHAP feature attribution is available for tree-based models (Random Forest, XGBoost)')}
                </div>
              </div>

              {/* Data Quality & Reliability */}
              <div style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.secondary, textTransform: 'uppercase', marginBottom: 4 }}>
                  Data Quality & Reliability
                </div>
                <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.4 }}>
                  {forecastData.llm_explanation.structured_summary.data_quality_warnings?.slice(0, 3).map((w, idx) => (
                    <div key={idx}>✓ {w}</div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}


      {/* ─── 4. Hybrid Component Weights Visualization ─── */}
      {forecastData?.model === 'hybrid' && forecastData?.weights && (
        <div style={{ background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 16, padding: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary, marginBottom: 4 }}>
            Ensemble Component Weights (Validation Derived)
          </div>
          <div style={{ fontSize: 12, color: COLORS.text.secondary, marginBottom: 14 }}>
            Hybrid ensemble weights are derived automatically from inverse validation RMSE performance.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            {Object.entries(forecastData.weights).map(([comp, w]) => {
              const pct = Number(w) * 100;
              return (
                <div key={comp} style={{ background: COLORS.bg.dark, borderRadius: 10, padding: '10px 14px', border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: COLORS.text.primary, marginBottom: 6 }}>
                    <span style={{ textTransform: 'capitalize' }}>{comp.replace('_', ' ')}</span>
                    <span style={{ color: modelColor(comp), fontFamily: "var(--font-mono)" }}>{pct.toFixed(1)}%</span>
                  </div>
                  <div style={{ background: COLORS.bg.border, height: 6, borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: modelColor(comp), borderRadius: 3 }} />
                  </div>
                </div>
              );
            })}
          </div>
          {forecastData.adaptive_selection && (
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: alpha(COLORS.primary, '10'), border: `1px solid ${alpha(COLORS.primary, '33')}`, color: COLORS.text.secondary, fontSize: 13 }}>
              <strong style={{ color: COLORS.primary }}>Validation-only adaptive decision:</strong>{' '}
              {forecastData.adaptive_selection.selection_reason}
              <div style={{ marginTop: 4 }}>Selected model: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{forecastData.selected_model?.replace('_', ' ')}</strong>. Held-out test metrics are reported only after this decision.</div>
            </div>
          )}
        </div>
      )}

      {/* ─── 5. Actual vs Predicted Line Chart ─── */}
      <div ref={sectionForecastRef} className="sx-card" style={{ padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Actual vs Predicted Demand Series (Held-Out Test Set)</span>
              {selectedLocation && (
                <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.success, background: alpha(COLORS.success, '20'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                  📍 {selectedLocation}
                </span>
              )}
            </h3>
            <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '2px 0 0' }}>
              {rangedSeries.length} points plotted · {hasChartIntervals ? 'Confidence band provided by backend' : 'Intervals not provided by backend for this model'}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="sx-segmented" role="group" aria-label="Forecast chart date range">
              {[
                { id: '7d', label: '7d' },
                { id: '30d', label: '30d' },
                { id: '90d', label: '90d' },
                { id: 'all', label: 'All' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`sx-seg-btn ${chartRange === opt.id ? 'is-active' : ''}`}
                  aria-pressed={chartRange === opt.id}
                  onClick={() => setChartRange(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {(brushWindow.startIndex !== undefined || brushWindow.endIndex !== undefined) && (
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => setBrushWindow({ startIndex: undefined, endIndex: undefined })}
              >
                Reset Zoom
              </button>
            )}
          </div>
        </div>

        {forecastLoading ? (
          <CardSkeleton height={360} />
        ) : rangedSeries.length > 0 ? (
          <div ref={forecastChartWrapRef}>
            <ResponsiveContainer width="100%" height={370}>
              <ComposedChart data={rangedSeries} margin={{ top: 18, right: 20, left: 10, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
                <XAxis
                  dataKey="timestamp"
                  tick={{ fill: COLORS.text.muted, fontSize: 11 }}
                  interval="preserveStartEnd"
                  minTickGap={20}
                />
                <YAxis tick={{ fill: COLORS.text.muted, fontSize: 11 }} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={customTooltipStyle}
                  formatter={(val, name) => {
                    if (Array.isArray(val)) {
                      return [`${formatNumber(val[0])} – ${formatNumber(val[1])}`, 'Confidence Band'];
                    }
                    return [formatNumber(val), name];
                  }}
                  labelFormatter={(label, payload) => {
                    const pt = payload && payload[0]?.payload;
                    if (pt && pt.absError !== null) {
                      return `${label} (Abs Error: ${formatNumber(pt.absError)})`;
                    }
                    return label;
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 13, color: COLORS.text.secondary, paddingTop: 10 }} />
                {hasChartIntervals && (
                  <Area
                    type="monotone"
                    dataKey="intervalBand"
                    name="Prediction Interval"
                    stroke="none"
                    fill={alpha(modelColor(activeModelKey), '24')}
                  />
                )}
                {lastActualPoint && (
                  <ReferenceLine
                    x={lastActualPoint.timestamp}
                    stroke={COLORS.warning}
                    strokeDasharray="4 4"
                    label={{ value: 'Actuals end', position: 'insideTopRight', fill: COLORS.warning, fontSize: 11 }}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="actual"
                  name="Actual Ground Truth"
                  stroke={COLORS.text.primary}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="predicted"
                  name="Predicted Forecast"
                  stroke={modelColor(activeModelKey)}
                  strokeWidth={2.5}
                  strokeDasharray="4 4"
                  dot={false}
                  activeDot={{ r: 5 }}
                />
                {rangedSeries.some((pt) => pt.futurePredicted !== null) && (
                  <Line
                    type="monotone"
                    dataKey="futurePredicted"
                    name="Future Forecast"
                    stroke={modelColor(futureModel)}
                    strokeWidth={2.5}
                    dot={{ r: 2.5 }}
                    activeDot={{ r: 5 }}
                  />
                )}
                <Brush
                  dataKey="timestamp"
                  height={24}
                  stroke={COLORS.primary}
                  fill="var(--bg-inner)"
                  startIndex={brushWindow.startIndex}
                  endIndex={brushWindow.endIndex}
                  onChange={(rangeObj) => {
                    if (rangeObj && rangeObj.startIndex !== undefined && rangeObj.endIndex !== undefined) {
                      setBrushWindow({ startIndex: rangeObj.startIndex, endIndex: rangeObj.endIndex });
                    }
                  }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            icon="↗"
            title="No test forecast plotted yet"
            description="Choose a domain, dataset, and model above, then click Run Forecast to generate held-out evaluation predictions."
            action={
              <button
                type="button"
                className="sx-btn sx-btn-primary sx-btn-sm"
                onClick={() => handleRunForecast(model, domain)}
              >
                ⚡ Run Forecast
              </button>
            }
          />
        )}
      </div>

      {/* ─── 5b. Future Forecast (no actual values) ─── */}
      <div style={{ background: COLORS.bg.card, border: `1px solid ${COLORS.bg.border}`, borderRadius: 16, padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0 }}>
              Future Forecast
            </h3>
            <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '4px 0 0', maxWidth: 720 }}>
              Out-of-sample demand forecast beyond the last historical timestamp. Actual values are not available.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ background: alpha(COLORS.warning, '18'), color: COLORS.warning, border: `1px solid ${alpha(COLORS.warning, '44')}`, borderRadius: 8, padding: '4px 10px', fontSize: 11, fontWeight: 700 }}>
              Future Forecast — Actual values are not available
            </span>
            <button
              type="button"
              onClick={() => handleExport('future', 'csv')}
              disabled={!futureData}
              style={{
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.border}`,
                color: futureData ? COLORS.text.primary : COLORS.text.muted,
                borderRadius: 8,
                padding: '6px 12px',
                fontSize: 12,
                fontWeight: 700,
                cursor: futureData ? 'pointer' : 'not-allowed',
              }}
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('future', 'json')}
              disabled={!futureData}
              style={{
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.border}`,
                color: futureData ? COLORS.primary : COLORS.text.muted,
                borderRadius: 8,
                padding: '6px 12px',
                fontSize: 12,
                fontWeight: 700,
                cursor: futureData ? 'pointer' : 'not-allowed',
              }}
            >
              Export JSON
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 }}>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6, textTransform: 'uppercase' }}>
              Future Model
            </label>
            <select
              value={futureModel}
              onChange={(e) => {
                setFutureModel(e.target.value);
                setFutureError(null);
              }}
              style={{
                width: '100%',
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.border}`,
                borderRadius: 10,
                padding: '10px 12px',
                color: COLORS.text.primary,
                fontSize: 13,
                fontWeight: 600,
                outline: 'none',
              }}
            >
              <option value="random_forest">Random Forest (Tree Ensemble)</option>
              <option value="xgboost">XGBoost (Gradient Boosted Trees)</option>
              <option value="trend_xgboost">Trend XGBoost (Piecewise Trend)</option>
              <option value="arima">ARIMA (Time Series)</option>
              <option value="sarima">SARIMA (Seasonal Time Series)</option>
              <option value="hybrid">Hybrid Ensemble (Validation-Weighted)</option>
              <option value="lstm">LSTM (PyTorch Deep Sequence)</option>
              <option value="cnn_lstm">CNN-LSTM (Deep Hybrid Sequence)</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6, textTransform: 'uppercase' }}>
              Horizon
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(FUTURE_HORIZON_PRESETS[domain] || [7]).map((h) => (
                <button
                  key={h}
                  onClick={() => setFutureHorizon(h)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: 8,
                    border: `1px solid ${futureHorizon === h ? COLORS.primary : COLORS.bg.border}`,
                    background: futureHorizon === h ? alpha(COLORS.primary, '22') : COLORS.bg.dark,
                    color: futureHorizon === h ? COLORS.primary : COLORS.text.secondary,
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: 13,
                  }}
                >
                  {h}{domain === 'electricity' ? 'h' : 'd'}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button
              type="button"
              className="sx-btn sx-btn-primary"
              style={{ width: '100%' }}
              onClick={handleRunFutureForecast}
              disabled={futureLoading || !isFutureModelSupported}
            >
              {futureLoading ? <RunningLabel label="Running..." /> : 'Run Future Forecast'}
            </button>
          </div>
        </div>

        {!isFutureModelSupported && (
          <div style={{ background: alpha(COLORS.warning, '14'), border: `1px solid ${alpha(COLORS.warning, '44')}`, borderRadius: 10, padding: '10px 14px', color: COLORS.warning, fontSize: 13, marginBottom: 12 }}>
            Future recursive rollout is not supported for {futureModel.replace(/_/g, ' ')}. Choose Random Forest, XGBoost, or Hybrid{domain === 'electricity' ? ' (or ARIMA / SARIMA / Trend XGBoost)' : ''}.
          </div>
        )}

        {futureData && (
          <div style={{ fontSize: 12, color: COLORS.text.secondary, marginBottom: 12 }}>
            Horizon: <strong style={{ color: COLORS.text.primary }}>{futureData.horizon}</strong>
            {' · '}Last historical: <strong style={{ color: COLORS.text.primary }}>{formatTimestamp(futureData.last_historical_timestamp)}</strong>
            {' · '}Policy: <strong style={{ color: COLORS.text.primary }}>{futureData.exogenous_policy}</strong>
            {futureData.artifact?.source && (
              <>
                {' · '}Artifact: <strong style={{ color: COLORS.primary }}>{futureData.artifact.source}</strong>
              </>
            )}
          </div>
        )}

        {futureLoading ? (
          <CardSkeleton height={280} />
        ) : futureChartData.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={futureChartData} margin={{ top: 10, right: 20, left: 10, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
              <XAxis dataKey="timestamp" tick={{ fill: COLORS.text.muted, fontSize: 11 }} interval="preserveStartEnd" minTickGap={20} />
              <YAxis tick={{ fill: COLORS.text.muted, fontSize: 11 }} domain={['auto', 'auto']} />
              <Tooltip contentStyle={customTooltipStyle} formatter={(val) => [formatNumber(val), 'Predicted']} />
              <Legend wrapperStyle={{ fontSize: 13, color: COLORS.text.secondary, paddingTop: 10 }} />
              <Line
                type="monotone"
                dataKey="predicted"
                name="Future Predicted"
                stroke={modelColor(futureModel)}
                strokeWidth={2.5}
                dot={{ r: 3 }}
                activeDot={{ r: 5 }}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <EmptyState
            compact
            icon="↗"
            title="No future forecast generated"
            description="Select a supported model and horizon above, then click Run Future Forecast."
          />
        )}
      </div>

      {/* ─── 5c. Forecast History & Run Comparison ─── */}
      <div className="sx-card" style={{ padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0 }}>
              Forecast History
            </h3>
            <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '4px 0 0' }}>
              Select any two runs to compare metrics and forecast series side by side. Filters persist in the URL.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="sx-btn sx-btn-primary sx-btn-sm"
              onClick={handleCompareTwoRuns}
              disabled={compareRunIds.length !== 2 || runCompareLoading}
            >
              {runCompareLoading ? <RunningLabel label="Running..." /> : `Compare Two Runs (${compareRunIds.length}/2)`}
            </button>
            {compareRunIds.length > 0 && (
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => {
                  setCompareRunIds([]);
                  setRunCompareReports(null);
                }}
              >
                Clear Selection
              </button>
            )}
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              onClick={() => loadForecastHistory({ announce: true })}
              disabled={historyLoading}
            >
              {historyLoading ? <RunningLabel label="Running..." /> : '↻ Refresh History'}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
          <div className="sx-segmented" role="group" aria-label="History domain filter">
            {[
              { id: 'all', label: 'All Domains' },
              { id: 'retail', label: 'Retail' },
              { id: 'electricity', label: 'Electricity' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`sx-seg-btn ${historyDomainFilter === opt.id ? 'is-active' : ''}`}
                aria-pressed={historyDomainFilter === opt.id}
                onClick={() => setHistoryDomainFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="sx-segmented" role="group" aria-label="History forecast type filter">
            {[
              { id: 'all', label: 'All Types' },
              { id: 'test_evaluation', label: 'Test Eval' },
              { id: 'future', label: 'Future' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`sx-seg-btn ${historyTypeFilter === opt.id ? 'is-active' : ''}`}
                aria-pressed={historyTypeFilter === opt.id}
                onClick={() => setHistoryTypeFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {runCompareReports && runCompareReports.length === 2 && (() => {
          const [repA, repB] = runCompareReports;
          const ptsA = repA.forecast_data?.points || [];
          const ptsB = repB.forecast_data?.points || [];
          const maxLen = Math.min(Math.max(ptsA.length, ptsB.length), 60);
          const mergedComparePts = Array.from({ length: maxLen }, (_, idx) => ({
            step: ptsA[idx]?.timestamp ? formatTimestamp(ptsA[idx].timestamp) : (ptsB[idx]?.timestamp ? formatTimestamp(ptsB[idx].timestamp) : `#${idx + 1}`),
            runA: ptsA[idx]?.predicted != null ? Number(ptsA[idx].predicted) : null,
            runB: ptsB[idx]?.predicted != null ? Number(ptsB[idx].predicted) : null,
          }));
          const rmseA = repA.metrics?.rmse;
          const rmseB = repB.metrics?.rmse;
          const maeA = repA.metrics?.mae;
          const maeB = repB.metrics?.mae;
          const rmseDiffPct = rmseA != null && rmseB != null && Math.abs(rmseA) > 1e-9 ? ((rmseB - rmseA) / Math.abs(rmseA)) * 100 : null;
          const maeDiffPct = maeA != null && maeB != null && Math.abs(maeA) > 1e-9 ? ((maeB - maeA) / Math.abs(maeA)) * 100 : null;

          return (
            <div
              aria-label="Run comparison panel"
              style={{
                marginBottom: 18,
                padding: 16,
                borderRadius: 12,
                background: COLORS.bg.dark,
                border: `1px solid ${alpha(COLORS.primary, '55')}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: COLORS.text.primary }}>
                  Comparing Two Forecast Runs
                </div>
                <button type="button" className="sx-btn sx-btn-sm" onClick={() => setRunCompareReports(null)}>
                  Close Comparison
                </button>
              </div>

              <div className="sx-table-wrap">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                  <thead>
                    <tr style={{ borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.muted, textAlign: 'left' }}>
                      <th style={{ padding: '8px 10px' }}>Metric</th>
                      <th style={{ padding: '8px 10px', color: modelColor(repA.model), textTransform: 'capitalize' }}>
                        Run A: {String(repA.model || '').replace(/_/g, ' ')} ({repA.domain})
                      </th>
                      <th style={{ padding: '8px 10px', color: modelColor(repB.model), textTransform: 'capitalize' }}>
                        Run B: {String(repB.model || '').replace(/_/g, ' ')} ({repB.domain})
                      </th>
                      <th style={{ padding: '8px 10px' }}>Delta (B vs A)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>RMSE</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(rmseA)}</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(rmseB)}</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                        {rmseDiffPct != null ? <TrendValue value={rmseDiffPct} higherIsBetter={false} suffix="%" /> : '—'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>MAE</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(maeA)}</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatNumber(maeB)}</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                        {maeDiffPct != null ? <TrendValue value={maeDiffPct} higherIsBetter={false} suffix="%" /> : '—'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>MAPE / R²</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatMape(repA.metrics?.mape)} / {formatNumber(repA.metrics?.r2, 3)}</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontFamily: 'var(--font-mono)' }}>{formatMape(repB.metrics?.mape)} / {formatNumber(repB.metrics?.r2, 3)}</td>
                      <td style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.muted }}>
                        {ptsA.length} pts vs {ptsB.length} pts
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {mergedComparePts.length > 0 && (
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={mergedComparePts} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} />
                    <XAxis dataKey="step" tick={{ fill: COLORS.text.muted, fontSize: 10 }} minTickGap={20} />
                    <YAxis tick={{ fill: COLORS.text.muted, fontSize: 10 }} domain={['auto', 'auto']} />
                    <Tooltip contentStyle={customTooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="runA" name={`Run A: ${String(repA.model || '').replace(/_/g, ' ')}`} stroke={modelColor(repA.model)} strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="runB" name={`Run B: ${String(repB.model || '').replace(/_/g, ' ')}`} stroke={modelColor(repB.model)} strokeWidth={2} strokeDasharray="5 3" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          );
        })()}

        {!historyError && !historyLoading && filteredHistoryRuns.length === 0 && (
          <EmptyState
            compact
            icon="▤"
            title="No matching forecast runs"
            description="Adjust history filters or run a forecast to populate history."
          />
        )}

        {filteredHistoryRuns.length > 0 && (
          <div className="sx-table-wrap">
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ color: COLORS.text.secondary, textAlign: 'left' }}>
                  <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Compare</th>
                  <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Time</th>
                  <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Domain</th>
                  <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Model</th>
                  <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Type</th>
                  <th style={{ padding: '8px 10px', borderBottom: `1px solid ${COLORS.bg.border}`, fontWeight: 700 }}>Metrics</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistoryRuns.map((run) => {
                  const ts = run.timestamp ? new Date(run.timestamp) : null;
                  const timeLabel = ts && !Number.isNaN(ts.getTime())
                    ? ts.toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '—';
                  const typeLabel = run.forecast_type === 'future'
                    ? 'Future Forecast'
                    : 'Test Evaluation';
                  const modelLabel = String(run.model || '').replace(/_/g, ' ');
                  const isPicked = compareRunIds.includes(run.run_id);
                  let metricsLabel = `${run.prediction_count || 0} points`;
                  if (run.forecast_type === 'future' && run.horizon != null) {
                    metricsLabel = `Horizon ${run.horizon} · ${run.prediction_count || 0} points`;
                  } else if (run.metrics) {
                    const rmse = run.metrics.rmse != null ? `RMSE ${formatNumber(run.metrics.rmse)}` : null;
                    const mape = run.metrics.mape != null ? `MAPE ${formatMape(run.metrics.mape)}` : null;
                    metricsLabel = [rmse, mape].filter(Boolean).join(' · ') || metricsLabel;
                  }
                  return (
                    <tr key={run.run_id} style={{ color: COLORS.text.primary, background: isPicked ? alpha(COLORS.primary, '12') : 'transparent' }}>
                      <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>
                        <button
                          type="button"
                          className={`sx-btn sx-btn-sm ${isPicked ? 'sx-btn-primary' : ''}`}
                          aria-pressed={isPicked}
                          aria-label={`Select run ${run.run_id} for comparison`}
                          onClick={() => toggleRunSelection(run.run_id)}
                        >
                          {isPicked ? '✓ Selected' : 'Select'}
                        </button>
                      </td>
                      <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, whiteSpace: 'nowrap' }}>{timeLabel}</td>
                      <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>{run.domain}</td>
                      <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, textTransform: 'capitalize' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: modelColor(run.model) }} />
                          {modelLabel}
                        </span>
                      </td>
                      <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}` }}>{typeLabel}</td>
                      <td style={{ padding: '10px', borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.secondary }}>{metricsLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ─── 6. Model Leaderboard (Validation Metrics Only) ─── */}
      <div className="sx-card" style={{ padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0 }}>
                Model Leaderboard (Validation Metrics Only)
              </h3>
              <span style={{ background: alpha(COLORS.success, '22'), color: COLORS.success, border: `1px solid ${alpha(COLORS.success, '44')}`, borderRadius: 6, padding: '2px 8px', fontSize: 10, fontWeight: 700 }}>
                Selected on Validation Set
              </span>
              {compareData?.benchmark_execution && (
                <span
                  style={{
                    background: compareData.benchmark_execution.reused ? alpha(COLORS.primary, '22') : alpha(COLORS.warning, '22'),
                    color: compareData.benchmark_execution.reused ? COLORS.primary : COLORS.warning,
                    border: `1px solid ${alpha(compareData.benchmark_execution.reused ? COLORS.primary : COLORS.warning, '44')}`,
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 10,
                    fontWeight: 700,
                    fontFamily: "var(--font-mono)",
                  }}
                >
                  {compareData.benchmark_execution.reused ? 'Benchmark Reused' : 'Benchmark Computed'} ({compareData.benchmark_execution.execution_time_ms} ms)
                </span>
              )}
            </div>
            <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '4px 0 0' }}>
              Model recommendation is determined strictly by validation performance to ensure unbiased evaluation.
            </p>
          </div>
          <button
            type="button"
            className="sx-btn sx-btn-sm"
            onClick={handleCompareModels}
            disabled={compareLoading}
          >
            {compareLoading ? <RunningLabel label="Running..." /> : '↻ Refresh Benchmark'}
          </button>
        </div>

        {compareLoading && !compareData && <CardSkeleton height={240} />}

        {compareData?.ranking ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {/* Validation RMSE Bar Chart */}
            <div style={{ background: COLORS.bg.dark, borderRadius: 12, padding: '16px 20px', border: `1px solid ${COLORS.bg.border}` }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginBottom: 2 }}>
                Validation RMSE by Candidate Model (Lower is Better)
              </div>
              <div style={{ fontSize: 11, color: COLORS.text.muted, marginBottom: 12 }}>
                Validation split RMSE used for adaptive model selection
              </div>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={compareData.ranking} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} />
                  <XAxis dataKey="model" tick={{ fill: COLORS.text.primary, fontSize: 11 }} tickFormatter={(m) => m.replace('_', ' ').toUpperCase()} />
                  <YAxis tick={{ fill: COLORS.text.muted, fontSize: 11 }} />
                  <Tooltip contentStyle={customTooltipStyle} formatter={(val) => [formatNumber(val), 'Val RMSE']} />
                  <Bar dataKey="validation_metrics.rmse" name="Val RMSE" radius={[4, 4, 0, 0]}>
                    {compareData.ranking.map((entry) => (
                      <Cell
                        key={entry.model}
                        fill={modelColor(entry.model)}
                        stroke={entry.model === compareData.recommended_model ? COLORS.text.primary : 'none'}
                        strokeWidth={entry.model === compareData.recommended_model ? 2 : 0}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Ranking Table (Validation Metrics Only) */}
            <div className="sx-table-wrap">
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${COLORS.bg.border}`, color: COLORS.text.muted }}>
                    <th style={{ padding: '10px 12px' }}>Rank</th>
                    <th style={{ padding: '10px 12px' }}>Model</th>
                    <th style={{ padding: '10px 12px' }}>Val RMSE</th>
                    <th style={{ padding: '10px 12px' }}>Val MAE</th>
                    <th style={{ padding: '10px 12px' }}>Val MAPE</th>
                    <th style={{ padding: '10px 12px' }}>Val R²</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {compareData.ranking.map((row) => {
                    const isRec = row.model === compareData.recommended_model;
                    return (
                      <tr
                        key={row.model}
                        style={{
                          borderBottom: `1px solid ${alpha(COLORS.bg.border, '33')}`,
                          background: isRec ? alpha(COLORS.primary, '12') : 'transparent',
                        }}
                      >
                        <td style={{ padding: '12px', fontWeight: 700, color: isRec ? COLORS.primary : COLORS.text.primary }}>
                          #{row.rank}
                        </td>
                        <td style={{ padding: '12px', fontWeight: 600, color: COLORS.text.primary, textTransform: 'capitalize' }}>
                          <span
                            aria-hidden="true"
                            style={{
                              display: 'inline-block', width: 10, height: 10, borderRadius: 3,
                              background: modelColor(row.model), marginRight: 8,
                            }}
                          />
                          {row.model.replace('_', ' ')}
                          {isRec && (
                            <span
                              style={{
                                marginLeft: 8,
                                background: alpha(COLORS.success, '22'),
                                color: COLORS.success,
                                border: `1px solid ${alpha(COLORS.success, '44')}`,
                                borderRadius: 6,
                                padding: '2px 8px',
                                fontSize: 10,
                                fontWeight: 700,
                              }}
                            >
                              RECOMMENDED WINNER
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '12px', fontFamily: "var(--font-mono)", color: COLORS.text.primary, fontWeight: 700 }}>
                          {formatNumber(row.validation_metrics?.rmse)}
                        </td>
                        <td style={{ padding: '12px', fontFamily: "var(--font-mono)", color: COLORS.text.secondary }}>
                          {formatNumber(row.validation_metrics?.mae)}
                        </td>
                        <td style={{ padding: '12px', fontFamily: "var(--font-mono)", color: COLORS.text.secondary }}>
                          {formatMape(row.validation_metrics?.mape)}
                        </td>
                        <td style={{ padding: '12px', fontFamily: "var(--font-mono)", color: COLORS.text.secondary }}>
                          {formatNumber(row.validation_metrics?.r2, 3)}
                        </td>
                        <td style={{ padding: '12px', textAlign: 'right' }}>
                          <button
                            type="button"
                            className="sx-btn sx-btn-sm"
                            onClick={() => {
                              setModel(row.model);
                              handleRunForecast(row.model, domain);
                            }}
                          >
                            Run Model
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div style={{ padding: '20px 0', color: COLORS.text.muted, fontSize: 13 }}>
            Click "Compare Models" above to run validation benchmark across all candidate models for {domain}.
          </div>
        )}
      </div>

      {/* ─── 7. Explainable AI (Top Forecast Drivers) ─── */}
      <div ref={sectionExplainRef} className="sx-card" style={{ padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0 }}>
              Top Forecast Drivers ({explainData?.is_native ? 'Model Feature Importance' : 'Explainable AI — TreeSHAP'})
            </h3>
            <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '2px 0 0' }}>
              {explainData?.is_native
                ? 'Relative feature importance score (higher values indicate greater influence on predictions).'
                : 'Mean |SHAP Value| — Higher values indicate features with greater influence on predictions.'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {isExplainableModel && (
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => fetchExplainability(
                  domain,
                  forecastData?.model || activeModelKey,
                  getActiveFeaturesDir(),
                  geoFilters,
                  selectedLocation,
                  selectedDatasetId,
                  true,
                )}
                disabled={explainLoading}
              >
                {explainLoading ? <RunningLabel label="Running..." /> : (explainData?.is_native ? '⚡ Compute Detailed SHAP' : '↻ Recompute SHAP')}
              </button>
            )}
            {typeof onNavigateXai === 'function' && (
              <button type="button" className="sx-btn sx-btn-sm" onClick={onNavigateXai}>
                Explainability Studio →
              </button>
            )}
          </div>
        </div>

        {!isExplainableModel ? (
          <div style={{ padding: '18px', background: COLORS.bg.dark, borderRadius: 12, border: `1px solid ${COLORS.bg.border}`, color: COLORS.text.secondary, fontSize: 13, lineHeight: 1.55 }}>
            TreeSHAP feature attribution applies to <strong style={{ color: COLORS.text.primary }}>Random Forest, XGBoost, Trend XGBoost, and Hybrid ensemble</strong> models. Sequence and statistical models (LSTM, CNN-LSTM, ARIMA, SARIMA, Naive baselines) do not expose TreeSHAP feature attributions; select a tree or hybrid model to inspect drivers.
          </div>
        ) : explainLoading ? (
          <CardSkeleton height={240} />
        ) : explainData ? (() => {
          const rawImp = explainData.feature_importance || explainData.global_feature_importance || explainData.local_attributions;
          const listImp = explainData.features || explainData.feature_importances;
          const explainColor = modelColor(explainData.model || activeModelKey);

          const featureImportances = rawImp
            ? Object.entries(rawImp).map(([feature, importance]) => ({
                feature: formatFeatureName(feature),
                rawFeature: feature,
                importance: Math.abs(Number(importance)),
              })).sort((a, b) => b.importance - a.importance)
            : (listImp || []).map((item) => ({
                feature: formatFeatureName(item.feature),
                rawFeature: item.feature,
                importance: Math.abs(Number(item.importance)),
              })).sort((a, b) => b.importance - a.importance);

          if (featureImportances.length === 0) {
            return (
              <EmptyState
                compact
                icon="◎"
                title="No feature importances returned"
                description={`No feature importances were returned for model ${explainData.model}.`}
              />
            );
          }

          return (
            <div>
              <div style={{ fontSize: 13, color: COLORS.text.secondary, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span>
                  Top feature drivers for model{' '}
                  <span style={{ color: explainColor, fontWeight: 700, textTransform: 'capitalize' }}>
                    {explainData.model?.replace('_', ' ')}
                  </span>:
                </span>
                {explainData.dataset_context && (
                  <span style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: COLORS.success, background: alpha(COLORS.success, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                    Verified Dataset: {explainData.dataset_context.dataset_id} (#{explainData.dataset_context.dataset_hash})
                  </span>
                )}
              </div>

              {explainData.natural_language_explanation && (
                <div style={{ background: COLORS.bg.dark, border: `1px solid ${alpha(explainColor, '44')}`, borderRadius: 8, padding: '10px 14px', fontSize: 12, color: COLORS.text.primary, marginBottom: 16, lineHeight: 1.5 }}>
                  <strong style={{ color: explainColor }}>Attribution Summary:</strong> {explainData.natural_language_explanation}
                </div>
              )}

              <ResponsiveContainer width="100%" height={Math.max(240, featureImportances.slice(0, 10).length * 32)}>
                <BarChart
                  layout="vertical"
                  data={featureImportances.slice(0, 10)}
                  margin={{ top: 5, right: 30, left: 130, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} />
                  <XAxis type="number" tick={{ fill: COLORS.text.muted, fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="feature"
                    tick={{ fill: COLORS.text.primary, fontSize: 11 }}
                    width={120}
                  />
                  <Tooltip contentStyle={customTooltipStyle} formatter={(val) => [formatNumber(val, 4), explainData?.is_native ? 'Importance' : 'Mean |SHAP|']} />
                  <Bar dataKey="importance" fill={explainColor} radius={[0, 4, 4, 0]}>
                    {featureImportances.slice(0, 10).map((_, i) => (
                      <Cell key={i} fill={explainColor} fillOpacity={i < 3 ? 1 : 0.72} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          );

        })() : (
          <EmptyState
            compact
            icon="◎"
            title="SHAP attributions not yet computed"
            description={`Click "${domain === 'electricity' ? 'Compute Detailed SHAP' : 'Recompute SHAP'}" to inspect feature drivers.`}
          />
        )}
      </div>
    </div>
  );
}
