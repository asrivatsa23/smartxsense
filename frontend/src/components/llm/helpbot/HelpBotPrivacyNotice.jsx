import React from 'react';

export default function HelpBotPrivacyNotice({ noticeText, confirming, onConfirm }) {
  return (
    <div
      className="sx-helpbot-banner is-cloud"
      role="region"
      aria-label="Gemini cloud privacy notice"
      data-testid="helpbot-cloud-notice"
    >
      <div style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--c-primary)' }}>
        Cloud Privacy Notice (One-Time)
      </div>
      <div style={{ color: 'var(--text-primary)' }}>
        {noticeText || "This help bot sends summaries (not your raw data) to Google's Gemini API."}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
        Raw CSV rows and local file paths are never sent.
      </div>
      <button
        type="button"
        className="sx-btn sx-btn-primary sx-btn-sm"
        onClick={onConfirm}
        disabled={confirming}
        style={{ alignSelf: 'flex-start' }}
      >
        {confirming ? 'Saving...' : 'Confirm & Continue'}
      </button>
    </div>
  );
}
