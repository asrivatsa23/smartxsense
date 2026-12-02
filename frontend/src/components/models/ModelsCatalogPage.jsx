import React, { useEffect, useMemo, useState } from 'react';
import { fetchModelsCatalog } from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { useToast } from '../common/ToastContext';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';

const Flag = ({ ok, labelYes = 'Yes', labelNo = 'No' }) => (
  <span style={{ color: ok ? COLORS.success : COLORS.text.muted, fontWeight: 700 }}>
    {ok ? labelYes : labelNo}
  </span>
);

export default function ModelsCatalogPage({ onForecastModel } = {}) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [data, setData] = useState(null);
  const [domainFilter, setDomainFilter] = useState('all');
  const [explainableOnly, setExplainableOnly] = useState(false);

  const load = async ({ announce = false } = {}) => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetchModelsCatalog();
      setData(res);
      if (announce) {
        showToast({ type: 'success', message: 'Model catalog refreshed from live backend.' });
      }
    } catch (err) {
      setLoadFailed(true);
      setData(null);
      showToast({
        type: 'error',
        title: 'Catalog Load Failed',
        message: err.message || 'Unable to load model catalog.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredModels = useMemo(() => {
    const models = data?.models || [];
    return models.filter((m) => {
      if (domainFilter !== 'all' && !(m.domains || []).includes(domainFilter)) return false;
      if (explainableOnly && !m.explainability_supported) return false;
      return true;
    });
  }, [data, domainFilter, explainableOnly]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="sx-page-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
            AI Models
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
            Live capability catalog from backend registries. Metrics are never fabricated — run a forecast to evaluate.
          </p>
        </div>
        <button
          type="button"
          className="sx-btn"
          onClick={() => load({ announce: true })}
          disabled={loading}
        >
          {loading ? <RunningLabel label="Running..." /> : '↻ Refresh'}
        </button>
      </div>

      {loading && !data && (
        <div className="sx-models-grid">
          <CardSkeleton height={210} />
          <CardSkeleton height={210} />
          <CardSkeleton height={210} />
        </div>
      )}

      {!loading && loadFailed && !data && (
        <EmptyState
          icon="!"
          title="Unable to load model catalog"
          description="Check backend availability and try refreshing the catalog."
          action={
            <button type="button" className="sx-btn sx-btn-primary" onClick={() => load({ announce: true })}>
              Retry Catalog
            </button>
          }
        />
      )}

      {data && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div className="sx-segmented" role="group" aria-label="Filter models by domain">
                {[
                  { id: 'all', label: 'All Domains' },
                  { id: 'retail', label: 'Retail' },
                  { id: 'electricity', label: 'Electricity' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`sx-seg-btn ${domainFilter === opt.id ? 'is-active' : ''}`}
                    aria-pressed={domainFilter === opt.id}
                    onClick={() => setDomainFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`sx-pill ${explainableOnly ? 'is-active' : ''}`}
                aria-pressed={explainableOnly}
                onClick={() => setExplainableOnly((prev) => !prev)}
                style={{
                  borderColor: explainableOnly ? COLORS.primary : undefined,
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: explainableOnly ? COLORS.success : COLORS.text.muted }} />
                Explainable Only
              </button>
            </div>

            <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
              Showing <strong style={{ color: COLORS.text.primary }}>{filteredModels.length}</strong> of {(data.models || []).length} registered models
            </div>
          </div>

          {filteredModels.length === 0 ? (
            <EmptyState
              icon="◈"
              title="No models match the selected filters"
              description="Reset domain or explainability filters to view all registered forecasting models."
              action={
                <button
                  type="button"
                  className="sx-btn"
                  onClick={() => {
                    setDomainFilter('all');
                    setExplainableOnly(false);
                  }}
                >
                  Reset Filters
                </button>
              }
            />
          ) : (
            <div className="sx-models-grid">
              {filteredModels.map((model) => {
                const color = modelColor(model.key);
                const preferredDomain =
                  domainFilter !== 'all'
                    ? domainFilter
                    : (model.domains?.[0] || 'retail');
                return (
                  <div
                    key={model.key}
                    className="sx-card sx-card-interactive"
                    style={{
                      padding: 16,
                      display: 'flex',
                      flexDirection: 'column',
                      borderTop: `3px solid ${color}`,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <div style={{ fontSize: 16, fontWeight: 800, color: COLORS.text.primary, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ width: 10, height: 10, borderRadius: '50%', background: color, flexShrink: 0 }} />
                        <span>{model.name}</span>
                      </div>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          fontFamily: 'var(--font-mono)',
                          padding: '2px 7px',
                          borderRadius: 6,
                          color,
                          background: alpha(color, '1A'),
                          border: `1px solid ${alpha(color, '44')}`,
                        }}
                      >
                        {model.key}
                      </span>
                    </div>

                    <div style={{ fontSize: 12, color: COLORS.text.muted, marginBottom: 12, textTransform: 'capitalize' }}>
                      {model.model_type?.replace(/_/g, ' ')}
                    </div>

                    <div style={{ flex: 1 }}>
                      {[
                        { label: 'Domains', value: (model.domains || []).join(', ') || '—' },
                        { label: 'Persistence', value: <Flag ok={model.persistence_supported} /> },
                        { label: 'Explainability', value: <Flag ok={model.explainability_supported} /> },
                        {
                          label: 'Future Forecast',
                          value: model.future_forecast_supported
                            ? `Yes (${(model.future_forecast_domains || []).join(', ')})`
                            : 'No',
                        },
                        { label: 'Evaluation', value: model.evaluation_note || 'Run forecast to evaluate.' },
                      ].map((row) => (
                        <div
                          key={row.label}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '6px 0',
                            borderBottom: `1px solid ${COLORS.bg.border}`,
                            fontSize: 12,
                          }}
                        >
                          <span style={{ color: COLORS.text.muted }}>{row.label}</span>
                          <span style={{ color: COLORS.text.primary, textAlign: 'right', textTransform: 'capitalize' }}>
                            {row.value}
                          </span>
                        </div>
                      ))}
                      {model.notes && (
                        <div style={{ marginTop: 10, fontSize: 11, color: COLORS.warning, lineHeight: 1.45 }}>
                          {model.notes}
                        </div>
                      )}
                    </div>

                    {typeof onForecastModel === 'function' && (
                      <button
                        type="button"
                        className="sx-btn sx-btn-sm"
                        style={{ marginTop: 14, width: '100%' }}
                        onClick={() => onForecastModel(model.key, preferredDomain)}
                      >
                        Forecast with {model.name} →
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
