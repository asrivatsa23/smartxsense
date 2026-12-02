import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from 'recharts';
import {
  explainForecast,
  fetchLlmExplanation,
  fetchDatasets,
  DOMAIN_FEATURE_ARTIFACTS,
} from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { formatUserFacingError, isApplicabilityNaError } from '../../utils/applicabilityPresentation';
import { formatFeatureName, formatNumber, renderMarkdownExplanation } from '../forecasting/forecastFormatters';
import { useToast } from '../common/ToastContext';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';

const EXPLAINABLE_MODELS = [
  {
    key: 'random_forest',
    label: 'Random Forest',
    modes: ['shap_global', 'shap_local', 'lime'],
    note: 'Supports global & local TreeSHAP attributions and Tabular LIME rules.',
  },
  {
    key: 'xgboost',
    label: 'XGBoost',
    modes: ['shap_global', 'shap_local', 'lime'],
    note: 'Supports global & local TreeSHAP attributions and Tabular LIME rules.',
  },
  {
    key: 'trend_xgboost',
    label: 'Trend XGBoost',
    modes: ['shap_global', 'shap_local', 'lime'],
    note: 'Supports TreeSHAP (including baseline trend & AR attributions) and Tabular LIME on hourly domains.',
  },
  {
    key: 'hybrid',
    label: 'Hybrid Ensemble',
    modes: ['shap_global', 'shap_local'],
    note: 'Combines TreeSHAP attributions across ensemble tree components weighted by validation RMSE.',
  },
];

const MODE_OPTIONS = [
  { id: 'shap_global', label: 'SHAP (Global)', method: 'shap', explanationType: 'global' },
  { id: 'shap_local', label: 'SHAP (Local Waterfall)', method: 'shap', explanationType: 'local' },
  { id: 'lime', label: 'LIME (Local Sample 0)', method: 'lime', explanationType: 'local' },
];

const tooltipStyle = {
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--bg-border)',
  borderRadius: 10,
  color: 'var(--text-primary)',
  fontSize: 12,
};

export default function ExplainabilityPage() {
  const { showToast } = useToast();
  const [domain, setDomain] = useState('retail');
  const [datasets, setDatasets] = useState([]);
  const [datasetId, setDatasetId] = useState('demo_retail');
  const [model, setModel] = useState('random_forest');
  const [mode, setMode] = useState('shap_global');
  const [sampleIndex, setSampleIndex] = useState(0);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [data, setData] = useState(null);

  const [llmLoading, setLlmLoading] = useState(false);
  const [llmNarrative, setLlmNarrative] = useState(null);

  const selectedModelMeta = EXPLAINABLE_MODELS.find((m) => m.key === model) || EXPLAINABLE_MODELS[0];
  const activeModeOpt = MODE_OPTIONS.find((m) => m.id === mode) || MODE_OPTIONS[0];
  const activeColor = modelColor(model);
  const isLocal = activeModeOpt.explanationType === 'local';

  const loadDomainDatasets = useCallback(async (targetDomain) => {
    try {
      const res = await fetchDatasets(targetDomain);
      const list = res?.datasets || [];
      setDatasets(list);
      const demoId = targetDomain === 'electricity' ? 'demo_electricity' : 'demo_retail';
      const preferred = list.find((d) => d.dataset_id === demoId) || list[0];
      setDatasetId(preferred ? preferred.dataset_id : demoId);
    } catch {
      const demoId = targetDomain === 'electricity' ? 'demo_electricity' : 'demo_retail';
      setDatasets([]);
      setDatasetId(demoId);
    }
  }, []);

  useEffect(() => {
    loadDomainDatasets(domain);
  }, [domain, loadDomainDatasets]);

  const handleDomainSwitch = (nextDomain) => {
    setDomain(nextDomain);
    setData(null);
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
    const safeIdx = Math.max(0, Number.parseInt(String(overrideIdx), 10) || 0);
    try {
      const activeDs = datasets.find((d) => d.dataset_id === datasetId);
      const featuresDir = activeDs?.features_dir || (!datasetId || datasetId.startsWith('demo_') ? DOMAIN_FEATURE_ARTIFACTS[domain] : undefined);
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
      showToast({
        type: 'success',
        message: `Computed ${activeModeOpt.method.toUpperCase()} (${activeModeOpt.explanationType}) explanation for ${selectedModelMeta.label}.`,
      });
    } catch (err) {
      setData(null);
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
      showToast({ type: 'success', message: 'Generated AI narrative explanation from model forecast.' });
    } catch (err) {
      const friendly = isApplicabilityNaError(err.message)
        ? formatUserFacingError(err.message)
        : (err.message || 'Narrative generation failed.');
      showToast({ type: 'warning', title: 'AI Narrative Unavailable', message: friendly });
    } finally {
      setLlmLoading(false);
    }
  };

  // Parse signed or unsigned attributions strictly from real API payload fields
  const attributions = (() => {
    if (!data) return [];

    if (activeModeOpt.method === 'lime' && Array.isArray(data.feature_attributions) && data.feature_attributions.length > 0) {
      return data.feature_attributions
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

    if (isLocal && data.shap_contributions && Object.keys(data.shap_contributions).length > 0) {
      return Object.entries(data.shap_contributions)
        .map(([feature, contrib]) => {
          const val = Number(contrib);
          return {
            feature: formatFeatureName(feature),
            rawFeature: feature,
            value: val,
            absValue: Math.abs(val),
            sampleValue: data.feature_values?.[feature] ?? null,
          };
        })
        .sort((a, b) => b.absValue - a.absValue);
    }

    if (Array.isArray(data.features) && data.features.length > 0) {
      return data.features
        .map((item) => {
          const signed = item.shap_value ?? item.weight ?? item.contribution ?? item.importance ?? item.value ?? 0;
          const num = Number(signed);
          return {
            feature: formatFeatureName(item.feature || item.name),
            rawFeature: String(item.feature || item.name || ''),
            value: isLocal ? num : Math.abs(num),
            absValue: Math.abs(num),
            sampleValue: item.value ?? data.feature_values?.[item.feature] ?? null,
          };
        })
        .sort((a, b) => b.absValue - a.absValue);
    }

    const fallbackMap = data.feature_importance || data.local_attributions || data.global_feature_importance;
    if (fallbackMap && Object.keys(fallbackMap).length > 0) {
      return Object.entries(fallbackMap)
        .map(([feature, val]) => {
          const num = Number(val);
          return {
            feature: formatFeatureName(feature),
            rawFeature: feature,
            value: isLocal ? num : Math.abs(num),
            absValue: Math.abs(num),
            sampleValue: data.feature_values?.[feature] ?? null,
          };
        })
        .sort((a, b) => b.absValue - a.absValue);
    }

    if (Array.isArray(data.feature_importances) && data.feature_importances.length > 0) {
      return data.feature_importances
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
  })();

  const top = attributions.slice(0, 12);
  const maxValCount = Number(data?.validation_sample_count ?? data?.sample_count ?? 0);
  const hasSignedValues = isLocal && top.some((item) => item.value < 0 || item.value > 0);

  const explanationSummary = data?.natural_language_explanation
    || (top.length
      ? `${top[0].feature} had the strongest influence (${formatNumber(top[0].value, 4)})${top.length > 1 ? `, followed by ${top.slice(1, 3).map((item) => item.feature).join(' and ')}` : ''}. Features listed show strongest model attribution; association does not imply causation.`
      : null);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
          Explainable AI
        </h2>
        <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
          Inspect global TreeSHAP drivers, local per-sample SHAP waterfalls, Tabular LIME decision rules, and AI narratives on real fitted demand models.
        </p>
      </div>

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

          <div style={{ minWidth: 200, flex: '1 1 220px' }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
              Active Dataset
            </label>
            <select
              aria-label="Explainability dataset"
              value={datasetId}
              onChange={(e) => {
                setDatasetId(e.target.value);
                setData(null);
                setErrorMsg(null);
              }}
              style={{
                width: '100%',
                background: COLORS.bg.dark,
                border: `1px solid ${COLORS.bg.border}`,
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
                    title={!supported ? `${selectedModelMeta.label} supports TreeSHAP only (Tabular LIME requires individual tree models)` : mOpt.label}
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
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
                Sample Index {maxValCount > 0 ? `(0–${maxValCount - 1})` : ''}
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="sx-btn sx-btn-sm"
                  aria-label="Previous sample"
                  disabled={loading || sampleIndex <= 0}
                  onClick={() => {
                    const next = Math.max(0, sampleIndex - 1);
                    setSampleIndex(next);
                  }}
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
                    width: 66,
                    textAlign: 'center',
                    background: COLORS.bg.dark,
                    border: `1px solid ${COLORS.bg.border}`,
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
                  onClick={() => {
                    const next = maxValCount > 0 ? Math.min(maxValCount - 1, sampleIndex + 1) : sampleIndex + 1;
                    setSampleIndex(next);
                  }}
                >
                  +
                </button>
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
            <button
              type="button"
              className="sx-btn"
              onClick={runLlmNarrative}
              disabled={llmLoading}
            >
              {llmLoading ? <RunningLabel label="Running..." /> : '✨ AI Narrative'}
            </button>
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
              Sequence &amp; statistical models (LSTM, CNN-LSTM, ARIMA, SARIMA, Naive baselines) are excluded from TreeSHAP/Tabular LIME because tree/tabular attributions do not apply to recurrent hidden states or univariate lag parameters.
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
          description="Select a domain, dataset, explainable model, and global or local method above, then click Run Explanation."
          action={
            <button type="button" className="sx-btn sx-btn-primary" onClick={() => runExplain(sampleIndex)}>
              Run Explanation
            </button>
          }
        />
      )}

      {data && !loading && (
        <div className="sx-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 13, color: COLORS.text.secondary }}>
            <span>
              Model:{' '}
              <strong style={{ color: modelColor(data.model || model), textTransform: 'capitalize' }}>
                {String(data.model || model).replace(/_/g, ' ')}
              </strong>
            </span>
            <span>Method: <strong style={{ color: COLORS.text.primary }}>{String(data.method || activeModeOpt.method).toUpperCase()}</strong></span>
            <span>Scope: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{data.explanation_type || activeModeOpt.explanationType}</strong></span>
            <span>
              Samples:{' '}
              <strong style={{ color: COLORS.text.primary }}>
                {isLocal ? `Sample #${data.sample_index ?? sampleIndex}${maxValCount > 0 ? ` of ${maxValCount}` : ''}` : (data.sample_count ?? '—')}
              </strong>
            </span>
            <span>Domain: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{data.domain || domain}</strong></span>
            {data.consistency_status && (
              <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.success, background: alpha(COLORS.success, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                Features Verified: {data.shap_features_count}/{data.model_features_count} · PII Excluded: {data.forbidden_features_count ?? 0}
              </span>
            )}
          </div>

          {isLocal && (data.prediction != null || data.base_value != null || data.intercept != null) && (
            <div className="sx-kpi-grid">
              {data.base_value != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>Base Value E[f(x)]</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.base_value, 3)}
                  </div>
                </div>
              )}
              {data.intercept != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>LIME Local Intercept</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, fontFamily: 'var(--font-mono)', marginTop: 4 }}>
                    {formatNumber(data.intercept, 3)}
                  </div>
                </div>
              )}
              {data.prediction != null && (
                <div style={{ background: COLORS.bg.dark, borderRadius: 10, padding: 12, border: `1px solid ${alpha(activeColor, '55')}` }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>Sample #{data.sample_index ?? sampleIndex} Prediction</div>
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
          ) : (
            <>
              <ResponsiveContainer width="100%" height={Math.max(280, top.length * 30)}>
                <BarChart layout="vertical" data={top} margin={{ top: 8, right: 24, left: 130, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} />
                  <XAxis type="number" tick={{ fill: COLORS.text.muted, fontSize: 11 }} />
                  <YAxis type="category" dataKey="feature" width={125} tick={{ fill: COLORS.text.primary, fontSize: 11 }} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val) => [
                      formatNumber(val, 4),
                      activeModeOpt.method === 'lime'
                        ? 'LIME Rule Weight'
                        : (isLocal ? 'Signed SHAP Contribution' : 'Mean |SHAP|'),
                    ]}
                  />
                  {hasSignedValues && <ReferenceLine x={0} stroke={COLORS.text.muted} />}
                  <Bar
                    dataKey="value"
                    name={activeModeOpt.method === 'lime' ? 'Rule Weight' : (isLocal ? 'SHAP Contribution' : 'Mean |SHAP|')}
                    radius={hasSignedValues ? 4 : [0, 4, 4, 0]}
                  >
                    {top.map((entry, i) => {
                      const barColor = hasSignedValues
                        ? (entry.value >= 0 ? COLORS.success : COLORS.accent)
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
                          <td style={{ padding: '8px 10px', fontFamily: 'var(--font-mono)', fontWeight: 700, color: item.value >= 0 ? COLORS.success : COLORS.accent }}>
                            {item.value >= 0 ? `+${formatNumber(item.value, 4)}` : formatNumber(item.value, 4)}
                          </td>
                          <td style={{ padding: '8px 10px', color: item.value >= 0 ? COLORS.success : COLORS.accent }}>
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

      {llmNarrative?.explanation && (
        <div className="sx-card" style={{ padding: 20, borderColor: alpha(COLORS.primary, '55') }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: COLORS.text.primary }}>
              ✨ AI Forecast Explanation ({String(model).replace(/_/g, ' ')})
            </h3>
            <span style={{ fontSize: 11, color: COLORS.text.muted, fontFamily: 'var(--font-mono)' }}>
              Source: {llmNarrative.source || 'model_pipeline'}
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
