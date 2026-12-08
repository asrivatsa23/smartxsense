import React, { useEffect, useState } from 'react';
import { fetchCalendarEffects, uploadHolidayCalendar } from '../../services/mlApi';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import AiSpotSummary from '../llm/AiSpotSummary';
import { formatNumber } from './forecastFormatters';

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
  const pct = stat?.uplift_vs_weekday_pct;
  const pctPositive = (pct ?? 0) >= 0;
  const pctColor = pct == null
    ? COLORS.text.muted
    : (pctPositive ? COLORS.success : COLORS.accent);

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
          n={count}{stat?.share_pct != null ? ` (${stat.share_pct}%)` : ''}
        </span>
      </div>
      <div style={{ fontSize: 20, fontWeight: 800, color: count > 0 ? COLORS.text.primary : COLORS.text.muted }}>
        {count > 0 && stat?.mean != null ? formatNumber(stat.mean) : '—'}
      </div>
      <div style={{ fontSize: 11.5, color: pctColor, fontWeight: 600 }}>
        {count === 0
          ? 'No rows matched (n=0)'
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
  const matchedHolidays = data?.holidays_matched || [];
  const byDow = data?.by_day_of_week || [];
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
            <p style={{ fontSize: 11.5, color: COLORS.text.muted, margin: '4px 0 0', fontFamily: 'var(--font-mono)' }}>
              {data.dataset_context?.dataset_id || datasetId || `demo_${domain}`} · {data.dataset_context?.geography_label || selectedLocation || 'All Geographies'} · {data.total_rows ?? 0} rows ({data.date_range.start} → {data.date_range.end}) · source: {data.holiday_source}
            </p>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            aria-label="Calendar effects region"
            value={datasetRegion}
            onChange={(e) => handleRegionChange(e.target.value)}
            disabled={loading || uploading}
            style={{ background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 8, padding: '7px 10px', color: COLORS.text.primary, fontSize: 12.5, fontWeight: 600 }}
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
              border: `1px solid ${COLORS.bg.border}`,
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
        <div style={{ marginBottom: 12, padding: 10, borderRadius: 8, background: alpha(COLORS.accent, '18'), color: COLORS.accent, fontSize: 12.5 }}>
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
            background: holidayCount === 0 || data.reliability === 'low' ? alpha(COLORS.warning, '12') : alpha(COLORS.primary, '10'),
            border: `1px solid ${holidayCount === 0 || data.reliability === 'low' ? alpha(COLORS.warning, '44') : alpha(COLORS.primary, '33')}`,
            color: COLORS.text.secondary,
            fontSize: 12,
          }}
        >
          <strong style={{ color: holidayCount === 0 || data.reliability === 'low' ? COLORS.warning : COLORS.primary }}>
            {holidayCount === 0 ? 'No Matched Holidays:' : data.reliability === 'low' ? 'Small Sample Notice:' : 'Sample Coverage:'}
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
                Matched Holidays ({data.holidays_matched_total}):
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
