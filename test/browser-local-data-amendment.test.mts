import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserWorkspaceEncryption, unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import { BrowserLocalDataError, BrowserLocalDataProvider, plaintextJsonCodec, type AnyLocalDataCollectionDefinition, type BrowserLocalDataCodec } from '../frontend/src/lib/browser-local-data.ts';
import { ANALYST_REVIEW_STATE_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { measureBrowserLocalDataContent, prepareBrowserLocalDataContent } from '../frontend/src/lib/browser-local-data-preparation.ts';
import { openSealedLocalData } from '../frontend/src/lib/browser-local-data-sealed.ts';
import { decodeBrowserLocalDataSnapshots } from '../frontend/src/lib/browser-local-data-worker.ts';
import { applyWatchlistEdit, type WatchlistEdit } from '../frontend/src/lib/local-data-edits.ts';
import { waitingWatchlistRows } from '../frontend/src/lib/analysis/watchlist-review-rows.ts';
import { setAnalystReviewDecision, type AnalystReviewItem, type AnalystReviewStateStore } from '../packages/monitoring/analyst-review-state.mts';
import { applyWatchlistReviewDecision, projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import { MAX_WATCHLIST_OUTSTANDING_BYTES } from '../packages/contracts/workspace-portability.mts';
import type { WatchDomainContext } from '../packages/workspace/brand-candidate-workflow.mts';
import type { LocalDataStorageCommit } from '../packages/workspace/local-data-storage.mts';
import { isLockedData, lockPlainData } from '../packages/workspace/locked-plain-data.mts';
import { reviewWatchlistStorage, type WatchlistStorageReview } from '../packages/workspace/watchlist-storage-review.mts';
import { applyReviewedWatchlistUpdate, normalizeWatchlistCollection, packNormalizedWatchlists, planWatchlistUpdate, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { checked, createWorker, MemoryStorage } from './local-data-fixture.mts';

// A change to a few domains of the lists that a page was given only rewrites that part of one list. Whatever it saves, returns or
// refuses has to be what the ordinary path does, and anything else has to be left to that path.

const ID = '00000000-0000-4000-8000-000000000002', PASSPHRASE = 'synthetic workspace fixture phrase', NOW = '2026-06-02T00:00:00.000Z';
const encryption = await createBrowserWorkspaceEncryption(ID, PASSPHRASE);
const TITLES = checked(60, 3).Titles!;
const LISTS = normalizeWatchlistCollection({ 'Other “list”': checked(8, 2).Titles!, Titles: TITLES, 12: checked(5, 2).Titles! });
const rows = (lists: WatchlistCollection, name = 'Titles') => waitingWatchlistRows(lists, NOW).lists.get(name) ?? [];
const review = (lists: WatchlistCollection, from: number, to: number, name = 'Titles', reviewedAt = NOW): WatchlistEdit => ({ kind: 'review', name,
  requests: rows(lists, name).slice(from, to).map(({ item }) => ({ domain: item.watchlistReview!.domain, brandProfileId: item.watchlistReview!.brandProfileId, token: item.watchlistReview!.token, reviewedAt })) });
const context = (lists: WatchlistCollection, domain: string, brandProfileId: string | null, input: Partial<WatchDomainContext>, changedAt = NOW): WatchlistEdit => {
  const expected = lists.Titles!.domainMetadata.find(row => row.domain === domain)!.contexts.find(value => value.brandProfileId === brandProfileId) ?? null;
  return { kind: 'contexts', name: 'Titles', edits: [{ domain, expected, input: { priority: 'p2', reason: 'Seen in a report.', reviewDueAt: null, ...input, brandProfileId, changedAt } }] };
};
const has = (code: string) => (cause: unknown) => cause instanceof BrowserLocalDataError && cause.code === code;
const refusal = (work: () => unknown) => { try { work(); } catch (cause) { return (cause as Error).message; } return assert.fail('the change was accepted'); };

/** Storage that lets a test act between the read and the write. */
class SteppedStorage extends MemoryStorage {
  captured: (() => unknown) | null = null;
  committing: (() => unknown) | null = null;
  override async capture(ids: readonly string[]) { const value = await super.capture(ids), act = this.captured; this.captured = null; await act?.(); return value; }
  override async commit(change: LocalDataStorageCommit) { const act = this.committing; this.committing = null; await act?.(); return super.commit(change); }
}
async function workspace(codec: BrowserLocalDataCodec, { lists = LISTS, storage = new SteppedStorage(), collections = [WATCHLISTS_COLLECTION] }:
  { lists?: WatchlistCollection; storage?: SteppedStorage; collections?: readonly AnyLocalDataCollectionDefinition[] } = {}) {
  const calls = { opened: 0, measured: 0 };
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec,
    decodeSnapshots: (definitions, captured, used) => { calls.opened++; return decodeBrowserLocalDataSnapshots(definitions, captured, used, { createWorker }); },
    prepareInBackground: (definition, input, used, options) => prepareBrowserLocalDataContent(definition, input, used, { ...options, createWorker }),
    measureInBackground: (definition, captured, used, options) => { calls.measured++; return measureBrowserLocalDataContent(definition, captured, used, { ...options, createWorker }); } });
  await provider.initialize(collections);
  if (!storage.held.get('watchlists')?.records.length) await provider.update(WATCHLISTS_COLLECTION, () => ({ document: structuredClone(lists), result: null }));
  const shown = (await provider.readMeasured(WATCHLISTS_COLLECTION)) as { document: WatchlistCollection; measurement: WatchlistStorageReview };
  storage.commits = calls.opened = 0;
  /** With `from`, the edit may be made to a part of those lists. Without it, it takes the ordinary path. */
  const edit = (change: WatchlistEdit, from?: WatchlistCollection, options: { signal?: AbortSignal } = {}) => provider.edit(WATCHLISTS_COLLECTION, {
    change, apply: (current: WatchlistCollection) => applyWatchlistEdit(current, change), shown: from,
    resultFrom: (watchlists: WatchlistCollection, measurement?: unknown) => ({ watchlists, measurement: measurement as WatchlistStorageReview | undefined }) }, options);
  const read = () => provider.read<WatchlistCollection>(WATCHLISTS_COLLECTION);
  /** What the records say, without what encryption adds. */
  const saved = async () => {
    const capture = storage.held.get('watchlists')!, { revision, serializedBytes, recordCount } = capture.manifest;
    const texts = codec.sealed ? (await openSealedLocalData(WATCHLISTS_COLLECTION, structuredClone(capture), codec, codec.sealed)).records.map(bytes => new TextDecoder().decode(bytes)) : capture.records.map(({ payload }) => payload);
    return { revision, serializedBytes, recordCount, texts };
  };
  return { provider, storage, calls, shown, edit, read, saved };
}

for (const [label, codecOf] of [
  ['plain', async () => ({ codec: plaintextJsonCodec, lock: () => {} })], ['encrypted', () => unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE)],
] as const) {
  test(`a sequence of changes to a part of ${label} lists saves and returns what the ordinary path does`, async () => {
    const { codec } = await codecOf(), part = await workspace(codec), ordinary = await workspace(codec);
    let lists = part.shown.document;
    const steps: ((lists: WatchlistCollection) => WatchlistEdit)[] = [
      current => review(current, 0, 1),
      current => context(current, 'title-9.example', 'brand-one', { priority: 'p1', reason: 'Watched for “its” mail.' }),
      current => review(current, 3, 28),
      current => context(current, 'title-9.example', 'brand-two', { reviewDueAt: '2026-07-01T00:00:00.000Z' }),
      current => review(current, 0, 5, 'Other “list”'),
      current => context(current, 'title-9.example', 'brand-one', { reason: 'Seen again.' }, '2026-06-03T00:00:00.000Z'),
    ];
    for (const step of steps) {
      const change = step(lists), [saved, expected] = [await part.edit(change, lists), await ordinary.edit(change)];
      assert.notDeepEqual(saved.watchlists, lists);
      assert.deepEqual(saved.watchlists, expected.watchlists);
      assert.equal(JSON.stringify(saved.watchlists), JSON.stringify(expected.watchlists), 'in the same order');
      assert.deepEqual(await part.saved(), await ordinary.saved(), 'the same text is stored');
      assert.equal(saved.measurement, undefined, 'sizes that are not known yet are not made up');
      assert.deepEqual(await part.provider.measure(WATCHLISTS_COLLECTION, saved.watchlists), expected.measurement);
      // What the page keeps for unchanged domains is what it would read from these lists.
      const later = new Date(Date.parse(NOW) + part.storage.commits * 40 * 86_400_000).toISOString();
      assert.equal(JSON.stringify(projectWatchlistReviews(saved.watchlists, later)), JSON.stringify(projectWatchlistReviews(structuredClone(saved.watchlists), later)));
      lists = saved.watchlists;
    }
    assert.equal(part.calls.opened, 0, 'the lists were never opened again');
    assert.equal(ordinary.calls.opened, part.storage.commits);
    assert.equal(part.storage.commits, steps.length);
    assert.deepEqual(await part.read(), lists);
    // The same domains under another name, and with a latest check that found something else.
    const waits = rows(lists)[0]!.domain, renamed = { Renamed: lists.Titles! }, other = { Renamed: { ...lists.Titles!, results: lists.Titles!.results.map(row => row.domain === waits ? { ...row, pageTitle: 'Another title' } : row) } };
    const projected = [renamed, other].map(value => { assert.equal(lockPlainData(value), true); return JSON.stringify(projectWatchlistReviews(value, NOW)); });
    assert.deepEqual(projected, [renamed, other].map(value => JSON.stringify(projectWatchlistReviews(structuredClone(value), NOW))));
    assert.notEqual(projected[0], projected[1]);
  });

  test(`a change that leaves ${label} lists as they are writes nothing and seals nothing`, async () => {
    const { codec } = await codecOf(), { shown, edit, storage, calls } = await workspace(codec), held = structuredClone(storage.held);
    let lists = shown.document;
    for (const same of [{ kind: 'contexts', name: 'Titles', edits: [] }, { kind: 'contexts', name: '12', edits: [] }] as WatchlistEdit[]) {
      const kept = await edit(same, lists);
      assert.deepEqual(kept.watchlists, shown.document);
      assert.deepEqual(kept.measurement, shown.measurement, 'the sizes are still known');
      lists = kept.watchlists;
    }
    assert.deepEqual([storage.held, storage.commits, calls.opened], [held, 0, 0]);
  });

  test(`nothing that a caller does to ${label} lists or their sizes reaches a later save or its result`, async () => {
    const { codec } = await codecOf(), part = await workspace(codec), ordinary = await workspace(codec);
    const spoil = (lists: WatchlistCollection, sizes?: WatchlistStorageReview) => {
      const entry = lists.Titles! as unknown as { results: Record<string, unknown>[]; history: unknown[]; outstanding: { members: { reviews: unknown[]; changes: { steps: object[] }[] }[] } };
      for (const change of [() => { entry.results[1]!.registrarName = 'Never saved'; }, () => { entry.results.pop(); }, () => { entry.history.length = 0; }, () => { entry.outstanding.members[40]!.reviews.push({}); },
        () => { (entry.outstanding.members[40]!.changes[0]!.steps[0] as { value: unknown }).value = 'Never saved'; }, () => { (lists as Record<string, unknown>).Added = entry; }, () => { delete (lists as Record<string, unknown>)['12']; }]) assert.throws(change, TypeError);
      if (sizes) Object.assign(sizes, { bytes: 1, waitingBytes: 1, open: {}, lists: [] });
    };
    let lists = part.shown.document;
    spoil(lists, part.shown.measurement);
    for (const change of [review(lists, 0, 1), review(lists, 5, 30), { kind: 'contexts', name: 'Titles', edits: [] } as WatchlistEdit, review(lists, 30, 31)]) {
      const [saved, expected] = [await part.edit(change, lists), await ordinary.edit(change)];
      assert.deepEqual(saved.watchlists, expected.watchlists);
      assert.deepEqual(await part.saved(), await ordinary.saved());
      lists = saved.watchlists;
      spoil(lists, saved.measurement);
    }
    assert.equal(part.calls.opened, 0);
    // A copy can be changed, so it says nothing about what is stored. The same goes for lists that were read without their sizes.
    const copy = structuredClone(lists);
    copy.Titles!.results[1]!.registrarName = 'Never saved';
    const many = (await part.provider.readMany([WATCHLISTS_COLLECTION])).get('watchlists') as WatchlistCollection;
    const opened = part.calls.opened, change = review(lists, 31, 32);
    const [saved, expected] = [await part.edit(change, copy), await ordinary.edit(change)];
    assert.deepEqual(saved.watchlists, expected.watchlists);
    await part.edit(review(saved.watchlists, 0, 1), many);
    assert.equal(part.calls.opened, opened + 2, 'both took the ordinary path');
    spoil(saved.watchlists, saved.measurement);
  });

  test(`${label} lists that another tab changed are read again, and both changes are kept`, async () => {
    const { codec } = await codecOf(), first = await workspace(codec), other = await workspace(codec, { storage: first.storage });
    // Saved before this page reads the records.
    await other.edit(review(LISTS, 0, 1), other.shown.document);
    const late = await first.edit(review(LISTS, 1, 2), first.shown.document);
    assert.deepEqual([rows(late.watchlists).length, first.calls.opened, first.storage.commits], [58, 1, 2]);
    // Saved between the read and the write of this page.
    first.storage.captured = () => other.edit(review(LISTS, 2, 3));
    const raced = await first.edit(review(LISTS, 3, 4), late.watchlists);
    assert.deepEqual([rows(raced.watchlists).length, first.storage.commits], [56, 4]);
    assert.deepEqual(await other.read(), raced.watchlists);
    // Another list changed, and the one to edit is still stored as this page has it.
    await other.edit(review(raced.watchlists, 0, 2, '12'));
    const beside = await first.edit(review(raced.watchlists, 0, 1), raced.watchlists);
    assert.deepEqual([rows(beside.watchlists).length, rows(beside.watchlists, '12').length, first.storage.commits], [55, 3, 6]);
    assert.deepEqual(await other.read(), beside.watchlists);
    // The same changes cannot be reviewed twice, and the ordinary path gives the reason.
    const again = review(LISTS, 0, 3), message = refusal(() => applyWatchlistEdit(structuredClone(beside.watchlists), again));
    for (const shown of [beside.watchlists, first.shown.document, undefined]) await assert.rejects(first.edit(again, shown), (cause: Error) => cause.message === message);
    assert.equal(first.storage.commits, 6);
  });

  test(`a change to a part of ${label} lists is refused when any other stored byte is damaged`, async () => {
    const { codec } = await codecOf();
    for (const place of [0, 1, 2]) {
      const { edit, storage, shown } = await workspace(codec);
      storage.edit(capture => ({ ...capture, records: capture.records.map((record, index) => index === place
        ? { ...record, payload: record.payload.replace(/[a-y](?=[^a-y]*.{30}$)/u, character => String.fromCharCode(character.charCodeAt(0) + 1)) } : record) }));
      const held = structuredClone(storage.held);
      await assert.rejects(edit(review(LISTS, 0, 1), shown.document), has('LOCAL_DATA_INTEGRITY'));
      assert.equal(storage.commits, 0);
      assert.deepEqual(storage.held, held);
    }
  });

  test(`a cancelled or failed save of a part of ${label} lists leaves them as they were`, async () => {
    const { codec } = await codecOf(), { edit, storage, shown, calls } = await workspace(codec), held = structuredClone(storage.held), change = review(LISTS, 0, 1);
    const stop = new AbortController();
    storage.captured = () => stop.abort();
    await assert.rejects(edit(change, shown.document, { signal: stop.signal }));
    storage.committing = () => { throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'No space is left.'); };
    await assert.rejects(edit(change, shown.document), has('LOCAL_DATA_QUOTA'));
    assert.deepEqual([storage.held, storage.commits, calls.opened], [held, 0, 0]);
    assert.equal(rows((await edit(change, shown.document)).watchlists).length, 59);
    assert.deepEqual([storage.commits, calls.opened], [1, 0]);
  });

  test(`an Inbox decision about ${label} lists is saved with its review, or not at all`, async () => {
    const { codec } = await codecOf(), collections = [WATCHLISTS_COLLECTION, ANALYST_REVIEW_STATE_COLLECTION], part = await workspace(codec, { collections }), ordinary = await workspace(codec, { collections });
    const decide = ({ provider }: typeof part, item: AnalystReviewItem, shown?: WatchlistCollection, rationale = 'Expected change.') => {
      const { name, ...request } = item.watchlistReview!, input = { disposition: 'resolved' as const, rationale, reviewedAt: NOW, expiresAt: '2026-08-01T00:00:00.000Z' };
      const change: WatchlistEdit = { kind: 'review', name, requests: [{ ...request, token: request.token, reviewedAt: NOW, requireConfirmation: true }] };
      return provider.updateMany(collections, (current, amended) => {
        const lists = current.get('watchlists') as WatchlistCollection, state = current.get('analyst_review_state') as AnalystReviewStateStore;
        const next = amended?.has('watchlists') ? { watchlists: lists, reviewState: setAnalystReviewDecision(state, item, input) } : applyWatchlistReviewDecision({ watchlists: lists, reviewState: state }, item, input);
        return { documents: new Map<string, unknown>([['watchlists', next.watchlists], ['analyst_review_state', next.reviewState]]),
          resultFrom: saved => ({ lists: saved.get('watchlists')!.document as WatchlistCollection, state: saved.get('analyst_review_state')!.document as AnalystReviewStateStore }) };
      }, shown ? { edits: new Map([['watchlists', { shown, change }]]) } : {});
    };
    const [first, second] = rows(LISTS).map(({ item }) => item);
    const [saved, expected] = [await decide(part, first!, part.shown.document), await decide(ordinary, first!)];
    assert.deepEqual(saved, expected);
    assert.deepEqual(await part.saved(), await ordinary.saved());
    assert.deepEqual([part.storage.commits, part.calls.opened, saved.state.records.length], [1, 1, 1], 'only the decisions were opened');
    const next = await decide(part, second!, saved.lists);
    assert.deepEqual(next, await decide(ordinary, second!));
    const stores = [part, ordinary], held = stores.map(({ storage }) => structuredClone(storage.held));
    // The same decision again is out of date in both, and both refuse it for the same reason.
    const refused = (decision: Promise<unknown>) => decision.then(() => assert.fail('the decision was accepted'), (cause: Error) => cause.message);
    const [reason, expectedReason] = [await refused(decide(part, second!, next.lists)), await refused(decide(ordinary, second!))];
    assert.equal(reason, expectedReason);
    assert.match(reason, /no review was recorded/u);
    for (const store of stores) await assert.rejects(decide(store, rows(next.lists)[0]!.item, store === part ? next.lists : undefined, ''));
    assert.deepEqual(stores.map(({ storage }) => [storage.held, storage.commits]), held.map(value => [value, 2]));
  });
}

test('a caller gives what it was shown and what to change, never records or sizes', async () => {
  const { provider, storage, shown, saved } = await workspace(plaintextJsonCodec, { collections: [WATCHLISTS_COLLECTION, ANALYST_REVIEW_STATE_COLLECTION] }), ordinary = await workspace(plaintextJsonCodec);
  const change = review(LISTS, 0, 1), made = { document: shown.document, id: 'Titles', value: { waiting: {} }, growth: 0, sizes: {} }, amend = () => made;
  // Whatever else an edit carries is never asked.
  await provider.edit(WATCHLISTS_COLLECTION, { change, shown: shown.document, apply: (lists: WatchlistCollection) => applyWatchlistEdit(lists, change), resultFrom: () => null,
    ...{ amend, amendment: { document: shown.document, amend } } });
  await ordinary.edit(change);
  assert.deepEqual(await saved(), await ordinary.saved());
  // Neither is another definition of the collection.
  await assert.rejects(provider.edit({ ...WATCHLISTS_COLLECTION, amend } as unknown as typeof WATCHLISTS_COLLECTION, { change, shown: shown.document, apply: lists => lists, resultFrom: () => null }), has('INVALID_LOCAL_DATA_DEFINITION'));

  const now = (await provider.readMeasured(WATCHLISTS_COLLECTION)).document as WatchlistCollection, next = review(now, 0, 1), held = structuredClone(storage.held), commits = storage.commits;
  const batch = (documents: (lists: WatchlistCollection) => WatchlistCollection, edits = new Map([['watchlists', { shown: now, change: next }]])) => provider.updateMany([WATCHLISTS_COLLECTION, ANALYST_REVIEW_STATE_COLLECTION],
    (current, amended) => { assert.deepEqual([...amended ?? []], ['watchlists']); return { documents: new Map(current).set('watchlists', documents(current.get('watchlists') as WatchlistCollection)), result: null }; }, { edits });
  // The lists already hold the edit, so another version of them is refused and not left out without a word.
  for (const other of [(lists: WatchlistCollection) => ({ ...lists }), (lists: WatchlistCollection) => structuredClone(lists), () => now, () => ({})]) await assert.rejects(batch(other), has('INVALID_LOCAL_DATA_UPDATE'));
  await assert.rejects(batch(lists => lists, new Map([['cases', { shown: now, change: next }]])), has('INVALID_LOCAL_DATA_UPDATE'));
  assert.deepEqual([storage.held, storage.commits], [held, commits]);
  await batch(lists => lists);
  await ordinary.edit(next);
  assert.deepEqual(await saved(), await ordinary.saved());
});

test('a changed save encrypts every list again, including the ones that nobody touched', async () => {
  const { codec } = await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE), { edit, storage, shown, calls, saved } = await workspace(codec);
  const seen = new Set<string>(), collect = () => { const { records } = storage.held.get('watchlists')!; for (const { payload } of records) { assert.equal(seen.has(payload), false); seen.add(payload); } return records.length; };
  const texts = (await saved()).texts;
  assert.equal(collect(), 3);
  let lists = shown.document;
  for (const change of [review(lists, 0, 1), review(lists, 1, 2), review(lists, 2, 27)]) { lists = (await edit(change, lists)).watchlists; assert.equal(collect(), 3); }
  assert.deepEqual([seen.size, calls.opened], [12, 0]);
  // No part of an earlier ciphertext returns either, so two copies do not show which lists stayed the same.
  const parts = [...seen].map(payload => new Set(Array.from({ length: Math.floor(payload.length / 32) }, (_, index) => payload.slice(index * 32, index * 32 + 32))));
  for (const [index, part] of parts.entries()) for (const other of parts.slice(index + 1)) assert.equal([...part].some(value => other.has(value)), false);
  assert.equal((await saved()).texts.filter((text, index) => text === texts[index]).length, 2, 'although the other lists hold what they held');
});

test('encrypted lists that were changed open again after a reload, for this workspace only', async () => {
  const unlock = async () => (await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE)).codec, first = await workspace(await unlock()), { storage } = first;
  const reload = async () => workspace(await unlock(), { storage }), once = (await first.edit(review(LISTS, 0, 1), first.shown.document)).watchlists;
  const second = await reload();
  assert.deepEqual(second.shown.document, once);
  // The page that was reloaded saves, and the earlier page still shows what it had. A review that is out of date there changes nothing.
  const twice = (await second.edit(review(once, 0, 1), once)).watchlists, held = structuredClone(storage.held);
  await assert.rejects(first.edit(review(once, 0, 1), once), (cause: Error) => cause.message === refusal(() => applyWatchlistEdit(structuredClone(twice), review(once, 0, 1))));
  assert.deepEqual(storage.held, held);
  // Its next valid review keeps both earlier ones.
  const all = (await first.edit(review(twice, 0, 1), once)).watchlists;
  assert.equal(rows(all).length, 57);
  assert.deepEqual((await reload()).shown.document, all);
  // What is stored is ordinary unpadded base64url, which any other reader accepts.
  for (const { payload } of storage.held.get('watchlists')!.records) for (const part of payload.split('.')) assert.equal(Buffer.from(part, 'base64url').toString('base64url'), part);
  const kept = structuredClone(storage.held), other = '00000000-0000-4000-8000-000000000003', foreign = await unlockBrowserWorkspaceEncryption(other, await createBrowserWorkspaceEncryption(other, PASSPHRASE), PASSPHRASE);
  await assert.rejects(workspace(foreign.codec, { storage }), has('LOCAL_DATA_INTEGRITY'));
  assert.deepEqual(storage.held, kept);
});

test('a lock at any time ends a save of a part of encrypted lists, and an old document opens nothing afterwards', async () => {
  for (const moment of ['before', 'read', 'write'] as const) {
    const { codec, lock } = await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE), { edit, storage, shown } = await workspace(codec), held = structuredClone(storage.held);
    if (moment === 'before') lock();
    if (moment === 'read') storage.captured = lock;
    const saving = edit(review(LISTS, 0, 1), shown.document);
    if (moment === 'write') { storage.committing = lock; await saving; assert.equal(storage.commits, 1, 'a save that has started is reported as it ended'); }
    else { await assert.rejects(saving, BrowserLocalDataError); assert.deepEqual([storage.held, storage.commits], [held, 0]); }
    const after = structuredClone(storage.held), commits = storage.commits;
    await assert.rejects(edit(review(LISTS, 1, 2), shown.document), BrowserLocalDataError);
    assert.deepEqual([storage.held, storage.commits], [after, commits]);
  }
});

test('lists at their limit are fitted by the ordinary path, which changes more than the reviewed list', async () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 5, 1, hour)).toISOString(), names = ['One', 'Two', 'Three'];
  const text = (seed: string, length: number) => seed.padEnd(length, 'title ');
  const build = (counts: readonly number[], last: number) => names.reduce<WatchlistCollection>((lists, name, place) => [0, 1, 2].reduce((current, hour) => applyReviewedWatchlistUpdate(current,
    planWatchlistUpdate(current, name, Array.from({ length: counts[place]! }, (_, index) => ({ domain: `${name.toLowerCase()}-${index}.example`, scanDepth: 'deep' as const, observedAt: at(hour), availability: 'registered' as const,
      activityStatus: 'parked' as const, pageTitle: text(`${name} ${index} ${hour} `, place === 0 && index < 3 && hour === 2 ? Math.max(30, Math.min(250, last - index * 220)) : 250),
      webCollectionQuality: { version: 1 as const, page: 'complete' as const, favicon: 'complete' as const, combined: 'complete' as const }, mutationTypes: [] })), 'deep', 'merge'), at(hour)).watchlists, lists), {});
  const sizeOf = (lists: WatchlistCollection) => packNormalizedWatchlists(normalizeWatchlistCollection(lists)).storageUse().waitingBytes;
  const each = (sizeOf(build([40, 40, 40], 30)) - sizeOf(build([20, 20, 20], 30))) / 60, total = Math.floor(MAX_WATCHLIST_OUTSTANDING_BYTES / each) - 1;
  const counts = [total - 2 * Math.floor(total / 3), Math.floor(total / 3), Math.floor(total / 3)];
  // One domain of the second list is reviewed already. What is kept of it makes room first, before anything of the third list.
  const reviewed = (last: number) => { const lists = normalizeWatchlistCollection(build(counts, last)); return normalizeWatchlistCollection(applyWatchlistEdit(lists, review(lists, 0, 1, 'Two', '2026-06-01T12:00:00.000Z'))); };
  let lists = reviewed(30), room = MAX_WATCHLIST_OUTSTANDING_BYTES - sizeOf(lists);
  while (room > each) { counts[0]!++; lists = reviewed(30); room = MAX_WATCHLIST_OUTSTANDING_BYTES - sizeOf(lists); }
  if (room > 40) lists = reviewed(30 + room - 40);
  const pending = sizeOf(lists);
  assert.ok(pending <= MAX_WATCHLIST_OUTSTANDING_BYTES && pending > MAX_WATCHLIST_OUTSTANDING_BYTES - 80, `${pending} bytes are waiting`);
  const { codec: sealed } = await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE);
  for (const [amount, codecs] of [[1, [plaintextJsonCodec]], [25, [plaintextJsonCodec, sealed]]] as const) {
    const ordinary = await workspace(plaintextJsonCodec, { lists }), change = review(lists, 0, amount, 'Three'), before = await ordinary.saved(), expected = await ordinary.edit(change), full = await ordinary.saved();
    if (amount === 1) assert.deepEqual(Object.keys(lists).filter((_name, index) => full.texts[index] !== before.texts[index]).sort(), ['Three', 'Two'], 'the second list changes with the third');
    assert.ok(expected.measurement!.waitingBytes <= MAX_WATCHLIST_OUTSTANDING_BYTES);
    for (const codec of codecs) {
      const part = await workspace(codec, { lists }), sizes = part.shown.measurement as unknown as Record<'bytes' | 'waitingBytes', number> & { open: Record<string, number>; lists: (Record<'bytes' | 'waitingBytes', number> & { open: Record<string, number> })[] };
      // The caller changes its sizes, at every level, so that there seems to be plenty of room.
      for (const size of [sizes, ...sizes.lists]) { size.bytes = size.waitingBytes = 0; for (const count of Object.keys(size.open)) size.open[count] = 0; }
      assert.deepEqual(await part.edit(change, part.shown.document), expected);
      assert.deepEqual(await part.saved(), full);
      assert.ok(part.calls.opened > 0);
      assert.deepEqual((await workspace(codec, { storage: part.storage })).shown.document, expected.watchlists, 'another page can open what was saved');
    }
  }
});

test('locked data cannot change anywhere, and data that is not plain is never treated as locked', () => {
  const inner = { deep: [{ value: 1 }] }, first = { shared: Object.freeze([inner]), own: { value: 2 } };
  assert.equal(lockPlainData(first), true);
  assert.throws(() => { inner.deep[0]!.value = 3; }, TypeError, 'an object that was only frozen itself is still looked into');
  const next = { ...first, own: { value: 4 }, moved: inner.deep, added: [{ value: 5 }] };
  assert.equal(lockPlainData(next, first), true);
  for (const change of [() => { next.own.value = 0; }, () => { next.added[0]!.value = 0; }, () => { next.added.pop(); }]) assert.throws(change, TypeError);
  assert.deepEqual([first, next, first.shared, { ...first }].map(isLockedData), [true, true, false, false]);
  // A document that was never locked cannot vouch for the parts that it shares.
  const open = { part: { value: 1 } }, copy = { ...open };
  assert.equal(lockPlainData(copy, open), true);
  assert.throws(() => { copy.part.value = 2; }, TypeError);
  for (const value of [{ map: new Map() }, [new Date(0)], { bytes: new Uint8Array(2) }, { call: () => 1 }]) { assert.equal(lockPlainData(value), false); assert.equal(isLockedData(value), false); }
});

test('a measurement away from the page is only for lists that are still stored, and receives no key', async () => {
  const { codec, lock } = await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE), { provider, edit, shown, calls } = await workspace(codec);
  assert.deepEqual(await provider.measure(WATCHLISTS_COLLECTION, shown.document), reviewWatchlistStorage(shown.document));
  assert.equal(await provider.measure(WATCHLISTS_COLLECTION, structuredClone(shown.document)), undefined);
  const { watchlists } = await edit(review(LISTS, 0, 1), shown.document);
  assert.equal(await provider.measure(WATCHLISTS_COLLECTION, shown.document), undefined);
  assert.deepEqual(await provider.measure(WATCHLISTS_COLLECTION, watchlists), reviewWatchlistStorage(watchlists));
  assert.equal(calls.measured, 2);
  lock();
  await assert.rejects(async () => { if (await provider.measure(WATCHLISTS_COLLECTION, watchlists) === undefined) throw new BrowserLocalDataError('LOCAL_DATA_LOCKED', 'Nothing was measured.'); }, BrowserLocalDataError);
});
