import React, { useEffect, useState } from 'react';
import {
  fetchLlmStatus,
  fetchSystemSettings,
  testLlmConnection,
} from '../../services/mlApi';
import { COLORS, alpha, modelColor } from '../../styles/theme';
import { useToast } from '../common/ToastContext';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';

const SELECTED_MODEL_STORAGE_KEY = 'smartxsense_ollama_model';

export default function SystemSettingsPage() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [data, setData] = useState(null);
  const [llmStatus, setLlmStatus] = useState(null);
  const [selectedModel, setSelectedModel] = useState('');
  const [testingLlm, setTestingLlm] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const load = async ({ announce = false } = {}) => {
    setLoading(true);
    setLoadFailed(false);
    let storedModel = '';
    try {
      storedModel = typeof window !== 'undefined' ? window.localStorage.getItem(SELECTED_MODEL_STORAGE_KEY) || '' : '';
    } catch {
      storedModel = '';
    }

    try {
      const [sysData, llmData] = await Promise.all([
        fetchSystemSettings(),
        fetchLlmStatus({ model: storedModel || undefined }).catch(() => null),
      ]);
      setData(sysData);
      setLlmStatus(llmData);
      if (llmData) {
        const installed = llmData.models_installed || [];
        const resolved = storedModel && installed.includes(storedModel)
          ? storedModel
          : (llmData.model || installed[0] || '');
        setSelectedModel(resolved);
      }
      if (announce) {
        showToast({ type: 'success', message: 'System capabilities and LLM status refreshed.' });
      }
    } catch (err) {
      setLoadFailed(true);
      setData(null);
      showToast({
        type: 'error',
        title: 'Settings Load Failed',
        message: err.message || 'Unable to load system information.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleModelChange = async (nextModel) => {
    setSelectedModel(nextModel);
    setTestResult(null);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, nextModel);
      }
    } catch {
      // Ignore storage failures
    }
    try {
      const updated = await fetchLlmStatus({ model: nextModel || undefined });
      setLlmStatus(updated);
    } catch {
      // Ignore transient status refresh failures
    }
  };

  const handleTestConnection = async () => {
    setTestingLlm(true);
    setTestResult(null);
    try {
      const res = await testLlmConnection({
        model: llmStatus?.provider === 'ollama' ? (selectedModel || undefined) : undefined,
      });
      setLlmStatus(res);
      setTestResult({ ok: true, message: res.message, reply: res.sample_reply });
      showToast({ type: 'success', message: res.message || 'LLM connection verified.' });
    } catch (err) {
      const msg = err?.raw?.message || err.message || 'LLM connection test failed.';
      const cmd = err?.raw?.suggested_command;
      setTestResult({ ok: false, message: msg, suggestedCommand: cmd });
      showToast({ type: 'warning', title: 'LLM Test Failed', message: msg });
      try {
        const refreshed = await fetchLlmStatus({ model: selectedModel || undefined });
        setLlmStatus(refreshed);
      } catch {
        // Keep existing status
      }
    } finally {
      setTestingLlm(false);
    }
  };

  const installedModels = llmStatus?.models_installed || [];
  const dropdownOptions = Array.from(
    new Set([
      ...installedModels,
      ...(selectedModel ? [selectedModel] : []),
      ...(llmStatus?.model ? [llmStatus.model] : []),
    ]),
  ).filter(Boolean);

  return (
    <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="sx-page-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
            Settings
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
            Live runtime status, open-local mode telemetry, LLM provider status, and backend capability flags.
          </p>
        </div>
        <button type="button" className="sx-btn" onClick={() => load({ announce: true })} disabled={loading}>
          {loading ? <RunningLabel label="Running..." /> : '↻ Refresh'}
        </button>
      </div>

      {loading && !data && (
        <>
          <CardSkeleton height={160} />
          <CardSkeleton height={160} />
        </>
      )}

      {!loading && loadFailed && !data && (
        <EmptyState
          icon="!"
          title="System settings unavailable"
          description="Could not reach the backend settings endpoint."
          action={
            <button type="button" className="sx-btn sx-btn-primary" onClick={() => load({ announce: true })}>
              Retry
            </button>
          }
        />
      )}

      {data && (
        <>
          {llmStatus && (
            <div className="sx-card" style={{ padding: 18 }} aria-label="LLM provider settings">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 15, color: COLORS.text.primary }}>
                  LLM &amp; Local Ollama Status
                </div>
                <button
                  type="button"
                  className="sx-btn sx-btn-primary sx-btn-sm"
                  onClick={handleTestConnection}
                  disabled={testingLlm}
                >
                  {testingLlm ? <RunningLabel label="Testing..." /> : 'Test connection'}
                </button>
              </div>

              <Row label="Provider" value={llmStatus.provider || 'none'} />
              <Row label="Active Model" value={llmStatus.model || 'Not configured'} />
              <Row
                label="Reachable"
                value={llmStatus.reachable ? 'Online' : 'Offline / Unavailable'}
                ok={Boolean(llmStatus.reachable)}
              />
              <Row label="Ollama Base URL" value={llmStatus.ollama_base_url || 'http://localhost:11434'} />
              <Row label="Timeout" value={`${llmStatus.timeout_seconds ?? 120}s`} />

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--bg-border)', flexWrap: 'wrap' }}>
                <label htmlFor="ollama-model-select" style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  Installed Ollama Models (/api/tags)
                </label>
                <select
                  id="ollama-model-select"
                  aria-label="Ollama model"
                  value={selectedModel}
                  onChange={(e) => handleModelChange(e.target.value)}
                  style={{
                    minWidth: 210,
                    background: 'var(--bg-dark)',
                    border: '1px solid var(--control-border)',
                    borderRadius: 8,
                    padding: '6px 10px',
                    fontSize: 13,
                    color: 'var(--text-primary)',
                    fontWeight: 600,
                  }}
                >
                  {dropdownOptions.length === 0 ? (
                    <option value="">No models detected</option>
                  ) : (
                    dropdownOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}{installedModels.includes(m) ? '' : ' (not pulled)'}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div style={{ marginTop: 10, fontSize: 12.5, color: COLORS.text.secondary, lineHeight: 1.5 }}>
                {llmStatus.message}
              </div>

              {testResult && (
                <div
                  role="status"
                  style={{
                    marginTop: 10,
                    padding: 10,
                    borderRadius: 10,
                    background: alpha(testResult.ok ? COLORS.success : COLORS.error, '16'),
                    border: `1px solid ${alpha(testResult.ok ? COLORS.success : COLORS.error, '44')}`,
                    fontSize: 12.5,
                    color: testResult.ok ? COLORS.success : COLORS.error,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <strong>{testResult.message}</strong>
                  {testResult.suggestedCommand && (
                    <code style={{ padding: '4px 6px', borderRadius: 6, background: 'var(--bg-dark)', color: COLORS.primary }}>
                      {testResult.suggestedCommand}
                    </code>
                  )}
                </div>
              )}

              {(!llmStatus.ollama_running || !llmStatus.model_installed) && Array.isArray(llmStatus.setup_steps) && llmStatus.setup_steps.length > 0 && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-dark)',
                    border: '1px solid var(--bg-border)',
                    fontSize: 12,
                    color: COLORS.text.secondary,
                    lineHeight: 1.55,
                  }}
                >
                  <div style={{ fontWeight: 700, color: COLORS.text.primary, marginBottom: 4 }}>
                    Local Ollama Setup Steps
                  </div>
                  {llmStatus.setup_steps.map((step) => (
                    <div key={step}>{step}</div>
                  ))}
                </div>
              )}

              {Array.isArray(llmStatus.spots) && llmStatus.spots.length > 0 && (
                <div
                  data-testid="settings-llm-spots"
                  style={{
                    marginTop: 14,
                    paddingTop: 12,
                    borderTop: '1px solid var(--bg-border)',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                    Connected LLM Spots ({llmStatus.spots.length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {llmStatus.spots.map((spotItem) => (
                      <div
                        key={spotItem.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          background: 'var(--bg-dark)',
                          border: '1px solid var(--bg-border)',
                          fontSize: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 3,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, color: COLORS.text.primary }}>
                            {spotItem.name}
                          </span>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: 999,
                              background: alpha(COLORS.primary, '18'),
                              color: COLORS.primary,
                              border: `1px solid ${alpha(COLORS.primary, '44')}`,
                            }}
                          >
                            {spotItem.page}
                          </span>
                        </div>
                        <div style={{ color: COLORS.text.muted }}>
                          <code>{spotItem.endpoint}</code> · Cache: {spotItem.cache}
                        </div>
                        <div style={{ color: COLORS.text.secondary }}>
                          Fallback: {spotItem.fallback}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="sx-card" style={{ padding: 18 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>System Information</div>
            {[
              ['Name', data.application],
              ['Frontend Version', data.frontend_version],
              ['API Version', data.api_version],
              ['Backend Status', data.backend_status],
            ].map(([label, value]) => (
              <Row key={label} label={label} value={value} />
            ))}
          </div>

          <div className="sx-card" style={{ padding: 18 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>Application Capabilities</div>
            <Row label="Domains" value={(data.supported_domains || []).join(', ')} />
            <div style={{ paddingTop: 10 }}>
              <div style={{ fontSize: 12, color: COLORS.text.muted, marginBottom: 8 }}>Registered Models</div>
              <div className="sx-pill-group">
                {(data.supported_models || []).map((mKey) => (
                  <span
                    key={mKey}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      padding: '4px 10px',
                      borderRadius: 999,
                      border: `1px solid ${COLORS.bg.border}`,
                      background: COLORS.bg.dark,
                      color: COLORS.text.primary,
                      textTransform: 'capitalize',
                    }}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: modelColor(mKey) }} />
                    {String(mKey).replace(/_/g, ' ')}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="sx-card" style={{ padding: 18 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>API Availability</div>
            {Object.entries(data.apis || {}).map(([key, value]) => (
              <Row key={key} label={key.replace(/_/g, ' ')} value={value ? 'Available' : 'Unavailable'} ok={Boolean(value)} />
            ))}
          </div>

          <div className="sx-card" style={{ padding: 18 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>Capability Flags</div>
            {Object.entries(data.capabilities || {}).map(([key, value]) => (
              <Row
                key={key}
                label={key.replace(/_/g, ' ')}
                value={typeof value === 'boolean' ? (value ? 'Enabled' : 'Disabled') : (value ?? 'None')}
                ok={typeof value === 'boolean' ? value : undefined}
              />
            ))}
            {(data.notes || []).map((note) => (
              <div key={note} style={{ marginTop: 10, fontSize: 12, color: COLORS.text.muted }}>{note}</div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Row({ label, value, ok }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--bg-border)', fontSize: 13 }}>
      <span style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>{label}</span>
      <span style={{ color: ok === false ? 'var(--c-accent)' : ok ? 'var(--c-success)' : 'var(--text-primary)', textAlign: 'right', fontWeight: ok !== undefined ? 700 : 500 }}>
        {String(value)}
      </span>
    </div>
  );
}
