import React, { useId, useState } from 'react';
import { COLORS, alpha } from '../../styles/theme';

export const GLOSSARY = {
  RMSE: 'Root Mean Squared Error: square root of average squared forecast errors, in original target units (penalizes large misses; lower is better).',
  MAPE: 'Mean Absolute Percentage Error: average relative percentage error excluding near-zero actual observations (lower is better).',
  SHAP: 'SHapley Additive exPlanations: game-theoretic feature attribution decomposing each prediction from Baseline Value E[f(x)] into feature contributions.',
  LIME: 'Local Interpretable Model-agnostic Explanations: fits a local weighted surrogate around a single sample row using threshold rules.',
  Lag: 'Past observed value from N earlier time steps (e.g., Lag 1 = yesterday/previous hour, Lag 7 = 1 week ago).',
  'Baseline Value': 'Expected model output E[f(x)] across the background data before individual feature contributions are added (or persistence benchmark on test RMSE).',
};

/**
 * Keyboard-accessible glossary definition button + popover tooltip.
 * Supports hover, keyboard Tab focus, Enter/Space toggle, and Escape close.
 */
export default function GlossaryTerm({ term, label, iconOnly = false }) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const definition = GLOSSARY[term];
  if (!definition) {
    return <span>{label || term}</span>;
  }

  return (
    <span
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 4 }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {!iconOnly && <span>{label || term}</span>}
      <button
        type="button"
        aria-label={`Glossary definition for ${term}`}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        style={{
          width: 16,
          height: 16,
          borderRadius: '50%',
          border: `1px solid ${alpha(COLORS.primary, '66')}`,
          background: alpha(COLORS.primary, '18'),
          color: COLORS.primary,
          fontSize: 10,
          fontWeight: 800,
          lineHeight: 1,
          display: 'inline-grid',
          placeItems: 'center',
          cursor: 'pointer',
          padding: 0,
        }}
      >
        ?
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          style={{
            position: 'absolute',
            left: 0,
            top: 'calc(100% + 6px)',
            zIndex: 80,
            width: 260,
            maxWidth: '75vw',
            padding: '10px 12px',
            borderRadius: 10,
            background: COLORS.bg.card,
            border: `1px solid ${COLORS.bg.border}`,
            boxShadow: 'var(--shadow-pop)',
            color: COLORS.text.primary,
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.45,
            textTransform: 'none',
            letterSpacing: 'normal',
            textAlign: 'left',
          }}
        >
          <strong style={{ color: COLORS.primary }}>{term}:</strong> {definition}
        </span>
      )}
    </span>
  );
}
