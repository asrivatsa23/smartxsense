import React, { useEffect, useState } from 'react';
import { fetchSystemSettings } from '../../services/mlApi';
import { COLORS, modelColor } from '../../styles/theme';
import { useToast } from '../common/ToastContext';
import { CardSkeleton } from '../common/Skeleton';
import { RunningLabel } from '../common/Spinner';
import EmptyState from '../common/EmptyState';

export default function SystemSettingsPage() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [data, setData] = useState(null);

  const load = async ({ announce = false } = {}) => {
    setLoading(true);
    setLoadFailed(false);
    try {
      setData(await fetchSystemSettings());
      if (announce) {
        showToast({ type: 'success', message: 'System capabilities refreshed.' });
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

  return (
    <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="sx-page-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: COLORS.text.primary, letterSpacing: '-0.02em' }}>
            Settings
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: COLORS.text.secondary }}>
            Live runtime status, open-local mode telemetry, and backend capability flags.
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
              <Row key={key} label={key.replace(/_/g, ' ')} value={value ? 'Enabled' : 'Disabled'} ok={Boolean(value)} />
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
