export const DOMAIN_STORAGE_KEY = 'smartxsense.domains.activeDomain';

export const VALID_PAGE_IDS = new Set([
  'home',
  'dashboard',
  'domains',
  'forecast',
  'xai',
  'models',
  'reports',
  'settings',
]);

export function normalizeDomain(value, fallback = 'retail') {
  const clean = String(value || '').trim().toLowerCase();
  if (clean === 'retail' || clean === 'electricity') return clean;
  return fallback === 'electricity' ? 'electricity' : 'retail';
}

export function loadSavedDomain(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return 'retail';
    return normalizeDomain(storage.getItem(DOMAIN_STORAGE_KEY), 'retail');
  } catch {
    return 'retail';
  }
}

export function saveDomain(domain, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const normalized = normalizeDomain(domain, 'retail');
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(DOMAIN_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage errors (private browsing / quota / disabled storage)
  }
  return normalized;
}

/**
 * Resolve initial page, domain, model, report, and redirect metadata from URL search & pathname.
 * Maps legacy `retail` / `electricity` pages or paths cleanly onto `domains` with the matching domain.
 */
export function resolveInitialNavigation({
  search = '',
  pathname = '/',
  savedDomain = 'retail',
} = {}) {
  const params = new URLSearchParams(search || '');
  const rawPage = (params.get('page') || '').trim().toLowerCase();
  const rawDomain = (params.get('domain') || '').trim().toLowerCase();
  const cleanPath = String(pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';

  const explicitDomain = rawDomain === 'retail' || rawDomain === 'electricity' ? rawDomain : null;
  const fallbackDomain = normalizeDomain(savedDomain, 'retail');

  let page = 'dashboard';
  let domain = explicitDomain || fallbackDomain;
  let redirectedFromLegacy = false;

  if (rawPage === 'retail' || cleanPath === '/retail') {
    page = 'domains';
    domain = 'retail';
    redirectedFromLegacy = true;
  } else if (rawPage === 'electricity' || cleanPath === '/electricity') {
    page = 'domains';
    domain = 'electricity';
    redirectedFromLegacy = true;
  } else if (rawPage === 'domains' || cleanPath === '/domains') {
    page = 'domains';
    domain = explicitDomain || fallbackDomain;
    redirectedFromLegacy = cleanPath === '/domains' && rawPage !== 'domains';
  } else if (VALID_PAGE_IDS.has(rawPage)) {
    page = rawPage;
    if (rawPage === 'forecast') {
      domain = explicitDomain || fallbackDomain;
    }
  }

  return {
    page,
    domain,
    explicitDomain: redirectedFromLegacy || Boolean(explicitDomain),
    redirectedFromLegacy,
    model: params.get('model') || 'auto_select',
    report: params.get('report') || null,
  };
}
