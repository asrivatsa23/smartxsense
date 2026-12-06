import React from 'react';
import { COLORS, alpha } from '../../styles/theme';

/**
 * 8-step interactive workflow progress guide derived strictly from live backend telemetry.
 */
export default function WorkflowStepperGuide({ steps = [], onNavigate }) {
  const completedCount = steps.filter((s) => s.done).length;

  return (
    <section className="sx-card sx-fade-up" aria-label="How SmartXSense works" style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: COLORS.text.primary }}>
            How it works
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: COLORS.text.secondary }}>
            End-to-end forecasting lifecycle tracked automatically from real datasets, runs, explanations, and drift history.
          </p>
        </div>
        <span
          data-testid="workflow-progress-badge"
          style={{
            padding: '4px 11px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            background: alpha(COLORS.primary, '18'),
            color: COLORS.primary,
            border: `1px solid ${alpha(COLORS.primary, '44')}`,
          }}
        >
          {completedCount} / {steps.length} steps complete
        </span>
      </div>

      <div className="sx-workflow-stepper" role="list" aria-label="Forecasting workflow steps guide">
        {steps.map((step) => {
          const badgeColor = step.done ? COLORS.success : COLORS.text.muted;
          return (
            <div
              key={step.id}
              role="listitem"
              data-workflow-step={step.step}
              style={{
                padding: 14,
                borderRadius: 12,
                background: COLORS.bg.inner,
                border: `1px solid ${step.done ? alpha(COLORS.primary, '55') : COLORS.bg.border}`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, color: COLORS.primary }}>
                    <span
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 7,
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
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: alpha(badgeColor, '1A'),
                      color: badgeColor,
                      border: `1px solid ${alpha(badgeColor, '44')}`,
                    }}
                  >
                    {step.done ? 'Done' : 'Not started'}
                  </span>
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: COLORS.text.primary }}>
                  {step.title}
                </div>
                <p style={{ margin: '5px 0 0', fontSize: 12, color: COLORS.text.secondary, lineHeight: 1.45 }}>
                  {step.description}
                </p>
              </div>

              {typeof onNavigate === 'function' && (
                <button
                  type="button"
                  className="sx-btn sx-btn-sm"
                  style={{ width: '100%', justifyContent: 'space-between' }}
                  onClick={() => onNavigate(step.targetPage)}
                >
                  <span>{step.actionLabel}</span>
                  <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
