import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchlistRegistrationCoverage } from '../frontend/src/lib/analysis/watchlist-registration-coverage.ts';
import { normalizeWatchlistCollection, openWatchlistStore, serializeWatchlistStore } from '../packages/workspace/watchlist-store.mts';

const end = '2026-12-21T00:00:00.000Z';
const start = '2026-12-14T00:00:00.000Z';
const earlier = '2026-12-13T23:59:59.999Z';
const row = (domain: string, observedAt?: string) => ({ domain, observedAt, scanDepth: 'fast', availability: 'registered' });

test('a recent list check cannot date or complete its members, or settle the same domain in another list', () => {
  const original = normalizeWatchlistCollection({
    Active: { updatedAt: end, results: [
      row('shared.test', earlier), row('cutoff.test', start), row('today.test', end), row('unknown.test'),
      { ...row('receipt.test', end), observedAtBasis: 'receipt' },
      row('later.test', '2026-12-21T00:00:00.001Z'), { ...row('limited.test', end), availability: 'unknown' },
    ], baseline: [row('historic.test', end), row('limited.test', start)], domainMetadata: [{ domain: 'candidate.test' }] },
    Other: { updatedAt: end, results: [row('shared.test', end)] },
  });
  const bytes = serializeWatchlistStore(original);
  const { watchlists } = openWatchlistStore(JSON.parse(bytes));
  const review = watchlistRegistrationCoverage(watchlists, 7, Date.parse(end));
  assert.equal(review.start, start);
  assert.equal(review.end, end);
  assert.deepEqual(Object.fromEntries(review.rows.map(item => [item.name + '/' + item.domain, item.state])), {
    'Active/shared.test': 'older', 'Active/cutoff.test': 'recent', 'Active/today.test': 'recent',
    'Active/unknown.test': 'undated', 'Active/receipt.test': 'receipt', 'Active/later.test': 'future',
    'Active/limited.test': 'limited', 'Active/candidate.test': 'missing', 'Other/shared.test': 'recent',
  });
  assert.equal(review.rows.find(item => item.domain === 'receipt.test')!.observedAt, null);
  const longer = watchlistRegistrationCoverage(watchlists, 30, Date.parse(end));
  assert.equal(longer.rows.filter(item => item.state === 'recent').length, 4);
  assert.equal(serializeWatchlistStore(watchlists), bytes);
});

test('an empty selection is distinct from a paused list and the window is bounded', () => {
  const lists = normalizeWatchlistCollection({ Paused: { updatedAt: end, results: [row('paused.test', end)] } });
  const entry = lists.Paused!;
  const { rows, paused } = watchlistRegistrationCoverage({ Paused: { ...entry, membershipRecovery: 'legacy_overflow' } }, 1, Date.parse(end));
  assert.deepEqual([rows, paused], [[], ['Paused']]);
  for (const days of [NaN, 0, 1.5, 366]) assert.throws(() => watchlistRegistrationCoverage({}, days, Date.parse(end)), RangeError);
});
