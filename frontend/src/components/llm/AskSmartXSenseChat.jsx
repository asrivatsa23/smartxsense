import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchLlmStatus,
  fetchLlmSuggestions,
  sendLlmChat,
} from '../../services/mlApi';
import { COLORS, alpha } from '../../styles/theme';
import { RunningLabel } from '../common/Spinner';

const SELECTED_MODEL_STORAGE_KEY = 'smartxsense_ollama_model';

function readStoredOllamaModel() {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(SELECTED_MODEL_STORAGE_KEY) || '' : '';
  } catch {
    return '';
  }
}

export default function AskSmartXSenseChat({
  activePage = 'dashboard',
  domain = 'retail',
  recentRuns = [],
  onOpenSettings,
}) {
  const [open, setOpen] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [llmStatus, setLlmStatus] = useState(null);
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
    const preferredModel = readStoredOllamaModel();
    try {
      const [statusRes, sugRes] = await Promise.allSettled([
        fetchLlmStatus({ model: preferredModel || undefined }),
        fetchLlmSuggestions({
          domain,
          runId: latestRun?.run_id,
        }),
      ]);
      if (statusRes.status === 'fulfilled') {
        setLlmStatus(statusRes.value);
      } else {
        setLlmStatus({
          provider: 'none',
          reachable: false,
          message: statusRes.reason?.message || 'Unable to inspect LLM provider status.',
        });
      }
      if (sugRes.status === 'fulfilled') {
        setSuggestions(sugRes.value?.suggested_questions || []);
      }
    } finally {
      setStatusLoading(false);
    }
  }, [domain, latestRun?.run_id]);

  // Preload status once on shell mount so provider state & offline notices stay accurate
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

  const provider = llmStatus?.provider || 'none';
  const reachable = Boolean(llmStatus?.reachable);
  const aiChatReady = provider !== 'none' && reachable;

  const fallbackSuggested = latestRun
    ? [
        `How accurate was the latest ${String(latestRun.model || 'model').replace(/_/g, ' ')} ${latestRun.domain || domain} forecast?`,
        'Which SHAP drivers mattered most in the latest run?',
      ]
    : [
        'Why are no forecast metrics available yet?',
        'What datasets are ready to forecast?',
      ];
  const visibleSuggestions = suggestions.length > 0 ? suggestions : fallbackSuggested;

  const handleSend = async (rawText = draft) => {
    const text = String(rawText || '').trim();
    if (!text || sending || !aiChatReady) return;

    setChatError(null);
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: text };
    const nextHistory = messages.map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setDraft('');
    setSending(true);

    try {
      const preferredModel = llmStatus?.provider === 'ollama'
        ? (llmStatus?.model || readStoredOllamaModel() || undefined)
        : undefined;
      const res = await sendLlmChat({
        message: text,
        history: nextHistory,
        model: preferredModel,
        contextRef: {
          domain,
          run_id: latestRun?.run_id || undefined,
          page: activePage,
        },
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          provider: res.provider,
          model: res.model,
          responseTimeMs: res.response_time_ms,
          groundingCheck: res.grounding_check,
        },
      ]);
      if (Array.isArray(res.suggested_questions) && res.suggested_questions.length > 0) {
        setSuggestions(res.suggested_questions);
      }
    } catch (err) {
      const suggestedCmd = err?.raw?.suggested_command;
      const errMsg = err?.raw?.message || err?.message || 'Chat request failed.';
      setChatError({ message: errMsg, suggestedCommand: suggestedCmd });
      // Refresh status automatically if provider became unreachable / model missing
      if (err?.status === 503 || err?.status === 404 || err?.status === 504) {
        loadChatState();
      }
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => {
    setMessages([]);
    setChatError(null);
    inputRef.current?.focus?.();
  };

  return (
    <div style={{ position: 'fixed', right: 18, bottom: 18, zIndex: 1200 }}>
      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Ask SmartXSense Assistant"
          style={{
            width: 'min(400px, calc(100vw - 24px))',
            maxHeight: 'min(580px, calc(100vh - 96px))',
            display: 'flex',
            flexDirection: 'column',
            marginBottom: 12,
            borderRadius: 16,
            background: 'var(--bg-card)',
            border: `1px solid ${alpha(COLORS.primary, '55')}`,
            boxShadow: '0 20px 48px rgba(0, 0, 0, 0.35)',
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid var(--bg-border)',
              background: 'var(--bg-dark)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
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
                      background: aiChatReady ? COLORS.success : COLORS.accent,
                      display: 'inline-block',
                    }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {statusLoading
                      ? 'Checking LLM...'
                      : aiChatReady
                        ? `${provider} · ${llmStatus?.model || 'ready'}`
                        : `Offline (${provider})`}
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
                aria-label="Refresh LLM status"
                title="Refresh LLM status"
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

          {/* Body */}
          <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!aiChatReady && !statusLoading && (
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: alpha(COLORS.warning, '14'),
                  border: `1px solid ${alpha(COLORS.warning, '44')}`,
                  fontSize: 12.5,
                  color: 'var(--text-primary)',
                  lineHeight: 1.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontWeight: 700, color: COLORS.warning }}>
                  AI chat unavailable (provider: {provider})
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  {llmStatus?.message || 'Start Ollama or set GROQ_API_KEY to enable chat. Explanations across the app still use deterministic templates.'}
                </div>
                {llmStatus?.suggested_command && (
                  <code style={{ padding: '5px 8px', borderRadius: 6, background: 'var(--bg-dark)', fontSize: 11.5, color: COLORS.primary }}>
                    {llmStatus.suggested_command}
                  </code>
                )}
                {onOpenSettings && (
                  <button
                    type="button"
                    className="sx-btn sx-btn-sm"
                    onClick={() => {
                      setOpen(false);
                      onOpenSettings();
                    }}
                    style={{ alignSelf: 'flex-start' }}
                  >
                    ⚙ Check LLM Setup in Settings
                  </button>
                )}
              </div>
            )}

            {aiChatReady && messages.length === 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Grounded in live SmartXSense metrics, preprocessing summary, leaderboard, SHAP drivers, and history.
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
                  style={{
                    alignSelf: isUser ? 'flex-end' : 'flex-start',
                    maxWidth: '88%',
                    padding: '9px 12px',
                    borderRadius: 12,
                    fontSize: 12.8,
                    lineHeight: 1.5,
                    whiteSpace: 'pre-wrap',
                    background: isUser ? alpha(COLORS.primary, '22') : 'var(--bg-dark)',
                    border: `1px solid ${isUser ? alpha(COLORS.primary, '55') : 'var(--bg-border)'}`,
                    color: 'var(--text-primary)',
                  }}
                >
                  <div>{msg.content}</div>
                  {!isUser && (msg.model || msg.responseTimeMs != null) && (
                    <div style={{ marginTop: 6, fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {msg.model && <span>{msg.provider} · {msg.model}</span>}
                      {msg.responseTimeMs != null && <span>{Math.round(msg.responseTimeMs)} ms</span>}
                      {msg.groundingCheck?.flagged && (
                        <span style={{ color: COLORS.warning, fontWeight: 700 }}>
                          ⚠ Unverified number(s): {(msg.groundingCheck.ungrounded_numbers || []).join(', ')}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (
              <div
                style={{
                  alignSelf: 'flex-start',
                  padding: '8px 12px',
                  borderRadius: 12,
                  background: 'var(--bg-dark)',
                  border: '1px solid var(--bg-border)',
                  fontSize: 12.5,
                  color: 'var(--text-secondary)',
                }}
              >
                <RunningLabel label="Thinking..." />
              </div>
            )}

            {chatError && (
              <div
                role="alert"
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: alpha(COLORS.accent, '18'),
                  border: `1px solid ${alpha(COLORS.accent, '44')}`,
                  fontSize: 12,
                  color: COLORS.accent,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div>{chatError.message}</div>
                {chatError.suggestedCommand && (
                  <code style={{ padding: '4px 6px', borderRadius: 6, background: 'var(--bg-dark)', color: COLORS.primary }}>
                    {chatError.suggestedCommand}
                  </code>
                )}
              </div>
            )}

            <div ref={endRef} />
          </div>

          {/* Input footer — shown only when active LLM provider is reachable */}
          {aiChatReady && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              style={{
                padding: 10,
                borderTop: '1px solid var(--bg-border)',
                background: 'var(--bg-dark)',
                display: 'flex',
                gap: 8,
              }}
            >
              <input
                ref={inputRef}
                type="text"
                aria-label="Ask SmartXSense a question"
                placeholder="Ask about RMSE, drivers, history..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={sending}
                maxLength={2000}
                style={{
                  flex: 1,
                  minWidth: 0,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--bg-border)',
                  borderRadius: 10,
                  padding: '8px 10px',
                  fontSize: 12.5,
                  color: 'var(--text-primary)',
                }}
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
          boxShadow: '0 10px 28px rgba(0, 0, 0, 0.28)',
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
