import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultBulkSortDirection,
  normalizeBulkPresentationSortKey,
  sortBulkResults,
} from '../frontend/src/lib/analysis/bulk-sort.ts';
import type { BulkSortKey } from '../frontend/src/lib/analysis/bulk-sort.ts';

const rows = Object.freeze([
  Object.freeze({
    domain: 'zulu.example', availability: 'registered', confidence: 'low', risk: 20,
    opportunity: null, activity: 'inactive', registrar: 'Zulu Registrar', mutationTypes: ['dictionary'],
  }),
  Object.freeze({
    domain: 'alpha.example', availability: 'available', confidence: 'high', risk: 80,
    opportunity: 90, activity: 'active', registrar: 'Alpha Registrar', mutationTypes: ['homoglyph'],
  }),
  Object.freeze({
    domain: 'missing.example', availability: 'error', confidence: 'unknown', risk: null,
    opportunity: null, activity: '—', registrar: '—', mutationTypes: [],
  }),
]);

test('defines intuitive initial directions for every Bulk sort key', () => {
  assert.equal(defaultBulkSortDirection('risk'), -1);
  assert.equal(defaultBulkSortDirection('opportunity'), -1);
  assert.equal(defaultBulkSortDirection('confidence'), -1);
  const ascendingKeys: BulkSortKey[] = ['domain', 'availability', 'activity', 'registrar', 'mutation'];
  for (const key of ascendingKeys) {
    assert.equal(defaultBulkSortDirection(key), 1);
  }
});

test('remaps the retired Opportunity presentation sort without changing direction state', () => {
  const legacy = { sortKey: 'opportunity' as const, sortDirection: 1 as const };
  assert.deepEqual({
    sortKey: normalizeBulkPresentationSortKey(legacy.sortKey),
    sortDirection: legacy.sortDirection,
  }, { sortKey: 'risk', sortDirection: 1 });
  assert.equal(normalizeBulkPresentationSortKey('activity'), 'activity');
});

test('sorts numeric and ranked values while keeping missing evidence last', () => {
  assert.deepEqual(sortBulkResults(rows, 'risk', -1).map((row) => row.domain), [
    'alpha.example', 'zulu.example', 'missing.example',
  ]);
  assert.deepEqual(sortBulkResults(rows, 'risk', 1).map((row) => row.domain), [
    'zulu.example', 'alpha.example', 'missing.example',
  ]);
  assert.deepEqual(sortBulkResults(rows, 'confidence', -1).map((row) => row.domain), [
    'alpha.example', 'zulu.example', 'missing.example',
  ]);
});

test('sorts only transiently comparable Risk values and keeps incompatible scores last', () => {
  const sorted = sortBulkResults(rows, 'risk', -1, (row) => (
    row.domain === 'alpha.example' ? null : row.risk
  ));
  assert.deepEqual(sorted.map((row) => row.domain), [
    'zulu.example', 'alpha.example', 'missing.example',
  ]);
});

test('sorts text evidence case-insensitively and does not mutate source rows', () => {
  const original = structuredClone(rows);
  assert.deepEqual(sortBulkResults(rows, 'registrar', 1).map((row) => row.domain), [
    'alpha.example', 'zulu.example', 'missing.example',
  ]);
  assert.deepEqual(sortBulkResults(rows, 'mutation', 1).map((row) => row.domain), [
    'zulu.example', 'alpha.example', 'missing.example',
  ]);
  assert.deepEqual(rows, original);
});

test('sorts creation dates by time in both directions with unknown dates last', () => {
  const dated = (domain: string, createdDate: string | null | undefined, observedAt: string | null = '2026-03-01T00:00:00.000Z') => ({
    domain, availability: 'registered', confidence: 'high', risk: 1, opportunity: null, activity: '—', registrar: '—', mutationTypes: [],
    saved: { createdDate, observedAt },
  });
  const list = [
    dated('unread.example', 'not a date'), dated('october.example', '2009-10-02T00:00:00.000Z'), dated('missing.example', null),
    dated('b-tied.example', '2025-02-01T00:00:00.000Z'), dated('later.example', '2026-04-01T00:00:00.000Z'), dated('a-tied.example', '2025-02-01T00:00:00Z'),
    dated('february.example', '2009-02-10'), dated('undated-check.example', '2024-01-01T00:00:00.000Z', null), dated('absent.example', undefined),
  ];
  const unknown = ['absent.example', 'later.example', 'missing.example', 'unread.example'];
  const order = (direction: 1 | -1, input = list) => sortBulkResults(input, 'created', direction).map((row) => row.domain);
  assert.deepEqual(order(1), ['february.example', 'october.example', 'undated-check.example', 'a-tied.example', 'b-tied.example', ...unknown]);
  assert.deepEqual(order(-1), ['a-tied.example', 'b-tied.example', 'undated-check.example', 'october.example', 'february.example', ...unknown]);
  assert.deepEqual(order(1, [...list].reverse()), order(1), 'the input order does not decide the result');
  assert.equal(defaultBulkSortDirection('created'), -1);
  assert.deepEqual(sortBulkResults(rows, 'created', 1).map((row) => row.domain), ['alpha.example', 'missing.example', 'zulu.example'], 'rows without saved evidence have no date');
});
