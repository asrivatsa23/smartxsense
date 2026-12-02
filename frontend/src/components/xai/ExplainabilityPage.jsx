import React, { useState } from 'react';
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { explainForecast, DOMAIN_FEATURE_ARTIFACTS } from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { useToast } from '../common/ToastContext';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';

const EXPLAINABLE_MODELS = [
  {
    key: 'random_forest',
    label: 'Random Forest',
    methods: ['shap', 'lime'],
    note: 'Supports TreeSHAP global feature attribution and Tabular LIME local explanations.',
  },
  {
    key: 'xgboost',
    label: 'XGBoost',
    methods: ['shap', 'lime'],
    note: 'Supports TreeSHAP global feature attribution and Tabular LIME local explanations.',
  },
  {
    key: 'trend_xgboost',
    label: 'Trend XGBoost',
    methods: ['shap', 'lime'],
    note: 'Supports TreeSHAP on detrended residual tree features and Tabular LIME local explanations.',
  },
  {
    key: 'hybrid',
    label: 'Hybrid Ensemble',
    methods: ['shap'],
    note: 'Combines TreeSHAP attributions across ensemble tree components weighted by validation RMSE.',
  },
];

const tooltipStyle = {
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--bg-border)',
  borderRadius: 10,
  color: 'var(--text-primary)',
  fontSize: 12,
};

const formatFeature = (name) => String(name || '')
  .replace(/_/g, ' ')
  .replace(/\b\w/g, (c) => c.toUpperCase());

export default function ExplainabilityPage() {
  const { showToast } = useToast();
  const [domain, setDomain] = useState('retail');
  const [model, setModel] = useState('random_forest');
  const [method, setMethod] = useState('shap');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);

  const selectedModelMeta = EXPLAINABLE_MODELS.find((m) => m.key === model) || EXPLAINABLE_MODELS[0];
  const activeColor = modelColor(model);

  const handleSelectModel = (nextModelKey) => {
    setModel(nextModelKey);
    const meta = EXPLAINABLE_MODELS.find((m) => m.key === nextModelKey);
    if (meta && !meta.methods.includes(method)) {
      setMethod(meta.methods[0]);
    }
  };

  const runExplain = async () => {
    setLoading(true);
    try {
      const res = await explainForecast({
        domain,
        model,
        featuresDir: DOMAIN_FEATURE_ARTIFACTS[domain],
        explanationType: method === 'lime' ? 'local' : 'global',
        method,
      });
      setData(res);
      showToast({
        type: 'success',
        message: `Computed ${method.toUpperCase()} explanation for ${selectedModelMeta.label} (${domain}).`,
      });
    } catch (err) {
      setData(null);
      showToast({
        type: 'error',
        title: 'Explainability Error',
        message: err.message || 'Explainability request failed.',
      });
    } finally {
      setLoading(false);
    }
  };

  const importances = (() => {
    if (!data) return [];
    if (Array.isArray(data.features) && data.features.length > 0) {
      return data.features.map((item) => ({
        feature: formatFeature(item.feature || item.name),
        importance: Math.abs(Number(item.importance ?? item.shap_value ?? item.value ?? 0)),
      }));
    }
    if (Array.isArray(data.feature_attributions) && data.feature_attributions.length > 0) {
      return data.feature_attributions.map((item) => ({
        feature: formatFeature(item.rule || item.feature),
        importance: Math.abs(Number(item.weight ?? item.importance ?? 0)),
      }));
    }
    if (data.feature_importance && Object.keys(data.feature_importance).length > 0) {
      return Object.entries(data.feature_importance).map(([feature, importance]) => ({
        feature: formatFeature(feature),
        importance: Math.abs(Number(importance)),
      }));
    }
    if (data.local_attributions && Object.keys(data.local_attributions).length > 0) {
      return Object.entries(data.local_attributions).map(([feature, importance]) => ({
        feature: formatFeature(feature),
        importance: Math.abs(Number(importance)),
      }));
    }
    if (Array.isArray(data.feature_importances) && data.feature_importances.length > 0) {
      return data.feature_importances.map((item) => ({
        feature: formatFeature(item.feature),
        importance: Math.abs(Number(item.importance ?? 0)),
      }));
    }
    return [];
  })();

  const top = importances.slice(0, 12);
  const explanationSummary = top.length
    ? `${top[0].feature} had the strongest model influence${top.length > 1 ? `, followed by ${top.slice(1, 3).map((item) => item.feature).join(' and ')}` : ''}. These features were most strongly associated with this ${method.toUpperCase()} explanation; association does not establish causation.`
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
          Explainable AI
        </h2>
        <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
          Live TreeSHAP and Tabular LIME explanations computed directly from trained demand models.
        </p>
      </div>

      <div className="sx-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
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
                  onClick={() => setDomain(d.id)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
              Attribution Method
            </div>
            <div className="sx-segmented" role="group" aria-label="Attribution method">
              {[
                { id: 'shap', label: 'SHAP (Global)' },
                { id: 'lime', label: 'LIME (Local Sample 0)' },
              ].map((mOpt) => {
                const supported = selectedModelMeta.methods.includes(mOpt.id);
                return (
                  <button
                    key={mOpt.id}
                    type="button"
                    disabled={!supported}
                    className={`sx-seg-btn ${method === mOpt.id ? 'is-active' : ''}`}
                    aria-pressed={method === mOpt.id}
                    title={!supported ? `${selectedModelMeta.label} supports TreeSHAP only` : mOpt.label}
                    onClick={() => setMethod(mOpt.id)}
                  >
                    {mOpt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button
              type="button"
              className="sx-btn sx-btn-primary"
              onClick={runExplain}
              disabled={loading}
            >
              {loading ? <RunningLabel label="Running..." /> : 'Run Explanation'}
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
                  style={{
                    borderColor: selected ? c : undefined,
                  }}
                >
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: c }} />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
          <div style={{ marginTop: 10, fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
            <strong style={{ color: activeColor }}>{selectedModelMeta.label}:</strong> {selectedModelMeta.note}{' '}
            Sequence and classical models (LSTM, CNN-LSTM, ARIMA, SARIMA, Naive baselines) are omitted because exact TreeSHAP / Tabular LIME does not apply to them.
          </div>
        </div>
      </div>

      {loading && <CardSkeleton height={300} />}

      {!data && !loading && (
        <EmptyState
          icon="◎"
          title="No explanation computed yet"
          description="Select a domain, explainable model, and SHAP or LIME method above, then click Run Explanation."
          action={
            <button type="button" className="sx-btn sx-btn-primary" onClick={runExplain}>
              Run Explanation
            </button>
          }
        />
      )}

      {data && !loading && (
        <div className="sx-card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 16, fontSize: 13, color: COLORS.text.secondary }}>
            <span>
              Model:{' '}
              <strong style={{ color: modelColor(data.model || model), textTransform: 'capitalize' }}>
                {String(data.model || model).replace(/_/g, ' ')}
              </strong>
            </span>
            <span>Method: <strong style={{ color: COLORS.text.primary }}>{String(data.method || method).toUpperCase()}</strong></span>
            <span>Type: <strong style={{ color: COLORS.text.primary }}>{data.explanation_type || (method === 'lime' ? 'local' : 'global')}</strong></span>
            <span>Samples: <strong style={{ color: COLORS.text.primary }}>{data.sample_count ?? (data.sample_index != null ? 1 : '—')}</strong></span>
            <span>Domain: <strong style={{ color: COLORS.text.primary, textTransform: 'capitalize' }}>{data.domain || domain}</strong></span>
          </div>

          {top.length === 0 ? (
            <EmptyState
              compact
              icon="◎"
              title="No feature importances returned"
              description="The backend returned an empty attribution vector for this configuration."
            />
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(280, top.length * 28)}>
              <BarChart layout="vertical" data={top} margin={{ top: 8, right: 20, left: 110, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} />
                <XAxis type="number" tick={{ fill: COLORS.text.muted, fontSize: 11 }} />
                <YAxis type="category" dataKey="feature" width={105} tick={{ fill: COLORS.text.primary, fontSize: 11 }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="importance" name={method === 'lime' ? 'Local contribution' : 'Mean |SHAP|'} radius={[0, 4, 4, 0]}>
                  {top.map((_, i) => (
                    <Cell key={i} fill={modelColor(data.model || model)} fillOpacity={i < 3 ? 1 : 0.72} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
          {explanationSummary && (
            <div style={{ marginTop: 16, padding: 14, borderRadius: 10, background: alpha(modelColor(data.model || model), '10'), border: `1px solid ${alpha(modelColor(data.model || model), '38')}`, fontSize: 13, lineHeight: 1.6 }}>
              <div style={{ fontWeight: 800, color: modelColor(data.model || model), fontSize: 11, letterSpacing: '0.06em', marginBottom: 5 }}>
                EXPLANATION SUMMARY
              </div>
              <div style={{ color: COLORS.text.primary }}>{explanationSummary}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
