import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES } from '../packages/contracts/workspace-portability.mts';
import { assertWorkspaceInputGraph } from '../packages/workspace/hostile-input.mts';
import { watchlistOutstanding, type WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken } from '../packages/workspace/watchlist-outstanding.mts';
import { applyReviewedHostedWatchlistRestore, applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistCollection, planHostedWatchlistRestore, planWatchlistUpdate,
  normalizeWatchlistStore, packWatchlistStore, reviewWatchlistChanges, serializeWatchlistStore, watchlistStorageUse, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { previewWatchlistUpdate, saveReviewedWatchlistUpdate } from '../frontend/src/lib/watchlists.ts';
import { BrowserLocalDataProvider } from '../frontend/src/lib/browser-local-data.ts';
import { forecastWatchlistUpdate, reviewWatchlistStorage, storageForecastText, storageSize } from '../packages/workspace/watchlist-storage-review.mts';

const at = (hour: number) => new Date(Date.UTC(2026, 8, 1) + hour * 3_600_000).toISOString();
/** Text that differs everywhere cannot be stored more briefly. */
const text = (...parts: unknown[]) => [1, 2, 3].map(half => createHash('sha512').update(JSON.stringify([half, ...parts])).digest('base64')).join('');
const rows = (count: number, hour: number, noise: number, prefix = 'd'): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({ domain: `${prefix}${index}.example`, scanDepth: 'deep', observedAt: at(hour),
  availability: 'registered', registrationSource: 'rdap', registrarName: noise > 1 ? text(prefix, index, hour, 'registrar') : 'Example Registrar', pageTitle: noise ? text(prefix, index, hour, 'title') : 'Parked',
  activityStatus: 'parked', hasPasswordField: false, webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [] }));
const plan = (lists: WatchlistCollection, name: string, input: readonly WatchlistComparableRecord[]) => planWatchlistUpdate(lists, name, input, 'deep', 'merge');
const save = (lists: WatchlistCollection, name: string, input: readonly WatchlistComparableRecord[], hour: number) => applyReviewedWatchlistUpdate(lists, plan(lists, name, input), at(hour));
/** How many later values each domain keeps, and for how many domains that went down. */
const kept = (...copies: WatchlistCollection[]) => new Map(copies.flatMap(lists => Object.values(lists)).flatMap(entry => watchlistOutstanding(entry).members.map(member => [member.domain, member.changes.reduce((sum, change) => sum + change.steps.length, 0)] as const)));
const lost = (before: ReadonlyMap<string, number>, after: WatchlistCollection) => [...kept(after)].filter(([domain, values]) => values < (before.get(domain) ?? 0)).length;
/** A deletion and a review compare what is on screen with what is saved. */
const assertReloads = (lists: WatchlistCollection) => assert.ok(JSON.stringify(normalizeWatchlistCollection(lists)) === JSON.stringify(lists), 'a reload gives exactly the same records');
const ids = (lists: WatchlistCollection) => reviewWatchlistStorage(lists).notices.map(notice => notice.id);

test('the storage view reports the stored sizes of each list and stays quiet while there is room', () => {
  let lists = save({}, 'Small', rows(2, 0, 0), 0).watchlists;
  lists = save(lists, 'Larger', rows(40, 0, 1, 'e'), 0).watchlists;
  const review = reviewWatchlistStorage(lists);
  assert.equal(review.bytes, Buffer.byteLength(serializeWatchlistStore(lists)));
  assert.deepEqual([review.maximumBytes, review.maximumWaitingBytes], [MAX_WATCHLIST_STORE_BYTES, MAX_WATCHLIST_OUTSTANDING_BYTES]);
  assert.deepEqual(review.lists.map(list => list.name), ['Small', 'Larger']);
  assert.ok(review.lists[1]!.bytes > review.lists[0]!.bytes);
  for (const list of review.lists) assert.ok(list.historyBytes + list.waitingBytes < list.bytes);
  assert.deepEqual([review.notices, [...review.detail]], [[], ['Small', 'Larger'].map(name => [name, { summary: 0, reduced: 0, limited: 0 }])]);
  assert.deepEqual([reviewWatchlistStorage({}).notices, reviewWatchlistStorage({}).lists], [[], []]);
  assert.deepEqual([storageSize(0), storageSize(1), storageSize(200 * 1024), storageSize(MAX_WATCHLIST_STORE_BYTES)], ['0 KiB', '1 KiB', '200 KiB', '2 MiB']);
});

test('the warning comes before values are lost, and the forecast agrees with the save', () => {
  let lists = save({}, 'Busy', rows(500, 0, 1), 0).watchlists, shortened = 0, warnedFirst = false;
  for (let hour = 1; hour <= 12 && !shortened; hour++) {
    const reviewed = plan(lists, 'Busy', rows(500, hour, 1)), forecast = forecastWatchlistUpdate(lists, reviewed), before = ids(lists), stored = serializeWatchlistStore(lists);
    assert.equal(serializeWatchlistStore(lists), stored, 'a forecast changes nothing');
    const next = applyReviewedWatchlistUpdate(lists, reviewed);
    // Four later values of one field are kept while there is room.
    shortened = lost(new Map([...kept(next.watchlists).keys()].map(domain => [domain, Math.min(hour, 4)])), next.watchlists);
    assert.deepEqual([forecast.refusal, forecast.shortened, next.shortened], [null, next.shortened, next.shortened]);
    assert.equal(next.shortened.filter(item => item.values).length, shortened);
    assert.equal(storageForecastText(forecast) === null, !shortened);
    if (shortened) { warnedFirst = before.includes('shortening'); assert.match(storageForecastText(forecast)!, new RegExp(`${shortened} domains`, 'u')); }
    lists = next.watchlists;
  }
  assert.ok(shortened > 0 && warnedFirst, 'the size view warned before the first save that shortened detail');
  const review = reviewWatchlistStorage(lists);
  assert.deepEqual(review.notices.map(notice => notice.id), ['shortening', 'reduced']);
  assert.match(review.notices[0]!.text, /“Busy”/u);

  // Importing the same lists again, or into an empty workspace, loses nothing more. What an import or a restore shortens is counted.
  const copy = JSON.parse(JSON.stringify(buildWatchlistExport(lists, at(50))));
  for (const own of [lists, {}]) assert.deepEqual(mergeWatchlistStores(own, copy).shortened, []);
  const other = save(save({}, 'Other', rows(1200, 0, 1, 'o'), 0).watchlists, 'Other', rows(1200, 1, 1, 'o'), 1).watchlists, before = kept(lists, other);
  const merged = mergeWatchlistStores(lists, JSON.parse(JSON.stringify(buildWatchlistExport(other, at(50)))));
  assert.ok(merged.shortened.some(item => !item.values));
  assertReloads(merged.watchlists);
  assert.equal(lost(before, merged.watchlists), merged.shortened.length);
  const without = Object.values(merged.watchlists).flatMap(entry => watchlistOutstanding(entry).members.filter(member => member.shortened)).length, view = reviewWatchlistStorage(merged.watchlists);
  assert.ok(without > 0);
  assert.equal([...view.detail.values()].reduce((sum, count) => sum + count.summary, 0), without);
  assert.ok(view.notices.some(notice => notice.id === 'shortened'));
  const restore = planHostedWatchlistRestore(lists, 'Other', other.Other);
  assert.equal(restore.waiting.shortened.length, lost(before, applyReviewedHostedWatchlistRestore(lists, restore)));
  // A restore that was reviewed beside fewer lists is not confirmed for these.
  const alone = planHostedWatchlistRestore({}, 'Other', other.Other);
  assert.deepEqual(alone.waiting.shortened, []);
  assert.throws(() => applyReviewedHostedWatchlistRestore(lists, alone), /Preview the save again; nothing was saved/u);
});

test('values between the first and the latest are reported when space takes them, apart from the usual limit of a field', () => {
  const busy = (count: number, hour: number, dots: number): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({ domain: `a${index}.example`, scanDepth: 'deep', observedAt: at(hour), availability: 'registered',
    hasMx: hour % 2 === 1, hasSpf: hour % 2 === 1, hasDmarc: hour % 2 === 1, pageTitle: `Example ${hour} ${index} ${'.'.repeat(dots)}`,
    webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [] }));
  const waiting = (lists: WatchlistCollection) => watchlistOutstanding(lists.Busy!).members.map(member => outstandingForReview(member, null)!);
  let lists: WatchlistCollection = {}, reduced = 0;
  for (let hour = 0; hour < 4; hour++) {
    const reviewed = plan(lists, 'Busy', busy(1_000, hour, 156)), forecast = forecastWatchlistUpdate(lists, reviewed), next = applyReviewedWatchlistUpdate(lists, reviewed);
    assert.deepEqual([forecast.refusal, forecast.shortened], [null, next.shortened]);
    lists = next.watchlists;
    assertReloads(lists);
    const views = waiting(lists), view = reviewWatchlistStorage(lists), before = reduced;
    assert.ok(views.every(item => item.count === hour * 4 && !item.shortened), 'every change is counted, and none is only a summary');
    reduced = views.filter(item => item.changes.some(change => change.omitted)).length;
    assert.deepEqual([view.detail.get('Busy'), view.notices.some(notice => notice.id === 'reduced')], [{ summary: 0, reduced, limited: 0 }, reduced > 0]);
    if (hour < 2) assert.deepEqual([reduced, forecast.shortened, storageForecastText(forecast)], [0, [], null]);
    else {
      assert.ok(reduced > before && forecast.shortened.length >= reduced - before && forecast.shortened.every(item => item.list === 'Busy' && item.values));
      assert.match(storageForecastText(forecast)!, new RegExp(`${forecast.shortened.length.toLocaleString('en-AU')} domains keep the latest value`, 'u'));
    }
  }
  assert.equal(reduced, 1_000);
  const done = reviewWatchlistChanges(lists, 'Busy', waiting(lists).map(view => ({ domain: view.domain, brandProfileId: null, token: outstandingReviewToken(view), reviewedAt: at(5) })));
  assertReloads(done);
  assert.deepEqual([reviewWatchlistStorage(done).openWaitingBytes, reviewWatchlistStorage(done).waitingBytes > 0], [0, true]);
  assert.deepEqual([reviewWatchlistStorage(done).notices, reviewWatchlistStorage(done).detail.get('Busy')], [[], { summary: 0, reduced: 0, limited: 0 }], 'reviewed changes no longer wait');

  // A field lists four later values at most, also when there is plenty of room.
  let small: WatchlistCollection = {};
  for (let hour = 0; hour < 7; hour++) {
    const reviewed = plan(small, 'Small', busy(2, hour, 0));
    assert.deepEqual(forecastWatchlistUpdate(small, reviewed), { refusal: null, shortened: [] });
    small = applyReviewedWatchlistUpdate(small, reviewed).watchlists;
    assertReloads(small);
    const view = reviewWatchlistStorage(small);
    assert.deepEqual([view.notices, view.detail.get('Small')], [[], { summary: 0, reduced: 0, limited: hour > 4 ? 2 : 0 }]);
  }
});

test('a confirmed save does only what its preview said about values, whatever other lists did since', async t => {
  const busy = (prefix: string, count: number, hour: number): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({ domain: `${prefix}${index}.example`, scanDepth: 'deep', observedAt: at(hour), availability: 'registered',
    hasMx: hour % 2 === 1, hasSpf: hour % 2 === 1, hasDmarc: hour % 2 === 1, pageTitle: `Example ${hour} ${index} ${'.'.repeat(156)}`,
    webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [] }));
  let stored: WatchlistCollection = save({}, 'Review', busy('a', 600, 0), 0).watchlists, writes = 0;
  for (const [name, value] of Object.entries({ indexedDB: { open: () => assert.fail('No real database is opened.') }, localStorage: { getItem: () => null, setItem: () => assert.fail('No legacy write.') } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  t.mock.method(BrowserLocalDataProvider.prototype, 'initialize', async () => ({ state: 'ready', migratedCollections: [] }));
  t.mock.method(BrowserLocalDataProvider.prototype, 'read', async () => structuredClone(stored));
  t.mock.method(BrowserLocalDataProvider.prototype, 'update', async (_definition: unknown, update: (current: WatchlistCollection) => Promise<{ document: WatchlistCollection; result: unknown }>) => {
    const { document, result } = await update(structuredClone(stored));
    stored = document; writes += 1;
    return result;
  });
  const preview = () => previewWatchlistUpdate('Review', busy('a', 600, 1), 'deep', 'merge');

  const reviewed = await preview();
  assert.deepEqual(reviewed.forecast, { refusal: null, shortened: [] });
  // Another tab saves a second list, so that both no longer fit with every value.
  const alone = stored, both = [0, 1].reduce((lists, hour) => save(lists, 'Other', busy('b', 1_000, hour), hour).watchlists, stored);
  stored = both;
  await assert.rejects(saveReviewedWatchlistUpdate(reviewed), /Preview the save again; nothing was saved/u);
  assert.deepEqual([stored === both, writes], [true, 0]);

  const again = await preview();
  assert.ok(again.forecast.shortened.length > 0);
  assert.match(storageForecastText(again.forecast)!, /Affected lists?: “/u);
  // A write that leaves the effect as it was needs no second review.
  stored = save(stored, 'Unrelated', rows(3, 0, 0, 'u'), 0).watchlists;
  assert.deepEqual((await saveReviewedWatchlistUpdate(again)).shortened, again.forecast.shortened);
  assert.equal(writes, 1);

  stored = save(alone, 'Unrelated', rows(3, 0, 0, 'u'), 0).watchlists;
  assert.deepEqual((await saveReviewedWatchlistUpdate(reviewed)).shortened, []);
  assert.deepEqual([writes, Object.keys(stored)], [2, ['Review', 'Unrelated']]);
});

test('a nearly full store names what to remove, and the forecast says when a save would be refused', () => {
  let lists: WatchlistCollection = {}, list = 0;
  while (reviewWatchlistStorage(lists).bytes < MAX_WATCHLIST_STORE_BYTES * 0.91) { lists = save(lists, `List ${list}`, rows(list ? 300 : 500, 0, 2, `l${list}x`), 0).watchlists; list++; }
  const review = reviewWatchlistStorage(lists);
  assert.deepEqual(review.notices.map(notice => notice.id), ['full']);
  assert.match(review.notices[0]!.title, /saved space/u);
  assert.match(review.notices[0]!.text, /“List 0”/u);
  assert.ok(review.maximumWaitingBytes < MAX_WATCHLIST_OUTSTANDING_BYTES, 'waiting changes only have the room that is left');
  const large = plan(lists, 'One more', rows(900, 0, 2, 'm')), forecast = forecastWatchlistUpdate(lists, large);
  assert.match(forecast.refusal!, /storage is full/u);
  assert.match(storageForecastText(forecast)!, /would be refused.*Nothing was changed/u);
  assert.throws(() => applyReviewedWatchlistUpdate(lists, large), { message: forecast.refusal! });
  // A preview that is no longer current is reported by the save, not as a size problem.
  const stale = plan(lists, 'List 0', rows(2, 1, 0, 'l0x'));
  assert.deepEqual(forecastWatchlistUpdate({}, stale), { refusal: null, shortened: [] });
});

test('lists that are saved in little space say when their size when opened is the limit that is near', () => {
  const uniform = (count: number): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({ domain: `m${index}.example`, scanDepth: 'deep', observedAt: at(0), availability: 'registered',
    hasMx: true, hasSpf: true, hasDmarc: true, mutationTypes: [] }));
  // The list with incompressible text takes the most saved space, and one of the others the most when opened.
  let lists = save({}, 'Text', rows(150, 0, 2), 0).watchlists;
  const regular = save({}, 'Regular', uniform(2_000), 0).watchlists.Regular!;
  const copies = Math.floor(0.95 / reviewWatchlistStorage({ regular }).openShares.get('regular')!);
  for (let copy = 1; copy <= copies; copy++) lists = { ...lists, [`Regular ${copy}`]: regular };
  const review = reviewWatchlistStorage(lists);
  assert.ok(review.bytes < MAX_WATCHLIST_STORE_BYTES * 0.5);
  assert.deepEqual(review.notices.map(notice => notice.id), ['opening']);
  assert.match(review.notices[0]!.title, /Opened watchlists use 9\d% of their limit/u);
  assert.match(review.notices[0]!.text, /separate from the saved size.*“Regular 1” takes the most when opened/u);
  assert.equal([...review.lists].sort((left, right) => right.bytes - left.bytes)[0]!.name, 'Text');
  const more = forecastWatchlistUpdate({ ...lists, 'One more': regular, 'And one': regular }, plan(lists, 'Last', uniform(2_000)));
  assert.match(more.refusal!, /too large to open again/u);
});

test('forecast, save, import and reading agree on the most that lists may open to', () => {
  const heavy = (count: number): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({ domain: `a${1_000 + index}.example`, scanDepth: 'deep', observedAt: at(0), availability: 'registered',
    hasMx: false, hasSpf: false, hasDmarc: false, pageTitle: 'X'.repeat(240), registrarName: 'Y'.repeat(150), registrationSource: 'rdap',
    webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
    nameservers: Array.from({ length: 12 }, (_value, place) => `${'x'.repeat(45)}${place}.example`), mutationTypes: [] }));
  const text = (lists: WatchlistCollection) => watchlistStorageUse(lists).open.stringCodeUnits, one = (count: number) => save({}, 'L', heavy(count), 0).watchlists.L!;
  const full = one(2_000), five = Object.fromEntries([1, 2, 3, 4, 5].map(list => [`L${list}`, full]));
  const limit = 32 * 1024 * 1024, perRow = text({ L: one(2) }) - text({ L: one(1) }), last = Math.floor((limit - text({ ...five, L6: one(1) })) / perRow) + 1;
  assert.ok(last > 1 && last < 2_000);

  // The count is exact: a check of the reloaded records passes at that size, and not one below it.
  const opened = JSON.parse(JSON.stringify(five));
  assert.doesNotThrow(() => assertWorkspaceInputGraph(opened, 'Lists', { maximumBytes: text(five) }));
  assert.throws(() => assertWorkspaceInputGraph(opened, 'Lists', { maximumBytes: text(five) - 1 }), /aggregate text/u);

  const fits = plan(five, 'L6', heavy(last)), over = plan(five, 'L6', heavy(last + 1));
  const saved = applyReviewedWatchlistUpdate(five, fits).watchlists, stored = serializeWatchlistStore(saved);
  assert.ok(limit - text(saved) < perRow);
  const reopened = normalizeWatchlistStore(JSON.parse(stored)).watchlists;
  assert.equal(serializeWatchlistStore(reopened), stored);
  assert.equal(serializeWatchlistStore(mergeWatchlistStores({}, JSON.parse(stored)).watchlists), stored);

  // The forecast applies the update to a copy, so this is also the answer of the save.
  const refusal = forecastWatchlistUpdate(five, over).refusal!;
  assert.match(refusal, /too large to open/u);
  const single = packWatchlistStore({ L: one(last + 1) }).watchlists.L!, assembled = { ...packWatchlistStore(five) };
  assembled.watchlists = { ...assembled.watchlists, L6: single };
  assert.throws(() => normalizeWatchlistStore(assembled), /exceed the size/u);
  assert.throws(() => mergeWatchlistStores({}, assembled), { message: refusal });
  assert.throws(() => mergeWatchlistStores(five, { ...assembled, watchlists: { L6: single } }), { message: refusal });
});
