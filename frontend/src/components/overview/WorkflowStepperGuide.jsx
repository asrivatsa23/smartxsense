import React, { useState } from 'react';
import { COLORS, alpha } from '../../styles/theme';

/**
 * Compact one-line lifecycle progress bar ("X / 8 steps complete") that expands into
 * the full 8-step guide when clicked so Most Recent Runs stay visible above the fold.
 */
export default function WorkflowStepperGuide({ steps = [], onNavigate }) {
  const [expanded, setExpanded] = useState(false);
  const completedCount = steps.filter((s) => s.done).length;
  const totalCount = steps.length || 8;
  const pct = Math.round((completedCount / Math.max(totalCount, 1)) * 100);

  return (
    <section className="sx-card sx-fade-up" aria-label="How SmartXSense works" style={{ padding: expanded ? 18 : '10px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          style={{
            background: 'transparent',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flex: '1 1 320px',
            minWidth: 0,
            textAlign: 'left',
          }}
        >
          <span
            data-testid="workflow-progress-badge"
            style={{
              padding: '3px 10px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: alpha(COLORS.primary, '18'),
              color: COLORS.primary,
              border: `1px solid ${alpha(COLORS.primary, '44')}`,
              whiteSpace: 'nowrap',
            }}
          >
            {completedCount} / {totalCount} steps complete
          </span>

          <div
            aria-hidden="true"
            style={{
              flex: '1 1 120px',
              maxWidth: 260,
              height: 6,
              borderRadius: 999,
              background: COLORS.bg.innerBox,
              border: `1px solid ${COLORS.bg.border}`,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                background: COLORS.primary,
                transition: 'width 0.25s ease',
              }}
            />
          </div>

          <span style={{ fontSize: 12.5, fontWeight: 700, color: COLORS.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            How SmartXSense works
          </span>
        </button>

        <button
          type="button"
          className="sx-btn sx-btn-sm"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? 'Hide guide ▴' : 'Show guide ▾'}
        </button>
      </div>

      {expanded && (
        <div
          className="sx-workflow-stepper"
          role="list"
          aria-label="Forecasting workflow steps guide"
          style={{ marginTop: 14 }}
        >
          {steps.map((step) => {
            const badgeColor = step.done ? COLORS.success : COLORS.text.muted;
            return (
              <div
                key={step.id}
                role="listitem"
                data-workflow-step={step.step}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: COLORS.bg.innerBox,
                  border: `1px solid ${step.done ? alpha(COLORS.primary, '55') : COLORS.bg.border}`,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, color: COLORS.primary }}>
                      <span
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 6,
                          display: 'inline-grid',
                          placeItems: 'center',
                          background: alpha(COLORS.primary, '1A'),
                          border: `1px solid ${alpha(COLORS.primary, '44')}`,
                          fontSize: 11,
                        }}
                      >
                        {step.step}
                      </span>
                      <span aria-hidden="true">{step.icon}</span>
                    </span>
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: alpha(badgeColor, '1A'),
                        color: badgeColor,
                        border: `1px solid ${alpha(badgeColor, '44')}`,
                      }}
                    >
                      {step.done ? 'Done' : 'Not started'}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: COLORS.text.primary }}>
                    {step.title}
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: 11.5, color: COLORS.text.secondary, lineHeight: 1.4 }}>
                    {step.description}
                  </p>
                </div>

                {typeof onNavigate === 'function' && (
                  <button
                    type="button"
                    className="sx-btn sx-btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => onNavigate(step.targetPage)}
                  >
                    {step.actionLabel}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
