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
import AiSpotSummary from '../llm/AiSpotSummary';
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
  datasetId,
  featuresDir,
  geoFilters,
  target,
  selectedLocation,
  forecastData,
  rangedSeries,
  hasChartIntervals,
  intervalLevel = 0.9,
  onIntervalLevelChange,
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
  const intervalMeta = forecastData?.prediction_intervals;
  const intervalLevels = intervalMeta?.levels || {};
  const futureHasIntervals = futureChartData.some((pt) => pt.lowerBound !== null && pt.upperBound !== null);
  const upcomingHolidays = Array.isArray(futureData?.upcoming_holidays) ? futureData.upcoming_holidays : [];
  const upcomingChartMarkers = upcomingHolidays
    .map((h) => ({ ...h, xLabel: formatTimestamp(h.timestamp || h.date) }))
    .filter((h) => futureChartData.some((pt) => pt.timestamp === h.xLabel));
  const activeLvlPct = Math.round((intervalLevel || 0.9) * 100);
  const lvlKey = (intervalLevel || 0.9).toFixed(2);
  const activeLevelInfo = intervalLevels[lvlKey] || {};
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
              {rangedSeries.length} points plotted · {hasChartIntervals ? `Split Conformal ${activeLvlPct}% band (validation-calibrated)` : 'Intervals not provided by backend for this model'}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="sx-segmented" role="group" aria-label="Prediction interval level">
              {[
                { val: 0.8, label: '80% PI' },
                { val: 0.9, label: '90% PI' },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`sx-seg-btn ${Math.abs((intervalLevel || 0.9) - opt.val) < 0.01 ? 'is-active' : ''}`}
                  aria-pressed={Math.abs((intervalLevel || 0.9) - opt.val) < 0.01}
                  disabled={forecastLoading}
                  onClick={() => onIntervalLevelChange && onIntervalLevelChange(opt.val)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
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
                    name={`Prediction Interval (${activeLvlPct}%)`}
                    stroke={alpha(COLORS.accent, '44')}
                    fill={alpha(COLORS.accent, '24')}
                  />
                )}
                {lastActualPoint && (
                  <ReferenceLine
                    x={lastActualPoint.timestamp}
                    stroke={COLORS.secondary}
                    strokeDasharray="4 4"
                    label={{ value: 'Actuals end', position: 'insideTopRight', fill: COLORS.secondary, fontSize: 11 }}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="actual"
                  name="Actual Ground Truth"
                  stroke={COLORS.primary}
                  strokeWidth={2.2}
                  dot={false}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="predicted"
                  name="Predicted Forecast"
                  stroke={COLORS.accent}
                  strokeWidth={3}
                  strokeDasharray="7 3"
                  dot={false}
                  activeDot={{ r: 5 }}
                />
                {rangedSeries.some((pt) => pt.futurePredicted !== null) && (
                  <Line
                    type="monotone"
                    dataKey="futurePredicted"
                    name="Future Forecast"
                    stroke={COLORS.secondary}
                    strokeWidth={2.5}
                    strokeDasharray="2 3"
                    dot={{ r: 2.5, fill: COLORS.secondary, strokeWidth: 0 }}
                    activeDot={{ r: 5, fill: COLORS.secondary, stroke: COLORS.bg.card, strokeWidth: 1.5 }}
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

            {intervalMeta?.available && (
              <div
                aria-label="Conformal prediction intervals summary"
                style={{
                  marginTop: 14,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: COLORS.bg.dark,
                  border: `1px solid ${COLORS.bg.controlBorder}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.text.primary }}>
                    Split Conformal Prediction Intervals ({activeLvlPct}% Target · Validation-Calibrated, Test-Measured)
                  </div>
                  <div style={{ fontSize: 11.5, color: COLORS.text.muted, fontFamily: 'var(--font-mono)' }}>
                    ±{formatNumber(intervalMeta.active_half_width)} half-width · Mean test width: {formatNumber(activeLevelInfo.mean_width)} · Calibration n={intervalMeta.calibration_samples}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {['0.80', '0.90'].map((lv) => {
                    const row = intervalLevels[lv];
                    if (!row) return null;
                    const empPct = row.empirical_test_coverage != null ? (row.empirical_test_coverage * 100).toFixed(1) : 'N/A';
                    const targPct = Math.round(row.target_coverage * 100);
                    return (
                      <div
                        key={lv}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: alpha(row.meets_target ? COLORS.success : COLORS.warning, '14'),
                          border: `1px solid ${alpha(row.meets_target ? COLORS.success : COLORS.warning, '44')}`,
                          fontSize: 12,
                          color: COLORS.text.primary,
                        }}
                      >
                        <strong>{targPct}% Target:</strong> Test coverage{' '}
                        <strong style={{ color: row.meets_target ? COLORS.success : COLORS.warning }}>{empPct}%</strong>
                        {' '}({row.meets_target ? 'Meets target' : 'Falls short'}) · Width {formatNumber(row.mean_width)}
                      </div>
                    );
                  })}
                </div>

                {activeLevelInfo.shortfall_note && (
                  <div style={{ fontSize: 12, color: activeLevelInfo.meets_target ? COLORS.text.secondary : COLORS.warning }}>
                    {activeLevelInfo.shortfall_note}
                  </div>
                )}

                <AiSpotSummary
                  spot="intervals_summary"
                  title="Prediction Intervals Explanation"
                  autoLoad={false}
                  triggerLabel="Explain Intervals"
                  disabled={forecastLoading}
                  params={{
                    domain,
                    model: activeModelKey,
                    dataset_id: datasetId || undefined,
                    features_dir: featuresDir || undefined,
                    location: selectedLocation || undefined,
                    geo_filters: geoFilters && Object.keys(geoFilters).length > 0 ? geoFilters : undefined,
                    target: target || undefined,
                    interval_level: intervalLevel,
                  }}
                  signature={`${domain}:${activeModelKey}:${datasetId || 'demo'}:${selectedLocation || 'global'}:${lvlKey}:${intervalMeta.active_half_width}`}
                />
              </div>
            )}

            {intervalMeta && !intervalMeta.available && intervalMeta.reason !== 'intervals_disabled' && (
              <div
                aria-label="Conformal prediction intervals notice"
                style={{
                  marginTop: 14,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: alpha(COLORS.warning, '12'),
                  border: `1px solid ${alpha(COLORS.warning, '44')}`,
                  fontSize: 12.5,
                  color: COLORS.text.primary,
                }}
              >
                <strong style={{ color: COLORS.warning }}>Prediction Intervals Hidden:</strong>{' '}
                {intervalMeta.message || 'Not enough calibration data for the selected scope and target confidence level.'}
              </div>
            )}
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
                border: `1px solid ${COLORS.bg.controlBorder}`,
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
                border: `1px solid ${COLORS.bg.controlBorder}`,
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
                border: `1px solid ${COLORS.bg.controlBorder}`,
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
                    border: `1px solid ${futureHorizon === h ? COLORS.primary : COLORS.bg.controlBorder}`,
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
            <div style={{ marginTop: 4, fontSize: 11.5, color: COLORS.text.muted }}>
              {futureData.prediction_intervals?.available
                ? (futureData.prediction_intervals.horizon_caveat ||
                  'Intervals use one-step validation residuals (constant width across horizon steps) rather than horizon-specific calibration.')
                : (futureData.prediction_intervals?.message
                  ? `${futureData.prediction_intervals.message} (Interval calibration uses one-step validation residuals.)`
                  : 'Future interval bounds use one-step validation residuals when sufficient validation samples are available.')}
            </div>
            <div data-testid="future-upcoming-holidays" style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {upcomingHolidays.length > 0 ? (
                <>
                  <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.accentText }}>
                    Upcoming Holidays ({futureData.calendar_region || 'calendar'}):
                  </span>
                  {upcomingHolidays.map((h) => (
                    <span
                      key={`${h.date}-${h.name}`}
                      style={{
                        fontSize: 11,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: alpha(COLORS.accent, '16'),
                        border: `1px solid ${alpha(COLORS.accent, '44')}`,
                        color: COLORS.text.primary,
                      }}
                    >
                      {h.name} · {h.date}
                    </span>
                  ))}
                </>
              ) : (
                <span style={{ fontSize: 11, color: COLORS.text.muted }}>
                  No scheduled holidays in this {futureData.horizon}-step window (calendar: {futureData.calendar_region || 'other'}, supported through 2030).
                </span>
              )}
            </div>
          </div>
        )}

        {futureLoading ? (
          <CardSkeleton height={280} />
        ) : futureChartData.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <ComposedChart data={futureChartData} margin={{ top: 10, right: 20, left: 10, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.bg.border} opacity={0.6} />
              <XAxis dataKey="timestamp" tick={{ fill: COLORS.text.muted, fontSize: 11 }} interval="preserveStartEnd" minTickGap={20} />
              <YAxis tick={{ fill: COLORS.text.muted, fontSize: 11 }} domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={customTooltipStyle}
                formatter={(val, name) => {
                  if (Array.isArray(val)) {
                    return [`${formatNumber(val[0])} – ${formatNumber(val[1])}`, 'Prediction Interval'];
                  }
                  return [formatNumber(val), name];
                }}
              />
              <Legend wrapperStyle={{ fontSize: 13, color: COLORS.text.secondary, paddingTop: 10 }} />
              {futureHasIntervals && (
                <Area
                  type="monotone"
                  dataKey="intervalBand"
                  name={`Future Interval (${activeLvlPct}%)`}
                  stroke={alpha(COLORS.accent, '44')}
                  fill={alpha(COLORS.accent, '20')}
                />
              )}
              {upcomingChartMarkers.map((h) => (
                <ReferenceLine
                  key={`${h.date}-${h.name}`}
                  x={h.xLabel}
                  stroke={COLORS.accent}
                  strokeWidth={1.8}
                  strokeDasharray="4 4"
                  label={{
                    value: h.name,
                    position: 'top',
                    fill: COLORS.accentText,
                    fontSize: 10,
                    fontWeight: 700,
                  }}
                />
              ))}
              <Line
                type="monotone"
                dataKey="predicted"
                name="Future Predicted"
                stroke={COLORS.accent}
                strokeWidth={3}
                strokeDasharray="7 3"
                dot={{ r: 3, fill: COLORS.accent, strokeWidth: 0 }}
                activeDot={{ r: 5, fill: COLORS.accent, stroke: COLORS.bg.card, strokeWidth: 1.5 }}
              />
            </ComposedChart>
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
