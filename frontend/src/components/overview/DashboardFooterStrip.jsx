import React from 'react';
import { COLORS, alpha } from '../../styles/theme';
import { getApiDocsUrl } from '../../services/mlApi';

/**
 * Operational footer strip showing live API & LLM status plus direct Settings / API Docs / Reports links.
 */
export default function DashboardFooterStrip({ healthStatus, llmStatus, onNavigate }) {
  const apiOnline = Boolean(
    healthStatus &&
      (healthStatus.overall === 'ok' ||
        healthStatus.backend === 'ok' ||
        healthStatus.status === 'ok' ||
        healthStatus.status === 'healthy' ||
        healthStatus.database === 'ok'),
  );
  const provider = String(llmStatus?.provider || 'none').toLowerCase();
  const llmReachable = Boolean(llmStatus?.reachable);
  const llmModel = llmStatus?.model;

  let llmLabel = 'Deterministic templates (LLM off)';
  let llmColor = COLORS.text.secondary;
  if (provider === 'ollama') {
    llmLabel = llmReachable ? `Ollama Online · ${llmModel || 'qwen3.5:4b'}` : `Ollama Offline · deterministic fallback`;
    llmColor = llmReachable ? COLORS.success : COLORS.warning;
  } else if (provider === 'groq') {
    llmLabel = `Groq Cloud · ${llmModel || 'configured'}`;
    llmColor = COLORS.primary;
  }

  return (
    <footer className="sx-card sx-footer-strip sx-fade-up" aria-label="Dashboard operational status footer">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            borderRadius: 999,
            background: alpha(apiOnline ? COLORS.success : COLORS.accent, '1A'),
            color: apiOnline ? COLORS.success : COLORS.accent,
            border: `1px solid ${alpha(apiOnline ? COLORS.success : COLORS.accent, '44')}`,
            fontWeight: 700,
          }}
        >
          ● {apiOnline ? 'API Online' : 'API Checking'}
        </span>

        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            borderRadius: 999,
            background: alpha(llmColor, '1A'),
            color: llmColor,
            border: `1px solid ${alpha(llmColor, '44')}`,
            fontWeight: 700,
          }}
        >
          ◎ {llmLabel}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {typeof onNavigate === 'function' && (
          <button type="button" className="sx-btn sx-btn-sm" onClick={() => onNavigate('settings')}>
            Settings
          </button>
        )}
        <a
          className="sx-btn sx-btn-sm"
          href={getApiDocsUrl()}
          target="_blank"
          rel="noopener noreferrer"
          style={{ textDecoration: 'none' }}
        >
          API Docs (/api/docs) ↗
        </a>
        {typeof onNavigate === 'function' && (
          <button type="button" className="sx-btn sx-btn-sm" onClick={() => onNavigate('reports')}>
            Reports
          </button>
        )}
      </div>
    </footer>
  );
}
