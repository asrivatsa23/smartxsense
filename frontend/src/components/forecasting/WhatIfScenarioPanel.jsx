import React, { useEffect, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { runWhatIfScenario } from '../../services/mlApi';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import AiSpotSummary from '../llm/AiSpotSummary';
import { customTooltipStyle, formatNumber, formatTimestamp } from './forecastFormatters';

const WHATIF_MODELS = new Set([
  'random_forest',
  'xgboost',
  'trend_xgboost',
  'hybrid',
  'lstm',
  'cnn_lstm',
]);

/**
 * Interactive What-If / Scenario Analysis card that recomputes forecasts through
 * the real fitted model (never linear formulas) and surfaces grounded LLM commentary.
 */
export default function WhatIfScenarioPanel({
  domain,
  activeModelKey,
  datasetId,
  target,
  selectedLocation,
  geoFilters,
  featuresDir,
  forecastData,
}) {
  const isSupported = WHATIF_MODELS.has(activeModelKey);
  const [whatIfData, setWhatIfData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [selectedFeature, setSelectedFeature] = useState('');
  const [changeMode, setChangeMode] = useState('set');
  const [changeValue, setChangeValue] = useState('');
  const [activeChanges, setActiveChanges] = useState({});

  const scopeSig = `${domain}:${activeModelKey}:${datasetId || 'demo'}:${selectedLocation || 'global'}`;

  useEffect(() => {
    setWhatIfData(null);
    setErrorMsg(null);
    setActiveChanges({});
    setSelectedFeature('');
    setChangeValue('');
  }, [scopeSig]);

  const executeWhatIf = async (changesToRun) => {
    if (!isSupported) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await runWhatIfScenario({
        domain,
        model: activeModelKey,
        datasetId,
        target,
        location: selectedLocation || undefined,
        geoFilters,
        featuresDir,
        changes: changesToRun,
      });
      setWhatIfData(res);
      setActiveChanges(changesToRun);
      if (res.editable_features?.length > 0 && !changesToRun[selectedFeature]) {
        const firstFeat = selectedFeature && res.editable_features.some((f) => f.name === selectedFeature)
          ? res.editable_features.find((f) => f.name === selectedFeature)
          : res.editable_features[0];
        setSelectedFeature(firstFeat.name);
        if (changeValue === '') {
          const fType = firstFeat.input_type || (firstFeat.is_binary ? 'toggle' : 'number');
          if (fType === 'toggle' || firstFeat.is_binary) {
            setChangeMode('set');
            setChangeValue(firstFeat.mean >= 0.5 ? '0' : '1');
          } else if (fType === 'select' && Array.isArray(firstFeat.options) && firstFeat.options.length > 0) {
            setChangeMode('set');
            const currRound = Math.round(firstFeat.mean || 0);
            const alt = firstFeat.options.find((opt) => Number(opt.value) !== currRound) || firstFeat.options[0];
            setChangeValue(String(alt.value));
          } else {
            setChangeMode('pct_delta');
            setChangeValue('15');
          }
        }
      }
    } catch (err) {
      setErrorMsg(err?.raw?.message || err?.message || 'Unable to compute What-If scenario.');
    } finally {
      setLoading(false);
    }
  };

  // Auto-load real editable features + baseline series once forecast finishes
  useEffect(() => {
    if (forecastData && isSupported && !whatIfData && !loading && !errorMsg) {
      executeWhatIf({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forecastData, scopeSig]);

  if (!forecastData) {
    return null;
  }

  const editableFeatures = whatIfData?.editable_features || [];
  const currentMeta = editableFeatures.find((f) => f.name === selectedFeature) || null;
  const currentInputType = currentMeta?.input_type || (currentMeta?.is_binary ? 'toggle' : 'number');
  const currentOptions = Array.isArray(currentMeta?.options) ? currentMeta.options : null;
  const appliedChanges = whatIfData?.applied_changes || [];
  const summary = whatIfData?.summary || {};
  const chartData = (whatIfData?.series || []).map((pt) => ({
    timestamp: formatTimestamp(pt.timestamp),
    base: pt.base_predicted,
    scenario: pt.scenario_predicted,
    delta: pt.delta,
  }));

  const handleFeatureSelect = (nextName) => {
    setSelectedFeature(nextName);
    const meta = editableFeatures.find((f) => f.name === nextName);
    if (meta) {
      const mType = meta.input_type || (meta.is_binary ? 'toggle' : 'number');
      if (mType === 'toggle' || meta.is_binary) {
        setChangeMode('set');
        setChangeValue(meta.mean >= 0.5 ? '0' : '1');
      } else if (mType === 'select' && Array.isArray(meta.options) && meta.options.length > 0) {
        setChangeMode('set');
        const currentRound = Math.round(meta.mean || 0);
        const alt = meta.options.find((opt) => Number(opt.value) !== currentRound) || meta.options[0];
        setChangeValue(String(alt.value));
      } else {
        setChangeMode('pct_delta');
        setChangeValue('15');
      }
    }
  };

  const handleRunClick = () => {
    if (!selectedFeature) return;
    const numericVal = Number(changeValue);
    if (!Number.isFinite(numericVal)) {
      setErrorMsg('Please enter a valid finite number for the scenario value.');
      return;
    }
    const nextChanges = {
      [selectedFeature]: {
        mode: changeMode,
        value: numericVal,
      },
    };
    executeWhatIf(nextChanges);
  };

  const deltaPositive = (summary.mean_delta || 0) >= 0;
  const deltaColor = Math.abs(summary.mean_delta || 0) < 1e-6
    ? COLORS.text.secondary
    : (deltaPositive ? COLORS.success : COLORS.error);

  return (
    <div className="sx-card" aria-label="What-If scenario analysis" style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>What-If / Scenario Analysis</span>
            <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: alpha(COLORS.primary, '18'), color: COLORS.primary, border: `1px solid ${alpha(COLORS.primary, '44')}` }}>
              Recomputed by Fitted Model
            </span>
          </h3>
          <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '3px 0 0' }}>
            A retrospective sensitivity check on the held-out test period; it shows how the model responds, not a causal prediction.
          </p>
          <p data-testid="whatif-scope-caption" style={{ fontSize: 11.5, color: COLORS.text.muted, margin: '4px 0 0', fontFamily: 'var(--font-mono)' }}>
            Scope: {whatIfData?.dataset_context?.dataset_id || datasetId || `demo_${domain}`} · {whatIfData?.dataset_context?.geography_label || selectedLocation || 'all stores/series'} · {whatIfData?.split || 'test'} split · {summary?.point_count ?? '—'} rows evaluated{appliedChanges.length > 0 ? ` · ${appliedChanges.length} override applied across ${summary?.point_count ?? 0} rows` : ''}
          </p>
        </div>
      </div>

      {!isSupported ? (
        <div style={{ padding: 12, borderRadius: 10, background: alpha(COLORS.warning, '14'), border: `1px solid ${alpha(COLORS.warning, '44')}`, color: COLORS.warning, fontSize: 13 }}>
          What-If feature scenario analysis is unavailable for univariate models ({activeModelKey.replace(/_/g, ' ')}). Switch to Random Forest, XGBoost, Trend XGBoost, Hybrid, LSTM, or CNN-LSTM.
        </div>
      ) : (
        <>
          {whatIfData && whatIfData.has_helper_columns === false && (
            <div
              data-testid="whatif-no-helper-notice"
              style={{
                marginBottom: 14,
                padding: '10px 14px',
                borderRadius: 10,
                background: alpha(COLORS.warning, '14'),
                border: `1px solid ${alpha(COLORS.warning, '44')}`,
                color: COLORS.text.primary,
                fontSize: 12.5,
              }}
            >
              <strong style={{ color: COLORS.warning }}>No Exogenous Helper Columns:</strong>{' '}
              {whatIfData.no_helper_message || 'This dataset has no promotion, holiday, price or weather columns to change. Add one to your CSV to use What-If.'}
              {whatIfData.calendar_feature_count > 0 && ' Calendar-derived date signals remain available below.'}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12, marginBottom: 14, alignItems: 'end' }}>
            <div>
              <label htmlFor="whatif-feature-select" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6, textTransform: 'uppercase' }}>
                Feature to Modify
              </label>
              <select
                id="whatif-feature-select"
                aria-label="What-If feature"
                value={selectedFeature}
                onChange={(e) => handleFeatureSelect(e.target.value)}
                disabled={loading || editableFeatures.length === 0}
                style={{ width: '100%', background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 10, padding: '9px 12px', color: COLORS.text.primary, fontSize: 13, fontWeight: 600 }}
              >
                {editableFeatures.length === 0 ? (
                  <option value="">Loading features...</option>
                ) : (
                  editableFeatures.map((feat) => (
                    <option key={feat.name} value={feat.name}>
                      {feat.label} ({feat.category}, mean {formatNumber(feat.mean)})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="whatif-mode-select" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6, textTransform: 'uppercase' }}>
                Adjustment Mode
              </label>
              <select
                id="whatif-mode-select"
                aria-label="What-If mode"
                value={changeMode}
                onChange={(e) => setChangeMode(e.target.value)}
                disabled={loading || currentInputType === 'toggle' || currentInputType === 'select'}
                style={{ width: '100%', background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 10, padding: '9px 12px', color: COLORS.text.primary, fontSize: 13, fontWeight: 600 }}
              >
                <option value="set">Set exact value</option>
                <option value="pct_delta">% Change (e.g. +15 / -15)</option>
                <option value="add">Additive delta (+ / -)</option>
              </select>
            </div>

            <div>
              <label htmlFor="whatif-value-input" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6, textTransform: 'uppercase' }}>
                Value {currentMeta ? `(range ${formatNumber(currentMeta.min)}–${formatNumber(currentMeta.max)})` : ''}
              </label>
              {currentInputType === 'toggle' && currentOptions ? (
                <div role="group" aria-label="What-If toggle options" style={{ display: 'flex', gap: 6 }}>
                  {currentOptions.map((opt) => {
                    const active = String(changeValue) === String(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        disabled={loading}
                        onClick={() => setChangeValue(String(opt.value))}
                        style={{
                          flex: 1,
                          padding: '9px 10px',
                          borderRadius: 10,
                          border: `1px solid ${active ? COLORS.primary : COLORS.bg.controlBorder}`,
                          background: active ? alpha(COLORS.primary, '22') : COLORS.bg.dark,
                          color: active ? COLORS.primary : COLORS.text.secondary,
                          fontSize: 12.5,
                          fontWeight: 700,
                          cursor: loading ? 'wait' : 'pointer',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              ) : currentInputType === 'select' && currentOptions ? (
                <select
                  id="whatif-value-input"
                  aria-label="What-If value"
                  value={changeValue}
                  onChange={(e) => setChangeValue(e.target.value)}
                  disabled={loading}
                  style={{ width: '100%', background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 10, padding: '9px 12px', color: COLORS.text.primary, fontSize: 13, fontWeight: 600 }}
                >
                  {currentOptions.map((opt) => (
                    <option key={opt.value} value={String(opt.value)}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="whatif-value-input"
                  aria-label="What-If value"
                  type="number"
                  step="any"
                  value={changeValue}
                  onChange={(e) => setChangeValue(e.target.value)}
                  disabled={loading}
                  style={{ width: '100%', background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 10, padding: '9px 12px', color: COLORS.text.primary, fontSize: 13, fontWeight: 600 }}
                />
              )}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="sx-btn sx-btn-primary"
                style={{ flex: 1 }}
                onClick={handleRunClick}
                disabled={loading || !selectedFeature}
              >
                {loading ? <RunningLabel label="Recomputing..." /> : '▶ Run What-If Scenario'}
              </button>
              <button
                type="button"
                className="sx-btn"
                onClick={() => executeWhatIf({})}
                disabled={loading || appliedChanges.length === 0}
              >
                Reset
              </button>
            </div>
          </div>

          {errorMsg && (
            <div style={{ marginBottom: 12, padding: 10, borderRadius: 8, background: alpha(COLORS.error, '18'), color: COLORS.error, fontSize: 12.5 }}>
              {errorMsg}
            </div>
          )}

          {whatIfData && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 10 }}>
                <div style={{ padding: '10px 12px', borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, color: COLORS.text.muted, textTransform: 'uppercase', fontWeight: 700 }}>Base Mean</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.text.primary, marginTop: 2 }}>{formatNumber(summary.base_mean)}</div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, color: COLORS.text.muted, textTransform: 'uppercase', fontWeight: 700 }}>Scenario Mean</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: COLORS.accentText, marginTop: 2 }}>{formatNumber(summary.scenario_mean)}</div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 10, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 10.5, color: COLORS.text.muted, textTransform: 'uppercase', fontWeight: 700 }}>Mean Difference</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: deltaColor, marginTop: 2 }}>
                    {deltaPositive && (summary.mean_delta || 0) > 0 ? '+' : ''}{formatNumber(summary.mean_delta)} ({deltaPositive && (summary.mean_pct_delta || 0) > 0 ? '+' : ''}{Number(summary.mean_pct_delta || 0).toFixed(2)}%)
                  </div>
                </div>
              </div>

              {chartData.length > 0 && (
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={chartData} margin={{ top: 8, right: 16, left: 6, bottom: 12 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
                    <XAxis dataKey="timestamp" tick={{ fill: COLORS.text.muted, fontSize: 10.5 }} interval="preserveStartEnd" minTickGap={20} />
                    <YAxis tick={{ fill: COLORS.text.muted, fontSize: 10.5 }} domain={['auto', 'auto']} />
                    <Tooltip contentStyle={customTooltipStyle} formatter={(val, name) => [formatNumber(val), name]} />
                    <Legend wrapperStyle={{ fontSize: 12, color: COLORS.text.secondary }} />
                    <Line type="monotone" dataKey="base" name="Base Forecast" stroke={COLORS.primary} strokeWidth={2.2} dot={false} />
                    <Line type="monotone" dataKey="scenario" name="Scenario Forecast" stroke={COLORS.accent} strokeWidth={3} strokeDasharray="7 3" dot={{ r: 2.5, fill: COLORS.accent, strokeWidth: 0 }} />
                  </LineChart>
                </ResponsiveContainer>
              )}

              <AiSpotSummary
                spot="whatif_summary"
                title="What-If Scenario Explanation"
                autoLoad={false}
                triggerLabel="Explain What-If"
                disabled={loading}
                params={{
                  domain,
                  model: activeModelKey,
                  dataset_id: datasetId || undefined,
                  features_dir: featuresDir || undefined,
                  location: selectedLocation || undefined,
                  geo_filters: geoFilters && Object.keys(geoFilters).length > 0 ? geoFilters : undefined,
                  target: target || undefined,
                  changes: activeChanges,
                }}
                signature={`${scopeSig}:${JSON.stringify(activeChanges)}:${summary.scenario_mean}`}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
