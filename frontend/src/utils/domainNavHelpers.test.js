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

test('domainNavHelpers: redirects legacy retail and electricity query & path routes to domains', () => {
  const qRetail = resolveInitialNavigation({ search: '?page=retail', pathname: '/', savedDomain: 'electricity' });
  assert.deepEqual(
    { page: qRetail.page, domain: qRetail.domain, redirectedFromLegacy: qRetail.redirectedFromLegacy },
    { page: 'domains', domain: 'retail', redirectedFromLegacy: true },
  );

  const qElec = resolveInitialNavigation({ search: '?page=electricity', pathname: '/', savedDomain: 'retail' });
  assert.deepEqual(
    { page: qElec.page, domain: qElec.domain, redirectedFromLegacy: qElec.redirectedFromLegacy },
    { page: 'domains', domain: 'electricity', redirectedFromLegacy: true },
  );

  const pathRetail = resolveInitialNavigation({ search: '', pathname: '/retail', savedDomain: 'electricity' });
  assert.equal(pathRetail.page, 'domains');
  assert.equal(pathRetail.domain, 'retail');
  assert.equal(pathRetail.redirectedFromLegacy, true);

  const pathElec = resolveInitialNavigation({ search: '', pathname: '/electricity', savedDomain: 'retail' });
  assert.equal(pathElec.page, 'domains');
  assert.equal(pathElec.domain, 'electricity');
  assert.equal(pathElec.redirectedFromLegacy, true);
});

test('domainNavHelpers: honors /domains?domain=... and falls back to savedDomain when omitted', () => {
  const explicit = resolveInitialNavigation({ search: '?domain=electricity', pathname: '/domains', savedDomain: 'retail' });
  assert.equal(explicit.page, 'domains');
  assert.equal(explicit.domain, 'electricity');

  const remembered = resolveInitialNavigation({ search: '?page=domains', pathname: '/', savedDomain: 'electricity' });
  assert.equal(remembered.page, 'domains');
  assert.equal(remembered.domain, 'electricity');

  const dash = resolveInitialNavigation({ search: '', pathname: '/', savedDomain: 'electricity' });
  assert.equal(dash.page, 'dashboard');
});
