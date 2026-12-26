import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from 'recharts';
import {
  explainForecast,
  fetchLlmExplanation,
  fetchLlmStatus,
  fetchDatasets,
  DOMAIN_FEATURE_ARTIFACTS,
} from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { formatUserFacingError, isApplicabilityNaError } from '../../utils/applicabilityPresentation';
import {
  buildWhyForecastSummary,
  computeShapLimeAgreement,
  groupFeatureAttributions,
} from '../../utils/explainabilityAnalytics';
import { formatFeatureName, formatNumber, formatTimestamp, renderMarkdownExplanation } from '../forecasting/forecastFormatters';
import GlossaryTerm from '../common/GlossaryTerm';
import { useToast } from '../common/ToastContext';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';
import {
  CHART_AXIS_TICK,
  CHART_CATEGORY_TICK,
  CHART_GRID_PROPS,
  CHART_REFERENCE_LINE_COLOR,
  ChartTooltip,
  getChartTooltipProps,
} from '../charts/chartTheme';

const EXPLAINABLE_MODELS = [
  {
    key: 'random_forest',
    label: 'Random Forest',
    modes: ['shap_global', 'shap_local', 'lime', 'shap_vs_lime'],
    note: 'Supports global & local TreeSHAP, Tabular LIME, and side-by-side SHAP vs LIME agreement.',
  },
  {
    key: 'xgboost',
    label: 'XGBoost',
    modes: ['shap_global', 'shap_local', 'lime', 'shap_vs_lime'],
    note: 'Supports global & local TreeSHAP, Tabular LIME, and side-by-side SHAP vs LIME agreement.',
  },
  {
    key: 'trend_xgboost',
    label: 'Trend XGBoost',
    modes: ['shap_global', 'shap_local', 'lime', 'shap_vs_lime'],
    note: 'Supports TreeSHAP (including baseline trend & AR attributions) and Tabular LIME on hourly domains.',
  },
  {
    key: 'hybrid',
    label: 'Hybrid Ensemble',
    modes: ['shap_global', 'shap_local'],
    note: 'Combines TreeSHAP attributions across ensemble tree components weighted by validation RMSE. LIME & SHAP vs LIME are disabled for composite ensembles.',
  },
];

const MODE_OPTIONS = [
  { id: 'shap_global', label: 'SHAP (Global)', method: 'shap', explanationType: 'global' },
  { id: 'shap_local', label: 'SHAP (Local Waterfall)', method: 'shap', explanationType: 'local' },
  { id: 'lime', label: 'LIME (Local Sample)', method: 'lime', explanationType: 'local' },
  { id: 'shap_vs_lime', label: 'SHAP vs LIME', method: 'both', explanationType: 'local' },
];

function parseAttributions(res, methodKey, isLocal) {
  if (!res) return [];

  if (methodKey === 'lime' && Array.isArray(res.feature_attributions) && res.feature_attributions.length > 0) {
    return res.feature_attributions
      .map((item) => {
        const val = Number(item.weight ?? item.importance ?? 0);
        return {
          feature: String(item.rule || item.feature || ''),
          rawFeature: String(item.rule || item.feature || ''),
          value: val,
          absValue: Math.abs(val),
          sampleValue: null,
        };
      })
      .sort((a, b) => b.absValue - a.absValue);
  }

  if (isLocal && res.shap_contributions && Object.keys(res.shap_contributions).length > 0) {
    return Object.entries(res.shap_contributions)
      .map(([feature, contrib]) => {
        const val = Number(contrib);
        return {
          feature: formatFeatureName(feature),
          rawFeature: feature,
          value: val,
          absValue: Math.abs(val),
          sampleValue: res.feature_values?.[feature] ?? null,
        };
      })
      .sort((a, b) => b.absValue - a.absValue);
  }

  if (Array.isArray(res.features) && res.features.length > 0) {
    return res.features
      .map((item) => {
        const signed = item.shap_value ?? item.weight ?? item.contribution ?? item.importance ?? item.value ?? 0;
        const num = Number(signed);
        return {
          feature: formatFeatureName(item.feature || item.name),
          rawFeature: String(item.feature || item.name || ''),
          value: isLocal ? num : Math.abs(num),
          absValue: Math.abs(num),
          sampleValue: item.value ?? res.feature_values?.[item.feature] ?? null,
        };
      })
      .sort((a, b) => b.absValue - a.absValue);
  }

  const fallbackMap = res.feature_importance || res.local_attributions || res.global_feature_importance;
  if (fallbackMap && Object.keys(fallbackMap).length > 0) {
    return Object.entries(fallbackMap)
      .map(([feature, val]) => {
        const num = Number(val);
        return {
          feature: formatFeatureName(feature),
          rawFeature: feature,
          value: isLocal ? num : Math.abs(num),
          absValue: Math.abs(num),
          sampleValue: res.feature_values?.[feature] ?? null,
        };
      })
      .sort((a, b) => b.absValue - a.absValue);
  }

  if (Array.isArray(res.feature_importances) && res.feature_importances.length > 0) {
    return res.feature_importances
      .map((item) => {
        const num = Math.abs(Number(item.importance ?? 0));
        return {
          feature: formatFeatureName(item.feature),
          rawFeature: String(item.feature || ''),
          value: num,
          absValue: num,
          sampleValue: null,
        };
      })
      .sort((a, b) => b.absValue - a.absValue);
  }

  return [];
}

export default function ExplainabilityPage({
  initialDomain = null,
  initialDatasetId = null,
  initialModel = null,
  navigationNonce = 0,
} = {}) {
  const { showToast } = useToast();
  const [domain, setDomain] = useState(initialDomain || 'retail');
  const [datasets, setDatasets] = useState([]);
  const [datasetId, setDatasetId] = useState(initialDatasetId || (initialDomain === 'electricity' ? 'demo_electricity' : 'demo_retail'));
  const [model, setModel] = useState(() => {
    if (initialModel && EXPLAINABLE_MODELS.some((m) => m.key === initialModel)) {
      return initialModel;
    }
    return 'random_forest';
  });
  const [mode, setMode] = useState('shap_global');
  const [sampleIndex, setSampleIndex] = useState(0);
  const [featureViewMode, setFeatureViewMode] = useState('individual'); // 'individual' | 'grouped'

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [data, setData] = useState(null);
  const [compareLimeData, setCompareLimeData] = useState(null);
  const [sampleTimestamps, setSampleTimestamps] = useState([]);
  const [sampleSeriesLabels, setSampleSeriesLabels] = useState([]);

  const [llmStatus, setLlmStatus] = useState({ provider: 'none', reachable: false, model: null });
  const [llmLoading, setLlmLoading] = useState(false);
  const [llmNarrative, setLlmNarrative] = useState(null);

  const selectedModelMeta = EXPLAINABLE_MODELS.find((m) => m.key === model) || EXPLAINABLE_MODELS[0];
  const activeModeOpt = MODE_OPTIONS.find((m) => m.id === mode) || MODE_OPTIONS[0];
  const activeColor = modelColor(model);
  const isLocal = activeModeOpt.explanationType === 'local';
  const isComparisonMode = mode === 'shap_vs_lime';
  const llmAvailable = Boolean(llmStatus?.provider && llmStatus.provider !== 'none' && llmStatus.reachable);

  const loadCapabilities = useCallback(async () => {
    try {
      const status = await fetchLlmStatus();
      setLlmStatus(status || { provider: 'none', reachable: false, model: null });
    } catch {
      setLlmStatus({ provider: 'none', reachable: false, model: null });
    }
  }, []);

  const loadDomainDatasets = useCallback(async (targetDomain, preferredDatasetId = null) => {
    try {
      const res = await fetchDatasets(targetDomain);
      const list = res?.datasets || [];
      setDatasets(list);
      const demoId = targetDomain === 'electricity' ? 'demo_electricity' : 'demo_retail';
      const preferred = (preferredDatasetId && list.find((d) => d.dataset_id === preferredDatasetId))
        || list.find((d) => d.dataset_id === demoId)
        || list[0];
      setDatasetId(preferred ? preferred.dataset_id : (preferredDatasetId || demoId));
    } catch {
      const demoId = targetDomain === 'electricity' ? 'demo_electricity' : 'demo_retail';
      setDatasets([]);
      setDatasetId(preferredDatasetId || demoId);
    }
  }, []);

  useEffect(() => {
    loadCapabilities();
  }, [loadCapabilities]);

  const appliedNavNonceRef = useRef(0);
  useEffect(() => {
    if (navigationNonce > 0 && navigationNonce !== appliedNavNonceRef.current && initialDomain) {
      appliedNavNonceRef.current = navigationNonce;
      setDomain(initialDomain);
      if (initialModel) {
        const matched = EXPLAINABLE_MODELS.find((m) => m.key === initialModel);
        if (matched) {
          setModel(matched.key);
          if (!matched.modes.includes(mode)) {
            setMode(matched.modes[0]);
          }
        }
      }
      setData(null);
      setCompareLimeData(null);
      setErrorMsg(null);
      setLlmNarrative(null);
      loadDomainDatasets(initialDomain, initialDatasetId);
      return;
    }
    loadDomainDatasets(domain);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain, navigationNonce, initialDomain, initialDatasetId, initialModel, loadDomainDatasets]);

  const handleDomainSwitch = (nextDomain) => {
    setDomain(nextDomain);
    setData(null);
    setCompareLimeData(null);
    setSampleTimestamps([]);
    setSampleSeriesLabels([]);
    setErrorMsg(null);
    setLlmNarrative(null);
    setSampleIndex(0);
  };

  const handleSelectModel = (nextModelKey) => {
    setModel(nextModelKey);
    setErrorMsg(null);
    const meta = EXPLAINABLE_MODELS.find((m) => m.key === nextModelKey);
    if (meta && !meta.modes.includes(mode)) {
      setMode(meta.modes[0]);
    }
  };

  const runExplain = async (overrideIdx = sampleIndex) => {
    setLoading(true);
    setErrorMsg(null);
    setCompareLimeData(null);
    const safeIdx = Math.max(0, Number.parseInt(String(overrideIdx), 10) || 0);
    const activeDs = datasets.find((d) => d.dataset_id === datasetId);
    const featuresDir = activeDs?.features_dir || (!datasetId || datasetId.startsWith('demo_') ? DOMAIN_FEATURE_ARTIFACTS[domain] : undefined);

    try {
      if (mode === 'shap_vs_lime') {
        const [shapRes, limeRes] = await Promise.all([
          explainForecast({
            domain,
            model,
            datasetId,
            featuresDir,
            explanationType: 'local',
            method: 'shap',
            sampleIndex: safeIdx,
          }),
          explainForecast({
            domain,
            model,
            datasetId,
            featuresDir,
            explanationType: 'local',
            method: 'lime',
            sampleIndex: safeIdx,
          }),
        ]);
        setData(shapRes);
        setCompareLimeData(limeRes);
        if (Array.isArray(shapRes?.sample_timestamps) && shapRes.sample_timestamps.length > 0) {
          setSampleTimestamps(shapRes.sample_timestamps);
        }
        if (Array.isArray(shapRes?.sample_series_labels)) {
          setSampleSeriesLabels(shapRes.sample_series_labels);
        }
        showToast({
          type: 'success',
          message: `Computed side-by-side SHAP & LIME comparison for ${selectedModelMeta.label} (Sample #${safeIdx}).`,
        });
      } else {
        const res = await explainForecast({
          domain,
          model,
          datasetId,
          featuresDir,
          explanationType: activeModeOpt.explanationType,
          method: activeModeOpt.method,
          sampleIndex: isLocal ? safeIdx : 0,
        });
        setData(res);
        if (Array.isArray(res?.sample_timestamps) && res.sample_timestamps.length > 0) {
          setSampleTimestamps(res.sample_timestamps);
        }
        if (Array.isArray(res?.sample_series_labels)) {
          setSampleSeriesLabels(res.sample_series_labels);
        }
        showToast({
          type: 'success',
          message: `Computed ${activeModeOpt.method.toUpperCase()} (${activeModeOpt.explanationType}) explanation for ${selectedModelMeta.label}.`,
        });
      }
    } catch (err) {
      setData(null);
      setCompareLimeData(null);
      const friendly = isApplicabilityNaError(err.message)
        ? formatUserFacingError(err.message)
        : (err.message || 'Explainability request failed.');
      setErrorMsg(friendly);
      showToast({
        type: isApplicabilityNaError(err.message) ? 'warning' : 'error',
        title: isApplicabilityNaError(err.message) ? 'Model Applicability Notice' : 'Explainability Error',
        message: friendly,
      });
    } finally {
      setLoading(false);
    }
  };

  const runLlmNarrative = async () => {
    setLlmLoading(true);
    try {
      const activeDs = datasets.find((d) => d.dataset_id === datasetId);
      const featuresDir = activeDs?.features_dir || (!datasetId || datasetId.startsWith('demo_') ? DOMAIN_FEATURE_ARTIFACTS[domain] : undefined);
      const res = await fetchLlmExplanation({
        domain,
        model,
        datasetId,
        featuresDir,
      });
      setLlmNarrative(res);
      const provLabel = res?.provider && res.provider !== 'deterministic'
        ? `${res.provider}${res?.model ? ` (${res.model})` : ''}`
        : 'deterministic template fallback';
      showToast({
        type: res?.fallback_used ? 'info' : 'success',
        message: `Generated forecast narrative via ${provLabel}.`,
      });
    } catch (err) {
      const friendly = isApplicabilityNaError(err.message)
        ? formatUserFacingError(err.message)
        : (err.message || 'Narrative generation failed.');
      showToast({ type: 'warning', title: 'AI Narrative Unavailable', message: friendly });
    } finally {
      setLlmLoading(false);
    }
  };

  const primaryMethodKey = activeModeOpt.method === 'both' ? 'shap' : activeModeOpt.method;
  const attributions = useMemo(
    () => parseAttributions(data, primaryMethodKey, isLocal),
    [data, primaryMethodKey, isLocal],
  );
  const limeCompareAttrs = useMemo(
    () => (isComparisonMode ? parseAttributions(compareLimeData, 'lime', true) : []),
    [isComparisonMode, compareLimeData],
  );

  const groupedAttributions = useMemo(
    () => groupFeatureAttributions(attributions),
    [attributions],
  );

  const agreementMetrics = useMemo(() => {
    if (!isComparisonMode || attributions.length === 0 || limeCompareAttrs.length === 0) return null;
    const knownRaw = attributions.map((a) => a.rawFeature);
    return computeShapLimeAgreement(attributions, limeCompareAttrs, knownRaw, 5);
  }, [isComparisonMode, attributions, limeCompareAttrs]);

  const maxValCount = Number(
    data?.validation_sample_count ?? data?.sample_count ?? sampleTimestamps.length ?? 0,
  );
  const activeSampleIdx = Number(data?.sample_index ?? sampleIndex);
  const activeTimestamp = data?.timestamp || sampleTimestamps[sampleIndex] || null;
  const activeSeriesLabel = data?.series_label || sampleSeriesLabels[sampleIndex] || null;
  const activeSampleDisplay = activeTimestamp
    ? (activeSeriesLabel ? `${activeTimestamp} · ${activeSeriesLabel}` : activeTimestamp)
    : (activeSeriesLabel || null);
  const pickerSeriesLabel = sampleSeriesLabels[sampleIndex] || null;
  const formattedActiveTs = activeTimestamp ? formatTimestamp(activeTimestamp) : null;
  const activeUnits = data?.model_space_units === 'log1p' || data?.target_transform === 'log1p'
    ? 'log1p (model space)'
    : 'demand units';

  const whyForecast = useMemo(
    () => buildWhyForecastSummary({
      attributions,
      isLocal,
      sampleTimestamp: activeTimestamp,
      seriesLabel: activeSeriesLabel,
      sampleIndex: activeSampleIdx,
      model: data?.model || model,
      targetTransform: data?.target_transform || 'none',
    }),
    [attributions, isLocal, activeTimestamp, activeSeriesLabel, activeSampleIdx, data?.model, data?.target_transform, model],
  );

  const top = attributions.slice(0, 12);
  const hasSignedValues = isLocal && top.some((item) => item.value < 0 || item.value > 0);
  const topShapCmp = attributions.slice(0, 10);
  const topLimeCmp = limeCompareAttrs.slice(0, 10);

  const explanationSummary = data?.natural_language_explanation
    || (top.length
      ? `${top[0].feature} had the strongest influence (${formatNumber(top[0].value, 4)})${top.length > 1 ? `, followed by ${top.slice(1, 3).map((item) => item.feature).join(' and ')}` : ''}. Attributions reflect association, not causality.`
      : null);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
          Explainable AI
        </h2>
        <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span>Inspect global &amp; local attributions directly from fitted demand models.</span>
          <GlossaryTerm term="SHAP" />
          <GlossaryTerm term="LIME" />
          <GlossaryTerm term="Baseline Value" />
          <GlossaryTerm term="Lag" />
        </p>
      </div>

      {/* ─── "Why this forecast?" Always-Shown Deterministic Card ─── */}
      <div
        className="sx-card"
        aria-label="Why this forecast summary"
        style={{
          padding: 18,
          borderColor: alpha(activeColor, '55'),
          background: `linear-gradient(180deg, ${alpha(activeColor, '0D')} 0%, var(--bg-card) 100%)`,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 16 }}>💡</span>
            <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: COLORS.text.primary }}>
              Why this forecast?
            </h3>
            {formattedActiveTs && isLocal && (
              <span style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: activeColor, background: alpha(activeColor, '1A'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(activeColor, '44')}` }}>
                Sample #{activeSampleIdx} · {activeSampleDisplay}
              </span>
            )}
          </div>
          <span style={{ fontSize: 11, color: COLORS.text.muted, fontFamily: 'var(--font-mono)' }}>
            {llmAvailable
              ? `Deterministic SHAP + ${llmStatus.provider}${llmStatus.model ? ` (${llmStatus.model})` : ''}`
              : 'Deterministic SHAP Template'}
          </span>
        </div>

        <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary }}>
          {whyForecast.headline}
        </div>
        <div style={{ fontSize: 13, color: COLORS.text.secondary, lineHeight: 1.55 }}>
          {llmAvailable && llmNarrative?.why_forecast ? llmNarrative.why_forecast : whyForecast.text}
        </div>

        {(whyForecast.upDrivers.length > 0 || whyForecast.downDrivers.length > 0) && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 2 }}>
            {whyForecast.upDrivers.map((d) => (
              <span
                key={`up-${d.feature}`}
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  color: COLORS.success,
                  background: alpha(COLORS.success, '16'),
                  border: `1px solid ${alpha(COLORS.success, '44')}`,
                }}
              >
                ▲ {d.feature}: {isLocal ? `+${formatNumber(d.value, 4)}` : formatNumber(d.absValue, 4)}
              </span>
            ))}
            {whyForecast.downDrivers.map((d) => (
              <span
                key={`dn-${d.feature}`}
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  color: COLORS.error,
                  background: alpha(COLORS.error, '16'),
                  border: `1px solid ${alpha(COLORS.error, '44')}`,
                }}
              >
                ▼ {d.feature}: {formatNumber(d.value, 4)}
              </span>
            ))}
          </div>
        )}

        {!llmAvailable && (
          <div style={{ fontSize: 11.5, color: COLORS.text.muted }}>
            Optional AI narrative is hidden because no active LLM provider is reachable (<code>provider: {llmStatus?.provider || 'none'}</code>). Start Ollama or set <code>GROQ_API_KEY</code> in Settings; all explanations above come strictly from deterministic SHAP/LIME calculations.
          </div>
        )}
      </div>

      {/* ─── Controls Card ─── */}
      <div className="sx-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
              Domain
            </div>
            <div className="sx-segmented" role="group" aria-label="Explainability domain">
              {[
                { id: 'retail', label: 'Retail' },
                { id: 'electricity', label: 'Electricity' },
              ].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`sx-seg-btn ${domain === d.id ? 'is-active' : ''}`}
                  aria-pressed={domain === d.id}
                  onClick={() => handleDomainSwitch(d.id)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ minWidth: 195, flex: '1 1 210px' }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
              Active Dataset
            </label>
            <select
              aria-label="Explainability dataset"
              value={datasetId}
              onChange={(e) => {
                setDatasetId(e.target.value);
                setData(null);
                setCompareLimeData(null);
                setSampleTimestamps([]);
                setSampleSeriesLabels([]);
                setErrorMsg(null);
              }}
              style={{
                width: '100%',
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.controlBorder}`,
                borderRadius: 10,
                padding: '9px 12px',
                color: COLORS.text.primary,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {datasets.length === 0 ? (
                <option value={datasetId}>{domain === 'electricity' ? 'Electricity Demo (Demo)' : 'Retail Demo (Demo)'}</option>
              ) : (
                datasets.map((d) => (
                  <option key={d.dataset_id} value={d.dataset_id}>
                    {d.filename || d.dataset_id} {d.is_demo ? '(Demo)' : '(Uploaded)'}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
              Attribution Method
            </div>
            <div className="sx-segmented" role="group" aria-label="Attribution method">
              {MODE_OPTIONS.map((mOpt) => {
                const supported = selectedModelMeta.modes.includes(mOpt.id);
                return (
                  <button
                    key={mOpt.id}
                    type="button"
                    disabled={!supported}
                    className={`sx-seg-btn ${mode === mOpt.id ? 'is-active' : ''}`}
                    aria-pressed={mode === mOpt.id}
                    title={!supported ? `${selectedModelMeta.label} does not support Tabular LIME` : mOpt.label}
                    onClick={() => {
                      setMode(mOpt.id);
                      setErrorMsg(null);
                    }}
                  >
                    {mOpt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {isLocal && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Sample Picker {maxValCount > 0 ? `(0–${maxValCount - 1})` : ''}
                {sampleTimestamps[sampleIndex]
                  ? ` · ${formatTimestamp(sampleTimestamps[sampleIndex])} (${sampleTimestamps[sampleIndex]})${pickerSeriesLabel ? ` · ${pickerSeriesLabel}` : ''}`
                  : ''}
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="sx-btn sx-btn-sm"
                  aria-label="Previous sample"
                  disabled={loading || sampleIndex <= 0}
                  onClick={() => setSampleIndex((prev) => Math.max(0, prev - 1))}
                >
                  −
                </button>
                <input
                  type="number"
                  aria-label="Validation sample index"
                  min={0}
                  max={maxValCount > 0 ? maxValCount - 1 : undefined}
                  value={sampleIndex}
                  onChange={(e) => setSampleIndex(Math.max(0, Number.parseInt(e.target.value, 10) || 0))}
                  style={{
                    width: 64,
                    textAlign: 'center',
                    background: COLORS.bg.dark,
                    border: `1px solid ${COLORS.bg.controlBorder}`,
                    borderRadius: 8,
                    padding: '6px 8px',
                    color: COLORS.text.primary,
                    fontWeight: 700,
                    fontSize: 13,
                    fontFamily: 'var(--font-mono)',
                  }}
                />
                <button
                  type="button"
                  className="sx-btn sx-btn-sm"
                  aria-label="Next sample"
                  disabled={loading || (maxValCount > 0 && sampleIndex >= maxValCount - 1)}
                  onClick={() => setSampleIndex((prev) => (maxValCount > 0 ? Math.min(maxValCount - 1, prev + 1) : prev + 1))}
                >
                  +
                </button>
                {sampleTimestamps.length > 0 && (
                  <select
                    aria-label="Validation sample date"
                    value={Math.min(sampleIndex, sampleTimestamps.length - 1)}
                    onChange={(e) => setSampleIndex(Number.parseInt(e.target.value, 10) || 0)}
                    style={{
                      background: COLORS.bg.dark,
                      border: `1px solid ${COLORS.bg.controlBorder}`,
                      borderRadius: 8,
                      padding: '6px 10px',
                      color: COLORS.text.primary,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    {sampleTimestamps.map((ts, idx) => (
                      <option key={`${idx}-${ts}`} value={idx}>
                        #{idx} — {ts}{sampleSeriesLabels[idx] ? ` · ${sampleSeriesLabels[idx]}` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="sx-btn sx-btn-primary"
              onClick={() => runExplain(sampleIndex)}
              disabled={loading}
            >
              {loading ? <RunningLabel label="Running..." /> : 'Run Explanation'}
            </button>
            {llmAvailable && (
              <button
                type="button"
                className="sx-btn"
                onClick={runLlmNarrative}
                disabled={llmLoading}
              >
                {llmLoading ? <RunningLabel label="Running..." /> : '✨ AI Narrative'}
              </button>
            )}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
            Explainable Model Family
          </div>
          <div className="sx-pill-group" role="group" aria-label="Explainable model selector">
            {EXPLAINABLE_MODELS.map((m) => {
              const c = modelColor(m.key);
              const selected = model === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  className={`sx-pill ${selected ? 'is-active' : ''}`}
                  aria-pressed={selected}
                  onClick={() => handleSelectModel(m.key)}
                  style={{ borderColor: selected ? c : undefined }}
                >
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: c }} />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
          <div style={{ marginTop: 10, fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.55 }}>
            <strong style={{ color: activeColor }}>{selectedModelMeta.label}:</strong> {selectedModelMeta.note}{' '}
            <span style={{ color: COLORS.text.muted }}>
              Sequence &amp; statistical models (LSTM, CNN-LSTM, ARIMA, SARIMA, Naive baselines) are omitted because exact TreeSHAP and Tabular LIME do not apply to recurrent states or univariate lag parameters.
            </span>
          </div>
        </div>
      </div>

      {errorMsg && !loading && (
        <div style={{ background: alpha(COLORS.warning, '16'), border: `1px solid ${alpha(COLORS.warning, '44')}`, borderRadius: 12, padding: '14px 18px', color: COLORS.warning, fontSize: 13.5, fontWeight: 600 }}>
          ⚠️ {errorMsg}
        </div>
      )}

      {loading && <CardSkeleton height={320} />}

      {!data && !loading && !errorMsg && (
        <EmptyState
          icon="◎"
          title="No explanation computed yet"
          description="Select a domain, dataset, explainable model, and method (Global SHAP, Local SHAP Waterfall, LIME, or SHAP vs LIME) above, then click Run Explanation."
        />
      )}

      {/* ─── Side-by-Side SHAP vs LIME View ─── */}
      {isComparisonMode && data && compareLimeData && !loading && (
        <div className="sx-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
                SHAP vs LIME Comparison — Sample #{activeSampleIdx}{activeSampleDisplay ? ` (${activeSampleDisplay})` : ''}
              </h3>
              <p style={{ margin: '3px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
                TreeSHAP units: <strong>{activeUnits}</strong> · LIME surrogate units: <strong>demand units</strong>
              </p>
            </div>
            {agreementMetrics && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 10px', borderRadius: 8, color: COLORS.success, background: alpha(COLORS.success, '18'), border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                  Top-{agreementMetrics.effectiveK} Overlap: {agreementMetrics.overlapCount}/{agreementMetrics.effectiveK} ({agreementMetrics.overlapPct ?? 0}%)
                </span>
                <span style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 10px', borderRadius: 8, color: COLORS.primary, background: alpha(COLORS.primary, '18'), border: `1px solid ${alpha(COLORS.primary, '44')}` }}>
                  Rank Corr (ρ): {agreementMetrics.rankCorrelation != null ? agreementMetrics.rankCorrelation.toFixed(3) : 'N/A'}
                </span>
                {agreementMetrics.signAgreementPct != null && (
                  <span style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 10px', borderRadius: 8, color: COLORS.warning, background: alpha(COLORS.warning, '18'), border: `1px solid ${alpha(COLORS.warning, '44')}` }}>
                    Sign Agreement: {agreementMetrics.signAgreementPct}%
                  </span>
                )}
              </div>
            )}
          </div>

          {agreementMetrics?.sharedTopFeatures?.length > 0 && (
            <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
              Agreed Top Features:{' '}
              <strong style={{ color: COLORS.text.primary }}>
                {agreementMetrics.sharedTopFeatures.map(formatFeatureName).join(', ')}
              </strong>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 11.5 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: COLORS.success, fontWeight: 700 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: COLORS.success, display: 'inline-block' }} />
              Positive contribution (+ raises prediction)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: COLORS.error, fontWeight: 700 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: COLORS.error, display: 'inline-block' }} />
              Negative contribution (− lowers prediction)
            </span>
          </div>

          <div className="sx-grid-2">
            <div style={{ background: COLORS.bg.dark, borderRadius: 12, padding: 14, border: `1px solid ${COLORS.bg.border}` }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginBottom: 8 }}>
                TreeSHAP Contributions ({activeUnits})
              </div>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart layout="vertical" data={topShapCmp} margin={{ top: 6, right: 18, left: 105, bottom: 6 }}>
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis type="number" tick={{ ...CHART_AXIS_TICK, fontSize: 10 }} />
                  <YAxis type="category" dataKey="feature" width={100} tick={{ ...CHART_CATEGORY_TICK, fontSize: 10.5 }} />
                  <Tooltip
                    {...getChartTooltipProps('bar-horizontal')}
                    content={<ChartTooltip colorResolver={(entry) => (Number(entry?.payload?.value) >= 0 ? COLORS.success : COLORS.error)} />}
                    formatter={(val) => [formatNumber(val, 4), `SHAP (${activeUnits})`]}
                  />
                  <ReferenceLine x={0} stroke={CHART_REFERENCE_LINE_COLOR} />
                  <Bar dataKey="value" name={`SHAP (${activeUnits})`} radius={4}>
                    {topShapCmp.map((entry, idx) => (
                      <Cell key={idx} fill={entry.value >= 0 ? COLORS.success : COLORS.error} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div style={{ background: COLORS.bg.dark, borderRadius: 12, padding: 14, border: `1px solid ${COLORS.bg.border}` }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginBottom: 8 }}>
                Tabular LIME Rule Weights (demand units)
              </div>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart layout="vertical" data={topLimeCmp} margin={{ top: 6, right: 18, left: 120, bottom: 6 }}>
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis type="number" tick={{ ...CHART_AXIS_TICK, fontSize: 10 }} />
                  <YAxis type="category" dataKey="feature" width={115} tick={{ ...CHART_CATEGORY_TICK, fontSize: 10 }} />
                  <Tooltip
                    {...getChartTooltipProps('bar-horizontal')}
                    content={<ChartTooltip colorResolver={(entry) => (Number(entry?.payload?.value) >= 0 ? COLORS.success : COLORS.error)} />}
                    formatter={(val) => [formatNumber(val, 4), 'LIME Weight']}
                  />
                  <ReferenceLine x={0} stroke={CHART_REFERENCE_LINE_COLOR} />
                  <Bar dataKey="value" name="LIME Weight" radius={4}>
                    {topLimeCmp.map((entry, idx) => (
                      <Cell key={idx} fill={entry.value >= 0 ? COLORS.success : COLORS.error} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* ─── Single Explanation View (Global SHAP, Local SHAP Waterfall, or LIME) ─── */}
      {data && !loading && (
        <div className="sx-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
                {isLocal
                  ? (activeModeOpt.method === 'lime'
                    ? `Local LIME Rules — Sample #${activeSampleIdx}${activeSampleDisplay ? ` (${activeSampleDisplay})` : ''}`
                    : `Local SHAP Waterfall — Sample #${activeSampleIdx}${activeSampleDisplay ? ` (${activeSampleDisplay})` : ''}`)
                  : `Global TreeSHAP Drivers — ${selectedModelMeta.label}`}
              </h3>
              <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 4, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <span>Units: <strong style={{ color: COLORS.text.primary }}>{activeModeOpt.method === 'lime' ? 'demand units' : activeUnits}</strong></span>
                <span>Scope: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{data.explanation_type || activeModeOpt.explanationType}</strong></span>
                <span>Samples: <strong style={{ color: COLORS.text.primary }}>{isLocal ? `Sample #${activeSampleIdx}${maxValCount > 0 ? ` of ${maxValCount}` : ''}` : (data.sample_count ?? '—')}</strong></span>
                <span>Domain: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{data.domain || domain}</strong></span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {activeModeOpt.method !== 'lime' && groupedAttributions.length > 0 && (
                <div className="sx-segmented" role="group" aria-label="Feature grouping toggle">
                  <button
                    type="button"
                    className={`sx-seg-btn ${featureViewMode === 'individual' ? 'is-active' : ''}`}
                    aria-pressed={featureViewMode === 'individual'}
                    onClick={() => setFeatureViewMode('individual')}
                  >
                    Individual Features
                  </button>
                  <button
                    type="button"
                    className={`sx-seg-btn ${featureViewMode === 'grouped' ? 'is-active' : ''}`}
                    aria-pressed={featureViewMode === 'grouped'}
                    onClick={() => setFeatureViewMode('grouped')}
                  >
                    Feature Groups
                  </button>
                </div>
              )}

              {data.consistency_status && (
                <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.success, background: alpha(COLORS.success, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                  Features Verified: {data.shap_features_count}/{data.model_features_count} · PII Excluded: {data.forbidden_features_count ?? 0}
                </span>
              )}
            </div>
          </div>

          {isLocal && (data.prediction != null || data.base_value != null || data.intercept != null) && (
            <div className="sx-kpi-grid">
              {data.base_value != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>
                    <GlossaryTerm term="Baseline Value" label={`Base Value E[f(x)] (${activeUnits})`} />
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.base_value, 4)}
                  </div>
                </div>
              )}

              {data.reconstructed_value != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>
                    Reconstructed ({activeUnits})
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.secondary, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.reconstructed_value, 4)}
                  </div>
                  {data.raw_prediction != null && (
                    <div style={{ fontSize: 10.5, color: COLORS.text.muted, marginTop: 2 }}>
                      Raw model: {formatNumber(data.raw_prediction, 4)} (diff {Math.abs(data.reconstructed_value - data.raw_prediction).toExponential(1)})
                    </div>
                  )}
                </div>
              )}

              {data.target_transform === 'log1p' && data.reconstructed_demand_value != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>
                    expm1(Reconstructed) (demand units)
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.success, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.reconstructed_demand_value, 3)}
                  </div>
                </div>
              )}

              {data.intercept != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>LIME Local Intercept (demand units)</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.intercept, 3)}
                  </div>
                </div>
              )}

              {data.prediction != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${alpha(activeColor, '55')}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>
                    Sample #{activeSampleIdx} Prediction (demand units)
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: activeColor, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.prediction, 3)}
                  </div>
                </div>
              )}
            </div>
          )}

          {data.status === 'unavailable' ? (
            <EmptyState
              compact
              icon="◎"
              title="Explanation unavailable"
              description={data.message || 'Backend reported explanation unavailable for this model configuration.'}
            />
          ) : top.length === 0 ? (
            <EmptyState
              compact
              icon="◎"
              title="No feature importances returned"
              description="The backend returned an empty attribution vector for this configuration."
            />
          ) : featureViewMode === 'grouped' && activeModeOpt.method !== 'lime' ? (
            <div aria-label="Grouped feature importance panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <ResponsiveContainer width="100%" height={Math.max(220, groupedAttributions.length * 36)}>
                <BarChart layout="vertical" data={groupedAttributions} margin={{ top: 8, right: 24, left: 120, bottom: 8 }}>
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis type="number" tick={CHART_AXIS_TICK} />
                  <YAxis type="category" dataKey="label" width={115} tick={{ ...CHART_CATEGORY_TICK, fontSize: 11.5 }} />
                  <Tooltip
                    {...getChartTooltipProps('bar-horizontal')}
                    content={<ChartTooltip colorResolver={() => modelColor(data.model || model)} />}
                    formatter={(val) => [formatNumber(val, 4), `Sum |SHAP| (${activeUnits})`]}
                  />
                  <Bar dataKey="importance" name={`Sum |SHAP| (${activeUnits})`} radius={[0, 4, 4, 0]}>
                    {groupedAttributions.map((_, idx) => (
                      <Cell key={idx} fill={modelColor(data.model || model)} fillOpacity={idx === 0 ? 1 : 0.78} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>

              <div className="sx-table-wrap">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                  <thead>
                    <tr style={{ color: COLORS.text.muted, borderBottom: `1px solid ${COLORS.bg.border}`, textAlign: 'left' }}>
                      <th style={{ padding: '8px 10px' }}>Feature Group</th>
                      <th style={{ padding: '8px 10px' }}>Total |SHAP| ({activeUnits})</th>
                      <th style={{ padding: '8px 10px' }}>Features</th>
                      <th style={{ padding: '8px 10px' }}>Top Members</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedAttributions.map((grp) => (
                      <tr key={grp.groupId} style={{ borderBottom: `1px solid ${alpha(COLORS.bg.border, '44')}` }}>
                        <td style={{ padding: '8px 10px', fontWeight: 700, color: COLORS.text.primary }}>{grp.label}</td>
                        <td style={{ padding: '8px 10px', fontFamily: 'var(--font-mono)', fontWeight: 700, color: activeColor }}>
                          {formatNumber(grp.importance, 4)}
                        </td>
                        <td style={{ padding: '8px 10px', color: COLORS.text.secondary }}>{grp.featureCount}</td>
                        <td style={{ padding: '8px 10px', color: COLORS.text.secondary }}>
                          {grp.topFeatures.map((f) => f.name).join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <>
              {hasSignedValues && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 11.5 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: COLORS.success, fontWeight: 700 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: COLORS.success, display: 'inline-block' }} />
                    Positive contribution (+ raises prediction)
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: COLORS.error, fontWeight: 700 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: COLORS.error, display: 'inline-block' }} />
                    Negative contribution (− lowers prediction)
                  </span>
                </div>
              )}
              <ResponsiveContainer width="100%" height={Math.max(280, top.length * 30)}>
                <BarChart layout="vertical" data={top} margin={{ top: 8, right: 24, left: 130, bottom: 18 }}>
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis
                    type="number"
                    tick={CHART_AXIS_TICK}
                    label={{
                      value: activeModeOpt.method === 'lime'
                        ? 'LIME Rule Weight (demand units)'
                        : (isLocal ? `Signed SHAP Contribution (${activeUnits})` : `Mean |SHAP| (${activeUnits})`),
                      position: 'insideBottom',
                      offset: -6,
                      fill: COLORS.text.muted,
                      fontSize: 10.5,
                    }}
                  />
                  <YAxis type="category" dataKey="feature" width={125} tick={CHART_CATEGORY_TICK} />
                  <Tooltip
                    {...getChartTooltipProps('bar-horizontal')}
                    content={
                      <ChartTooltip
                        colorResolver={(entry) => (hasSignedValues
                          ? (Number(entry?.payload?.value) >= 0 ? COLORS.success : COLORS.error)
                          : modelColor(data.model || model))}
                      />
                    }
                    formatter={(val) => [
                      formatNumber(val, 4),
                      activeModeOpt.method === 'lime'
                        ? 'LIME Rule Weight (demand units)'
                        : (isLocal ? `Signed SHAP (${activeUnits})` : `Mean |SHAP| (${activeUnits})`),
                    ]}
                  />
                  {hasSignedValues && <ReferenceLine x={0} stroke={CHART_REFERENCE_LINE_COLOR} />}
                  <Bar
                    dataKey="value"
                    name={activeModeOpt.method === 'lime' ? 'Rule Weight' : (isLocal ? `SHAP (${activeUnits})` : `Mean |SHAP| (${activeUnits})`)}
                    radius={hasSignedValues ? 4 : [0, 4, 4, 0]}
                  >
                    {top.map((entry, i) => {
                      const barColor = hasSignedValues
                        ? (entry.value >= 0 ? COLORS.success : COLORS.error)
                        : modelColor(data.model || model);
                      return <Cell key={i} fill={barColor} fillOpacity={i < 3 || hasSignedValues ? 0.92 : 0.72} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>

              {isLocal && (
                <div className="sx-table-wrap">
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                    <thead>
                      <tr style={{ color: COLORS.text.muted, borderBottom: `1px solid ${COLORS.bg.border}`, textAlign: 'left' }}>
                        <th style={{ padding: '8px 10px' }}>{activeModeOpt.method === 'lime' ? 'Decision Rule' : 'Feature'}</th>
                        {activeModeOpt.method !== 'lime' && <th style={{ padding: '8px 10px' }}>Sample Value</th>}
                        <th style={{ padding: '8px 10px' }}>Contribution / Weight</th>
                        <th style={{ padding: '8px 10px' }}>Direction</th>
                      </tr>
                    </thead>
                    <tbody>
                      {top.map((item) => (
                        <tr key={item.rawFeature} style={{ borderBottom: `1px solid ${alpha(COLORS.bg.border, '44')}` }}>
                          <td style={{ padding: '8px 10px', fontWeight: 600, color: COLORS.text.primary }}>{item.feature}</td>
                          {activeModeOpt.method !== 'lime' && (
                            <td style={{ padding: '8px 10px', fontFamily: 'var(--font-mono)', color: COLORS.text.secondary }}>
                              {item.sampleValue != null
                                ? (typeof item.sampleValue === 'number' ? formatNumber(item.sampleValue, 3) : String(item.sampleValue))
                                : '—'}
                            </td>
                          )}
                          <td style={{ padding: '8px 10px', fontFamily: 'var(--font-mono)', fontWeight: 700, color: item.value >= 0 ? COLORS.success : COLORS.error }}>
                            {item.value >= 0 ? `+${formatNumber(item.value, 4)}` : formatNumber(item.value, 4)}
                          </td>
                          <td style={{ padding: '8px 10px', color: item.value >= 0 ? COLORS.success : COLORS.error }}>
                            {item.value >= 0 ? '▲ Pushes Higher' : '▼ Pushes Lower'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {explanationSummary && (
            <div style={{ padding: 14, borderRadius: 10, background: alpha(modelColor(data.model || model), '10'), border: `1px solid ${alpha(modelColor(data.model || model), '38')}`, fontSize: 13, lineHeight: 1.6 }}>
              <div style={{ fontWeight: 800, color: modelColor(data.model || model), fontSize: 11, letterSpacing: '0.06em', marginBottom: 5 }}>
                EXPLANATION SUMMARY
              </div>
              <div style={{ color: COLORS.text.primary }}>{explanationSummary}</div>
            </div>
          )}
        </div>
      )}

      {llmAvailable && llmNarrative?.explanation && (
        <div className="sx-card" style={{ padding: 20, borderColor: alpha(COLORS.primary, '55') }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: COLORS.text.primary }}>
              ✨ AI Forecast Explanation ({String(model).replace(/_/g, ' ')})
            </h3>
            <span style={{ fontSize: 11, color: COLORS.text.muted, fontFamily: 'var(--font-mono)' }}>
              Provider: {llmNarrative.provider || llmStatus.provider}{llmNarrative.model ? ` · ${llmNarrative.model}` : ''}
            </span>
          </div>
          <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 14, border: `1px solid ${COLORS.bg.border}`, fontSize: 13.5 }}>
            {renderMarkdownExplanation(llmNarrative.explanation)}
          </div>
        </div>
      )}
    </div>
  );
}
