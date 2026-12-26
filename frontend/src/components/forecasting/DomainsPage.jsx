import React, { useEffect, useState } from 'react';
import { COLORS, alpha } from '../../styles/theme';
import ForecastDashboard from './ForecastDashboard';

const DOMAIN_TABS = [
  { id: 'retail', label: 'Retail', icon: '◪', subtitle: 'Retail sales demand, promotions & regional stores' },
  { id: 'electricity', label: 'Electricity', icon: '⚡', subtitle: 'Grid load profiles, weather sensitivity & hourly models' },
];

/**
 * Unified Domains workspace with an accessible segmented `[ Retail | Electricity ]` switch.
 * Keeps each visited domain's `ForecastDashboard` mounted so in-flight runs and per-domain
 * datasets, models, and chart results are preserved across tab switches.
 */
export default function DomainsPage({
  activeDomain = 'retail',
  onSelectDomain,
  domainStates = {},
  onNavigateXai,
} = {}) {
  const safeDomain = activeDomain === 'electricity' ? 'electricity' : 'retail';
  const [mountedDomains, setMountedDomains] = useState(() => ({
    retail: safeDomain === 'retail',
    electricity: safeDomain === 'electricity',
  }));

  useEffect(() => {
    setMountedDomains((prev) => {
      if (prev[safeDomain]) return prev;
      return { ...prev, [safeDomain]: true };
    });
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
  }, [safeDomain]);

  const handleTabKeyDown = (e, idx) => {
    let nextIdx = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % DOMAIN_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + DOMAIN_TABS.length) % DOMAIN_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = DOMAIN_TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = DOMAIN_TABS[nextIdx];
    onSelectDomain?.(target.id);
    if (typeof document !== 'undefined') {
      document.getElementById(`domain-tab-${target.id}`)?.focus();
    }
  };

  const activeMeta = DOMAIN_TABS.find((t) => t.id === safeDomain) || DOMAIN_TABS[0];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <section
        className="sx-card"
        aria-label="Domain selector bar"
        style={{
          padding: '16px 20px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 14,
          flexWrap: 'wrap',
          borderColor: alpha(COLORS.primary, '44'),
          background: `linear-gradient(135deg, ${COLORS.bg.card}, ${alpha(COLORS.primary, '0E')})`,
        }}
      >
        <div style={{ minWidth: 0, flex: '1 1 240px' }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Forecast Workspace
          </div>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, color: COLORS.text.secondary, lineHeight: 1.4 }}>
            {activeMeta.subtitle} — switch freely without losing active datasets or in-flight runs.
          </p>
        </div>

        <div
          className="sx-segmented"
          role="tablist"
          aria-label="Forecast domain switcher"
          data-testid="domains-switcher"
          style={{ flexShrink: 0 }}
        >
          {DOMAIN_TABS.map((tab, idx) => {
            const isActive = safeDomain === tab.id;
            return (
              <button
                key={tab.id}
                id={`domain-tab-${tab.id}`}
                type="button"
                role="tab"
                data-domain-tab={tab.id}
                aria-selected={isActive}
                aria-controls={`domain-tabpanel-${tab.id}`}
                tabIndex={isActive ? 0 : -1}
                className={`sx-seg-btn ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectDomain?.(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                style={{ whiteSpace: 'nowrap' }}
              >
                <span aria-hidden="true">{tab.icon}</span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {DOMAIN_TABS.map((tab) => {
        if (!mountedDomains[tab.id]) return null;
        const isCurrent = safeDomain === tab.id;
        const domTarget = domainStates[tab.id] || {};
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`domain-tabpanel-${tab.id}`}
            aria-labelledby={`domain-tab-${tab.id}`}
            hidden={!isCurrent}
            style={{ display: isCurrent ? 'block' : 'none' }}
          >
            <ForecastDashboard
              initialDomain={tab.id}
              initialModel={domTarget.model || 'auto_select'}
              navigationNonce={domTarget.nonce || 0}
              hideDomainToggle
              onNavigateXai={onNavigateXai}
            />
          </div>
        );
      })}
    </div>
  );
}
