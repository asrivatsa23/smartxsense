import React from 'react';

export function EmptyState({
  icon = '◫',
  title,
  description,
  action = null,
  compact = false,
}) {
  return (
    <div
      className="sx-empty-state"
      style={{
        padding: compact ? '20px 16px' : '32px 20px',
      }}
    >
      <div className="sx-empty-icon" aria-hidden="true">{icon}</div>
      <div style={{ fontSize: compact ? 14 : 15, fontWeight: 700, color: 'var(--text-primary)' }}>
        {title}
      </div>
      {description && (
        <div
          style={{
            fontSize: 13,
            color: 'var(--text-secondary)',
            maxWidth: 460,
            lineHeight: 1.55,
            marginTop: 6,
          }}
        >
          {description}
        </div>
      )}
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}

export default EmptyState;
