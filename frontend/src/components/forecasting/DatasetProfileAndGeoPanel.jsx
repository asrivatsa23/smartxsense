import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { formatNumber } from './forecastFormatters';

/**
 * Dataset Intelligence profiling card + cascading Geographic Scope selector card.
 */
export default function DatasetProfileAndGeoPanel({
  selectedDatasetId,
  domain,
  datasetProfile,
  profileLoading,
  profileError,
  selectedTargetOverride,
  setSelectedTargetOverride,
  loadDatasetProfile,
  geoMeta,
  geoFilters,
  selectedLocation,
  handleLocationChange,
}) {
  return (
    <>
      {selectedDatasetId && (
        <div
          style={{
            background: COLORS.bg.dark,
            border: `1px solid ${COLORS.bg.border}`,
            borderRadius: 12,
            padding: 16,
            marginTop: 4,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 18 }}>🧠</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>Dataset Intelligence</span>
              <span style={{ fontSize: 12, color: COLORS.text.muted }}>Automated schema inspection &amp; suitability score</span>
            </div>
            {datasetProfile && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: COLORS.text.secondary }}>Domain Fit:</span>
                <span
                  style={{
                    background:
                      datasetProfile.confidence_label === 'High'
                        ? alpha(COLORS.success, '22')
                        : datasetProfile.confidence_label === 'Medium'
                        ? alpha(COLORS.warning, '22')
                        : alpha(COLORS.error, '22'),
                    color:
                      datasetProfile.confidence_label === 'High'
                        ? COLORS.success
                        : datasetProfile.confidence_label === 'Medium'
                        ? COLORS.warning
                        : COLORS.error,
                    border: `1px solid ${alpha(
                      datasetProfile.confidence_label === 'High'
                        ? COLORS.success
                        : datasetProfile.confidence_label === 'Medium'
                        ? COLORS.warning
                        : COLORS.error,
                      '44',
                    )}`,
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                  }}
                >
                  {domain} — {datasetProfile.confidence_label} ({Math.round(datasetProfile.confidence * 100)}%)
                </span>
              </div>
            )}
          </div>

          {profileLoading ? (
            <div style={{ fontSize: 13, color: COLORS.text.muted, padding: '8px 0' }}>
              Analyzing dataset schema and profiling features...
            </div>
          ) : profileError ? (
            <div style={{ fontSize: 13, color: COLORS.error, padding: '6px 0' }}>{profileError}</div>
          ) : datasetProfile ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Rows &amp; Columns</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                    {formatNumber(datasetProfile.row_count, 0)} rows × {datasetProfile.column_count} cols
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Date Column</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary, marginTop: 2 }}>
                    📅 {datasetProfile.time_column || 'None Detected'}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Target Column</div>
                  {datasetProfile.target_candidates && datasetProfile.target_candidates.length > 1 ? (
                    <select
                      aria-label="Target column"
                      value={selectedTargetOverride || datasetProfile.selected_target || ''}
                      onChange={(e) => {
                        const target = e.target.value;
                        setSelectedTargetOverride(target);
                        loadDatasetProfile(selectedDatasetId, domain, target);
                      }}
                      style={{
                        width: '100%',
                        background: COLORS.bg.dark,
                        border: `1px solid ${COLORS.primary}`,
                        color: COLORS.success,
                        fontWeight: 700,
                        fontSize: 12,
                        borderRadius: 6,
                        padding: '2px 4px',
                        marginTop: 2,
                        outline: 'none',
                      }}
                    >
                      {datasetProfile.target_candidates.map((t) => (
                        <option key={t} value={t}>
                          🎯 {t}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.success, marginTop: 2 }}>
                      🎯 {datasetProfile.selected_target || 'None Detected'}
                    </div>
                  )}
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Unique Timestamps</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                    ⏱️ {formatNumber(datasetProfile.unique_timestamps || datasetProfile.suitability?.unique_timestamps || 0, 0)}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Duplicates Removed</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                    🧹 {formatNumber(datasetProfile.duplicate_rows_removed || datasetProfile.duplicate_rows || 0, 0)}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Timestamps Handled</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                    🔄 {formatNumber(datasetProfile.duplicate_timestamps_count || 0, 0)}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Missing Imputed</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.text.primary, marginTop: 2 }}>
                    ✨ {formatNumber(datasetProfile.missing_values_handled || 0, 0)}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Excluded Features</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.warning, marginTop: 2 }}>
                    🛡️ {datasetProfile.excluded_features_count ?? datasetProfile.ignored_columns?.length ?? 0}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Forecast Features</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary, marginTop: 2 }}>
                    📊 {datasetProfile.final_forecasting_features_count ?? 0}
                  </div>
                </div>

                <div style={{ background: COLORS.bg.card, padding: 10, borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                  <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: 'uppercase' }}>Suitability Status</div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color:
                        (datasetProfile.suitability?.classification || (datasetProfile.suitable ? 'SUITABLE' : 'UNSUITABLE')) === 'SUITABLE'
                          ? COLORS.success
                          : (datasetProfile.suitability?.classification === 'SUITABLE_WITH_WARNINGS' ? COLORS.warning : COLORS.error),
                      marginTop: 2,
                    }}
                  >
                    {datasetProfile.suitability?.status_label || (datasetProfile.suitable ? '✓ Fully Suitable' : '⚠️ Unsuitable')}
                  </div>
                </div>
              </div>

              <div
                aria-label="Dataset summary"
                style={{
                  background: COLORS.bg.card,
                  borderRadius: 8,
                  padding: '10px 12px',
                  border: `1px solid ${COLORS.bg.border}`,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '6px 16px',
                  fontSize: 12,
                  color: COLORS.text.secondary,
                }}
              >
                <span style={{ fontWeight: 700, color: COLORS.text.primary, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Dataset Summary:
                </span>
                <span>
                  Domain: <strong style={{ color: COLORS.text.primary }}>{domain === 'electricity' ? 'Electricity' : 'Retail'}</strong>
                </span>
                <span>
                  Target: <strong style={{ color: COLORS.text.primary }}>{datasetProfile.selected_target || 'None Detected'}</strong>
                </span>
                <span>
                  Date range:{' '}
                  <strong style={{ color: COLORS.text.primary }}>
                    {datasetProfile.date_range?.start && datasetProfile.date_range?.end
                      ? `${datasetProfile.date_range.start} → ${datasetProfile.date_range.end}`
                      : 'Unavailable'}
                  </strong>
                </span>
                <span>
                  Rows: <strong style={{ color: COLORS.text.primary }}>{formatNumber(datasetProfile.row_count, 0)}</strong>
                </span>
                <span>
                  Frequency:{' '}
                  <strong style={{ color: COLORS.text.primary }}>
                    {datasetProfile.frequency || 'Unknown'}
                  </strong>
                </span>
                {datasetProfile.unit &&
                  datasetProfile.unit !== 'Unspecified in source' &&
                  datasetProfile.unit_source !== 'unspecified' && (
                    <span>
                      Unit: <strong style={{ color: COLORS.text.primary }}>{datasetProfile.unit}</strong>
                    </span>
                  )}
              </div>

              {datasetProfile.domain_mismatch && datasetProfile.domain_mismatch_message && (
                <div
                  role="alert"
                  style={{
                    background: alpha(COLORS.warning, '14'),
                    border: `1px solid ${alpha(COLORS.warning, '55')}`,
                    color: COLORS.warning,
                    borderRadius: 8,
                    padding: '10px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  ⚠️ {datasetProfile.domain_mismatch_message}
                </div>
              )}

              <div style={{ background: COLORS.bg.card, borderRadius: 8, padding: 12, border: `1px solid ${COLORS.bg.border}`, fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                <div style={{ fontWeight: 600, color: COLORS.text.primary, marginBottom: 4 }}>
                  {datasetProfile.explanation}
                </div>
                {datasetProfile.suitability?.warnings?.length > 0 && (
                  <div style={{ color: COLORS.warning, marginTop: 4 }}>
                    ⚠️ <strong>Warnings:</strong> {datasetProfile.suitability.warnings.join(' | ')}
                  </div>
                )}
                {datasetProfile.suitability?.reasons?.length > 0 && (
                  <div style={{ color: COLORS.error, marginTop: 4 }}>
                    ⛔ <strong>Unsuitability Reasons:</strong> {datasetProfile.suitability.reasons.join(' | ')}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {selectedDatasetId && geoMeta && geoMeta.has_geography && (
        <div
          style={{
            background: COLORS.bg.dark,
            border: `1px solid ${COLORS.bg.border}`,
            borderRadius: 12,
            padding: 16,
            marginTop: 4,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 18 }}>🌍</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>Geographic Scope</span>
              <span style={{ fontSize: 12, color: COLORS.text.muted }}>Cascading location filters</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {geoMeta.unit && (
                <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.secondary, background: alpha(COLORS.secondary, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.secondary, '44')}` }}>
                  {domain === 'electricity' ? '⚡ ' : ''}
                  {geoMeta.unit_source === 'unspecified' || geoMeta.unit === 'Unspecified in source'
                    ? 'Unit not specified'
                    : (geoMeta.unit_label || `Unit: ${geoMeta.unit}`)}
                </span>
              )}
              {geoMeta.allow_aggregate === false && (
                <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.warning, background: alpha(COLORS.warning, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.warning, '44')}` }} title={geoMeta.aggregation_disabled_reason}>
                  ⚠️ Aggregation Disabled: {geoMeta.aggregation_disabled_reason || 'Incompatible series'}
                </span>
              )}
              {geoMeta.dataset_format === 'wide_multiseries' && geoMeta.coverage_meta?.coverage_pct !== undefined && (
                <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.accentText, background: alpha(COLORS.accent, '16'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.accent, '44')}` }}>
                  📈 {geoMeta.coverage_meta.coverage_pct}% Coverage ({geoMeta.coverage_meta.included_count} series)
                </span>
              )}
              {selectedLocation && (
                <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.success, background: alpha(COLORS.success, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.success, '44')}` }}>
                  📍 Active: {selectedLocation}
                </span>
              )}
              <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, background: alpha(COLORS.primary, '18'), padding: '2px 8px', borderRadius: 6, border: `1px solid ${alpha(COLORS.primary, '44')}` }}>
                📊 {formatNumber(geoMeta.filtered_rows, 0)} records {selectedLocation ? `(${geoMeta.training_rows ?? (geoMeta.filtered_rows ? Math.floor(geoMeta.filtered_rows * 0.70) : 0)} training obs.)` : ''} / {formatNumber(geoMeta.total_rows, 0)} total
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
            {geoMeta.available_locations?.length > 0 && (
              <div style={{ background: COLORS.bg.card, borderRadius: 10, padding: 12, border: `1px solid ${COLORS.bg.border}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                  <label style={{ fontSize: 11, fontWeight: 800, color: COLORS.primary, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                    🎯 SELECT SPECIFIC LOCATION / PLACE
                  </label>
                  {selectedLocation && (
                    <button
                      type="button"
                      onClick={() => handleLocationChange({ country: '', state: '', district: '', region: '', city: '', location: '' }, '')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: COLORS.primary,
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        textDecoration: 'underline',
                      }}
                    >
                      {geoMeta.dataset_format === 'wide_multiseries' ? (geoMeta.allow_aggregate === false ? 'Clear Selection' : 'Reset to Aggregate') : 'Reset to All Geographies'}
                    </button>
                  )}
                </div>
                <select
                  aria-label="Specific geographic location"
                  value={selectedLocation || ''}
                  onChange={(e) => {
                    const loc = e.target.value;
                    if (!loc) {
                      handleLocationChange({ country: '', state: '', district: '', region: '', city: '', location: '' }, '');
                    } else {
                      handleLocationChange({ ...geoFilters, location: loc }, loc);
                    }
                  }}
                  style={{
                    width: '100%',
                    background: COLORS.bg.dark,
                    border: `1px solid ${selectedLocation ? COLORS.primary : COLORS.bg.controlBorder}`,
                    borderRadius: 8,
                    padding: '8px 12px',
                    color: COLORS.text.primary,
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  <option value="" disabled={geoMeta.allow_aggregate === false}>
                    {geoMeta.dataset_format === 'wide_multiseries'
                      ? (geoMeta.allow_aggregate === false
                          ? `⚠️ Aggregate Disabled (${geoMeta.aggregation_disabled_reason || 'Incompatible series'})`
                          : (geoMeta.aggregate_label ? `-- ${geoMeta.aggregate_label} --` : '-- All (Aggregate) --'))
                      : (geoMeta.aggregate_label ? `-- ${geoMeta.aggregate_label} --` : '-- All Geographies --')}
                  </option>
                  {geoMeta.available_locations.map((loc) => (
                    <option key={loc} value={loc}>📍 {loc}</option>
                  ))}
                </select>
              </div>
            )}

            {geoMeta.hierarchy_levels && geoMeta.hierarchy_levels.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                {geoMeta.hierarchy_levels.map((lvl) => (
                  <div key={lvl.level_key}>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4, textTransform: 'uppercase' }}>
                      {lvl.label}
                    </label>
                    <select
                      aria-label={`Geographic filter ${lvl.label}`}
                      value={geoFilters[lvl.level_key] || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { ...geoFilters, [lvl.level_key]: val };
                        handleLocationChange(next, val || '');
                      }}
                      style={{
                        width: '100%',
                        background: COLORS.bg.card,
                        border: `1px solid ${COLORS.bg.controlBorder}`,
                        borderRadius: 8,
                        padding: '6px 10px',
                        color: COLORS.text.primary,
                        fontSize: 12,
                      }}
                    >
                      <option value="">All {lvl.plural_label || `${lvl.label}s`}</option>
                      {lvl.values?.map((v) => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                {geoMeta.levels?.countries?.length > 0 && (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>COUNTRY</label>
                    <select
                      aria-label="Country filter"
                      value={geoFilters.country || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { country: val, state: '', district: '', region: '', city: '', location: '' };
                        handleLocationChange(next, val);
                      }}
                      style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                    >
                      <option value="">All Countries</option>
                      {geoMeta.levels.countries.map((c) => (<option key={c} value={c}>{c}</option>))}
                    </select>
                  </div>
                )}
                {geoMeta.levels?.states?.length > 0 && (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>STATE</label>
                    <select
                      aria-label="State filter"
                      value={geoFilters.state || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { ...geoFilters, state: val, district: '', region: '', city: '', location: '' };
                        handleLocationChange(next, val || geoFilters.country || '');
                      }}
                      style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                    >
                      <option value="">All States</option>
                      {geoMeta.levels.states.map((s) => (<option key={s} value={s}>{s}</option>))}
                    </select>
                  </div>
                )}
                {geoMeta.levels?.districts?.length > 0 && (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>DISTRICT</label>
                    <select
                      aria-label="District filter"
                      value={geoFilters.district || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { ...geoFilters, district: val, city: '', location: '' };
                        handleLocationChange(next, val || geoFilters.state || '');
                      }}
                      style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                    >
                      <option value="">All Districts</option>
                      {geoMeta.levels.districts.map((d) => (<option key={d} value={d}>{d}</option>))}
                    </select>
                  </div>
                )}
                {geoMeta.levels?.regions?.length > 0 && (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>REGION</label>
                    <select
                      aria-label="Region filter"
                      value={geoFilters.region || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { ...geoFilters, region: val, city: '', location: '' };
                        handleLocationChange(next, val || geoFilters.state || '');
                      }}
                      style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                    >
                      <option value="">All Regions</option>
                      {geoMeta.levels.regions.map((r) => (<option key={r} value={r}>{r}</option>))}
                    </select>
                  </div>
                )}
                {geoMeta.levels?.cities?.length > 0 && (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 4 }}>CITY / AREA</label>
                    <select
                      aria-label="City filter"
                      value={geoFilters.city || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { ...geoFilters, city: val, location: '' };
                        handleLocationChange(next, val || geoFilters.district || geoFilters.state || '');
                      }}
                      style={{ width: '100%', background: COLORS.bg.card, border: `1px solid ${COLORS.bg.controlBorder}`, borderRadius: 8, padding: '6px 10px', color: COLORS.text.primary, fontSize: 12 }}
                    >
                      <option value="">All Cities</option>
                      {geoMeta.levels.cities.map((ci) => (<option key={ci} value={ci}>{ci}</option>))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
