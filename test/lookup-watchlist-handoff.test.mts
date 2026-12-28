import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  buildLookupWatchlistRecord,
  defaultLookupWatchlistName,
  lookupWatchlistsForDomain,
} from '../frontend/src/lib/analysis/lookup-watchlist-handoff.ts';
import { MAX_WATCHLIST_NAME_LENGTH } from '../frontend/src/lib/analysis/watchlist-store.ts';
import { appendWatchlistScan } from '../frontend/src/lib/analysis/watchlist-history.ts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { classifyMxRecords } from '../lib/dns-mx.mts';

describe('Lookup watchlist handoff', () => {
  test('retains an explicit no-mail declaration without inferring it from historical or incomplete records', () => {
    const scan = (mx: object, day: number, prior: Parameters<typeof appendWatchlistScan>[0] = null) =>
      appendWatchlistScan(prior, [buildLookupWatchlistRecord('example.test', mx, 'deep')], {
        mode: 'deep', checkedAt: `2026-09-0${day}T00:00:00Z`,
      });
    const historical = scan({ hasMx: false }, 1);
    const empty = scan(classifyMxRecords([]), 2, historical.entry);
    const declared = scan(classifyMxRecords([{ priority: 0, exchange: '.' }]), 3, empty.entry);
    assert.deepEqual(empty.changes, []);
    assert.deepEqual(declared.changes.map(c => [c.field, c.before, c.after]), [['hasNullMx', false, true]]);
    assert.equal(declared.entry.results[0]?.hasNullMx, true);
    assert.deepEqual(scan({ hasNullMx: null }, 4, declared.entry).changes, []);
  });
  test('builds one bounded comparable record for the supplied observation target', () => {
    const record = buildLookupWatchlistRecord('Example.Test', {
      availability: 'registered',
      registrar: 'Example Registrar',
      nameservers: ['ns1.example.test'],
      hasMx: true,
      hasPasswordField: true,
      phishingLanguageMatch: 'Account access language observed',
      riskModelVersion: 7,
      riskScore: 81,
      unrelated: 'not retained',
    }, 'deep');

    assert.deepEqual(record, {
      domain: 'example.test',
      scanDepth: 'deep',
      registrarName: 'Example Registrar',
      availability: 'registered',
      nameservers: ['ns1.example.test'],
      hasMx: true,
      hasPasswordField: true,
      phishingLanguageMatch: 'Account access language observed',
      riskModelVersion: 7,
      riskScore: 81,
    });
  });

  test('rejects an invalid target and never derives one from evidence fields', () => {
    assert.equal(buildLookupWatchlistRecord('https://example.test/path', {
      inputHostname: 'example.test',
      availability: 'registered',
    }, 'fast'), null);
  });

  test('keeps a selected page out of homepage comparisons without losing registration evidence', () => {
    const domain = 'scope.example';
    const webCollectionQuality = capturedWebCollectionQuality('complete', 'complete');
    const homepage = buildLookupWatchlistRecord(domain, {
      registrationSource: 'rdap', registrar: 'Earlier registrar', webCollectionQuality, pageTitle: 'Homepage', hasPasswordField: false,
    }, 'deep');
    const selected = buildLookupWatchlistRecord(domain, {
      webObservationMode: 'selected_url', registrationSource: 'rdap', registrar: 'Later registrar', webCollectionQuality,
      pageTitle: 'Sign in', hasPasswordField: true, riskModelVersion: 7, riskScore: 81,
    }, 'deep');
    const first = appendWatchlistScan(null, [homepage], { mode: 'deep', checkedAt: '2026-09-03T00:00:00Z' });
    const { entry, changes } = appendWatchlistScan(first.entry, [selected], { mode: 'deep', checkedAt: '2026-09-04T00:00:00Z' });
    assert.deepEqual(changes.map(change => change.field), ['registrarName']);
    assert.equal(entry.results[0]?.pageTitle, null);
    assert.equal(entry.results[0]?.riskScore, null);
    assert.equal(entry.baseline[0]?.pageTitle, 'Homepage');
    assert.equal(entry.baseline[0]?.hasPasswordField, false);
  });

  test('creates stable names within the watchlist bound', () => {
    assert.equal(defaultLookupWatchlistName('portal.example.test'), 'Monitor · portal.example.test');
    const longDomain = `${'a'.repeat(60)}.${'b'.repeat(60)}.example.test`;
    const first = defaultLookupWatchlistName(longDomain);
    assert.equal(first, defaultLookupWatchlistName(longDomain));
    assert.ok(first.length <= MAX_WATCHLIST_NAME_LENGTH);
    assert.match(first, /^Monitor · .+…[a-z0-9]+$/u);
  });

  test('finds only current exact-hostname membership', () => {
    const current = appendWatchlistScan(null, [{ domain: 'portal.example.test', scanDepth: 'deep' }], {
      checkedAt: '2026-09-03T01:00:00.000Z',
      mode: 'deep',
    }).entry;
    const sibling = appendWatchlistScan(null, [{ domain: 'example.test', scanDepth: 'fast' }], {
      checkedAt: '2026-09-03T01:00:00.000Z',
      mode: 'fast',
    }).entry;
    assert.deepEqual(lookupWatchlistsForDomain({ Current: current, Sibling: sibling }, 'portal.example.test'), ['Current']);
    assert.deepEqual(lookupWatchlistsForDomain({ Current: current, Sibling: sibling }, 'other.example.test'), []);
  });
});
