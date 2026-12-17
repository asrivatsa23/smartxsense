import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { COLORS, alpha } from '../../styles/theme';

const ToastContext = createContext(null);

const TONE_META = {
  success: {
    border: COLORS.success,
    bg: alpha(COLORS.success, 0.14),
    accent: COLORS.success,
    badge: '✓',
    label: 'Success',
  },
  error: {
    border: COLORS.error,
    bg: alpha(COLORS.error, 0.14),
    accent: COLORS.error,
    badge: '!',
    label: 'Error',
  },
  warning: {
    border: COLORS.warning,
    bg: alpha(COLORS.warning, 0.14),
    accent: COLORS.warning,
    badge: '▲',
    label: 'Notice',
  },
  info: {
    border: COLORS.primary,
    bg: COLORS.primaryGlow,
    accent: COLORS.primary,
    badge: 'i',
    label: 'Info',
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  const dismissToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((input) => {
    const opts = typeof input === 'string' ? { message: input } : (input || {});
    const message = String(opts.message || '').trim();
    if (!message) return null;

    const type = TONE_META[opts.type] ? opts.type : 'info';
    const title = opts.title || TONE_META[type].label;
    const durationMs = opts.durationMs !== undefined ? opts.durationMs : (type === 'error' ? 4800 : 2800);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    setToasts((prev) => {
      const next = prev.slice(-1);
      return [...next, { id, type, title, message }];
    });

    if (durationMs > 0) {
      const timer = setTimeout(() => dismissToast(id), durationMs);
      timersRef.current.set(id, timer);
    }
    return id;
  }, [dismissToast]);

  useEffect(() => {
    const map = timersRef.current;
    return () => {
      map.forEach((timer) => clearTimeout(timer));
      map.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div className="sx-toast-viewport" aria-live="polite" aria-label="Notifications">
        {toasts.map((toast) => {
          const tone = TONE_META[toast.type] || TONE_META.info;
          return (
            <div
              key={toast.id}
              role={toast.type === 'error' ? 'alert' : 'status'}
              className="sx-toast"
              style={{
                borderColor: tone.border,
                background: 'var(--bg-card)',
                borderLeft: `4px solid ${tone.accent}`,
              }}
            >
              <span
                className="sx-toast-badge"
                style={{
                  color: tone.accent,
                  borderColor: tone.border,
                  background: tone.bg,
                }}
                aria-hidden="true"
              >
                {tone.badge}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: tone.accent, letterSpacing: '0.02em' }}>
                  {toast.title}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.45, marginTop: 2, wordBreak: 'break-word' }}>
                  {toast.message}
                </div>
              </div>
              <button
                type="button"
                className="sx-toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      showToast: () => null,
      dismissToast: () => {},
    };
  }
  return ctx;
}
