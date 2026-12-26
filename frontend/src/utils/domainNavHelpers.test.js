import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOMAIN_STORAGE_KEY,
  loadSavedDomain,
  saveDomain,
  resolveInitialNavigation,
} from './domainNavHelpers.js';

test('domainNavHelpers: saves and loads domain with localStorage wrapped safely in try/catch', () => {
  const store = new Map();
  const memoryStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };

  assert.equal(loadSavedDomain(memoryStorage), 'retail');
  saveDomain('electricity', memoryStorage);
  assert.equal(store.get(DOMAIN_STORAGE_KEY), 'electricity');
  assert.equal(loadSavedDomain(memoryStorage), 'electricity');

  // Throwing storage never breaks app startup or domain switching
  const throwingStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(loadSavedDomain(throwingStorage), 'retail');
  assert.equal(saveDomain('electricity', throwingStorage), 'electricity');
});

test('domainNavHelpers: redirects legacy retail, electricity, domains, and path routes to forecast', () => {
  const qRetail = resolveInitialNavigation({ search: '?page=retail', pathname: '/', savedDomain: 'electricity' });
  assert.deepEqual(
    { page: qRetail.page, domain: qRetail.domain, redirectedFromLegacy: qRetail.redirectedFromLegacy },
    { page: 'forecast', domain: 'retail', redirectedFromLegacy: true },
  );

  const qElec = resolveInitialNavigation({ search: '?page=electricity', pathname: '/', savedDomain: 'retail' });
  assert.deepEqual(
    { page: qElec.page, domain: qElec.domain, redirectedFromLegacy: qElec.redirectedFromLegacy },
    { page: 'forecast', domain: 'electricity', redirectedFromLegacy: true },
  );

  const qDomains = resolveInitialNavigation({ search: '?page=domains&domain=electricity', pathname: '/', savedDomain: 'retail' });
  assert.equal(qDomains.page, 'forecast');
  assert.equal(qDomains.domain, 'electricity');
  assert.equal(qDomains.redirectedFromLegacy, true);

  const pathRetail = resolveInitialNavigation({ search: '', pathname: '/retail', savedDomain: 'electricity' });
  assert.equal(pathRetail.page, 'forecast');
  assert.equal(pathRetail.domain, 'retail');
  assert.equal(pathRetail.redirectedFromLegacy, true);

  const pathElec = resolveInitialNavigation({ search: '', pathname: '/electricity', savedDomain: 'retail' });
  assert.equal(pathElec.page, 'forecast');
  assert.equal(pathElec.domain, 'electricity');
  assert.equal(pathElec.redirectedFromLegacy, true);

  const pathDomains = resolveInitialNavigation({ search: '', pathname: '/domains', savedDomain: 'electricity' });
  assert.equal(pathDomains.page, 'forecast');
  assert.equal(pathDomains.domain, 'electricity');
  assert.equal(pathDomains.redirectedFromLegacy, true);

  const pathForecast = resolveInitialNavigation({ search: '', pathname: '/forecast', savedDomain: 'electricity' });
  assert.equal(pathForecast.page, 'forecast');
  assert.equal(pathForecast.domain, 'electricity');
  assert.equal(pathForecast.redirectedFromLegacy, true);
});

test('domainNavHelpers: honors ?page=forecast and /domains?domain=... fallback to savedDomain when omitted', () => {
  const explicit = resolveInitialNavigation({ search: '?domain=electricity', pathname: '/domains', savedDomain: 'retail' });
  assert.equal(explicit.page, 'forecast');
  assert.equal(explicit.domain, 'electricity');

  const remembered = resolveInitialNavigation({ search: '?page=forecast', pathname: '/', savedDomain: 'electricity' });
  assert.equal(remembered.page, 'forecast');
  assert.equal(remembered.domain, 'electricity');

  const dash = resolveInitialNavigation({ search: '', pathname: '/', savedDomain: 'electricity' });
  assert.equal(dash.page, 'dashboard');
});
