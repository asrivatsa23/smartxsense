import React from 'react';
import {
  ComposedChart, Area, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  ReferenceLine, Brush,
} from 'recharts';
import { FUTURE_HORIZON_PRESETS } from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import { CardSkeleton } from '../common/Skeleton';
import EmptyState from '../common/EmptyState';
import { customTooltipStyle, formatNumber, formatTimestamp } from './forecastFormatters';

/**
 * Held-out Actual vs Predicted ComposedChart (with Actuals end marker, range toggles,
 * Brush zoom, conditional prediction intervals) + Future Forecast rollout card.
 */
export default function ForecastChartsPanel({
  sectionForecastRef,
  forecastChartWrapRef,
  domain,
  model,
  activeModelKey,
  selectedLocation,
  rangedSeries,
  hasChartIntervals,
  lastActualPoint,
  chartRange,
  setChartRange,
  brushWindow,
  setBrushWindow,
  forecastLoading,
  handleRunForecast,
  futureModel,
  setFutureModel,
  futureHorizon,
  setFutureHorizon,
  futureLoading,
  futureData,
  futureChartData,
  isFutureModelSupported,
  setFutureError,
  handleRunFutureForecast,
  handleExport,
}) {
  return (
    <>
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

      <div className="sx-card" style={{ padding: 24 }}>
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
              aria-label="Future forecast model"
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
                  type="button"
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
    </>
  );
}
