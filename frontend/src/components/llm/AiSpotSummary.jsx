import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLlmSpotSummary } from '../../services/mlApi';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';

// Client-side per-run cache + in-flight request deduplication (prevents StrictMode/re-render double calls).
const CLIENT_SPOT_CACHE = new Map();
const INFLIGHT_SPOT_REQUESTS = new Map();

export default function AiSpotSummary({
  spot,
  title,
  params = {},
  signature = '',
  autoLoad = true,
  triggerLabel = null,
  disabled = false,
}) {
  const cacheKey = `${spot}:${signature}`;
  const [result, setResult] = useState(() => CLIENT_SPOT_CACHE.get(cacheKey) || null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSpot = useCallback(
    async ({ forceRegenerate = false } = {}) => {
      if (!forceRegenerate && CLIENT_SPOT_CACHE.has(cacheKey)) {
        setResult(CLIENT_SPOT_CACHE.get(cacheKey));
        setErrorMsg(null);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      try {
        let reqPromise = !forceRegenerate ? INFLIGHT_SPOT_REQUESTS.get(cacheKey) : null;
        if (!reqPromise) {
          reqPromise = fetchLlmSpotSummary({
            spot,
            params,
            forceRegenerate,
          }).finally(() => {
            if (INFLIGHT_SPOT_REQUESTS.get(cacheKey) === reqPromise) {
              INFLIGHT_SPOT_REQUESTS.delete(cacheKey);
            }
          });
          if (!forceRegenerate) {
            INFLIGHT_SPOT_REQUESTS.set(cacheKey, reqPromise);
          }
        }
        const res = await reqPromise;
        CLIENT_SPOT_CACHE.set(cacheKey, res);
        if (mountedRef.current) {
          setResult(res);
        }
      } catch (err) {
        if (mountedRef.current) {
          setErrorMsg(err?.raw?.message || err?.message || 'Unable to generate summary.');
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cacheKey, spot],
  );

  useEffect(() => {
    const cached = CLIENT_SPOT_CACHE.get(cacheKey) || null;
    setResult(cached);
    setErrorMsg(null);
    if (autoLoad && !cached) {
      loadSpot({ forceRegenerate: false });
    }
  }, [cacheKey, autoLoad, loadSpot]);

  const badgeText = result
    ? result.ai_written
      ? `AI-written · ${result.provider}${result.model ? ` (${result.model})` : ''}`
      : 'Deterministic fallback'
    : 'Ready';

  const badgeColor = result?.ai_written ? COLORS.primary : COLORS.text.muted;

  return (
    <div
      role="region"
      className="sx-card"
      data-llm-spot={spot}
      aria-label={`${title} insight`}
      style={{
        padding: '12px 14px',
        background: alpha(result?.ai_written ? COLORS.primary : COLORS.secondary, '0A'),
        border: `1px solid ${alpha(result?.ai_written ? COLORS.primary : COLORS.bg.border, result?.ai_written ? '44' : '88')}`,
        borderRadius: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: COLORS.text.primary }}>
            {title}
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              color: badgeColor,
              background: alpha(badgeColor, '16'),
              border: `1px solid ${alpha(badgeColor, '3A')}`,
            }}
          >
            {result?.ai_written ? `✨ ${badgeText}` : badgeText}
          </span>
          {result?.cached && (
            <span style={{ fontSize: 10.5, color: COLORS.text.muted, fontFamily: 'var(--font-mono)' }}>
              cached
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {!result && triggerLabel ? (
            <button
              type="button"
              className="sx-btn sx-btn-primary sx-btn-sm"
              onClick={() => loadSpot({ forceRegenerate: false })}
              disabled={loading || disabled}
            >
              {loading ? <RunningLabel label="Summarizing..." /> : triggerLabel}
            </button>
          ) : (
            <button
              type="button"
              className="sx-btn sx-btn-sm"
              aria-label={`Regenerate ${title}`}
              onClick={() => loadSpot({ forceRegenerate: true })}
              disabled={loading || disabled}
            >
              {loading ? <RunningLabel label="Generating..." /> : '↻ Regenerate'}
            </button>
          )}
        </div>
      </div>

      {loading && !result && (
        <div style={{ fontSize: 12.5, color: COLORS.text.secondary }}>
          <RunningLabel label="Building grounded summary..." />
        </div>
      )}

      {errorMsg && (
        <div style={{ fontSize: 12, color: COLORS.warning }}>
          {errorMsg}
        </div>
      )}

      {result && (
        <div style={{ fontSize: 12.8, color: COLORS.text.primary, lineHeight: 1.55 }}>
          {result.text}
          {result.scope && (
            <span
              data-testid="spot-scope-caption"
              style={{ display: 'block', marginTop: 4, fontSize: 11, color: COLORS.text.muted, fontFamily: 'var(--font-mono)' }}
            >
              Scope: {result.scope}
            </span>
          )}
          {!result.ai_written && result.fallback_reason && (
            <span style={{ display: 'block', marginTop: 4, fontSize: 11, color: COLORS.text.muted }}>
              Fallback basis ({result.fallback_reason.replace(/_/g, ' ')}) — verified from backend metrics only.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
