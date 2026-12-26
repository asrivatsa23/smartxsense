import React from 'react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import GlossaryTerm from '../common/GlossaryTerm';
import { RunningLabel } from '../common/Spinner';
import { CardSkeleton } from '../common/Skeleton';
import EmptyState from '../common/EmptyState';
import {
  CHART_AXIS_TICK,
  CHART_CATEGORY_TICK,
  CHART_GRID_PROPS,
  ChartTooltip,
  getChartTooltipProps,
} from '../charts/chartTheme';
import { formatFeatureName, formatNumber } from './forecastFormatters';

/**
 * Inline Explainable AI (TreeSHAP / Native feature importance) section inside Forecasting.
 */
export default function ShapDriversPanel({
  sectionExplainRef,
  domain,
  activeModelKey,
  forecastData,
  explainData,
  explainLoading,
  isExplainableModel,
  getActiveFeaturesDir,
  geoFilters,
  selectedLocation,
  selectedDatasetId,
  fetchExplainability,
  onNavigateXai,
}) {
  return (
    <div ref={sectionExplainRef} className="sx-card" style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>Top Forecast Drivers ({explainData?.is_native ? 'Model Feature Importance' : 'Explainable AI — TreeSHAP'})</span>
            <GlossaryTerm term="SHAP" />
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
                <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.success, background: alpha(COLORS.success, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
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
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis type="number" tick={CHART_AXIS_TICK} />
                <YAxis
                  type="category"
                  dataKey="feature"
                  tick={CHART_CATEGORY_TICK}
                  width={120}
                />
                <Tooltip
                  {...getChartTooltipProps('bar-horizontal')}
                  content={<ChartTooltip colorResolver={() => explainColor} />}
                  formatter={(val) => [formatNumber(val, 4), explainData?.is_native ? 'Importance' : 'Mean |SHAP|']}
                />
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
  );
}
