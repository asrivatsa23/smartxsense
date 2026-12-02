import React from 'react';

export function Spinner({ size = 14, color = 'currentColor' }) {
  return (
    <svg
      className="sx-spinner"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke={color}
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function RunningLabel({ label = 'Running...', size = 14, color = 'currentColor' }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
      <Spinner size={size} color={color} />
      <span>{label}</span>
    </span>
  );
}

export default Spinner;
