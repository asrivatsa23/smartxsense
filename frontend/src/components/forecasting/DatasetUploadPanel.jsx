import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import AiSpotSummary from '../llm/AiSpotSummary';
import { formatNumber } from './forecastFormatters';

/**
 * Dataset upload, schema validation, preprocessing preparation, and
 * transparent "What Preprocessing Did" summary card.
 */
export default function DatasetUploadPanel({
  sectionUploadRef,
  uploadFile,
  setUploadFile,
  uploadDomain,
  setUploadDomain,
  datasetRegion,
  setDatasetRegion,
  customHolidays,
  customHolidayFileName,
  onCustomHolidayFileSelect,
  onClearCustomHolidays,
  uploadLoading,
  uploadStepBusy,
  uploadInfo,
  uploadValidation,
  uploadProcess,
  uploadedDatasetId,
  selectedDatasetId,
  customFeaturesDir,
  setUploadedDatasetId,
  setUploadInfo,
  setUploadValidation,
  setUploadProcess,
  setUploadError,
  handleUseDemoDataset,
  handleUploadStep,
  handleValidateStep,
  handlePreprocessStep,
  handleUploadAndPrepare,
}) {
  return (
    <div
      ref={sectionUploadRef}
      style={{ marginTop: 4, background: COLORS.bg.dark, border: `1px solid ${COLORS.bg.border}`, borderRadius: 12, padding: 16 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.text.primary }}>Dataset Upload &amp; Preparation</div>
          <div style={{ fontSize: 12, color: COLORS.text.secondary, marginTop: 2 }}>
            Upload a CSV/Excel file, validate schema, preprocess feature splits, or reset to built-in demo datasets.
          </div>
        </div>
        <button
          type="button"
          className="sx-btn sx-btn-sm"
          onClick={handleUseDemoDataset}
          disabled={uploadLoading}
        >
          Use Demo Dataset
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'end' }}>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6 }}>FILE</label>
          <input
            type="file"
            aria-label="Upload dataset file"
            accept=".csv,.xlsx"
            onChange={(e) => {
              setUploadFile(e.target.files?.[0] || null);
              setUploadedDatasetId(null);
              setUploadInfo(null);
              setUploadValidation(null);
              setUploadProcess(null);
              setUploadError(null);
            }}
            style={{ width: '100%', color: COLORS.text.secondary, fontSize: 12 }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6 }}>DOMAIN</label>
          <select
            aria-label="Upload domain"
            value={uploadDomain}
            onChange={(e) => setUploadDomain(e.target.value)}
            style={{
              width: '100%',
              background: COLORS.bg.card,
              border: `1px solid ${COLORS.bg.controlBorder}`,
              borderRadius: 8,
              padding: '8px 10px',
              color: COLORS.text.primary,
              fontSize: 13,
            }}
          >
            <option value="retail">Retail</option>
            <option value="electricity">Electricity</option>
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6 }}>HOLIDAY REGION (TO 2030)</label>
          <select
            aria-label="Holiday calendar region"
            value={datasetRegion || 'auto'}
            onChange={(e) => setDatasetRegion && setDatasetRegion(e.target.value)}
            style={{
              width: '100%',
              background: COLORS.bg.card,
              border: `1px solid ${COLORS.bg.controlBorder}`,
              borderRadius: 8,
              padding: '8px 10px',
              color: COLORS.text.primary,
              fontSize: 13,
            }}
          >
            <option value="auto">Auto (Detect from Dataset)</option>
            <option value="other">None (No Regional Calendar)</option>
            <option value="india">India Festivals (2025–2030)</option>
            <option value="uk">UK Bank Holidays (2025–2030)</option>
            <option value="us">US Federal Holidays (2025–2030)</option>
            <option value="custom">Custom Uploaded Calendar</option>
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: COLORS.text.secondary, marginBottom: 6 }}>CUSTOM HOLIDAYS (CSV/JSON)</label>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="file"
              aria-label="Upload custom holidays file"
              accept=".csv,.json"
              onChange={(e) => onCustomHolidayFileSelect && onCustomHolidayFileSelect(e.target.files?.[0] || null)}
              style={{ width: '100%', color: COLORS.text.secondary, fontSize: 11.5 }}
            />
            {Array.isArray(customHolidays) && customHolidays.length > 0 && (
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => onClearCustomHolidays && onClearCustomHolidays()}
                title={customHolidayFileName || 'Clear custom holiday dates'}
              >
                Clear ({customHolidays.length})
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="sx-btn sx-btn-sm"
            onClick={() => handleUploadStep()}
            disabled={uploadLoading || !uploadFile}
          >
            {uploadStepBusy === 'upload' ? <RunningLabel label="Running..." /> : '1. Upload'}
          </button>
          <button
            type="button"
            className="sx-btn sx-btn-sm"
            onClick={() => handleValidateStep()}
            disabled={uploadLoading || (!uploadedDatasetId && !selectedDatasetId)}
          >
            {uploadStepBusy === 'validate' ? <RunningLabel label="Running..." /> : '2. Validate'}
          </button>
          <button
            type="button"
            className="sx-btn sx-btn-sm"
            onClick={() => handlePreprocessStep()}
            disabled={uploadLoading || (!uploadedDatasetId && !selectedDatasetId)}
          >
            {uploadStepBusy === 'preprocess' ? <RunningLabel label="Running..." /> : '3. Preprocess'}
          </button>
          <button
            type="button"
            className="sx-btn sx-btn-primary sx-btn-sm"
            onClick={handleUploadAndPrepare}
            disabled={uploadLoading || !uploadFile}
          >
            {uploadLoading && !uploadStepBusy ? <RunningLabel label="Running..." /> : 'Upload → Validate → Prepare'}
          </button>
        </div>
      </div>

      {uploadFile && (
        <div style={{ marginTop: 10, fontSize: 12, color: COLORS.text.secondary }}>
          Selected: <strong style={{ color: COLORS.text.primary }}>{uploadFile.name}</strong>
          {' · '}{(uploadFile.size / 1024).toFixed(1)} KB
        </div>
      )}

      {uploadInfo && (
        <div style={{ marginTop: 10, fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.6 }}>
          Uploaded <strong style={{ color: COLORS.text.primary }}>{uploadInfo.filename}</strong>
          {' · '}rows {uploadInfo.row_count}
          {' · '}cols {uploadInfo.column_count}
          {uploadInfo.columns?.length ? ` · columns: ${uploadInfo.columns.slice(0, 8).join(', ')}${uploadInfo.columns.length > 8 ? '…' : ''}` : ''}
          {uploadValidation ? ` · validation: ${uploadValidation.is_valid ? 'passed' : 'failed'}` : ''}
          {uploadProcess ? ` · features_ready: ${uploadProcess.features_ready ? 'yes' : 'no'}` : ''}
          {customFeaturesDir ? ' · active features_dir set' : ''}
        </div>
      )}

      {uploadValidation && (
        <div
          aria-label="Validation column audit"
          data-testid="validation-column-audit"
          style={{
            marginTop: 12,
            padding: 14,
            borderRadius: 10,
            background: COLORS.bg.card,
            border: `1px solid ${alpha(uploadValidation.is_valid ? COLORS.primary : COLORS.error, '44')}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: COLORS.text.primary }}>
              Column &amp; Schema Audit
            </span>
            <span
              style={{
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
                fontWeight: 700,
                color: uploadValidation.is_valid ? COLORS.success : COLORS.error,
              }}
            >
              {uploadValidation.is_valid ? 'Validation Passed' : 'Validation Failed'}
            </span>
          </div>

          {Array.isArray(uploadValidation.column_audit?.missing_required) && uploadValidation.column_audit.missing_required.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.error, textTransform: 'uppercase' }}>
                Missing Required Columns
              </div>
              {uploadValidation.column_audit.missing_required.map((item) => (
                <div
                  key={item.role}
                  style={{
                    fontSize: 12,
                    color: COLORS.error,
                    background: alpha(COLORS.error, '12'),
                    border: `1px solid ${alpha(COLORS.error, '33')}`,
                    borderRadius: 8,
                    padding: '6px 10px',
                  }}
                >
                  <strong>{item.role}:</strong> {item.message}
                </div>
              ))}
            </div>
          )}

          {Array.isArray(uploadValidation.column_audit?.found) && uploadValidation.column_audit.found.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.success, textTransform: 'uppercase' }}>
                Detected Columns &amp; Capabilities
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {uploadValidation.column_audit.found.map((item) => (
                  <span
                    key={`${item.role}-${item.column}`}
                    title={item.used_for}
                    style={{
                      fontSize: 11.5,
                      padding: '4px 9px',
                      borderRadius: 8,
                      background: alpha(COLORS.success, '12'),
                      border: `1px solid ${alpha(COLORS.success, '38')}`,
                      color: COLORS.text.primary,
                    }}
                  >
                    <strong style={{ color: COLORS.success, textTransform: 'capitalize' }}>{item.role}:</strong>{' '}
                    <code>{item.column}</code>
                    <span style={{ color: COLORS.text.secondary }}> — {item.used_for}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {Array.isArray(uploadValidation.column_audit?.missing_optional) && uploadValidation.column_audit.missing_optional.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.warning, textTransform: 'uppercase' }}>
                Optional Feature Columns Not Found
              </div>
              {uploadValidation.column_audit.missing_optional.map((item) => (
                <div
                  key={item.role}
                  style={{
                    fontSize: 12,
                    color: COLORS.text.secondary,
                    background: alpha(COLORS.warning, '10'),
                    border: `1px solid ${alpha(COLORS.warning, '33')}`,
                    borderRadius: 8,
                    padding: '6px 10px',
                  }}
                >
                  <strong style={{ color: COLORS.warning, textTransform: 'capitalize' }}>{item.role}:</strong> {item.message}
                </div>
              ))}
            </div>
          )}

          {uploadValidation.is_ambiguous_target && Array.isArray(uploadValidation.ambiguous_targets) && (
            <div style={{ fontSize: 12, color: COLORS.warning }}>
              Multiple numeric target candidates detected ({uploadValidation.ambiguous_targets.join(', ')}). Confirm or switch the target column in Dataset Intelligence below.
            </div>
          )}

          {uploadValidation.column_audit?.rename_hint && (
            <div style={{ fontSize: 11.5, color: COLORS.text.muted }}>
              Tip: {uploadValidation.column_audit.rename_hint}
            </div>
          )}
        </div>
      )}

      {uploadProcess && (
        <div
          aria-label="What preprocessing did"
          style={{
            marginTop: 14,
            padding: 14,
            borderRadius: 10,
            background: COLORS.bg.card,
            border: `1px solid ${alpha(COLORS.success, '44')}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: COLORS.text.primary }}>
              What Preprocessing Did
            </span>
            <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: uploadProcess.features_ready ? COLORS.success : COLORS.warning, fontWeight: 700 }}>
              {uploadProcess.features_ready ? 'Splits Ready' : 'Cleaning Complete'}
            </span>
          </div>

          <div className="sx-kpi-grid">
            {[
              {
                label: 'Processed Rows',
                value: uploadInfo?.row_count != null
                  ? `${formatNumber(uploadProcess.processed_rows, 0)} (from ${formatNumber(uploadInfo.row_count, 0)} raw)`
                  : formatNumber(uploadProcess.processed_rows, 0),
              },
              {
                label: 'Train / Val / Test',
                value: `${formatNumber(uploadProcess.train_rows, 0)} / ${formatNumber(uploadProcess.validation_rows, 0)} / ${formatNumber(uploadProcess.test_rows, 0)}`,
              },
              {
                label: 'Target & Time',
                value: `${uploadProcess.target || '—'} · ${uploadProcess.time_column || '—'}`,
              },
              {
                label: 'Engineered Features',
                value: `${(uploadProcess.feature_names || []).length} features`,
              },
            ].map((stat) => (
              <div key={stat.label} style={{ background: COLORS.bg.dark, padding: '8px 10px', borderRadius: 8, border: `1px solid ${COLORS.bg.border}` }}>
                <div style={{ fontSize: 10, color: COLORS.text.muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{stat.label}</div>
                <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.text.primary, marginTop: 3 }}>{stat.value}</div>
              </div>
            ))}
          </div>

          {uploadProcess.feature_report && (
            <div style={{ fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.55, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {Array.isArray(uploadProcess.feature_report.series_columns) && uploadProcess.feature_report.series_columns.length > 0 && (
                <span>Series grouping: <strong style={{ color: COLORS.text.primary }}>{uploadProcess.feature_report.series_columns.join(', ')}</strong></span>
              )}
              {Array.isArray(uploadProcess.feature_report.excluded_columns) && uploadProcess.feature_report.excluded_columns.length > 0 && (
                <span>Excluded leakage cols: <strong style={{ color: COLORS.warning }}>{uploadProcess.feature_report.excluded_columns.join(', ')}</strong></span>
              )}
              {uploadProcess.feature_report.duplicate_timestamps_removed != null && (
                <span>Duplicates removed: <strong style={{ color: COLORS.text.primary }}>{uploadProcess.feature_report.duplicate_timestamps_removed}</strong></span>
              )}
              {uploadProcess.feature_report.rows_missing_history != null && (
                <span>Warm-up lag rows: <strong style={{ color: COLORS.text.primary }}>{uploadProcess.feature_report.rows_missing_history}</strong></span>
              )}
            </div>
          )}

          {Array.isArray(uploadProcess.feature_names) && uploadProcess.feature_names.length > 0 && (
            <div className="sx-pill-group">
              {uploadProcess.feature_names.slice(0, 14).map((fname) => (
                <span
                  key={fname}
                  style={{
                    fontSize: 11,
                    fontFamily: 'var(--font-mono)',
                    padding: '2px 8px',
                    borderRadius: 6,
                    background: COLORS.bg.dark,
                    border: `1px solid ${COLORS.bg.controlBorder}`,
                    color: COLORS.text.secondary,
                  }}
                >
                  {fname}
                </span>
              ))}
              {uploadProcess.feature_names.length > 14 && (
                <span style={{ fontSize: 11, color: COLORS.text.muted }}>+{uploadProcess.feature_names.length - 14} more</span>
              )}
            </div>
          )}

          <AiSpotSummary
            spot="preprocessing_summary"
            title="Preprocessing Summary"
            triggerLabel="Summarize preprocessing"
            autoLoad={false}
            params={{
              dataset_id: uploadedDatasetId || selectedDatasetId || undefined,
              domain: uploadDomain || 'retail',
            }}
            signature={`${uploadedDatasetId || selectedDatasetId || uploadDomain}:${uploadProcess.processed_dataset_id || uploadProcess.processed_rows}:${uploadProcess.train_rows}-${uploadProcess.validation_rows}-${uploadProcess.test_rows}`}
          />
        </div>
      )}
    </div>
  );
}
