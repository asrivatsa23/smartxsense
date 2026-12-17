import React, { useEffect, useState } from 'react';
import { fetchCalendarEffects, uploadHolidayCalendar } from '../../services/mlApi';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import AiSpotSummary from '../llm/AiSpotSummary';
import { formatFeatureName, formatNumber } from './forecastFormatters';

const CALENDAR_MODEL_FEATURES = new Set([
  'day_of_week',
  'is_weekend',
  'month',
  'day',
  'quarter',
  'week_of_month',
  'hour',
  'year',
  'payday_week',
  'season',
  'is_holiday',
  'holiday',
  'holiday_flag',
  'is_festival',
  'festival_flag',
  'festival_period',
]);

function isCalendarFeatureKey(name) {
  const low = String(name || '').toLowerCase().trim();
  return (
    CALENDAR_MODEL_FEATURES.has(low) ||
    low.includes('holiday') ||
    low.includes('festival')
  );
}

function extractCalendarShapBreakdown(explainData) {
  if (!explainData) return null;
  const rawImp = explainData.feature_importance || explainData.global_feature_importance || explainData.local_attributions;
  const listImp = explainData.features || explainData.feature_importances;
  const entries = rawImp
    ? Object.entries(rawImp).map(([feature, importance]) => ({
        rawFeature: feature,
        label: formatFeatureName(feature),
        importance: Math.abs(Number(importance) || 0),
      }))
    : Array.isArray(listImp)
      ? listImp.map((item) => ({
          rawFeature: item.feature,
          label: formatFeatureName(item.feature),
          importance: Math.abs(Number(item.importance) || 0),
        }))
      : [];

  if (entries.length === 0) return null;
  const totalImportance = entries.reduce((sum, item) => sum + item.importance, 0);
  const calendarFeatures = entries
    .filter((item) => isCalendarFeatureKey(item.rawFeature))
    .sort((a, b) => b.importance - a.importance)
    .map((item) => ({
      ...item,
      sharePct: totalImportance > 0 ? (item.importance / totalImportance) * 100 : 0,
    }));
  const calendarTotal = calendarFeatures.reduce((sum, item) => sum + item.importance, 0);
  return {
    model: explainData.model,
    isNative: Boolean(explainData.is_native),
    totalFeatures: entries.length,
    calendarFeatures,
    calendarTotal,
    calendarSharePct: totalImportance > 0 ? (calendarTotal / totalImportance) * 100 : 0,
  };
}

const DEFAULT_REGIONS = [
  { id: 'auto', label: 'Auto (Detect from Dataset)' },
  { id: 'other', label: 'None (No Regional Calendar)' },
  { id: 'india', label: 'India Festivals & National Holidays (2025–2030)' },
  { id: 'uk', label: 'UK Bank Holidays (2025–2030)' },
  { id: 'us', label: 'US Federal Holidays (2025–2030)' },
  { id: 'custom', label: 'Custom Uploaded Holiday Calendar' },
];

function SegmentCard({ title, stat, isBaseline = false }) {
  const count = Number(stat?.count ?? 0);
  const distinctDates = stat?.distinct_dates;
  const pct = stat?.uplift_vs_weekday_pct;
  const pctPositive = (pct ?? 0) >= 0;
  const pctColor = pct == null
    ? COLORS.text.muted
    : (pctPositive ? COLORS.success : COLORS.error);

  const sampleBadge = distinctDates != null
    ? `${count} rows · ${distinctDates} dates`
    : `n=${count}${stat?.share_pct != null ? ` (${stat.share_pct}%)` : ''}`;

  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: 10,
        background: COLORS.bg.dark,
        border: `1px solid ${COLORS.bg.border}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>{title}</span>
        <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.text.secondary }}>
          {sampleBadge}
        </span>
      </div>
      <div style={{ fontSize: 20, fontWeight: 800, color: count > 0 ? COLORS.text.primary : COLORS.text.muted }}>
        {count > 0 && stat?.mean != null ? formatNumber(stat.mean) : '—'}
      </div>
      <div style={{ fontSize: 11.5, color: pctColor, fontWeight: 600 }}>
        {count === 0
          ? (distinctDates != null ? '0 rows on 0 distinct dates' : 'No rows matched (n=0)')
          : isBaseline
            ? 'Baseline reference'
            : pct != null
              ? `${pctPositive ? '+' : ''}${Number(pct).toFixed(2)}% vs weekday`
              : 'No weekday baseline'}
      </div>
      {count > 0 && stat?.median != null && (
        <div style={{ fontSize: 10.5, color: COLORS.text.muted }}>
          median {formatNumber(stat.median)} · range {formatNumber(stat.min)}–{formatNumber(stat.max)}
        </div>
      )}
    </div>
  );
}

/**
 * Displays real weekday / weekend / holiday breakdown computed strictly from
 * actual dataset observations with explicit sample sizes, region selection,
 * custom holiday CSV/JSON upload, and grounded AI interpretation.
 */
function formatSeasonLabel(seasonItem, region) {
  const cleanReg = String(region || 'other').toLowerCase().trim();
  const sKey = String(seasonItem?.season || '').toLowerCase().trim();
  if (cleanReg === 'india') {
    if (sKey === 'winter') return 'Winter (Dec–Feb)';
    if (sKey === 'summer') return 'Summer (Mar–May)';
    if (sKey === 'monsoon') return 'Monsoon (Jun–Aug)';
    if (sKey === 'autumn') return 'Autumn (Sep–Nov)';
  } else {
    if (sKey === 'winter') return 'Winter (Dec–Feb)';
    if (sKey === 'spring') return 'Spring (Mar–May)';
    if (sKey === 'summer') return 'Summer (Jun–Aug)';
    if (sKey === 'autumn') return 'Autumn (Sep–Nov)';
  }
  return seasonItem?.label || seasonItem?.season || 'Season';
}

export default function CalendarEffectsPanel({
  domain,
  datasetId,
  target,
  selectedLocation,
  geoFilters,
  featuresDir,
  datasetRegion,
  setDatasetRegion,
  customHolidays,
  setCustomHolidays,
  customHolidayFileName,
  setCustomHolidayFileName,
  initialCalendarEffects = null,
  activeModelKey = null,
  forecastData = null,
  explainData = null,
  explainLoading = false,
  isExplainableModel = false,
  isMultiCity = false,
}) {
  const [data, setData] = useState(initialCalendarEffects);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (initialCalendarEffects) {
      setData(initialCalendarEffects);
    }
  }, [initialCalendarEffects]);

  const loadEffects = async (overrideRegion = datasetRegion, overrideCustom = customHolidays) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchCalendarEffects({
        domain,
        datasetId,
        target,
        location: selectedLocation || undefined,
        geoFilters,
        featuresDir,
        datasetRegion: overrideRegion,
        customHolidays: overrideCustom,
      });
      setData(res);
    } catch (err) {
      setErrorMsg(err?.raw?.message || err?.message || 'Unable to compute calendar effects.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEffects(datasetRegion, customHolidays);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain, datasetId, target, selectedLocation, featuresDir]);

  const handleRegionChange = async (nextRegion) => {
    setDatasetRegion(nextRegion);
    await loadEffects(nextRegion, customHolidays);
  };

  const handleCustomHolidayUpload = async (file) => {
    if (!file) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const res = await uploadHolidayCalendar({
        datasetId: datasetId || `demo_${domain}`,
        file,
        datasetRegion: !datasetRegion || datasetRegion === 'auto' || datasetRegion === 'other' ? 'custom' : datasetRegion,
      });
      const records = res.custom_holidays || [];
      setCustomHolidays(records);
      setCustomHolidayFileName(file.name);
      const nextReg = !datasetRegion || datasetRegion === 'auto' || datasetRegion === 'other' ? 'custom' : datasetRegion;
      if (!datasetRegion || datasetRegion === 'auto' || datasetRegion === 'other') setDatasetRegion('custom');
      await loadEffects(nextReg, records);
    } catch (err) {
      setErrorMsg(err?.raw?.message || err?.message || 'Could not parse holiday file. Include a date column (YYYY-MM-DD) and optional name.');
    } finally {
      setUploading(false);
    }
  };

  const handleClearCustom = async () => {
    setCustomHolidays([]);
    setCustomHolidayFileName('');
    const nextReg = datasetRegion === 'custom' ? 'auto' : datasetRegion;
    if (datasetRegion === 'custom') setDatasetRegion('auto');
    await loadEffects(nextReg, []);
  };

  const segs = data?.segments || {};
  const holidayCount = Number(segs?.holiday?.count ?? 0);
  const holidayDistinctDates = Number(segs?.holiday?.distinct_dates ?? data?.holidays_matched_total ?? 0);
  const matchedHolidays = data?.holidays_matched || [];
  const byDow = data?.by_day_of_week || [];
  const byMonth = data?.by_month || [];
  const monthCoverage = data?.month_coverage || {};
  const bySeason = data?.by_season || [];
  const seasonCoverage = data?.season_coverage || {};
  const calendarShap = extractCalendarShapBreakdown(explainData);
  const regionOptions = data?.supported_regions
    ? [{ id: 'auto', label: 'Auto (Detect from Dataset)' }, ...data.supported_regions.filter((r) => r.id !== 'auto')]
    : DEFAULT_REGIONS;

  return (
    <div className="sx-card" aria-label="Calendar and holiday effects" data-testid="calendar-effects-panel" style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.text.primary, margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>Calendar &amp; Holiday Effects</span>
            <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: alpha(COLORS.success, '18'), color: COLORS.success, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
              Computed from Real Data
            </span>
          </h3>
          <p style={{ fontSize: 12, color: COLORS.text.secondary, margin: '3px 0 0' }}>
            Descriptive breakdown across weekday, weekend, and regional/custom holidays through 2030 with exact row counts (non-causal).
          </p>
          {data?.date_range && (
            <>
              <p style={{ fontSize: 11.5, color: COLORS.text.muted, margin: '4px 0 0', fontFamily: 'var(--font-mono)' }}>
                {data.dataset_context?.dataset_id || datasetId || `demo_${domain}`} · {data.dataset_context?.geography_label || selectedLocation || 'All Geographies'} · {data.total_rows ?? 0} rows ({data.date_range.start} → {data.date_range.end}) · source: {data.holiday_source}
              </p>
              {(() => {
                const geoLbl = String(data.dataset_context?.geography_label || selectedLocation || 'All Geographies').trim();
                const isAllGeo = !selectedLocation && (!data.dataset_context?.location || /^all\b/i.test(geoLbl));
                return isAllGeo && (isMultiCity || data.is_multi_geography) ? (
                  <p data-testid="calendar-all-geographies-note" style={{ fontSize: 11.5, color: COLORS.warning, margin: '3px 0 0', fontWeight: 600 }}>
                    Combined across cities with different amounts of data. Pick a single city for a more reliable pattern.
                  </p>
                ) : null;
              })()}
            </>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            aria-label="Calendar effects region"
            value={datasetRegion}
            onChange={(e) => handleRegionChange(e.target.value)}
            disabled={loading || uploading}
            style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 8, padding: '7px 10px', color: COLORS.text.primary, fontSize: 12.5, fontWeight: 600 }}
          >
            {regionOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 11px',
              borderRadius: 8,
              border: `1px solid ${COLORS.bg.controlBorder}`,
              background: COLORS.bg.dark,
              color: COLORS.text.secondary,
              fontSize: 12,
              fontWeight: 600,
              cursor: uploading ? 'wait' : 'pointer',
            }}
          >
            {uploading ? <RunningLabel label="Parsing..." /> : (customHolidayFileName ? `Holidays: ${customHolidayFileName}` : '+ Holiday CSV/JSON')}
            <input
              type="file"
              aria-label="Calendar effects custom holiday file"
              accept=".csv,.json"
              style={{ display: 'none' }}
              onChange={(e) => handleCustomHolidayUpload(e.target.files?.[0] || null)}
            />
          </label>

          {customHolidays.length > 0 && (
            <button type="button" className="sx-btn sx-btn-sm" onClick={handleClearCustom} disabled={loading || uploading}>
              Clear Custom ({customHolidays.length})
            </button>
          )}

          <button type="button" className="sx-btn sx-btn-sm" onClick={() => loadEffects(datasetRegion, customHolidays)} disabled={loading}>
            {loading ? <RunningLabel label="Updating..." /> : 'Refresh'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div style={{ marginBottom: 12, padding: 10, borderRadius: 8, background: alpha(COLORS.error, '18'), color: COLORS.error, fontSize: 12.5 }}>
          {errorMsg}
        </div>
      )}

      {data?.reliability_note && (
        <div
          data-testid="calendar-reliability-note"
          style={{
            marginBottom: 14,
            padding: '9px 12px',
            borderRadius: 8,
            background: holidayDistinctDates === 0 || data.reliability === 'low' ? alpha(COLORS.warning, '12') : alpha(COLORS.primary, '10'),
            border: `1px solid ${holidayDistinctDates === 0 || data.reliability === 'low' ? alpha(COLORS.warning, '44') : alpha(COLORS.primary, '33')}`,
            color: COLORS.text.secondary,
            fontSize: 12,
          }}
        >
          <strong style={{ color: holidayDistinctDates === 0 || data.reliability === 'low' ? COLORS.warning : COLORS.primary }}>
            {holidayDistinctDates === 0 ? 'No Matched Holidays:' : data.reliability === 'low' ? 'Small Sample Notice:' : 'Sample Coverage:'}
          </strong>{' '}
          {data.reliability_note}
        </div>
      )}

      {data?.available && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 12 }}>
            <SegmentCard title="Weekday (Non-Holiday)" stat={segs.weekday} isBaseline />
            <SegmentCard title="Weekend (Sat–Sun)" stat={segs.weekend} />
            <SegmentCard title="Holiday / Festival" stat={segs.holiday} />
          </div>

          {byDow.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
              {byDow.map((d) => (
                <div
                  key={d.day_of_week}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: d.is_weekend ? alpha(COLORS.primary, '0c') : COLORS.bg.dark,
                    border: `1px solid ${COLORS.bg.border}`,
                  }}
                >
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: d.is_weekend ? COLORS.primary : COLORS.text.muted }}>
                    {d.label.slice(0, 3)} · n={d.count}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: COLORS.text.primary, marginTop: 2 }}>
                    {d.count > 0 && d.mean != null ? formatNumber(d.mean) : '—'}
                  </div>
                </div>
              ))}
            </div>
          )}

          {matchedHolidays.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.muted, textTransform: 'uppercase' }}>
                Matched Holidays ({holidayCount} rows on {data.holidays_matched_total} distinct dates):
              </span>
              {matchedHolidays.slice(0, 10).map((h) => (
                <span
                  key={`${h.date}-${h.name}`}
                  style={{
                    fontSize: 11,
                    padding: '3px 8px',
                    borderRadius: 999,
                    background: alpha(COLORS.warning, '14'),
                    border: `1px solid ${alpha(COLORS.warning, '33')}`,
                    color: COLORS.text.primary,
                  }}
                >
                  {h.name} ({h.date}) · avg {formatNumber(h.mean)} · n={h.count}
                </span>
              ))}
            </div>
          )}

          {/* Month & Season Pattern (Real Observations Only) */}
          <div
            data-testid="calendar-month-season"
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.text.primary }}>
                Month &amp; Season Pattern
              </span>
              <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.text.muted }}>
                {monthCoverage.distinct_months ?? byMonth.length} months · {seasonCoverage.distinct_seasons ?? bySeason.length} seasons
              </span>
            </div>

            {monthCoverage.available && byMonth.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8 }}>
                {byMonth.map((m) => {
                  const isLowSample = m.low_sample != null ? Boolean(m.low_sample) : (m.distinct_days != null ? m.distinct_days < 20 : false);
                  return (
                    <div
                      key={m.month}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: COLORS.bg.card,
                        border: `1px solid ${COLORS.bg.border}`,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.text.muted }}>
                          {m.short_label || m.label.slice(0, 3)} · n={m.count}
                        </span>
                        {isLowSample && (
                          <span
                            data-testid="calendar-low-sample-tag"
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              padding: '1px 5px',
                              borderRadius: 999,
                              background: alpha(COLORS.warning, '18'),
                              color: COLORS.warning,
                              border: `1px solid ${alpha(COLORS.warning, '44')}`,
                            }}
                          >
                            low sample
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: COLORS.text.primary, marginTop: 2 }}>
                        {m.mean != null ? formatNumber(m.mean) : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div data-testid="calendar-month-empty" style={{ fontSize: 12, color: COLORS.text.secondary }}>
                {monthCoverage.message || 'Not enough data to compare months (need at least 2 distinct months).'}
              </div>
            )}

            {seasonCoverage.available && bySeason.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                {bySeason.map((s) => {
                  const isLowSample = s.low_sample != null ? Boolean(s.low_sample) : (s.distinct_days != null ? s.distinct_days < 45 : false);
                  return (
                    <div
                      key={s.season}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: alpha(COLORS.primary, '0a'),
                        border: `1px solid ${alpha(COLORS.primary, '33')}`,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.primary }}>
                          {formatSeasonLabel(s, data?.region)} · n={s.count}
                        </span>
                        {isLowSample && (
                          <span
                            data-testid="calendar-low-sample-tag"
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              padding: '1px 5px',
                              borderRadius: 999,
                              background: alpha(COLORS.warning, '18'),
                              color: COLORS.warning,
                              border: `1px solid ${alpha(COLORS.warning, '44')}`,
                            }}
                          >
                            low sample
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 13.5, fontWeight: 800, color: COLORS.text.primary, marginTop: 2 }}>
                        {s.mean != null ? formatNumber(s.mean) : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div data-testid="calendar-season-empty" style={{ fontSize: 12, color: COLORS.text.secondary }}>
                {seasonCoverage.message || 'Not enough data to group by season (need at least 4 distinct months across 2 seasons).'}
              </div>
            )}

            <p data-testid="calendar-hemisphere-note" style={{ fontSize: 11, color: COLORS.text.muted, margin: 0 }}>
              Seasons are grouped by calendar months and do not account for the southern hemisphere.
            </p>
          </div>

          {/* Model View (Existing SHAP Attributions for Calendar Features) */}
          <div
            data-testid="calendar-model-shap-view"
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              background: COLORS.bg.dark,
              border: `1px solid ${COLORS.bg.border}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.text.primary }}>
                Model Calendar Importance ({explainData?.is_native ? 'Model Weights' : 'SHAP View'})
              </span>
              {calendarShap && (
                <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.primary, fontWeight: 700 }}>
                  {calendarShap.calendarSharePct.toFixed(1)}% of total importance ({calendarShap.model || activeModelKey})
                </span>
              )}
            </div>

            {!forecastData ? (
              <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
                No fitted model run in this session yet. Run a forecast to inspect how much calendar features matter in the model.
              </div>
            ) : explainLoading ? (
              <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
                <RunningLabel label="Loading SHAP calendar importance..." />
              </div>
            ) : !isExplainableModel ? (
              <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
                SHAP feature attributions are unavailable for {String(forecastData?.model || activeModelKey || 'this model').replace(/_/g, ' ')}. Switch to Random Forest, XGBoost, Trend XGBoost, or Hybrid to inspect calendar SHAP weights.
              </div>
            ) : !calendarShap ? (
              <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
                No SHAP attribution result computed yet for this model. Click &ldquo;Recompute SHAP&rdquo; in Top Forecast Drivers below to populate calendar feature weights.
              </div>
            ) : calendarShap.calendarFeatures.length === 0 ? (
              <div style={{ fontSize: 12, color: COLORS.text.secondary }}>
                No calendar or holiday features appeared in the SHAP output for {calendarShap.model || activeModelKey}.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                {calendarShap.calendarFeatures.map((feat) => (
                  <div
                    key={feat.rawFeature}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: COLORS.bg.card,
                      border: `1px solid ${COLORS.bg.border}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.text.primary }}>
                      {feat.label}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontFamily: 'var(--font-mono)', color: COLORS.text.secondary }}>
                      <span>{formatNumber(feat.importance, 4)}</span>
                      <span>{feat.sharePct.toFixed(1)}%</span>
                    </div>
                    <div style={{ height: 4, borderRadius: 999, background: COLORS.bg.dark, overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.max(4, Math.min(100, feat.sharePct))}%`,
                          background: COLORS.primary,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <AiSpotSummary
            spot="calendar_summary"
            title="Calendar & Holiday Summary"
            autoLoad={false}
            triggerLabel="Explain Calendar Effects"
            disabled={loading}
            params={{
              domain,
              dataset_id: datasetId || undefined,
              features_dir: featuresDir || undefined,
              location: selectedLocation || undefined,
              geo_filters: geoFilters && Object.keys(geoFilters).length > 0 ? geoFilters : undefined,
              target: target || undefined,
              dataset_region: datasetRegion || undefined,
              custom_holidays: customHolidays && customHolidays.length > 0 ? customHolidays : undefined,
            }}
            signature={`${domain}:${datasetId || 'demo'}:${selectedLocation || 'all'}:${datasetRegion}:${customHolidays?.length || 0}:${data?.total_rows || 0}`}
          />
        </div>
      )}
    </div>
  );
}
