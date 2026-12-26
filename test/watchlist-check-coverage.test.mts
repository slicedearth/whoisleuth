import test from 'node:test';
import assert from 'node:assert/strict';
import { mailWatchlistRows, saveWatchlistRows } from './watchlist-rows-fixture.mts';
import { buildComparisonLedgerIndex } from '../frontend/src/lib/analysis/comparison-ledger.ts';
import { buildRetainedEvidenceTimeline } from '../frontend/src/lib/analysis/retained-evidence-timeline.ts';
import { emptyAnalystReviewStateStore, setAnalystReviewDecision } from '../packages/monitoring/analyst-review-state.mts';
import { projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import { checkCoverageGap, checkRecordsGap, watchlistCheckCoverage, webCoverageText } from '../packages/workspace/watchlist-check-coverage.mts';
import type { WatchlistComparableRecord, WatchlistHistoryEvent } from '../packages/workspace/watchlist-history.mts';
import { normalizeWatchlistStore, serializeWatchlistStore, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';

const NOW = '2026-06-02T00:00:00.000Z';
const complete = { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' } as const;
const latest = (lists: WatchlistCollection) => lists.Shops!.history.at(-1)!;
const listItem = (lists: WatchlistCollection, reviewState = emptyAnalystReviewStateStore()) => projectWatchlistReviews(lists, NOW, { reviewState }).lists[0];
const checks = (last: (row: WatchlistComparableRecord, index: number) => Record<string, unknown>) => {
  const first = mailWatchlistRows('shop', 8, 0).map(row => ({ ...row, webCollectionQuality: complete }) as WatchlistComparableRecord);
  const second = mailWatchlistRows('shop', 8, 1).map((row, index) => ({ ...row, webCollectionQuality: complete, ...last(row, index) }) as WatchlistComparableRecord);
  return saveWatchlistRows(saveWatchlistRows({}, 'Shops', first, 0), 'Shops', second, 1);
};
/** The latest check with other recorded counts, as an earlier version or another device can have saved it. */
const recorded = (lists: WatchlistCollection, change: Partial<WatchlistHistoryEvent>, omit: readonly (keyof WatchlistHistoryEvent)[] = []): WatchlistCollection => {
  const event = Object.fromEntries(Object.entries({ ...latest(lists), ...change }).filter(([key]) => !omit.includes(key as keyof WatchlistHistoryEvent))) as unknown as WatchlistHistoryEvent;
  return { Shops: { ...lists.Shops!, history: [...lists.Shops!.history.slice(0, -1), event] } };
};

test('eight conclusive registrations with eight limited web comparisons are reported as two separate answers', () => {
  const lists = saveWatchlistRows(saveWatchlistRows({}, 'Shops', mailWatchlistRows('shop', 8, 0), 0), 'Shops', mailWatchlistRows('shop', 8, 1), 1);
  assert.deepEqual([latest(lists).resultCount, latest(lists).conclusiveCount, latest(lists).webComparisonLimitedCount], [8, 8, 8]);
  const item = listItem(lists)!;
  assert.match(item.title, /web comparison limited for 8 domains$/u);
  assert.doesNotMatch(item.title, /registration/iu);
  assert.match(item.detail, /Registration: 8 of 8 conclusive\..*Web comparison: limited for 8 domains/u);
  assert.equal(item.nextAction, 'refresh');
});

test('gaps in both answers keep their own counts, and are neither added nor merged into one number of domains', () => {
  const lists = checks((_, index) => ({ ...(index < 3 ? { availability: 'unknown' } : {}), ...(index >= 2 && index < 7 ? { webCollectionQuality: undefined } : {}) }));
  assert.deepEqual([latest(lists).conclusiveCount, latest(lists).webComparisonLimitedCount], [5, 5]);
  const item = listItem(lists)!;
  assert.match(item.title, /registration and web comparison are incomplete$/u);
  assert.doesNotMatch(item.title, /\d/u, 'no single count describes both');
  assert.match(item.detail, /Registration: 5 of 8 conclusive\. Web comparison: limited for 5 domains .*can include the same domains/u);
  assert.doesNotMatch(item.detail, /\b(?:8 domains|7 domains)\b/u);
});

test('a registration gap alone does not say that the web comparison failed', () => {
  const item = listItem(checks((_, index) => index === 0 ? { availability: 'unknown' } : {}))!;
  assert.match(item.title, /no conclusive registration answer for 1 domain$/u);
  assert.match(item.detail, /Registration: 7 of 8 conclusive\. Web comparison: no domain was recorded as limited\./u);
  assert.equal(listItem(checks(() => ({}))), undefined);
});

test('a check without a recorded web count says so instead of claiming a full comparison', () => {
  const lists = recorded(checks(() => ({})), { conclusiveCount: 6 }, ['webComparisonLimitedCount']);
  assert.match(listItem(lists)!.detail, /did not record whether it was limited/u);
  assert.equal(webCoverageText(watchlistCheckCoverage(latest(lists))), 'Not recorded');
  // The missing count is not a gap by itself, so an old list does not start asking for attention.
  assert.equal(listItem(recorded(checks(() => ({})), {}, ['webComparisonLimitedCount'])), undefined);
  const fast = watchlistCheckCoverage({ mode: 'fast', resultCount: 8, conclusiveCount: 7, webComparisonLimitedCount: 0 });
  assert.equal(webCoverageText(fast), 'Not collected');
  assert.match(checkCoverageGap(fast)!.detail, /a Fast check collects no page evidence/u);
});

test('counts that a file recorded out of range never produce a negative or impossible coverage', () => {
  const count = watchlistCheckCoverage({ mode: 'deep', resultCount: 2, conclusiveCount: 9, webComparisonLimitedCount: 1 });
  assert.equal(count.registrationInconsistent, true);
  assert.match(checkCoverageGap(count)!.title, /inconsistent/u);
  assert.equal(checkRecordsGap(watchlistCheckCoverage({ mode: 'deep', resultCount: 0, conclusiveCount: 0 })), false);
});

test('a decision saved before the counts were separated still applies', () => {
  const all = saveWatchlistRows(saveWatchlistRows({}, 'Shops', mailWatchlistRows('shop', 8, 0), 0), 'Shops', mailWatchlistRows('shop', 8, 1), 1);
  const some = checks((_, index) => index < 3 ? { webCollectionQuality: undefined } : {});
  // These are the identities that the previous release calculated for the same lists.
  assert.deepEqual([listItem(all)!.materialFingerprint, listItem(some)!.materialFingerprint], [
    'material:2019cc6c07a34751f9d8a0914e9023bc967bd7aebc4eda640e940841d7f38625', 'material:87431a178532501d6681cb9c2a2a227c3576da40d78dbcea841df3bf8fd42f1b',
  ]);
  const reviewState = setAnalystReviewDecision(emptyAnalystReviewStateStore(), { ...listItem(all)!, title: 'Shops: earlier wording' },
    { disposition: 'expected', rationale: 'Known limit.', reviewedAt: '2026-06-01T12:00:00.000Z', expiresAt: '2026-07-01T00:00:00.000Z' });
  assert.equal(reviewState.records[0]!.reviewedFingerprint, listItem(all, reviewState)!.materialFingerprint);
});

test('the timeline calls a check complete only when neither count records a gap', () => {
  const state = (watchlists: WatchlistCollection) => buildRetainedEvidenceTimeline({ watchlists } as unknown as Parameters<typeof buildRetainedEvidenceTimeline>[0]).items
    .filter(item => item.kind === 'watchlist_check').map(item => [item.completeness, item.detail] as const).find(([, detail]) => detail.includes('8 of 8'))!;
  assert.equal(state(checks(() => ({})))[0], 'complete');
  const [completeness, detail] = state(checks((_, index) => index < 2 ? { webCollectionQuality: undefined } : {}));
  assert.equal(completeness, 'partial');
  assert.match(detail, /Web comparison: 2 limited/u);
});

test('the ledger and timeline withhold complete coverage after a round trip with unknown counts or missing change details', () => {
  for (const patch of [
    { webComparisonLimitedCount: 17 },
    { webComparisonLimitedCount: undefined },
    { webComparisonLimitedCount: null },
    { changeCount: 4, changes: [], omittedChanges: 0 },
  ]) {
    const raw = recorded(checks(() => ({})), patch as Partial<WatchlistHistoryEvent>);
    const watchlists = normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(raw))).watchlists;
    const title = listItem(watchlists)?.title ?? '';
    assert.doesNotMatch(title, /17 domains/u);
    if (patch.webComparisonLimitedCount === 17) assert.match(title, /inconsistent/u);
    const time = buildRetainedEvidenceTimeline({ watchlists } as unknown as Parameters<typeof buildRetainedEvidenceTimeline>[0]).items[0]!;
    assert.equal(time.completeness, 'partial');
    assert.equal(buildComparisonLedgerIndex({ watchlists }).items[0]!.completeness, 'partial');
    if (patch.changeCount) assert.match(time.detail, /4 change details are missing/u);
  }
});
