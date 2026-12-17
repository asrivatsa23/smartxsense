import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  uploadHolidayCalendar,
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
import { useToast } from "../common/ToastContext";
import { RunningLabel } from "../common/Spinner";
import {
  EXPLAINABLE_TREE_MODELS,
  MODEL_PILL_OPTIONS,
  DOMAIN_CONTEXTS,
  formatTimestamp,
} from './forecastFormatters';
import DatasetProfileAndGeoPanel from './DatasetProfileAndGeoPanel';
import DatasetUploadPanel from './DatasetUploadPanel';
import ForecastKpiGrid from './ForecastKpiGrid';
import AiExplanationCard from './AiExplanationCard';
import ForecastChartsPanel from './ForecastChartsPanel';
import WhatIfScenarioPanel from './WhatIfScenarioPanel';
import CalendarEffectsPanel from './CalendarEffectsPanel';
import ForecastHistoryPanel from './ForecastHistoryPanel';
import ModelLeaderboardPanel from './ModelLeaderboardPanel';
import ShapDriversPanel from './ShapDriversPanel';
import AutoSelectExplanationCard from './AutoSelectExplanationCard';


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
  const [datasetRegion, setDatasetRegion] = useState('auto');
  const [customHolidays, setCustomHolidays] = useState([]);
  const [customHolidayFileName, setCustomHolidayFileName] = useState('');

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
  const [intervalLevel, setIntervalLevel] = useState(0.9);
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
    setCustomHolidays([]);
    setCustomHolidayFileName('');
    setDatasetRegion('auto');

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
    setCustomHolidays([]);
    setCustomHolidayFileName('');
    setDatasetRegion('auto');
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
    overrideIntervalLevel = undefined,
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
        includeIntervals: true,
        intervalLevel: overrideIntervalLevel ?? intervalLevel,
        selectionMethod: targetModel === 'auto_select' ? 'validation_rmse' : undefined,
        forceRetrain,
        datasetRegion: datasetRegion && datasetRegion !== 'auto' ? datasetRegion : undefined,
        customHolidays,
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
        includeIntervals: true,
        intervalLevel,
        datasetRegion: datasetRegion && datasetRegion !== 'auto' ? datasetRegion : undefined,
        customHolidays,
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
    setUploadedDatasetId(null);
    setUploadInfo(null);
    setUploadValidation(null);
    setUploadProcess(null);
    setUploadError(null);
    setUploadFile(null);
    const demoId = domain === 'retail' ? 'demo_retail' : 'demo_electricity';
    showToast({ type: 'info', message: `Switched back to built-in ${domain} demo dataset.` });
    handleDatasetChange(demoId, domain);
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
      if (err?.status !== 422) {
        console.error('Validate step error:', err);
      }
      const errAudit = err?.raw?.errors?.column_audit || err?.raw?.data?.column_audit || null;
      const errLogs = err?.raw?.errors?.schema || [err?.message || 'Dataset validation failed.'];
      setUploadValidation({
        is_valid: false,
        column_audit: errAudit,
        validation_logs: errLogs,
      });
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
        datasetRegion: datasetRegion && datasetRegion !== 'auto' ? datasetRegion : 'other',
        customHolidays,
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

  const handleCustomHolidayFileSelect = async (file) => {
    if (!file) return;
    setUploadError(null);
    try {
      const targetId = uploadedDatasetId || selectedDatasetId || `demo_${uploadDomain}`;
      const res = await uploadHolidayCalendar({
        datasetId: targetId,
        file,
        datasetRegion: !datasetRegion || datasetRegion === 'auto' || datasetRegion === 'other' ? 'custom' : datasetRegion,
      });
      setCustomHolidays(res.custom_holidays || []);
      setCustomHolidayFileName(file.name);
      if (!datasetRegion || datasetRegion === 'auto' || datasetRegion === 'other') setDatasetRegion('custom');
      showToast({
        type: 'success',
        message: `Loaded ${(res.custom_holidays || []).length} custom holidays from ${file.name}.`,
      });
    } catch (err) {
      const msg = err?.raw?.message || err?.message || 'Unable to parse custom holiday file.';
      setUploadError(msg);
      showToast({ type: 'error', title: 'Custom Holiday Calendar Error', message: msg });
    }
  };

  const handleClearCustomHolidays = () => {
    setCustomHolidays([]);
    setCustomHolidayFileName('');
    if (datasetRegion === 'custom') setDatasetRegion('auto');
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
      intervalBand: lower !== null && upper !== null ? [lower, upper] : null,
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
                border: `1px solid ${COLORS.bg.controlBorder}`,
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
              const applicabilityMap = forecastData?.model_applicability || uploadProcess?.model_applicability || compareData?.model_applicability || null;
              const modelApp = applicabilityMap?.[opt.key];
              const isIneligible = Boolean(modelApp && modelApp.eligible === false);
              const pillTitle = isIneligible
                ? `${opt.label} unavailable: ${modelApp.reason || 'dataset requirements not met'}`
                : opt.title;
              return (
                <button
                  key={opt.key}
                  type="button"
                  data-model-pill={opt.key}
                  className={`sx-pill ${selected ? 'is-active' : ''}`}
                  aria-pressed={selected}
                  title={pillTitle}
                  onClick={() => {
                    setModel(opt.key);
                    handleRunForecast(opt.key, domain);
                  }}
                  style={{
                    borderColor: selected ? color : undefined,
                    background: selected ? alpha(color, '1C') : undefined,
                    opacity: isIneligible ? 0.62 : 1,
                  }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
                  <span>{opt.label}{isIneligible ? ' (N/A)' : ''}</span>
                </button>
              );
            })}
          </div>
        </div>

        <DatasetProfileAndGeoPanel
          selectedDatasetId={selectedDatasetId}
          domain={domain}
          datasetProfile={datasetProfile}
          profileLoading={profileLoading}
          profileError={profileError}
          selectedTargetOverride={selectedTargetOverride}
          setSelectedTargetOverride={setSelectedTargetOverride}
          loadDatasetProfile={loadDatasetProfile}
          geoMeta={geoMeta}
          geoFilters={geoFilters}
          selectedLocation={selectedLocation}
          handleLocationChange={handleLocationChange}
        />

        <DatasetUploadPanel
          sectionUploadRef={sectionUploadRef}
          uploadFile={uploadFile}
          setUploadFile={setUploadFile}
          uploadDomain={uploadDomain}
          setUploadDomain={setUploadDomain}
          datasetRegion={datasetRegion}
          setDatasetRegion={setDatasetRegion}
          customHolidays={customHolidays}
          customHolidayFileName={customHolidayFileName}
          onCustomHolidayFileSelect={handleCustomHolidayFileSelect}
          onClearCustomHolidays={handleClearCustomHolidays}
          uploadLoading={uploadLoading}
          uploadStepBusy={uploadStepBusy}
          uploadInfo={uploadInfo}
          uploadValidation={uploadValidation}
          uploadProcess={uploadProcess}
          uploadedDatasetId={uploadedDatasetId}
          selectedDatasetId={selectedDatasetId}
          customFeaturesDir={customFeaturesDir}
          setUploadedDatasetId={setUploadedDatasetId}
          setUploadInfo={setUploadInfo}
          setUploadValidation={setUploadValidation}
          setUploadProcess={setUploadProcess}
          setUploadError={setUploadError}
          handleUseDemoDataset={handleUseDemoDataset}
          handleUploadStep={handleUploadStep}
          handleValidateStep={handleValidateStep}
          handlePreprocessStep={handlePreprocessStep}
          handleUploadAndPrepare={handleUploadAndPrepare}
        />

        {/* ─── Auto Select Explanation Banner + Ranked Chart ─── */}
        {autoSelectedModel !== 'n/a' && (
          <AutoSelectExplanationCard
            autoSelectedModel={autoSelectedModel}
            compareData={compareData}
            domain={domain}
            datasetId={selectedDatasetId}
            featuresDir={customFeaturesDir}
            location={selectedLocation}
            geoFilters={geoFilters}
            target={selectedTargetOverride}
          />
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
        <div style={{ background: alpha(COLORS.error, '18'), border: `1px solid ${alpha(COLORS.error, '44')}`, borderRadius: 12, padding: '16px 20px', color: COLORS.error, fontSize: 14, fontWeight: 600 }}>
          ⚠️ {formatUserFacingError(forecastError, geoMeta, selectedLocation)}
        </div>
      )}

      <ForecastKpiGrid
        domain={domain}
        forecastData={forecastData}
        futureData={futureData}
        compareData={compareData}
        chartLength={chartData.length}
        activeModelKey={activeModelKey}
        forecastLoading={forecastLoading}
        exportMenuRef={exportMenuRef}
        exportMenuOpen={exportMenuOpen}
        setExportMenuOpen={setExportMenuOpen}
        exportStatus={exportStatus}
        handleExport={handleExport}
        handleExportChartPng={handleExportChartPng}
        handleCopySummary={handleCopySummary}
      />

      <AiExplanationCard forecastData={forecastData} />

      <ForecastChartsPanel
        sectionForecastRef={sectionForecastRef}
        forecastChartWrapRef={forecastChartWrapRef}
        domain={domain}
        model={model}
        activeModelKey={activeModelKey}
        datasetId={selectedDatasetId}
        featuresDir={getActiveFeaturesDir()}
        geoFilters={geoFilters}
        target={selectedTargetOverride}
        selectedLocation={selectedLocation}
        forecastData={forecastData}
        rangedSeries={rangedSeries}
        hasChartIntervals={hasChartIntervals}
        intervalLevel={intervalLevel}
        onIntervalLevelChange={(lvl) => {
          setIntervalLevel(lvl);
          handleRunForecast(model, domain, undefined, false, undefined, undefined, undefined, undefined, lvl);
        }}
        lastActualPoint={lastActualPoint}
        chartRange={chartRange}
        setChartRange={setChartRange}
        brushWindow={brushWindow}
        setBrushWindow={setBrushWindow}
        forecastLoading={forecastLoading}
        handleRunForecast={handleRunForecast}
        futureModel={futureModel}
        setFutureModel={setFutureModel}
        futureHorizon={futureHorizon}
        setFutureHorizon={setFutureHorizon}
        futureLoading={futureLoading}
        futureData={futureData}
        futureChartData={futureChartData}
        isFutureModelSupported={isFutureModelSupported}
        setFutureError={setFutureError}
        handleRunFutureForecast={handleRunFutureForecast}
        handleExport={handleExport}
      />

      <WhatIfScenarioPanel
        domain={domain}
        activeModelKey={activeModelKey}
        datasetId={selectedDatasetId}
        target={selectedTargetOverride}
        selectedLocation={selectedLocation}
        geoFilters={geoFilters}
        featuresDir={getActiveFeaturesDir()}
        forecastData={forecastData}
      />

      <CalendarEffectsPanel
        domain={domain}
        datasetId={selectedDatasetId}
        target={selectedTargetOverride}
        selectedLocation={selectedLocation}
        geoFilters={geoFilters}
        featuresDir={getActiveFeaturesDir()}
        datasetRegion={datasetRegion}
        setDatasetRegion={setDatasetRegion}
        customHolidays={customHolidays}
        setCustomHolidays={setCustomHolidays}
        customHolidayFileName={customHolidayFileName}
        setCustomHolidayFileName={setCustomHolidayFileName}
        initialCalendarEffects={forecastData?.calendar_effects || null}
        activeModelKey={activeModelKey}
        forecastData={forecastData}
        explainData={explainData}
        explainLoading={explainLoading}
        isExplainableModel={isExplainableModel}
        isMultiCity={Boolean(geoMeta?.has_geography && ((geoMeta?.levels?.cities?.length || 0) > 1 || (geoMeta?.available_locations?.length || 0) > 1))}
      />

      <ForecastHistoryPanel
        filteredHistoryRuns={filteredHistoryRuns}
        historyDomainFilter={historyDomainFilter}
        setHistoryDomainFilter={setHistoryDomainFilter}
        historyTypeFilter={historyTypeFilter}
        setHistoryTypeFilter={setHistoryTypeFilter}
        historyLoading={historyLoading}
        historyError={historyError}
        compareRunIds={compareRunIds}
        setCompareRunIds={setCompareRunIds}
        runCompareLoading={runCompareLoading}
        runCompareReports={runCompareReports}
        setRunCompareReports={setRunCompareReports}
        toggleRunSelection={toggleRunSelection}
        handleCompareTwoRuns={handleCompareTwoRuns}
        loadForecastHistory={loadForecastHistory}
      />

      <ModelLeaderboardPanel
        domain={domain}
        compareData={compareData}
        compareLoading={compareLoading}
        handleCompareModels={handleCompareModels}
        setModel={setModel}
        handleRunForecast={handleRunForecast}
      />

      <ShapDriversPanel
        sectionExplainRef={sectionExplainRef}
        domain={domain}
        activeModelKey={activeModelKey}
        forecastData={forecastData}
        explainData={explainData}
        explainLoading={explainLoading}
        isExplainableModel={isExplainableModel}
        getActiveFeaturesDir={getActiveFeaturesDir}
        geoFilters={geoFilters}
        selectedLocation={selectedLocation}
        selectedDatasetId={selectedDatasetId}
        fetchExplainability={fetchExplainability}
        onNavigateXai={onNavigateXai}
      />
    </div>
  );
}
