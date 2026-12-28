// Sequences that cross several consumers of the waiting changes: copies that were changed apart, reviews by several
// Brands, check times of single members, and what the latest check may be said to show.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES, MAX_WORKSPACE_INPUT_GRAPH_NODES } from '../packages/contracts/workspace-portability.mts';
import { countWorkspaceInputNodes } from '../packages/workspace/hostile-input.mts';
import { appendWatchlistScan, normalizeWatchlistEntry, projectWatchlistDomainHistory, watchlistOutstanding } from '../packages/workspace/watchlist-history.mts';
import { fitOutstanding, outstandingForReview, outstandingOccurrence, outstandingReviewToken, reviewedOutstanding } from '../packages/workspace/watchlist-outstanding.mts';
import { outstandingChangeSummaries, outstandingLimitNote } from '../packages/workspace/watchlist-outstanding-summary.mts';
import {
  applyReviewedHostedWatchlistRestore, applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistStore,
  planHostedWatchlistRestore, planWatchlistUpdate, reviewWatchlistChanges, serializeWatchlistStore, watchlistStorageUse, type WatchlistCollection,
} from '../packages/workspace/watchlist-store.mts';
import { packedMemberSize, packWaitingChanges, WatchlistDomains } from '../packages/workspace/watchlist-packed.mts';
import { applyWatchlistReviewDecision, projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import { emptyAnalystReviewStateStore } from '../packages/monitoring/analyst-review-state.mts';
import { createScheduledWatchlist, projectHostedWatchlistEntry } from '../packages/monitoring/scheduled-monitor-model.mts';
import { brokenConditionText, conditionEvidence, confirmableWatchConditions, previewWatchConditions, reviewWatchConditions } from '../packages/workspace/watch-condition-review.mts';
import { setWatchDomainContexts } from '../packages/workspace/candidate-watch-handoff.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';

const START = Date.UTC(2026, 8, 1);
const at = (hour: number) => new Date(START + hour * 3_600_000).toISOString();
const A = 'name-000.example', B = 'name-001.example';
const row = (domain: string, hour: number | null, overrides: Record<string, unknown> = {}) => ({
  domain, scanDepth: 'deep', observedAt: hour === null ? null : at(hour), availability: 'registered', registrarName: 'Example Registrar', registrationSource: 'rdap',
  nameservers: ['ns1.example.net', 'ns2.example.net'], createdDate: '2026-01-01', expiryDate: '2027-01-01', privacyProtected: true,
  hasMx: false, hasSpf: false, hasDmarc: false, activityStatus: 'parked', pageTitle: 'Site A', hasPasswordField: false, riskScore: 10, riskModelVersion: 2,
  webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [], ...overrides,
});
const save = (lists: WatchlistCollection, rows: object[], hour: number) =>
  applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, 'Review', rows as never, 'deep', 'merge'), at(hour)).watchlists;
const reread = (lists: WatchlistCollection) => normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(lists))).watchlists;
const exported = (lists: WatchlistCollection) => JSON.parse(JSON.stringify(buildWatchlistExport(lists, at(500))));
const imported = (lists: WatchlistCollection, copy: WatchlistCollection) => reread(mergeWatchlistStores(lists, exported(copy)).watchlists);
const view = (lists: WatchlistCollection, domain = A, brand: string | null = null) => {
  const member = watchlistOutstanding(lists.Review!).members.find(item => item.domain === domain);
  return member ? outstandingForReview(member, brand) : null;
};
const review = (lists: WatchlistCollection, domain = A, brand: string | null = null, hour = 100) =>
  reviewWatchlistChanges(lists, 'Review', [{ domain, brandProfileId: brand, token: outstandingReviewToken(view(lists, domain, brand)!), reviewedAt: at(hour) }]);
const shown = (lists: WatchlistCollection, domain = A, brand: string | null = null) => {
  const found = view(lists, domain, brand);
  return found ? outstandingChangeSummaries(found).map(item => `${item.label}: ${item.values}`).sort() : [];
};
const brands = (lists: WatchlistCollection, ids: readonly string[], domain = A): WatchlistCollection => reread({ Review: { ...lists.Review!,
  domainMetadata: lists.Review!.domainMetadata.map(item => item.domain === domain ? { ...item, contexts: ids.map(brandProfileId => ({ ...item.contexts[0]!, brandProfileId })) } : item) } });
const inbox = (lists: WatchlistCollection, hour = 200, reviewState = emptyAnalystReviewStateStore()) => projectWatchlistReviews(lists, at(hour), { reviewState }).rows;
const waiting = (rows: ReturnType<typeof inbox>) => rows.filter(item => item.view && !['resolved', 'dismissed'].includes(item.lifecycle.state)).map(item => item.domain);
const restore = async (lists: WatchlistCollection, backup: WatchlistCollection) => {
  const archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive({ watchlists: backup }, { generatedAt: at(400) })));
  const { sections, generatedAt } = await previewWorkspaceArchive(archive, {});
  const [merged] = mergeReadyWorkspaceArchiveData({ watchlists: lists }, sections.filter(section => section.id === 'watchlists' && section.status === 'ready') as never, generatedAt);
  return reread(merged!.document as WatchlistCollection);
};

const mail = ['hasDmarc', 'hasMx', 'hasSpf'];
const mailCheck = (lists: WatchlistCollection, names: readonly string[], hour: number, on = Boolean(hour % 2)) => save(lists, names.map(domain => ({ domain, scanDepth: 'deep', availability: 'registered',
  observedAt: at(hour), hasMx: on, hasSpf: on, hasDmarc: on })), hour);
const views = (lists: WatchlistCollection) => watchlistOutstanding(lists.Review!).members.map(member => outstandingForReview(member, null)!);
const withinLimits = (lists: WatchlistCollection) => {
  const text = serializeWatchlistStore(lists), use = watchlistStorageUse(lists);
  assert.equal(use.bytes, Buffer.byteLength(text), 'the size that is shown is the size that is stored');
  assert.ok(use.bytes <= MAX_WATCHLIST_STORE_BYTES && use.waitingBytes <= MAX_WATCHLIST_OUTSTANDING_BYTES && countWorkspaceInputNodes(JSON.parse(text)) <= MAX_WORKSPACE_INPUT_GRAPH_NODES);
  return use;
};

test('a full list that changes at every check keeps every waiting change with its values, and still travels', async () => {
  const names = Array.from({ length: 2000 }, (_, index) => `a${index}.example`);
  let lists: WatchlistCollection = {};
  for (let hour = 0; hour < 13; hour++) { lists = mailCheck(lists, names, hour); if (hour > 9) lists = reread(lists); }
  withinLimits(lists);
  assert.equal(lists.Review!.history.length, 12);
  const waitingViews = views(lists);
  assert.deepEqual(waitingViews.map(item => item.domain), names);
  for (const item of waitingViews) {
    assert.deepEqual([item.count, [...item.fields].sort(), item.firstAt, item.lastAt, item.mayRepeat, item.shortened], [36, mail, at(1), at(12), 0, null]);
    assert.deepEqual(item.changes.map(change => [change.before, change.steps.at(-1)!.value, change.steps.length + (change.omitted ?? 0)]), mail.map(() => [false, false, 12]));
  }
  // Into an empty workspace, over itself, and in a backup.
  assert.deepEqual(imported({}, lists), lists);
  assert.deepEqual(imported(lists, lists), lists);
  assert.deepEqual(await restore({}, lists), lists);
  assert.equal(waiting(inbox(review(lists, names[0]))).length, 1999);
});

test('two long lists that went on separately can still be joined, and what their detail cannot tell apart is said to be uncertain', () => {
  const names = Array.from({ length: 800 }, (_, index) => `a${index}.example`);
  let lists: WatchlistCollection = {};
  for (let hour = 0; hour < 8; hour++) lists = mailCheck(lists, names, hour);
  for (const item of views(imported(mailCheck(lists, names, 8), mailCheck(lists, names, 9, false)))) assert.ok(item.count - item.mayRepeat <= 27 && item.count >= 27, `${item.count} and ${item.mayRepeat}`);
});

test('waiting changes are shortened by what they take in the stored form, without losing a domain', () => {
  let lists = save({}, [row(A, 0), row(B, 0)], 0);
  for (let hour = 1; hour <= 5; hour++) lists = save(lists, [A, B].map(domain => row(domain, hour, { pageTitle: `Title ${hour}` })), hour);
  const outstanding = lists.Review!.outstanding!;
  const size = (value: typeof outstanding) => Buffer.byteLength(JSON.stringify(packWaitingChanges(value, new WatchlistDomains([A, B]), { remaining: Infinity, cells: Infinity })));
  const fit = (bytes: number) => fitOutstanding([{ outstanding, contexts: () => [null], weight: member => Number(member.domain === A) }], bytes, { list: size, member: packedMemberSize })?.[0];
  const whole = size(outstanding);
  assert.equal(fit(whole), outstanding);
  const [first, second] = fit(whole - 1)!.members.map(member => outstandingForReview(member, null)!);
  assert.deepEqual([first!.shortened, second!.domain, second!.count], [null, B, 5]);
  let least = whole;
  for (let bytes = whole; bytes >= 0; bytes -= 7) {
    const fitted = fit(bytes);
    if (!fitted) break;
    least = bytes;
    assert.ok(size(fitted) <= bytes);
    assert.deepEqual(fitted.members.map(member => outstandingForReview(member, null)!.count), [5, 5]);
  }
  assert.ok(least < whole * 0.8, `${least} of ${whole} bytes`);
});

test('a review of another change with the same later value and time does not clear local work', async () => {
  const local = save(save({}, [row(A, 0)], 0), [row(A, 2, { pageTitle: 'Site B' })], 2);
  const other = review(save(save({}, [row(A, 0, { pageTitle: 'Site C' })], 0), [row(A, 2, { pageTitle: 'Site B' })], 2));
  for (const merged of [imported(local, other), await restore(local, other)]) {
    assert.deepEqual(shown(merged), ['Page title: Site A → Site B'], 'the reviewed copy covered Site C → Site B only');
  }
  // The other direction adds nothing that this copy has already seen, and lends nothing either.
  assert.equal(view(imported(other, local)), null);
  // Exactly the same change still carries its review over, once.
  assert.equal(view(imported(local, review(local))), null);
});

test('an unseen earlier change of another field survives a later local review', async () => {
  const start = save({}, [row(A, 0)], 0);
  const local = review(save(start, [row(A, 2, { pageTitle: 'Site B' })], 2));
  const other = save(save(start, [row(A, 1, { hasMx: true })], 1), [row(A, 4, { hasMx: true })], 4);
  for (const merged of [imported(local, other), await restore(local, other)]) {
    assert.deepEqual(shown(merged), ['MX: No → Yes']);
    assert.equal(view(merged)!.lastAt, at(1));
    assert.deepEqual(imported(merged, other), merged, 'the same file adds nothing the second time');
  }
});

test('replaying older or newer copies of the same list never revives reviewed changes and never repeats waiting ones', async () => {
  let lists = save({}, [row(A, 0)], 0);
  const copies = [lists];
  for (let hour = 1; hour <= 9; hour++) {
    lists = save(lists, [row(A, hour, { pageTitle: `Site ${hour}`, hasMx: hour % 2 === 1 })], hour);
    copies.push(lists);
    if (hour % 3 === 0) { lists = review(lists, A, null, 100 + hour); copies.push(lists); }
  }
  lists = save(lists, [row(A, 10, { pageTitle: 'Site 10', hasMx: true })], 10);
  const expected = shown(lists);
  assert.deepEqual(expected, ['Page title: Site 9 → Site 10']);
  for (const copy of copies) {
    assert.deepEqual(shown(imported(lists, copy)), expected);
    // The same copy after one later quiet check is newer than this list, so its evidence is accepted.
    const title = copy.Review!.results[0]!.pageTitle, hasMx = copy.Review!.results[0]!.hasMx;
    const newer = save(copy, [row(A, 20, { pageTitle: title, hasMx })], 20);
    const merged = imported(lists, newer);
    assert.deepEqual(shown(merged), expected, 'every change in the older copy was already here');
    assert.deepEqual(shown(await restore(lists, newer)), expected);
  }
});

test('copies that changed apart hold every change once in either order', () => {
  const start = save({}, [row(A, 0)], 0);
  const left = save(start, [row(A, 3, { pageTitle: 'Site L' })], 3), right = save(start, [row(A, 5, { pageTitle: 'Site R', hasSpf: true })], 5);
  const ids = (lists: WatchlistCollection) => view(lists)!.changes.flatMap(change => change.steps.map(step => [change.field, step.at, step.value])).sort();
  const one = imported(left, right), newer = save(left, [row(A, 6, { pageTitle: 'Site L' })], 6), two = imported(right, newer);
  assert.deepEqual(ids(one), ids(two));
  assert.equal(view(one)!.count, 3);
  assert.equal(outstandingOccurrence(view(one)!).at(-1), outstandingOccurrence(view(two)!).at(-1), 'the same changes are the same work');
  // Each step names its own earlier value, so the two titles are not joined into one invented sequence.
  assert.match(shown(one).join(), /Site A → Site L → … → Site R/u);
  assert.match(shown(two).join(), /Site A → Site L → … → Site R/u, 'the order of import does not change the order of events');
});

test('a decision applies only to the evidence it was made on', () => {
  const change = (before: string, after: string) => save(save({}, [row(A, 0, { pageTitle: before })], 0), [row(A, 2, { pageTitle: after })], 2);
  const first = change('Site A', 'Site B'), empty = emptyAnalystReviewStateStore();
  const item = inbox(first, 199)[0]!.item;
  const saved = applyWatchlistReviewDecision({ watchlists: first, reviewState: empty }, item,
    { disposition: 'resolved', rationale: 'Compared with the saved evidence', reviewedAt: at(200) });
  assert.deepEqual(waiting(inbox(saved.watchlists, 201, saved.reviewState)), [], 'an ordinary resolution stays resolved');
  const quiet = save(saved.watchlists, [row(A, 210, { pageTitle: 'Site B' })], 210);
  assert.deepEqual(waiting(inbox(quiet, 211, saved.reviewState)), []);
  assert.deepEqual(inbox(quiet, 211, saved.reviewState).map(entry => entry.lifecycle.state), ['resolved'], 'a quiet check keeps the decision');
  // The list is deleted, and another list with the same name, domain, order and time is imported.
  const replaced = imported({}, change('Site A', 'Site X'));
  assert.deepEqual(waiting(inbox(replaced, 201, saved.reviewState)), [A]);
  assert.deepEqual(waiting(inbox(imported({}, change('Site Z', 'Site B')), 201, saved.reviewState)), [A], 'another earlier value is another change');
  // The copy that the decision was made on is the same evidence.
  assert.deepEqual(waiting(inbox(imported({}, first), 201, saved.reviewState)), []);
});

test('a decision survives shortened detail, and a recurrence is new work', () => {
  const long = `Site B ${'long title '.repeat(15)}`;
  const lists = save(save({}, [row(A, 0)], 0), [row(A, 1, { pageTitle: long, hasMx: true })], 1), outstanding = lists.Review!.outstanding!;
  const [short] = fitOutstanding([{ outstanding, contexts: () => [null], weight: () => 0 }], JSON.stringify(outstanding).length - 120)!;
  const shortened = reread({ Review: { ...lists.Review!, outstanding: short! } });
  assert.ok(view(shortened)!.shortened, 'the detail was shortened');
  assert.deepEqual(outstandingOccurrence(view(shortened)!), outstandingOccurrence(view(lists)!));
  assert.equal(inbox(shortened)[0]!.item.materialFingerprint, inbox(lists)[0]!.item.materialFingerprint);
  const again = save(save(review(lists), [row(A, 3)], 3), [row(A, 4, { pageTitle: long, hasMx: true })], 4);
  assert.notDeepEqual(outstandingOccurrence(view(again)!), outstandingOccurrence(view(lists)!));
});

test('each member keeps its own observation time, or none', () => {
  let lists = save({}, [row(A, 0), row(B, 0)], 0);
  lists = save(lists, [row(A, 2, { pageTitle: 'Site B' }), row(B, 5)], 6);
  assert.deepEqual([view(lists)!.firstAt, view(lists)!.lastAt, view(lists)!.undated], [at(2), at(2), false]);
  assert.equal(inbox(lists)[0]!.item.observedAt, at(2));
  assert.equal(lists.Review!.history.at(-1)!.checkedAt, at(5), 'the list check keeps its own time');
  assert.equal(lists.Review!.history.at(-1)!.changes[0]!.observedAt, at(2));
  assert.equal(projectWatchlistDomainHistory(lists.Review!, A)!.events[0]!.observedAt, at(2));

  // A row without a time, saved after a dated one: neither the save nor the other member dates it.
  let undated = save({}, [row(A, null), row(B, 0)], 0);
  undated = reread(save(undated, [row(A, null, { pageTitle: 'Site B' }), row(B, 5)], 6));
  const found = view(undated)!;
  assert.deepEqual([found.firstAt, found.lastAt, found.undated], [null, null, true]);
  const { item } = inbox(undated)[0]!;
  assert.deepEqual([item.observedAt, item.age, item.completeness], ['', 'unknown', 'partial']);
  assert.equal(projectWatchlistDomainHistory(undated.Review!, A)!.events[0]!.observedAt, null);
  assert.equal(previewWatchConditions(undated.Review!, A, ['parked']).prompts.length, 0);
});

test('a list from an earlier format says that each member time is unknown', () => {
  const lists = save(save({}, [row(A, 0), row(B, 0)], 0), [row(A, 2, { pageTitle: 'Site B' }), row(B, 5)], 6);
  const { outstanding: _none, ...entry } = lists.Review!;
  const old = { ...entry, history: entry.history.map(event => ({ ...event, changes: event.changes.map(({ observedAt: _at, source: _source, ...change }) => change) })) };
  const read = normalizeWatchlistStore({ schema: 'whoisleuth.watchlists', version: 7, watchlists: { Review: old } }).watchlists;
  assert.deepEqual([view(read)!.lastAt, view(read)!.undated], [null, true], 'the list check at 05:00 did not observe this domain then');
  const upgraded = save(read, [row(A, 7, { pageTitle: 'Site B' })], 7);
  assert.deepEqual(outstandingOccurrence(view(upgraded)!), outstandingOccurrence(view(read)!), 'the first check after an upgrade does not repeat the work');
  assert.equal(view(imported(upgraded, save(read, [row(A, 9, { pageTitle: 'Site B' })], 9)))!.count, 1);
});

test('only a later equal value from the same publisher confirms a waiting change', () => {
  const status = (lists: WatchlistCollection) => inbox(lists)[0]!.item;
  const lists = save(save({}, [row(A, 0)], 0), [row(A, 2, { pageTitle: 'Site A2' })], 2);
  assert.match(status(lists).detail, /Found by the latest check/u);
  assert.match(status(save(lists, [row(A, 3, { pageTitle: 'Site A2' })], 3)).detail, /Still the same at the latest check/u);
  // A separate, newer list whose own baseline is a third value.
  const baseline = save({}, [row(A, 4, { pageTitle: 'Site A3' })], 4), merged = imported(lists, baseline);
  assert.deepEqual(shown(merged), ['Page title: Site A → Site A2']);
  for (const current of [merged, save(merged, [row(A, 5, { pageTitle: 'Site A3' })], 5)]) {
    assert.doesNotMatch(status(current).detail, /Still the same/u);
    assert.match(status(current).detail, /latest check shows a different value/iu);
    assert.equal(status(current).completeness, 'partial');
  }
  // An answer that is missing, or that another publisher gave, confirms nothing.
  const missing = save(lists, [row(A, 3, { scanDepth: 'fast', pageTitle: undefined, webCollectionQuality: undefined })], 3);
  assert.match(status(missing).detail, /1 later check could not confirm/u);
  const registrar = save(save({}, [row(A, 0)], 0), [row(A, 2, { registrarName: 'Second Registrar' })], 2);
  assert.match(status(save(registrar, [row(A, 3, { registrarName: 'Second Registrar', registrationSource: 'whois' })], 3)).detail, /could not confirm/u);
  assert.match(status(save(registrar, [row(A, 3, { registrarName: 'Second Registrar' })], 3)).detail, /Still the same/u);
  // Values that were not kept cannot be compared with anything.
  const long = `Site B ${'long title '.repeat(15)}`, detailed = save(save({}, [row(A, 0)], 0), [row(A, 2, { pageTitle: long })], 2), outstanding = detailed.Review!.outstanding!;
  const [short] = fitOutstanding([{ outstanding, contexts: () => [null], weight: () => 0 }], JSON.stringify(outstanding).length - 40)!;
  const shortened = save({ Review: { ...detailed.Review!, outstanding: short! } }, [row(A, 3, { pageTitle: long })], 3);
  assert.ok(view(shortened)!.shortened);
  assert.match(status(shortened).detail, /cannot be compared/u);
  assert.doesNotMatch(status(shortened).detail, /Still the same/u);
});

type Scored = readonly [hour: number, score: number, model: unknown, title?: string];
const scoredRow = ([hour, riskScore, riskModelVersion, pageTitle = 'Site A2']: Scored) => row(A, hour, { pageTitle, riskScore, riskModelVersion });
const scored = (lists: WatchlistCollection, ...checks: readonly Scored[]) => checks.reduce((saved, check) => save(saved, [scoredRow(check)], check[0]), lists);
/** One check changed the page title and the score, and the same version of the risk model gave both scores. */
const titleAndScore = (model = 1) => scored({}, [0, 10, model, 'Site A'], [2, 80, model]);
const scores = (lists: WatchlistCollection) => outstandingChangeSummaries(view(lists)!).filter(item => item.field === 'riskScore').map(item => [item.riskModelVersion, item.values, item.reversed]);
/** The same list after each way in which it can be saved and read again. */
const everyCopy = async (lists: WatchlistCollection): Promise<WatchlistCollection[]> => [lists, reread(lists), imported({}, lists), await restore({}, lists), await restore(lists, lists),
  reread(applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', projectHostedWatchlistEntry(lists.Review!))))];

test('only a score from the same risk model confirms, contradicts or reverses an earlier score', async () => {
  const same = /Still the same at the latest check/u, other = /different value/u;
  const cases: readonly { later: Scored; confirmed: boolean; scores: readonly unknown[] }[] = [
    { later: [3, 80, 1], confirmed: true, scores: [[1, '10 → 80', false]] },
    { later: [3, 80, 2], confirmed: false, scores: [[1, '10 → 80', false]] },
    { later: [3, 60, 2], confirmed: false, scores: [[1, '10 → 80', false]] },
    { later: [3, 10, 2], confirmed: false, scores: [[1, '10 → 80', false]] },
    { later: [3, 80, null], confirmed: false, scores: [[1, '10 → 80', false]] },
    { later: [3, 10, undefined], confirmed: false, scores: [[1, '10 → 80', false]] },
  ];
  for (const item of cases) for (const lists of await everyCopy(scored(titleAndScore(), item.later))) {
    const label = JSON.stringify(item.later), { detail, completeness } = inbox(lists, 400)[0]!.item;
    assert.deepEqual(scores(lists), item.scores, label);
    assert.deepEqual([same.test(detail), completeness], item.confirmed ? [true, 'complete'] : [false, 'partial'], label);
    assert.doesNotMatch(detail, other, label);
    assert.doesNotMatch(detail, /back to the earlier value/u, label);
    assert.match(detail, /Risk score \(model v1\): 10 → 80/u, label);
  }
  // The same model still shows that a score returned, and that a newer copy holds another one.
  const returned = scored(titleAndScore(), [3, 10, 1]);
  for (const lists of await everyCopy(returned)) assert.deepEqual(scores(lists), [[1, '10 → 80 → 10', true]]);
  assert.match(inbox(imported(titleAndScore(), scored({}, [4, 60, 1])))[0]!.item.detail, other);
  assert.doesNotMatch(inbox(imported(titleAndScore(), scored({}, [4, 60, 2])))[0]!.item.detail, other);
});

test('scores from two risk models stay apart through later checks, reviews and copies', async () => {
  const first = titleAndScore(), changed = scored(first, [3, 80, 2], [4, 10, 2]);
  const apart = [[1, '10 → 80', false], [2, '80 → 10', false]];
  for (const lists of await everyCopy(changed)) {
    assert.deepEqual(scores(lists), apart);
    assert.equal(view(lists)!.count, 3);
    // Every listed change has a name of its own, which is also how the page tells them apart.
    const listed = outstandingChangeSummaries(view(lists)!).map(item => [item.label, item.source].join());
    assert.equal(new Set(listed).size, 3);
    assert.doesNotMatch(inbox(lists, 400)[0]!.item.detail, /back to the earlier value|different value|Still the same/u);
    assert.deepEqual(imported(lists, changed), reread(lists), 'the same changes are not added twice');
    assert.deepEqual(previewWatchConditions(lists.Review!, A, ['no_mail']).others, [{ label: 'Page title', count: 1 }, { label: 'Risk score', count: 2 }]);
  }
  assert.deepEqual(scores(scored(changed, [5, 80, 2])), [[1, '10 → 80', false], [2, '80 → 10 → 80', true]]);
  // Copies that were checked apart, each with its own model, keep both.
  assert.deepEqual(scores(imported(scored(first, [3, 80, 2], [4, 10, 2]), scored(first, [5, 30, 1]))), [[1, '10 → 80 → 30', false], [2, '80 → 10', false]]);

  // A review covers exactly the scores that were shown, and the model is part of what was shown.
  const stale = [{ domain: A, brandProfileId: null, token: outstandingReviewToken(view(first)!), reviewedAt: at(100) }];
  assert.equal(view(reviewWatchlistChanges(scored(first, [3, 80, 2]), 'Review', stale)), null, 'a later score that changed nothing leaves the shown changes as they were');
  const reviewed = reread(reviewWatchlistChanges(changed, 'Review', stale));
  assert.deepEqual(shown(reviewed), ['Risk score (model v2): 80 → 10'], 'the later change was not shown and still waits');
  assert.equal(new Set([titleAndScore(1), titleAndScore(2)].map(lists => outstandingReviewToken(view(lists)!))).size, 2);
  assert.equal(new Set([titleAndScore(1), titleAndScore(2)].map(lists => view(lists)!.evidence)).size, 2);
  // Resolving asks for confirming evidence. Marking as reviewed does not.
  const resolve = (lists: WatchlistCollection, item = inbox(lists)[0]!.item) => applyWatchlistReviewDecision({ watchlists: lists, reviewState: emptyAnalystReviewStateStore() }, item,
    { disposition: 'resolved', rationale: 'Checked the recorded change.', reviewedAt: at(200) });
  const confirmed = scored(first, [3, 80, 1]), open = inbox(confirmed)[0]!.item;
  assert.equal(view(resolve(confirmed).watchlists), null);
  for (const later of [[4, 80, 2], [4, 60, 2], [4, 80, null]] as const) {
    const lists = scored(confirmed, later);
    assert.throws(() => resolve(lists), /cannot resolve/u);
    assert.throws(() => resolve(lists, open), /no review was recorded/u, 'an item that was opened before the later check does not resolve it either');
    assert.equal(view(review(lists)), null);
  }
});

test('scores that were saved without their risk model stay listed and are never confirmed or reversed', async () => {
  const withoutModel = (lists: WatchlistCollection): WatchlistCollection => {
    const copy = structuredClone(lists.Review!);
    for (const change of [...copy.history.flatMap(event => event.changes), ...copy.outstanding?.members.flatMap(member => member.changes) ?? []]) delete change.riskModelVersion;
    return reread({ Review: copy });
  };
  const old = withoutModel(scored(titleAndScore(), [3, 10, 1])), later = scored(old, [4, 10, 1]);
  // The names and the review token are those that the earlier format gave.
  assert.deepEqual([outstandingReviewToken(view(old)!), view(old)!.evidence], ['3.5a6d0dfb4ac5ffd343e6207f', '8a884982f04c']);
  const { outstanding: _none, ...entry } = old.Review!;
  const published = { ...entry, history: entry.history.map(event => ({ ...event, changes: event.changes.map(({ observedAt: _at, source: _source, ...change }) => change) })) };
  const document = { schema: 'whoisleuth.watchlists', version: 7, watchlists: { Review: published } }, upgraded = normalizeWatchlistStore(document).watchlists;
  for (const start of [old, later, upgraded, scored(upgraded, [4, 10, 1])]) for (const lists of await everyCopy(start)) {
    const { detail, completeness } = inbox(lists, 400)[0]!.item;
    assert.deepEqual(scores(lists), [[null, '10 → 80 → 10', false]]);
    assert.match(detail, /Risk score \(model not recorded\): 10 → 80 → 10/u);
    assert.doesNotMatch(detail, /back to the earlier value|different value|Still the same|Found by/u);
    assert.equal(completeness, 'partial');
  }
  // A later change under a known model starts its own sequence beside them.
  assert.deepEqual(scores(scored(later, [5, 80, 1], [6, 10, 1])), [[null, '10 → 80 → 10', false], [1, '10 → 80 → 10', true]]);
  // A version that is not valid is unknown, and the published format never recorded one.
  for (const riskModelVersion of [null, 0, -1, 1.5, 1_001, '1']) {
    const copy = structuredClone(titleAndScore().Review!), fields = [...copy.history.flatMap(event => event.changes), ...copy.outstanding!.members[0]!.changes].filter(change => change.field === 'riskScore');
    for (const change of fields) Object.assign(change, { riskModelVersion });
    assert.deepEqual(scores(reread({ Review: copy })), [[null, '10 → 80', false]], String(riskModelVersion));
    assert.ok(normalizeWatchlistEntry(copy).history.every(event => event.changes.every(change => !Object.hasOwn(change, 'riskModelVersion'))));
  }
  const claimed = structuredClone(document);
  for (const change of claimed.watchlists.Review.history.flatMap(event => event.changes)) if (change.field === 'riskScore') change.riskModelVersion = 1;
  assert.throws(() => normalizeWatchlistStore(claimed), /schema 8/u);
});

test('many versions of the risk model keep a bounded record that still counts every change', () => {
  let lists = scored({}, [0, 10, 1, 'Site A']), changes = 0;
  for (let model = 1; model <= 9; model++) {
    lists = scored(lists, [model * 3, 10, model], [model * 3 + 1, 80, model], [model * 3 + 2, 10, model]);
    changes += 2;
    const waitingView = view(lists)!, kept = scores(lists);
    assert.equal(waitingView.count, changes + 1, 'the title and every score change are still counted');
    assert.deepEqual(kept.map(([version]) => version), Array.from({ length: Math.min(4, model) }, (_, index) => Math.max(1, model - 3) + index), 'the latest versions keep their values');
    assert.deepEqual(waitingView.shortened?.fields ?? [], model > 4 ? ['riskScore'] : []);
    assert.deepEqual(reread(lists), lists, 'the saved record reads back as it was');
    assert.deepEqual(imported(lists, lists), lists);
  }
  // Two copies with different versions join within the same bound.
  const base = titleAndScore(), left = scored(base, [3, 10, 2], [4, 80, 2], [5, 10, 3], [6, 80, 3]), right = scored(base, [7, 10, 4], [8, 80, 4], [9, 10, 5], [10, 80, 5]);
  const merged = imported(left, right);
  assert.equal(scores(merged).length, 4);
  assert.equal(view(merged)!.count, 6);
  assert.deepEqual(imported(merged, right), merged);
  // A supplied record with more sequences than that is read within it too.
  const supplied = structuredClone(base.Review!), member = supplied.outstanding!.members[0]!, score = member.changes.find(change => change.field === 'riskScore')!;
  member.changes.push(...Array.from({ length: 9 }, (_, index) => ({ ...score, riskModelVersion: index + 2, steps: score.steps.map(step => ({ ...step, n: index + 3 })) })));
  const read = reread({ Review: supplied });
  assert.deepEqual([scores(read).length, view(read)!.count], [4, 11]);
  assert.deepEqual(reread(read), read);
});

test('a preview keeps the publisher of every registration change', () => {
  const registrar = (hour: number, registrarName: string, registrationSource: string) => row(A, hour, { registrarName, registrationSource });
  let lists = save({}, [registrar(0, 'Registrar A', 'rdap')], 0);
  lists = save(lists, [registrar(1, 'Registrar X', 'whois')], 1);
  lists = save(lists, [registrar(2, 'Registrar B', 'rdap')], 2);
  lists = save(lists, [registrar(3, 'Registrar A', 'whois')], 3);
  const [prompt] = previewWatchConditions(lists.Review!, A, ['registrar']).prompts;
  assert.deepEqual([prompt!.before, prompt!.value, prompt!.returned], ['Registrar A', 'Registrar B', false], 'WHOIS cannot return an RDAP value');
  lists = save(lists, [registrar(4, 'Registrar A', 'rdap')], 4);
  const both = previewWatchConditions(lists.Review!, A, ['registrar']).prompts, returned = both.find(item => item.value === 'Registrar B')!;
  assert.deepEqual(both.map(item => [item.publisher, item.before, item.value]), [['RDAP', 'Registrar A', 'Registrar B'], ['WHOIS', 'Registrar X', 'Registrar A'], ['RDAP', 'Registrar B', 'Registrar A']]);
  assert.deepEqual([returned.returned, returned.returnedAt], [true, at(4)]);
  // An older copy recorded neither the publisher nor the member's own time.
  const { outstanding: _none, ...entry } = lists.Review!;
  const old = { ...entry, history: entry.history.map(event => ({ ...event, changes: event.changes.map(({ observedAt: _at, source: _source, ...change }) => change) })) };
  const read = normalizeWatchlistStore({ schema: 'whoisleuth.watchlists', version: 7, watchlists: { Review: old } }).watchlists;
  const preview = previewWatchConditions(read.Review!, A, ['registrar']);
  assert.deepEqual(preview.prompts, []);
  assert.deepEqual(preview.others, [{ label: 'Registrar', count: 3 }]);
  assert.ok(preview.limits.some(text => /publisher/iu.test(text)));
});

test('each Brand keeps its own review boundary when a long sequence is clipped or shortened', () => {
  let lists = brands(save({}, [row(A, 0, { pageTitle: 'Title 0' })], 0), ['brand-one', 'brand-two']);
  const step = (count: number, overrides = {}) => { lists = save(lists, [row(A, count, { pageTitle: `Title ${count}`, ...overrides })], count); };
  for (let count = 1; count <= 3; count++) step(count, { hasMx: count % 2 === 1 });
  lists = review(lists, A, 'brand-one');
  for (let count = 4; count <= 6; count++) step(count, { hasMx: count % 2 === 1 });
  const check = (current: WatchlistCollection) => {
    const title = (brand: string) => { const change = view(current, A, brand)!.changes.find(item => item.field === 'pageTitle')!; return [change.before, change.steps.length + (change.omitted ?? 0), change.steps.at(-1)!.value]; };
    assert.deepEqual(title('brand-one'), ['Title 3', 3, 'Title 6']);
    assert.deepEqual(title('brand-two'), ['Title 0', 6, 'Title 6']);
    assert.deepEqual([view(current, A, 'brand-one')!.count, view(current, A, 'brand-two')!.count], [6, 12]);
    assert.deepEqual([view(current, A, 'brand-one')!.firstAt, view(current, A, 'brand-two')!.firstAt], [at(4), at(1)]);
  };
  check(lists); check(reread(lists)); check(imported({}, lists)); check(imported(lists, save(lists, [row(A, 7, { pageTitle: 'Title 6' })], 7)));
  const outstanding = lists.Review!.outstanding!, contexts = () => ['brand-one', 'brand-two'];
  for (const share of [0.8, 0.6, 0.45]) {
    const fitted = fitOutstanding([{ outstanding, contexts, weight: () => 0 }], Math.floor(JSON.stringify(outstanding).length * share));
    if (!fitted) continue;
    const short = reread({ Review: { ...lists.Review!, outstanding: fitted[0]! } }), one = view(short, A, 'brand-one')!, two = view(short, A, 'brand-two')!;
    assert.deepEqual([one.count, two.count, one.firstAt, two.firstAt, one.lastAt], [6, 12, at(4), at(1), at(6)], `share ${share}`);
    assert.deepEqual([[...one.fields].sort(), [...two.fields].sort()], [['hasMx', 'pageTitle'], ['hasMx', 'pageTitle']]);
    assert.ok(outstandingLimitNote(one), 'what is missing is stated');
    // Reviewing the shortened work clears it for one Brand only.
    const reviewed = review(short, A, 'brand-one');
    assert.deepEqual([view(reviewed, A, 'brand-one'), view(reviewed, A, 'brand-two')!.count], [null, 12]);
  }
});

test('a value at a review that could not be kept is reported as missing instead of another one', () => {
  const ids = ['brand-a', 'brand-b', 'brand-c', 'brand-d', 'brand-e', 'brand-f'];
  let lists = brands(save({}, [row(A, 0, { pageTitle: 'Title 0' })], 0), ids);
  for (let count = 1; count <= 6; count++) {
    lists = save(lists, [row(A, count, { pageTitle: `Title ${count}` })], count);
    if (count < 6) lists = review(lists, A, ids[count - 1]!);
  }
  ids.forEach((brand, index) => {
    const found = view(lists, A, brand)!, change = found.changes[0]!, reviewed = index < 5 ? index + 1 : 0;
    assert.equal(found.count, 6 - reviewed, brand);
    assert.ok(change.before === undefined || change.before === `Title ${reviewed}`, `${brand} never sees another Brand's value`);
    if (change.before === undefined) assert.match(outstandingLimitNote(found)!, /last review/u);
  });
});

test('restoring hosted evidence twice neither repeats nor revives what this workspace reviewed', () => {
  const local = save(save({}, [row(A, 0)], 0), [row(A, 1, { hasDmarc: true })], 1);
  const hostedCheck = (entry: unknown, hour: number, overrides = {}) => normalizeWatchlistEntry(appendWatchlistScan(entry, [row(A, hour, overrides)], { checkedAt: at(hour), mode: 'fast' }).entry);
  let hosted = hostedCheck(hostedCheck(null, 0), 2, { hasSpf: true });
  const take = (lists: WatchlistCollection) => reread(applyReviewedHostedWatchlistRestore(lists, planHostedWatchlistRestore(lists, 'Review', hosted)));
  let lists = review(take(local));
  assert.equal(view(lists), null);
  hosted = hostedCheck(hosted, 5, { hasSpf: true, pageTitle: 'Site B' });
  lists = take(lists);
  assert.deepEqual(shown(lists), ['Page title: Site A → Site B']);
  hosted = hostedCheck(hosted, 8, { hasSpf: true, pageTitle: 'Site B' });
  assert.deepEqual(shown(take(lists)), ['Page title: Site A → Site B']);
});

test('restoring or importing a copy without the receipt marker confirms nothing, and a dated later check still does', () => {
  const start = save(save({}, [row(A, 0), row(B, 0)], 0), [row(A, 1, { pageTitle: 'Site B' }), row(B, 1)], 1);
  const original = reread(save(start, [row(A, 4, { pageTitle: 'Site B', observedAtBasis: 'receipt' }), row(B, 4)], 4));
  const copy = structuredClone(original.Review!), known = (lists: WatchlistCollection) => lists.Review!.results.map(item => item.observedAtBasis);
  for (const item of copy.results) delete item.observedAtBasis;
  const restored = (entry: unknown) => reread(applyReviewedHostedWatchlistRestore(original, planHostedWatchlistRestore(original, 'Review', entry)));
  const newer = { Review: { ...copy, updatedAt: at(5) } };
  for (const lists of [original, restored(copy), restored(createScheduledWatchlist({ name: 'Review', entry: original.Review!, now: at(5) }).entry), imported(original, newer)]) {
    const { detail, completeness } = inbox(lists)[0]!.item;
    assert.match(detail, /could not confirm/u);
    assert.doesNotMatch(detail, /Still the same/u);
    assert.equal(completeness, 'partial');
    assert.throws(() => save(lists, [row(A, 3), row(B, 5)], 5), /newer check|check time/u, 'an older answer still stays out');
  }
  assert.deepEqual([known(original), known(restored(copy)), known(imported(original, newer))], [['receipt', undefined], ['receipt', undefined], ['receipt', undefined]]);
  // A hosted check that observed the domain later is an observation, not the receipt.
  const checked = appendWatchlistScan(copy, [row(A, 6, { pageTitle: 'Site B' }), row(B, 6)], { checkedAt: at(6), mode: 'deep' }).entry;
  assert.match(inbox(restored(checked))[0]!.item.detail, /Still the same at the latest check/u);
  assert.deepEqual(known(restored(checked)), [undefined, undefined]);
});

test('a condition is said to hold again only after a comparable check that was made later than its break', () => {
  for (const [source, other] of [['rdap', 'whois'], ['whois', 'rdap']] as const) {
    const answer = (hour: number, registrarName: string, extra: object = {}) => row(A, hour, { registrarName, registrationSource: source, ...extra });
    const start = reread(save({}, [answer(0, 'Registrar A')], 0));
    const confirmed = confirmableWatchConditions(conditionEvidence(start.Review!)(A)).find(item => item.id === 'registrar')!.condition!;
    const watched = setWatchDomainContexts(start, 'Review', [{ domain: A, expected: start.Review!.domainMetadata[0]!.contexts[0]!, input: { brandProfileId: null, priority: 'p3',
      reason: 'Same registrar', changedAt: at(0), reviewDueAt: null, conditions: [confirmed] } }]);
    const broken = reread(save(watched, [answer(3, 'Registrar B')], 3));
    const snapshot = (...rows: object[]) => rows.reduce<unknown>((entry, item) => appendWatchlistScan(entry, [item], { checkedAt: at(5), mode: 'deep' }).entry, null);
    const restored = (entry: unknown, lists = broken) => reread(applyReviewedHostedWatchlistRestore(lists, planHostedWatchlistRestore(lists, 'Review', entry)));
    const read = (lists: WatchlistCollection) => {
      const [condition] = reviewWatchConditions(lists.Review!.domainMetadata[0]!.contexts[0]!, conditionEvidence(lists.Review!)(A), view(lists), null);
      const [found] = inbox(lists);
      assert.deepEqual([condition!.waiting, condition!.changes.length, waiting(inbox(lists))], [true, 1, [A]], 'the break stays listed and still needs a review');
      assert.match(condition!.changes[0]!.text, /Registrar B/u);
      return { state: condition!.state, detail: found!.item.detail, text: `${condition!.fact} ${condition!.coverage} ${brokenConditionText([condition!])}` };
    };
    assert.equal(read(broken).state, 'broken', source);

    // The same value observed before the break, or at the same time, is not a return.
    for (const hour of [2, 3]) {
      const early = read(restored(snapshot(answer(hour, 'Registrar A'))));
      assert.equal(early.state, 'unchecked', `${source} at ${hour}`);
      assert.match(early.text, /not made later than this change/u);
      assert.doesNotMatch(`${early.text} ${early.detail}`, /later held again|Confirmed by|Still the same/u);
      assert.match(early.detail, /[Nn]o later check/u);
    }
    // A later check brings it back only when it says when it observed the same publisher's value.
    for (const lists of [restored(snapshot(answer(4, 'Registrar A'))), reread(save(broken, [answer(4, 'Registrar A')], 4))]) {
      const later = read(lists);
      assert.equal(later.state, 'holds', source);
      assert.match(later.text, /later held again/u);
    }
    for (const extra of [{ observedAtBasis: 'receipt' }, { registrationSource: other }]) {
      const unproven = read(reread(save(broken, [answer(4, 'Registrar A', extra)], 4)));
      assert.equal(unproven.state === 'holds', false, `${source} with ${JSON.stringify(extra)}`);
      assert.doesNotMatch(`${unproven.text} ${unproven.detail}`, /later held again/u);
    }
    // A recorded return stays one when the restored row is older than both changes.
    const returned = read(restored(snapshot(answer(2, 'Registrar A')), reread(save(broken, [answer(4, 'Registrar A')], 4))));
    assert.equal(returned.state, 'holds', source);
    assert.doesNotMatch(returned.text, /Confirmed by the latest check/u);

    // A review ends the work but not the uncertainty: an older row that matches is not a return, with or without the reviewed values.
    const reviewed = review(broken, A, null, 4);
    for (const [hour, extra, confirmed] of [[2, {}, false], [3, {}, false], [2, { hasMx: true }, false], [6, {}, true]] as const) {
      const lists = restored(snapshot(answer(hour, 'Registrar A', extra)), reviewed);
      const [condition] = reviewWatchConditions(lists.Review!.domainMetadata[0]!.contexts[0]!, conditionEvidence(lists.Review!)(A), view(lists),
        reviewedOutstanding(lists.Review!.outstanding!.members.find(item => item.domain === A), null));
      assert.deepEqual([condition!.state, condition!.waiting, condition!.matchOnly], ['holds', false, !confirmed], `${source} at ${hour}`);
      assert.equal(/Confirmed by the latest check/u.test(condition!.coverage), confirmed);
    }
  }
});

test('older changes from another copy still wait when this copy already holds as many reviewed values as it keeps', () => {
  const titled = (lists: WatchlistCollection, title: string, hour: number) => save(lists, [row(A, hour, { pageTitle: title })], hour);
  let base = brands(save({}, [row(A, 0)], 0), ['alpha', 'beta']);
  const other = save(titled(titled(base, 'Site X', 3), 'Site A', 4), [row(A, 40)], 40);
  for (const [title, hour] of [['Site B', 2], ['Site C', 5], ['Site D', 8], ['Site E', 11]] as const) base = titled(base, title, hour);
  const mine = review(base, A, 'alpha', 12), merged = imported(mine, other);
  assert.equal(view(mine, A, 'alpha'), null);
  assert.equal(view(merged, A, 'alpha')?.count, 2, 'both changes that this copy never saw are waiting');
  assert.equal(view(merged, A, 'beta')?.count, 6);
  assert.deepEqual(waiting(inbox(merged)), [A, A]);
  assert.deepEqual(imported(merged, other), merged);
  const done = review(merged, A, 'alpha', 50);
  assert.equal(view(done, A, 'alpha'), null);
  assert.equal(view(imported(done, other), A, 'alpha'), null);
});

test('a stored sequence that cannot be read keeps its field and the number of changes, with and without values', () => {
  let lists = save({}, [row(A, 0)], 0);
  for (let hour = 1; hour <= 7; hour++) lists = save(lists, [row(A, hour, { pageTitle: `Title ${hour}` })], hour);
  const store = { schema: 'whoisleuth.watchlists', version: 9, watchlists: JSON.parse(JSON.stringify(lists)) }, [stored] = store.watchlists.Review.outstanding.members;
  assert.equal(stored.changes[0].steps.length, 4);
  stored.changes[0].steps[0].mode = 'unknown';
  const read = normalizeWatchlistStore(store).watchlists;
  assert.deepEqual([view(read)?.count, view(read)?.fields, view(read)?.changes], [7, ['pageTitle'], []]);
  assert.match(outstandingLimitNote(view(read)!)!, /7 changes to Page title/u);
});

const titled = (lists: WatchlistCollection, hour: number, overrides = {}) => save(lists, [row(A, hour, { pageTitle: `Title ${hour}`, ...overrides })], hour);
const titles = (from: number, to: number, lists = save({}, [row(A, 0, { pageTitle: 'Title 0' })], 0)) => {
  for (let hour = from; hour <= to; hour++) lists = titled(lists, hour);
  return lists;
};
const waitingCount = (lists: WatchlistCollection, brand: string | null = null) => { const found = view(lists, A, brand); return [found?.count ?? 0, found?.mayRepeat ?? 0]; };

test('a complete set of reviewed changes stays reviewed beyond the names that are listed', async () => {
  for (const last of [47, 48, 49, 55, 130]) {
    const base = reread(titles(1, last)), local = reread(save(review(base, A, null, last + 1), [row(A, last + 2, { pageTitle: 'Local title' })], last + 2));
    const quiet = (hour: number, overrides = {}) => save(base, [row(A, hour, { pageTitle: `Title ${last}`, ...overrides })], hour), other = quiet(last + 30);
    for (const merged of [imported(local, other), await restore(local, other)]) {
      assert.deepEqual([shown(merged), waitingCount(merged)], [[`Page title: Title ${last} → Local title`], [1, 0]], `${last} changes`);
      assert.deepEqual(imported(merged, other), merged, 'the same copy adds nothing the second time');
    }
    // A change that only the other copy has is new, and it is not hidden or doubted because of the shared ones.
    const added = imported(local, quiet(last + 30, { hasMx: true }));
    assert.deepEqual([shown(added), waitingCount(added)], [['MX: No → Yes', `Page title: Title ${last} → Local title`], [2, 0]]);
    // That also holds when its new changes are more than it keeps values for, so that old and new ones are counted together.
    let busy = quiet(last + 30, { hasMx: true });
    for (let hour = last + 31; hour <= last + 36; hour++) busy = titled(busy, hour, { hasMx: true });
    assert.deepEqual(waitingCount(imported(local, busy)), [8, 0]);
    // In the other direction, the review in the accepted copy covers exactly what this copy also holds.
    const unreviewed = save(base, [row(A, last + 1, { pageTitle: `Title ${last}`, hasSpf: true })], last + 1);
    assert.deepEqual([shown(imported(unreviewed, local)), waitingCount(imported(unreviewed, local))], [[`Page title: Title ${last} → Local title`, 'SPF: No → Yes'], [2, 0]]);
    // With several Brands, only the one that reviewed them is done.
    const pair = brands(base, ['alpha', 'beta']), one = save(review(pair, A, 'alpha', last + 1), [row(A, last + 2, { pageTitle: 'Local title' })], last + 2), joined = imported(one, other);
    assert.deepEqual([waitingCount(joined, 'alpha'), waitingCount(joined, 'beta')], [[1, 0], [last + 1, 0]]);
  }
});

test('a reviewed set is still recognised after more reviews, and when only its number and sum are left', () => {
  const base = titles(1, 55), other = save(base, [row(A, 300, { pageTitle: 'Title 55' })], 300);
  let local = review(base, A, null, 56);
  for (let hour = 60; hour < 180; hour += 20) local = review(titles(hour, hour + 9, local), A, null, hour + 10);
  local = titled(local, 200);
  assert.deepEqual([waitingCount(local), waitingCount(imported(local, other))], [[1, 0], [1, 0]]);
  const [member] = local.Review!.outstanding!.members;
  assert.ok(member!.reviews[0]!.settled!.ids!.length <= 48 && member!.sets!.length <= 16, 'what is remembered stays bounded');
  assert.equal(member!.reviews[0]!.settled!.count, 115);
  assert.doesNotMatch(JSON.stringify(member!.reviews), /"(?:firstAt|lastAt|value)"/u, 'neither values nor times of reviewed changes are kept');
  // Reviewed work gives up its detail before anything that waits.
  const done = review(base, A, null, 56), outstanding = done.Review!.outstanding!;
  const [fitted] = fitOutstanding([{ outstanding, contexts: () => [null], weight: () => 0 }], 500)!, small = reread({ Review: { ...done.Review!, outstanding: fitted! } });
  assert.equal(small.Review!.outstanding!.members[0]!.shortened![0]!.ids, undefined);
  assert.deepEqual([waitingCount(small), waitingCount(imported(small, other)), waitingCount(imported(titled(small, 57), other))], [[0, 0], [0, 0], [1, 0]]);
});

test('an overlap that the kept detail cannot show is kept as work, but not presented as new changes', () => {
  const start = titles(1, 5), local = titled(review(titles(6, 70, start), A, null, 71), 72);
  const other = save(save(start, [row(A, 30, { pageTitle: 'Title 5', hasMx: true })], 30), [row(A, 90, { pageTitle: 'Title 5', hasMx: true, hasSpf: true })], 90);
  const merged = imported(local, other), found = view(merged)!;
  // Five shared changes left the list of names long ago. The MX change at 30 is new, but nothing here can show that. SPF was observed after the review.
  assert.deepEqual([found.count, found.mayRepeat], [8, 6]);
  assert.match(outstandingLimitNote(found)!, /Up to 6 of these 8 changes .*may already have been listed or reviewed here/u);
  assert.match(inbox(merged)[0]!.item.detail, /may already have been/u);
  assert.equal(view(merged)!.changes.find(change => change.field === 'hasSpf')!.steps[0]!.mayRepeat, undefined);
  assert.deepEqual(reread(merged), merged);
  assert.deepEqual(imported(merged, other), merged, 'the same copy is not counted again');
  // The other copy goes on. Only what it added since then is new.
  const later = imported(merged, save(other, [row(A, 95, { pageTitle: 'Title 5', hasMx: true, hasSpf: true, hasDmarc: true })], 95));
  assert.deepEqual(waitingCount(later), [9, 6]);
  const reviewedAll = review(later);
  assert.deepEqual([waitingCount(reviewedAll), waitingCount(imported(titled(reviewedAll, 200, { hasMx: true, hasSpf: true, hasDmarc: true }), save(other, [row(A, 210, { pageTitle: 'Title 5', hasMx: true, hasSpf: true })], 210)))], [[0, 0], [1, 0]]);
});

test('long histories in two copies that keep importing each other lose no work and claim nothing unproven', async () => {
  const fields = ['hasMx', 'hasSpf', 'hasDmarc', 'hasPasswordField', 'privacyProtected'] as const;
  type Copy = { lists: WatchlistCollection; values: Record<string, boolean>; known: Set<string>; reviewed: Set<string> };
  const checks = (maxLength: number) => fc.array(fc.integer({ min: 1, max: 31 }), { maxLength });
  const round = fc.record({ who: fc.constantFrom(0, 1), changes: checks(14), reviews: fc.boolean(), takes: fc.boolean() });
  let beyond = 0;
  await fc.assert(fc.property(checks(25), fc.array(round, { minLength: 4, maxLength: 10 }), (before, rounds) => {
    let hour = 0;
    const anywhere = new Set<string>(), values = Object.fromEntries(fields.map(field => [field, false]));
    const check = (copy: Copy, changes: readonly number[]) => { for (const bits of changes) {
      hour++;
      fields.forEach((field, index) => { if (bits & 1 << index) { copy.values[field] = !copy.values[field]; copy.known.add(`${field} ${hour}`); } });
      copy.lists = save(copy.lists, [row(A, hour, copy.values)], hour);
    } };
    const clone = (copy: Copy): Copy => ({ lists: copy.lists, values: { ...copy.values }, known: new Set(copy.known), reviewed: new Set() });
    const base: Copy = { lists: save({}, [row(A, 0, values)], 0), values, known: new Set(), reviewed: new Set() };
    check(base, before);
    const copies = [clone(base), clone(base)];
    for (const { who, changes, reviews, takes } of rounds) {
      const copy = copies[who]!, other = copies[1 - who]!;
      check(copy, changes);
      if (reviews) {
        if (view(copy.lists)) copy.lists = review(copy.lists, A, null, hour);
        for (const change of copy.known) { copy.reviewed.add(change); anywhere.add(change); }
      }
      if (takes) {
        const accepted = other.lists.Review!.updatedAt! > copy.lists.Review!.updatedAt!;
        copy.lists = imported(copy.lists, other.lists);
        if (accepted) { other.known.forEach(change => copy.known.add(change)); copy.values = { ...other.values }; }
        assert.deepEqual(imported(copy.lists, other.lists), copy.lists, 'the same copy adds nothing the second time');
      }
      if (copy.known.size > 48) beyond++;
      const [total, unsure] = waitingCount(copy.lists) as [number, number];
      assert.ok(total >= [...copy.known].filter(change => !anywhere.has(change)).length, 'work that no one reviewed is waiting');
      assert.ok(total - unsure <= [...copy.known].filter(change => !copy.reviewed.has(change)).length, 'nothing reviewed here is presented as new');
    }
  }), { numRuns: 15 });
  assert.ok(beyond > 0, 'the histories went past the listed names');
});

test('two copies that were changed apart keep every change that no one reviewed and revive none', async () => {
  const step = fc.oneof(
    { weight: 5, arbitrary: fc.record({ op: fc.constant('check' as const), title: fc.constantFrom('Site A', 'Site B', 'Site C'), hasMx: fc.boolean() }) },
    { weight: 2, arbitrary: fc.record({ op: fc.constant('review' as const), brand: fc.constantFrom('alpha', 'beta') }) },
    { weight: 1, arbitrary: fc.record({ op: fc.constant('reread' as const) }) });
  const steps = (maxLength: number) => fc.array(step, { maxLength });
  /** One copy beside a plain model of it: every change with its time, and who reviewed which of them. */
  type Copy = { lists: WatchlistCollection; title: string; hasMx: boolean; changes: string[]; reviewed: Record<string, Set<string>> };
  const run = (from: Copy, actions: readonly { op: string; title?: string; hasMx?: boolean; brand?: string }[], hour: number): Copy => {
    const copy: Copy = { ...from, changes: [...from.changes], reviewed: { alpha: new Set(from.reviewed.alpha), beta: new Set(from.reviewed.beta) } };
    for (const action of actions) {
      hour += 2;
      if (action.op === 'reread') copy.lists = reread(copy.lists);
      else if (action.op === 'review') {
        if (!copy.lists.Review!.domainMetadata.some(item => item.contexts.some(context => context.brandProfileId === action.brand))) continue;
        if (view(copy.lists, A, action.brand)) copy.lists = review(copy.lists, A, action.brand, hour);
        for (const change of copy.changes) copy.reviewed[action.brand!]!.add(change);
      } else {
        copy.lists = save(copy.lists, [row(A, hour, { pageTitle: action.title, hasMx: action.hasMx })], hour);
        if (action.title !== copy.title) copy.changes.push(`pageTitle ${at(hour)}`);
        if (action.hasMx !== copy.hasMx) copy.changes.push(`hasMx ${at(hour)}`);
        Object.assign(copy, { title: action.title, hasMx: action.hasMx });
      }
    }
    return copy;
  };
  // The other copy made its checks after those of this copy, or between them.
  await fc.assert(fc.property(fc.constantFrom(['alpha'], ['alpha', 'beta']), steps(8), steps(8), steps(8), fc.constantFrom(41, 21), (contexts, before, left, right, hour) => {
    const start: Copy = { lists: brands(save({}, [row(A, 0)], 0), contexts), title: 'Site A', hasMx: false, changes: [], reviewed: { alpha: new Set(), beta: new Set() } };
    const base = run(start, before, 0), mine = run(base, left, 20), other = run(run(base, right, hour), [{ op: 'check', title: 'Site C', hasMx: false }], 60);
    const merged = imported(mine.lists, other.lists);
    for (const brand of contexts) {
      const open = (copy: Copy) => copy.changes.filter(change => !copy.reviewed[brand]!.has(change));
      // Held by both copies: a review in either one covers it. Held by one copy: only its own review does.
      const expected = new Set([...open(mine).filter(change => !other.reviewed[brand]!.has(change)), ...open(other).filter(change => !mine.reviewed[brand]!.has(change))]);
      const found = view(merged, A, brand);
      const kept = (found?.changes ?? []).flatMap(change => change.steps.map(item => `${change.field} ${item.at}`));
      const changesOf = (field: string) => new Set([...mine.changes, ...other.changes].filter(change => change.startsWith(field))).size;
      if (contexts.length === 1 && changesOf('pageTitle') <= 4 && changesOf('hasMx') <= 4) {
        assert.equal(found?.count ?? 0, expected.size, 'exactly the changes that were not reviewed are waiting');
        assert.ok(kept.every(change => expected.has(change)));
        continue;
      }
      // One marker for each Brand cannot skip an older change that this Brand still has to review, or part of a run that is
      // only counted. A change that it reviewed only in the other copy can then be listed here once more. Nothing that it
      // reviewed in this copy returns.
      const allowed = new Set([...expected, ...other.changes.filter(change => !mine.reviewed[brand]!.has(change))]);
      assert.ok((found?.count ?? 0) >= expected.size && (found?.count ?? 0) <= allowed.size);
      assert.ok(kept.every(change => allowed.has(change)));
      const lost = [...expected].filter(change => !kept.includes(change));
      assert.ok(lost.length <= (found?.count ?? 0) - kept.length, 'a change without its value is still counted');
    }
    assert.deepEqual(imported(merged, other.lists), merged, 'the same file adds nothing the second time');
    assert.deepEqual(imported(merged, mine.lists), merged, 'and an older own copy adds nothing either');
  }), { numRuns: 150 });
});
