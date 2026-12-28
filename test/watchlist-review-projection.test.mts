import test from 'node:test';
import assert from 'node:assert/strict';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { appendWatchlistScan, normalizeWatchlistEntry, watchlistOutstanding, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistStore, reviewWatchlistChanges, serializeWatchlistStore, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { setWatchDomainContexts } from '../packages/workspace/candidate-watch-handoff.mts';
import { applyWatchlistReviewDecision, projectWatchlistReviews, watchDomainSubjectKey } from '../packages/monitoring/watchlist-context-review.mts';
import { analystReviewMaterialFingerprint, emptyAnalystReviewStateStore, setAnalystReviewDecision, type AnalystReviewItem, type AnalystReviewStateStore } from '../packages/monitoring/analyst-review-state.mts';
import { buildWorkspaceReviewInbox } from '../frontend/src/lib/analysis/workspace-review-inbox.ts';
import { analystReviewItemNeedsAttention, analystReviewQueues, type AnalystReviewInbox } from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import { buildDashboardAttentionSummary } from '../frontend/src/lib/analysis/dashboard-workspace-state.ts';
import { waitingWatchlistRows, type WaitingWatchlistRow } from '../frontend/src/lib/analysis/watchlist-review-rows.ts';
import { lockPlainData } from '../packages/workspace/locked-plain-data.mts';

const START = Date.UTC(2026, 8, 1);
const at = (check: number) => new Date(START + check * 3_600_000).toISOString();
const name = (index: number) => `name-${String(index).padStart(3, '0')}.example`;
const quiet = (domain: string, check: number, overrides: Record<string, unknown> = {}) => ({
  domain, scanDepth: 'deep', observedAt: at(check), availability: 'registered', registrarName: 'Example Registrar', registrationSource: 'rdap',
  nameservers: ['ns1.example.net', 'ns2.example.net'], createdDate: '2026-01-01', expiryDate: '2027-01-01',
  hasMx: false, hasSpf: false, hasDmarc: false, activityStatus: 'parked', pageTitle: 'Parked', hasPasswordField: false, riskScore: 10, riskModelVersion: 2,
  webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [], ...overrides,
});
const append = (entry: WatchlistEntry | null, rows: object[], check: number) =>
  normalizeWatchlistEntry(appendWatchlistScan(entry, rows, { checkedAt: at(check), mode: 'deep' }).entry);
type Sources = { watchlists?: WatchlistCollection; cases?: Parameters<typeof buildWorkspaceReviewInbox>[0]['cases']; reviewState?: AnalystReviewStateStore; projected?: readonly AnalystReviewItem[] };
const inbox = (sources: Sources, now: string) => buildWorkspaceReviewInbox({
  cases: sources.cases ?? [], profiles: [], watchlists: sources.watchlists ?? {}, bulkSessions: [], detectionRules: [], websiteSnapshots: [],
  reviewState: sources.reviewState ?? emptyAnalystReviewStateStore(),
}, now);
const dashboard = (value: AnalystReviewInbox, now: string) => buildDashboardAttentionSummary({ inbox: value, cases: [], watchlistCount: 0, now });
/** Both views must report the same work in the same order. */
function agree(value: AnalystReviewInbox, now: string) {
  const queues = analystReviewQueues(value.items, now), summary = dashboard(value, now);
  const attention = value.items.filter(item => analystReviewItemNeedsAttention(item, now));
  assert.equal(attention.length, queues.needs_action.length + queues.changed.length);
  assert.deepEqual([summary.attentionNeeded, summary.changedSinceReview, summary.waiting], [attention.length, queues.changed.length, queues.waiting.length]);
  assert.deepEqual(summary.items.map(item => item.subjectKey), attention.slice(0, 20).map(item => item.subjectKey));
  return { needsAction: queues.needs_action.length, changed: queues.changed.length, waiting: queues.waiting.length, reviewed: queues.reviewed.length };
}
const find = (value: AnalystReviewInbox, domain: string) => value.items.filter(item => item.caseDomain === domain);
const A = name(0), B = name(1);
const decide = (documents: { watchlists: WatchlistCollection; reviewState: AnalystReviewStateStore }, item: AnalystReviewItem, reviewedAt: string, disposition: 'resolved' | 'expected' = 'resolved') =>
  applyWatchlistReviewDecision(documents, item, { disposition, rationale: 'Checked the recorded change.', reviewedAt, ...(disposition === 'expected' ? { expiresAt: at(900) } : {}) });
type Context = Parameters<typeof setWatchDomainContexts>[2][number]['input'];
/** Edit one saved context the way the watchlist form does, against the values it was opened with. */
const setContext = (lists: WatchlistCollection, domain: string, input: Partial<Context>) => {
  const brandProfileId = input.brandProfileId ?? null;
  const expected = lists.Review!.domainMetadata.find(row => row.domain === domain)?.contexts.find(value => value.brandProfileId === brandProfileId) ?? null;
  return setWatchDomainContexts(lists, 'Review', [{ domain, expected, input: { priority: 'p2', reason: 'Watch this name', reviewDueAt: null, changedAt: at(0), ...input, brandProfileId } }]);
};
const reread = (lists: WatchlistCollection) => normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;

test('a failed check blocks resolution of due items and changes even from a previously opened view', () => {
  const start = append(null, [quiet(A, 0)], 0);
  const due = setContext({ Review: start }, A, { reviewDueAt: at(1) });
  const changed = { Review: append(start, [quiet(A, 1, { availability: 'available' })], 1) };
  for (const lists of [due, changed]) {
    const opened = find(inbox({ watchlists: lists }, at(1)), A)[0]!;
    const reviewState = emptyAnalystReviewStateStore();
    assert.equal(decide({ watchlists: lists, reviewState }, opened, at(3)).reviewState.records.length, 1);
    for (const availability of ['unknown', 'error']) {
      const watchlists = reread({ Review: append(lists.Review!, [{ domain: A, observedAt: at(2), availability, scanDepth: 'fast' }], 2) });
      const latest = find(inbox({ watchlists }, at(3)), A)[0]!;
      assert.notEqual(latest.completeness, 'complete');
      for (const item of [opened, latest]) {
        assert.throws(() => decide({ watchlists, reviewState }, item, at(3)), /resolv|confirmed|incomplete/i);
      }
    }
  }
});

test('a due domain is said to have no saved check only when it has no saved row', () => {
  const rows = (check: number, pageTitle: string) => [{ ...quiet(A, check, { pageTitle }), observedAt: null }, quiet(B, check)];
  const undatedEntry = append(append(null, rows(0, 'Site A'), 0), rows(1, 'Site B'), 1);
  const detail = (entry: WatchlistEntry) => {
    const lists = reread(setContext({ Review: entry }, A, { reviewDueAt: at(5) }));
    const [item, ...others] = inbox({ watchlists: lists }, at(6)).items.filter(value => value.caseDomain === A);
    assert.equal(others.length, 0, 'one item for the change and the due date');
    return item!.detail;
  };
  // The row is saved, and only its time is missing.
  assert.equal(undatedEntry.results.find(value => value.domain === A)!.observedAt ?? null, null);
  assert.match(detail(undatedEntry), /has no recorded observation time/u);
  assert.match(detail(undatedEntry), /review date set for this domain has also arrived/u);
  assert.doesNotMatch(detail(undatedEntry), /No (?:later )?check of this domain is saved/u);
  // The same domain without a saved row, with and without a waiting change.
  const missing = { ...undatedEntry, results: undatedEntry.results.filter(value => value.domain !== A) };
  for (const entry of [missing, { ...missing, outstanding: { ...watchlistOutstanding(missing), members: [] } }]) {
    assert.match(detail(entry as WatchlistEntry), /No check of this domain is saved/u);
    assert.doesNotMatch(detail(entry as WatchlistEntry), /has no recorded observation time/u);
  }
});

test('ranking many changed domains calculates no text or token for them, and reading one gives what a copy of it holds', context => {
  const names = Array.from({ length: 60 }, (_, index) => name(index)), scan = (check: number, title: string) => names.map(domain => quiet(domain, check, { pageTitle: title, hasMx: check % 2 === 1 }));
  let entry = append(null, scan(0, 'Parked'), 0);
  for (let check = 1; check <= 4; check++) entry = append(entry, scan(check, `Title ${check}`), check);
  const encode = context.mock.method(TextEncoder.prototype, 'encode');
  const digests = (work: () => void) => { const before = encode.mock.callCount(); work(); return encode.mock.callCount() - before; };
  let rows: readonly WaitingWatchlistRow[] = [];
  const ranking = digests(() => { rows = waitingWatchlistRows({ Review: entry }, at(4)).lists.get('Review')!; });
  assert.equal(rows.length, names.length);
  assert.ok(ranking <= 2 * names.length, `each domain needs only its own identity, not ${ranking} digests`);
  const [row] = rows, read = () => [row!.item.title, row!.item.detail, row!.item.materialFingerprint, row!.item.watchlistReview!.token];
  assert.ok(digests(read) > 0);
  const known = read();
  assert.equal(digests(read), 0, 'what was calculated once is kept');
  const copy = structuredClone({ ...row!.item, watchlistReview: { ...row!.item.watchlistReview! } });
  assert.deepEqual([copy.title, copy.detail, copy.materialFingerprint, copy.watchlistReview.token], known);
  // The order in which the parts are read does not change them, and the inbox shows the same ones.
  const again = waitingWatchlistRows({ Review: entry }, at(4)).lists.get('Review')![0]!.item, reversed = [again.watchlistReview!.token, again.materialFingerprint, again.detail, again.title];
  assert.deepEqual(reversed.reverse(), known);
  // Listing them in the inbox, also beside a Case, calculates no more than ranking them did.
  const cases = [createCase({ domain: names[1]! })];
  let shown: AnalystReviewInbox['items'] = [];
  const listing = digests(() => { shown = inbox({ watchlists: { Review: entry }, cases }, at(4)).items.filter(item => item.kind === 'watchlist_change'); });
  assert.ok(listing <= 2 * names.length + 10, `the inbox calculates what is read, not ${listing} digests`);
  assert.deepEqual(shown.map(item => item.subjectKey), rows.map(item => item.item.subjectKey));
  const beside = shown.find(item => item.caseDomain === names[1])!, alone = rows.find(item => item.domain === names[1])!.item;
  assert.deepEqual([beside.caseId, beside.detail], [cases[0]!.id, `${alone.detail} Related Case: ${names[1]}.`]);
  assert.deepEqual(Object.keys({ ...shown[0]! }).sort(), [...Object.keys(rows[0]!.item), 'lifecycle'].sort());
  assert.deepEqual([shown[0]!.title, shown[0]!.detail, shown[0]!.materialFingerprint, shown[0]!.watchlistReview!.token], known);
});

test('writing to a projected change cannot reach a later projection of the same locked lists', context => {
  const scan = (check: number) => [A, B].map(domain => quiet(domain, check, { pageTitle: `Title ${check}`, hasMx: check % 2 === 1 }));
  let entry = append(null, scan(0), 0);
  for (let check = 1; check <= 3; check++) entry = append(entry, scan(check), check);
  // One domain has a review, so its view holds only the changes after that, in new lists.
  const [item] = find(inbox({ watchlists: { Review: entry } }, at(3)), A);
  entry = decide({ watchlists: { Review: entry }, reviewState: emptyAnalystReviewStateStore() }, item!, at(3)).watchlists.Review!;
  for (let check = 4; check <= 6; check++) entry = append(entry, scan(check), check);
  const lists = reread({ Review: entry }), apart = structuredClone(lists), saved = structuredClone(lists);
  assert.ok(lockPlainData(lists));

  const encode = context.mock.method(TextEncoder.prototype, 'encode');
  const project = (from: WatchlistCollection) => { const before = encode.mock.callCount(), { rows } = projectWatchlistReviews(from, at(7)); return { rows, digests: encode.mock.callCount() - before }; };
  const expected = project(apart), first = project(lists);
  assert.ok(first.digests <= expected.digests, 'keeping a view reads none of its evidence');
  assert.deepEqual(first.rows.map(row => [row.domain, Boolean(row.view!.review)]).sort(), [[A, true], [B, false]]);
  type Writable<T> = T extends object ? { -readonly [Key in keyof T]: Writable<T[Key]> } : T;
  for (const { view } of first.rows as Writable<typeof first.rows>) {
    const [change] = view!.changes;
    for (const write of [
      () => { view!.count = 99; }, () => { view!.domain = 'other.example'; }, () => { view!.lastAt = at(90); }, () => { view!.changes = []; },
      () => { view!.changes.pop(); }, () => { view!.fields.push('riskScore'); }, () => { change!.field = 'riskScore'; }, () => { change!.steps[0]!.at = at(90); }, () => { change!.steps.pop(); },
    ]) assert.throws(write, TypeError);
  }
  const { rows } = project(lists);
  assert.deepEqual(rows.map(row => row.view!.domain), rows.map(row => row.item.caseDomain));
  assert.deepEqual(rows, expected.rows);
  assert.deepEqual(lists, saved);
  rows.forEach((row, index) => assert.equal(row.view, first.rows[index]!.view, 'an unchanged domain is not read again'));
});

test('one changed domain among forty leads both views until it is reviewed, and quiet names create no work', () => {
  const names = Array.from({ length: 40 }, (_, index) => name(index)), changed = { hasMx: true, hasPasswordField: true, pageTitle: 'Sign in' };
  const scan = (check: number, overrides = {}) => names.map((domain, index) => quiet(domain, check, index === 17 ? overrides : {}));
  let entry = append(append(null, scan(0), 0), scan(1), 1);
  assert.deepEqual(agree(inbox({ watchlists: { Review: entry } }, at(1)), at(1)), { needsAction: 0, changed: 0, waiting: 0, reviewed: 0 });
  entry = append(entry, scan(2, changed), 2);
  const shown = (check: number, lists: WatchlistCollection = { Review: entry }) => {
    const value = inbox({ watchlists: lists }, at(check));
    assert.deepEqual(agree(value, at(check)), { needsAction: 1, changed: 0, waiting: 0, reviewed: 0 });
    return value.items[0]!;
  };
  const first = shown(2);
  assert.match(first.title, /^name-017\.example: /u);
  for (const text of ['MX: No → Yes', 'Password form: No → Yes', 'Page title: Parked → Sign in']) assert.ok(first.detail.includes(text), text);
  assert.deepEqual([first.priority, first.observedAt, first.source], ['high', at(2), 'Watchlist: Review']);
  assert.equal(first.href, `/monitor?view=watchlists&watchlist=Review&domain=${name(17)}`);

  for (let check = 3; check <= 102; check++) entry = append(entry, scan(check, changed), check);
  assert.equal(entry.history.some(event => event.changeCount > 0), false, 'the history has moved past the change');
  const later = shown(102);
  assert.equal(later.materialFingerprint, first.materialFingerprint, 'quiet checks do not make a new occurrence');
  assert.match(later.detail, /Still the same at the latest check/u);

  entry = append(entry, scan(103, { ...changed, hasMx: false }), 103);
  entry = append(entry, scan(104, { ...changed, hasMx: false, pageTitle: 'Account access', expiryDate: '2028-01-01' }), 104);
  const reversed = shown(104);
  assert.match(reversed.detail, /MX: No → Yes → No \(back to the earlier value\)/u);
  const file = JSON.parse(JSON.stringify(buildWatchlistExport({ Review: entry }, at(104))));
  assert.deepEqual(shown(104, mergeWatchlistStores({}, file).watchlists), reversed, 'an exported list brings the same work back');
});

test('a resolved change returns only when it happens again, once for each Brand', () => {
  let documents = { watchlists: { Review: append(null, [quiet(A, 0), quiet(B, 0)], 0) } as WatchlistCollection, reviewState: emptyAnalystReviewStateStore() };
  for (const brandProfileId of ['brand-one', 'brand-two']) documents.watchlists = setContext(documents.watchlists, A, { brandProfileId });
  const check = (when: number, overrides = {}) => { documents = { ...documents, watchlists: { Review: append(documents.watchlists.Review!, [quiet(A, when, overrides), quiet(B, when)], when) } }; };
  const items = (when: number) => { const value = inbox(documents, at(when)); agree(value, at(when)); return new Map(find(value, A).map(item => [item.watchlistReview?.brandProfileId ?? item.id.split(':').at(-1)!, item])); };
  const states = (when: number) => [...items(when)].map(([id, item]) => [id, item.lifecycle.state]).sort();

  check(1, { hasMx: true });
  assert.deepEqual(states(1), [['brand-one', 'open'], ['brand-two', 'open']]);
  const shown = items(1).get('brand-one')!;
  documents = decide(documents, shown, at(2));
  assert.deepEqual(states(2), [['brand-one', 'resolved'], ['brand-two', 'open']]);
  const settled = documents;

  // The same check again, an unchanged reread and a repeated import are not new occurrences.
  check(1, { hasMx: true });
  documents.watchlists = reread(mergeWatchlistStores(documents.watchlists, JSON.parse(JSON.stringify(buildWatchlistExport(settled.watchlists, at(2))))).watchlists);
  assert.deepEqual(states(3), [['brand-one', 'resolved'], ['brand-two', 'open']]);
  // A quiet check later still leaves the resolved item reviewed, also after its evidence has grown old.
  check(4, { hasMx: true });
  assert.deepEqual(states(4), [['brand-one', 'resolved'], ['brand-two', 'open']]);
  assert.equal(items(4 + 24 * 60).has('brand-one'), false);

  check(5);
  assert.deepEqual(states(5), [['brand-one', 'invalidated'], ['brand-two', 'open']]);
  assert.match(items(5).get('brand-one')!.detail, /MX: Yes → No/u);
  documents = decide(documents, items(5).get('brand-one')!, at(6));
  check(7, { hasMx: true });
  const again = items(7).get('brand-one')!;
  assert.equal(again.lifecycle.state, 'invalidated', 'the values match the first review but the occurrence is new');
  assert.notEqual(again.materialFingerprint, shown.materialFingerprint);

  // The first item was shown before the later checks. Its decision must not cover them.
  const before = structuredClone(documents);
  assert.throws(() => decide(documents, shown, at(8)), /changed|reviewed/iu);
  assert.deepEqual(documents, before);
});

test('a decision saved by an earlier release still covers the change it named and nothing later', () => {
  const list = (entry: WatchlistEntry): WatchlistCollection => { const { outstanding: _, ...older } = entry; return { Review: older }; };
  let entry = append(append(null, [quiet(A, 0)], 0), [quiet(A, 1, { hasMx: true })], 1);
  const current = projectWatchlistReviews(list(entry), at(1)).rows[0]!.item;
  const earlier = { ...current, subjectKey: watchDomainSubjectKey('Review', A, null), materialFingerprint: analystReviewMaterialFingerprint([A, null, '', [['hasMx', false, true, 'mx_added']]]) };
  const kind = entry.history.at(-1)!.changes[0]!.kind;
  const saved = (item: AnalystReviewItem, reviewedAt: string, state = emptyAnalystReviewStateStore()) => setAnalystReviewDecision(state, item, { disposition: 'resolved', rationale: 'Expected mail setup.', reviewedAt });
  const material = (before: boolean, after: boolean, changeKind: string) => analystReviewMaterialFingerprint([A, null, '', [['hasMx', before, after, changeKind]]]);
  const state = saved({ ...earlier, materialFingerprint: material(false, true, kind) }, at(2));
  const lifecycle = (reviewState: AnalystReviewStateStore, now: string) => projectWatchlistReviews(list(entry), now, { reviewState }).rows.map(row => row.lifecycle.state);
  assert.deepEqual(lifecycle(state, at(2)), ['resolved']);
  entry = append(entry, [quiet(A, 3)], 3);
  assert.deepEqual(lifecycle(state, at(3)), ['invalidated']);
  entry = append(entry, [quiet(A, 4, { hasMx: true })], 4);
  assert.deepEqual(lifecycle(state, at(4)), ['invalidated'], 'the same values after a reversal are a new occurrence');
});

test('a due date brings a domain back once, with or without evidence', () => {
  const due = at(100), before = new Date(Date.parse(due) - 1).toISOString();
  const checked = (rows: object[]) => ({ Review: append(append(null, rows, 0), rows, 1) });
  let lists: WatchlistCollection = setContext(checked([quiet(A, 1), quiet(B, 1)]), A, { priority: 'p1', reason: 'Renewal watch', reviewDueAt: due });
  const count = (value: WatchlistCollection, now: string) => find(inbox({ watchlists: value }, now), A).length;
  assert.deepEqual([count(lists, before), count(lists, due), count(lists, at(101))], [0, 1, 1]);
  const item = find(inbox({ watchlists: lists }, due), A)[0]!;
  assert.deepEqual([item.title, item.priority, item.dueAt, item.nextAction], [`${A}: review date reached`, 'urgent', due, 'follow_up']);
  assert.equal(inbox({ watchlists: lists }, at(500)).items[0]!.caseDomain, A);
  // Many later checks move everything else out of the history.
  for (let check = 101; check <= 140; check++) lists = { Review: append(lists.Review!, [quiet(A, check), quiet(B, check)], check) };
  assert.equal(count(lists, at(140)), 1);

  const without = structuredClone(lists);
  Object.assign(without.Review!, { results: without.Review!.results.filter(row => row.domain !== A), baseline: without.Review!.baseline.filter(row => row.domain !== A) });
  const unknown = find(inbox({ watchlists: without }, at(140)), A);
  assert.deepEqual([unknown.length, unknown[0]!.completeness], [1, 'inconclusive']);
  assert.match(unknown[0]!.detail, /nothing to compare/u);

  // Resolving the reminder keeps it reviewed. A new date removes it until that date arrives.
  const documents = decide({ watchlists: lists, reviewState: emptyAnalystReviewStateStore() }, find(inbox({ watchlists: lists }, at(140)), A)[0]!, at(141));
  assert.deepEqual(find(inbox(documents, at(142)), A).map(value => value.lifecycle.state), ['resolved']);
  const moved = setContext(documents.watchlists, A, { priority: 'p1', reason: 'Renewal watch', reviewDueAt: at(200), changedAt: at(143) });
  assert.equal(find(inbox({ ...documents, watchlists: moved }, at(150)), A).length, 0);
  assert.equal(find(inbox({ ...documents, watchlists: moved }, at(200)), A).length, 1);

  // A date in the future never hides a change that is already waiting, and the two make one item.
  const both = { Review: append(moved.Review!, [quiet(A, 151, { hasMx: true }), quiet(B, 151)], 151) };
  const waiting = find(inbox({ watchlists: both }, at(151)), A);
  assert.deepEqual([waiting.length, waiting[0]!.dueAt], [1, null]);
  assert.equal(find(inbox({ watchlists: both }, at(201)), A).length, 1);
});

test('quiet comparisons are not work, and both views separate new, changed, waiting and reviewed items', () => {
  let entry = append(null, [quiet(A, 0), quiet(B, 0)], 0);
  for (let check = 1; check <= 12; check++) entry = append(entry, [quiet(A, check), quiet(B, check)], check);
  const record = createCase({ domain: 'quiet-case.example' }, at(0));
  const snapshot = (index: number, change: object = {}) => ({ id: `check-${index}`, capturedAt: at(index), firstCapturedAt: at(index), source: 'lookup', scanDepth: 'deep', availability: 'registered', nameservers: ['ns1.example.net'], hasMx: false, ...change });
  const caseWith = (change = {}) => ({ ...record, disposition: 'expected', evidenceHistory: Array.from({ length: 13 }, (_, index) => snapshot(index, index === 12 ? change : {})) }) as unknown as typeof record;
  assert.deepEqual(agree(inbox({ watchlists: { Review: entry }, cases: [caseWith()] }, at(13)), at(13)), { needsAction: 0, changed: 0, waiting: 0, reviewed: 0 });

  // Two saved values that differ without a named publisher are a limit to resolve, not a confirmed change.
  assert.match(inbox({ cases: [caseWith({ nameservers: ['ns1.example.org'] })] }, at(13)).items[0]!.title, /^quiet-case\.example: Nameservers could not be compared$/u);
  const value = inbox({ watchlists: { Review: entry }, cases: [caseWith({ hasMx: true })] }, at(13));
  assert.deepEqual(agree(value, at(13)), { needsAction: 1, changed: 0, waiting: 0, reviewed: 0 });
  assert.match(value.items[0]!.title, /^quiet-case\.example: MX changed$/u);
  assert.match(value.items[0]!.detail, /MX: No → Yes/u);

  // One new change, one that moved on after its review, one expected for now and one reviewed.
  const names = [0, 1, 2, 3].map(name);
  let documents = { watchlists: { Review: append(append(null, names.map(domain => quiet(domain, 0)), 0), names.map((domain, index) => quiet(domain, 1, { hasMx: index > 0 })), 1) } as WatchlistCollection, reviewState: emptyAnalystReviewStateStore() };
  const item = (domain: string) => find(inbox(documents, at(2)), domain)[0]!;
  documents = decide(documents, item(names[1]!), at(2));
  documents = decide(documents, item(names[2]!), at(2), 'expected');
  documents = decide(documents, item(names[3]!), at(2));
  documents.watchlists = { Review: append(documents.watchlists.Review!, names.map((domain, index) => quiet(domain, 3, { hasMx: index > 1 })).map((row, index) => index === 0 ? { ...row, pageTitle: 'Sign in' } : row), 3) };
  assert.deepEqual(agree(inbox(documents, at(3)), at(3)), { needsAction: 1, changed: 1, waiting: 2, reviewed: 1 });
});

for (const [label, order] of [['given', (rows: object[]) => rows], ['reversed', (rows: object[]) => [...rows].reverse()]] as const) {
  test(`a check that exceeds its history limit still gives every changed domain an item in ${label} order`, () => {
    const names = Array.from({ length: 140 }, (_, index) => name(index));
    const entry = append(append(null, names.map(domain => quiet(domain, 0)), 0), order(names.map(domain => quiet(domain, 1, { hasMx: true, hasSpf: true, hasPasswordField: true, pageTitle: 'Sign in' }))), 1);
    assert.deepEqual([entry.history.at(-1)!.changeCount, entry.history.at(-1)!.omittedChanges], [560, 60]);
    const value = inbox({ watchlists: { Review: entry } }, at(1));
    assert.deepEqual(names.filter(domain => find(value, domain).length !== 1), []);
    assert.equal(value.items.length, 140, 'the limit of the history needs no second item because no detail was lost');
    // A list from an earlier release has only the history, so it says how many changes have no detail.
    const { outstanding: _, ...older } = entry;
    const limited = inbox({ watchlists: { Review: older } }, at(1));
    const detailed = new Set(entry.history.at(-1)!.changes.map(change => change.domain));
    assert.equal(detailed.size, 125);
    assert.deepEqual(names.filter(domain => detailed.has(domain) !== (find(limited, domain).length === 1)), []);
    assert.match(limited.items.find(item => item.caseDomain === null)!.title, /60 earlier changes have no detail/u);
  });
}

test('a list whose latest check was not complete says so once and never calls the rest unchanged', () => {
  const entry = append(append(null, [quiet(A, 0), quiet(B, 0)], 0), [quiet(A, 1), { ...quiet(B, 1), availability: 'unknown', registrationSource: undefined, webCollectionQuality: undefined }], 1);
  const value = inbox({ watchlists: { Review: entry } }, at(1));
  assert.equal(value.items.length, 1);
  assert.deepEqual([value.items[0]!.completeness, value.items[0]!.nextAction, value.items[0]!.href], ['partial', 'refresh', '/monitor?view=watchlists&watchlist=Review']);
  assert.match(value.items[0]!.detail, /1 of 2 conclusive/u);
  assert.equal(watchlistOutstanding(entry).members.length, 0);
});

test('marking a change as reviewed in the watchlist also removes it from the inbox', () => {
  const lists = { Review: append(append(null, [quiet(A, 0)], 0), [quiet(A, 1, { hasMx: true })], 1) };
  const item = find(inbox({ watchlists: lists }, at(1)), A)[0]!, shown = item.watchlistReview!;
  const reviewed = reviewWatchlistChanges(lists, 'Review', [{ domain: shown.domain, brandProfileId: shown.brandProfileId, token: shown.token, reviewedAt: at(2) }]);
  assert.equal(inbox({ watchlists: reviewed }, at(2)).items.length, 0);
});
