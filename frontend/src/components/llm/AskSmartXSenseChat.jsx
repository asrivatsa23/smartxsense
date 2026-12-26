import React, { useCallback, useEffect, useRef, useState } from 'react';
import { COLORS, SHADOW } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';
import HelpBotPrivacyNotice from './helpbot/HelpBotPrivacyNotice';
import {
  confirmHelpbotConsent,
  fetchHelpbotStatus,
  fetchHelpbotSuggestions,
  sendHelpbotChat,
} from './helpbot/helpbotApi';
import './helpbot/helpbot.css';

const MODE_LABELS = {
  auto: 'Auto',
  help: 'Help',
  data: 'Data',
};

export default function AskSmartXSenseChat({
  activePage = 'dashboard',
  domain = 'retail',
  recentRuns = [],
}) {
  const [open, setOpen] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [helpbotStatus, setHelpbotStatus] = useState(null);
  const [mode, setMode] = useState('auto');
  const [lastResolvedMode, setLastResolvedMode] = useState(null);
  const [confirmingConsent, setConfirmingConsent] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState(null);

  const inputRef = useRef(null);
  const endRef = useRef(null);

  const latestRun = recentRuns[0] || null;

  const loadChatState = useCallback(async () => {
    setStatusLoading(true);
    setChatError(null);
    try {
      const [statusRes, sugRes] = await Promise.allSettled([
        fetchHelpbotStatus(),
        fetchHelpbotSuggestions({
          domain,
          runId: latestRun?.run_id,
        }),
      ]);
      if (statusRes.status === 'fulfilled') {
        setHelpbotStatus(statusRes.value);
      } else {
        setHelpbotStatus({
          provider: 'gemini',
          configured: false,
          consent_confirmed: false,
          no_key_message: 'Help bot needs a Gemini API key: see docs/HELP_BOT.md',
          notice_text: "This help bot sends summaries (not your raw data) to Google's Gemini API.",
          message: statusRes.reason?.message || 'Unable to inspect Help Bot status.',
        });
      }
      if (sugRes.status === 'fulfilled') {
        setSuggestions(sugRes.value?.suggested_questions || []);
      }
    } finally {
      setStatusLoading(false);
    }
  }, [domain, latestRun?.run_id]);

  useEffect(() => {
    loadChatState();
  }, [loadChatState]);

  useEffect(() => {
    if (open) {
      loadChatState();
      setTimeout(() => inputRef.current?.focus?.(), 60);
    }
  }, [open, loadChatState]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, sending, open]);

  const geminiConfigured = Boolean(helpbotStatus?.configured);
  const consentConfirmed = Boolean(helpbotStatus?.consent_confirmed);

  const fallbackSuggested = latestRun
    ? [
        'How do I upload my own CSV and which columns are required?',
        `How accurate was the latest ${String(latestRun.model || 'model').replace(/_/g, ' ')} ${latestRun.domain || domain} forecast?`,
      ]
    : [
        'How do I upload my own CSV and which columns are required?',
        'How does Auto Select choose a model and when are prediction intervals hidden?',
      ];
  const visibleSuggestions = suggestions.length > 0 ? suggestions : fallbackSuggested;

  const handleConfirmConsent = async () => {
    setConfirmingConsent(true);
    setChatError(null);
    try {
      await confirmHelpbotConsent(true);
      setHelpbotStatus((prev) => ({ ...(prev || {}), consent_confirmed: true }));
    } catch (err) {
      setChatError({ message: err?.message || 'Unable to save confirmation right now.' });
    } finally {
      setConfirmingConsent(false);
    }
  };

  const handleSend = async (rawText = draft) => {
    const text = String(rawText || '').trim();
    if (!text || sending || !consentConfirmed) return;

    setChatError(null);
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: text };
    const nextHistory = messages.map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setDraft('');
    setSending(true);

    try {
      const res = await sendHelpbotChat({
        message: text,
        mode,
        history: nextHistory,
        contextRef: {
          domain,
          run_id: latestRun?.run_id || undefined,
          page: activePage,
        },
      });
      setLastResolvedMode(res.mode || (mode === 'auto' ? 'help' : mode));
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          mode: res.mode,
          provider: res.provider,
          providerLabel: res.provider_label || (res.provider === 'gemini' ? 'Gemini (cloud)' : 'Deterministic fallback'),
          model: res.model,
          sources: Array.isArray(res.sources) ? res.sources : [],
          notice: res.notice,
          rejected: Boolean(res.rejected || res.help_verification?.rejected),
          responseTimeMs: res.response_time_ms,
          groundingCheck: res.grounding_check,
        },
      ]);
      if (Array.isArray(res.suggested_questions) && res.suggested_questions.length > 0) {
        setSuggestions(res.suggested_questions);
      }
    } catch (err) {
      const errMsg = err?.raw?.message || err?.message || 'Help bot request failed.';
      setChatError({ message: errMsg });
      if (err?.reasonCode === 'cloud_consent_required') {
        loadChatState();
      }
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => {
    setMessages([]);
    setLastResolvedMode(null);
    setChatError(null);
    inputRef.current?.focus?.();
  };

  const displayedMode = mode === 'auto'
    ? `Auto${lastResolvedMode ? ` → ${MODE_LABELS[lastResolvedMode] || lastResolvedMode}` : ''}`
    : MODE_LABELS[mode] || 'Auto';

  return (
    <div className="sx-helpbot-wrap">
      {open && (
        <div
          className="sx-helpbot-drawer"
          role="dialog"
          aria-modal="false"
          aria-label="Ask SmartXSense Assistant"
        >
          {/* Header */}
          <div className="sx-helpbot-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span aria-hidden="true" style={{ fontSize: 18 }}>💬</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--text-primary)' }}>
                  Ask SmartXSense
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: geminiConfigured ? COLORS.success : COLORS.warning,
                      display: 'inline-block',
                    }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {statusLoading
                      ? 'Checking Gemini...'
                      : geminiConfigured
                        ? `Gemini (cloud) · ${helpbotStatus?.model || 'gemini'}`
                        : 'Gemini key missing · Fallback ready'}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={loadChatState}
                disabled={statusLoading}
                aria-label="Refresh Help Bot status"
                title="Refresh Help Bot status"
              >
                ↻
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  className="sx-btn sx-btn-sm"
                  onClick={handleClear}
                  aria-label="Clear chat"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                className="sx-btn sx-btn-sm"
                onClick={() => setOpen(false)}
                aria-label="Close Ask SmartXSense"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Mode Strip (Help / Data / Auto) */}
          <div className="sx-helpbot-modebar">
            <span className="sx-helpbot-chip" data-testid="helpbot-mode-label">
              Mode: {displayedMode}
            </span>
            <div className="sx-segmented" role="group" aria-label="Chat mode selector">
              {(['auto', 'help', 'data']).map((mKey) => (
                <button
                  key={mKey}
                  type="button"
                  className={`sx-seg-btn ${mode === mKey ? 'is-active' : ''}`}
                  aria-pressed={mode === mKey}
                  onClick={() => setMode(mKey)}
                >
                  {MODE_LABELS[mKey]}
                </button>
              ))}
            </div>
          </div>

          {/* Pinned No-Key Notice Banner (stays visible even when message list scrolls) */}
          {!statusLoading && !geminiConfigured && (
            <div
              className="sx-helpbot-banner is-warn sx-helpbot-pinned-banner"
              role="status"
              data-testid="helpbot-nokey-banner"
            >
              <div style={{ fontWeight: 700, color: COLORS.warning }}>
                {helpbotStatus?.no_key_message || 'Help bot needs a Gemini API key: see docs/HELP_BOT.md'}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>
                Documentation fallback and grounded summary replies still work without calling Ollama.
              </div>
            </div>
          )}

          {/* Body */}
          <div className="sx-helpbot-body">
            {!statusLoading && !consentConfirmed && (
              <HelpBotPrivacyNotice
                noticeText={helpbotStatus?.notice_text}
                confirming={confirmingConsent}
                onConfirm={handleConfirmConsent}
              />
            )}

            {consentConfirmed && messages.length === 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Ask how SmartXSense works (<strong>Help mode</strong> from project docs) or inspect your current forecast run (<strong>Data mode</strong>).
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Suggested Questions
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {visibleSuggestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="sx-btn sx-btn-sm"
                      onClick={() => handleSend(q)}
                      style={{
                        textAlign: 'left',
                        justifyContent: 'flex-start',
                        whiteSpace: 'normal',
                        lineHeight: 1.35,
                        padding: '7px 10px',
                      }}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`sx-helpbot-msg ${isUser ? 'is-user' : 'is-assistant'}`}
                >
                  <div>{msg.content}</div>
                  {!isUser && (
                    <div className="sx-helpbot-meta">
                      {msg.mode && (
                        <span className={`sx-helpbot-chip ${msg.mode === 'help' ? 'is-help' : 'is-data'}`}>
                          {MODE_LABELS[msg.mode] || msg.mode}
                        </span>
                      )}
                      <span>
                        {msg.providerLabel || (msg.provider === 'gemini' ? 'Gemini (cloud)' : 'Deterministic fallback')}
                        {msg.model && msg.provider === 'gemini' ? ` · ${msg.model}` : ''}
                      </span>
                      {msg.responseTimeMs > 0 && <span>{Math.round(msg.responseTimeMs)} ms</span>}
                      {msg.groundingCheck?.flagged && (
                        <span style={{ color: COLORS.warning, fontWeight: 700 }}>
                          ⚠ Unverified number(s): {(msg.groundingCheck.ungrounded_numbers || []).join(', ')}
                        </span>
                      )}
                    </div>
                  )}
                  {!isUser && msg.notice && (
                    <div style={{ marginTop: 4, fontSize: 10.5, color: COLORS.warning }}>
                      {msg.notice}
                    </div>
                  )}
                  {!isUser && Array.isArray(msg.sources) && msg.sources.length > 0 && (
                    <div className="sx-helpbot-sources">
                      Sources: {msg.sources.map((s) => `${s.doc} (${s.section})`).join(' · ')}
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="sx-helpbot-msg is-assistant" style={{ color: 'var(--text-secondary)' }}>
                <RunningLabel label="Thinking..." />
              </div>
            )}

            {chatError && (
              <div className="sx-helpbot-banner is-error" role="alert">
                <div>{chatError.message}</div>
              </div>
            )}

            <div ref={endRef} />
          </div>

          {/* Input footer — always active once cloud privacy notice is confirmed (supports Gemini + fallback) */}
          {consentConfirmed && (
            <form
              className="sx-helpbot-footer"
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
            >
              <input
                ref={inputRef}
                type="text"
                className="sx-helpbot-input"
                aria-label="Ask SmartXSense a question"
                placeholder="Ask how to use the app or about your forecast..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={sending}
                maxLength={2000}
              />
              <button
                type="submit"
                className="sx-btn sx-btn-primary sx-btn-sm"
                disabled={sending || !draft.trim()}
              >
                {sending ? 'Thinking...' : 'Send'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Floating Toggle Button */}
      <button
        type="button"
        className="sx-btn sx-btn-primary"
        aria-label="Ask SmartXSense"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          marginLeft: 'auto',
          borderRadius: 999,
          padding: '10px 16px',
          boxShadow: SHADOW.elev,
          fontWeight: 800,
          gap: 8,
        }}
      >
        <span aria-hidden="true">💬</span>
        <span>Ask SmartXSense</span>
      </button>
    </div>
  );
}
