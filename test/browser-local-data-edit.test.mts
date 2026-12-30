import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserWorkspaceEncryption, unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import { BrowserLocalDataError, BrowserLocalDataProvider, plaintextJsonCodec, type BrowserLocalDataCodec } from '../frontend/src/lib/browser-local-data.ts';
import type { AnyLocalDataCollectionDefinition, EditedLocalDataContent, PreparedLocalDataContent } from '../frontend/src/lib/browser-local-data-content.ts';
import { ANALYST_REVIEW_STATE_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { editBrowserLocalDataContent, prepareBrowserLocalDataContent } from '../frontend/src/lib/browser-local-data-preparation.ts';
import { decodeBrowserLocalDataSnapshots } from '../frontend/src/lib/browser-local-data-worker.ts';
import { runLocalDataWorkerRequest, type LocalDataEditOutcome, type LocalDataWorkerRequest, type LocalDataWorkerResponse, type PackedLocalDataCollection } from '../frontend/src/lib/browser-local-data-worker-model.ts';
import { applyWatchlistEdit, type WatchlistEdit } from '../frontend/src/lib/local-data-edits.ts';
import { waitingWatchlistRows } from '../frontend/src/lib/analysis/watchlist-review-rows.ts';
import { applyWatchlistReviewDecision } from '../packages/monitoring/watchlist-context-review.mts';
import type { AnalystReviewStateStore } from '../packages/monitoring/analyst-review-state.mts';
import { WATCHLIST_SCHEMA, WATCHLIST_EXCHANGE_VERSION } from '../packages/contracts/workspace-portability.mts';
import { applyReviewedWatchlistUpdate, normalizeWatchlistStore, planWatchlistUpdate, serializeWatchlistExport, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { checked, LocalWorker, MemoryStorage } from './local-data-fixture.mts';

// A change to larger lists reads, changes and packs them in one worker. What it saves, refuses and reports is what the ordinary path does.

const ID = '00000000-0000-4000-8000-000000000001', PASSPHRASE = 'synthetic workspace fixture phrase', NOW = '2026-06-02T00:00:00.000Z';
const encryption = await createBrowserWorkspaceEncryption(ID, PASSPHRASE);
const LISTS = checked(120, 3), LATER = checked(120, 4);
const waiting = (lists: WatchlistCollection) => waitingWatchlistRows(lists, NOW).lists.get('Titles') ?? [];
const review = (lists: WatchlistCollection, from: number, to: number): WatchlistEdit => ({ kind: 'review', name: 'Titles',
  requests: waiting(lists).slice(from, to).map(({ item }) => ({ domain: item.watchlistReview!.domain, brandProfileId: item.watchlistReview!.brandProfileId, token: item.watchlistReview!.token, reviewedAt: NOW })) });
const contextOf = (lists: WatchlistCollection, domain: string) => lists.Titles!.domainMetadata.find(row => row.domain === domain)!.contexts[0]!;
const reason = (domain: string, text: string): WatchlistEdit => ({ kind: 'contexts', name: 'Titles',
  edits: [{ domain, expected: contextOf(LISTS, domain), input: { ...contextOf(LISTS, domain), priority: 'p1', reason: text, changedAt: NOW } }] });
const REVIEW = review(LISTS, 0, 25), REVIEWED = applyWatchlistEdit(LISTS, REVIEW);

type Answer = (reply: LocalDataWorkerResponse, worker: ObservedWorker) => unknown;
type Seen = { requests: LocalDataWorkerRequest[]; terminated: number };
/** The local worker, with what it was asked. `wait` holds its reply back, and `answer` replaces it. */
function observed({ wait, answer }: { wait?: () => Promise<void>; answer?: Answer } = {}) {
  const seen: Seen = { requests: [], terminated: 0 };
  return { seen, createWorker: () => new ObservedWorker(seen, wait, answer) as unknown as Worker };
}
class ObservedWorker extends LocalWorker {
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  private seen: Seen;
  private wait: (() => Promise<void>) | undefined;
  private answer: Answer | undefined;
  constructor(seen: Seen, wait?: () => Promise<void>, answer?: Answer) { super(); this.seen = seen; this.wait = wait; this.answer = answer; }
  override postMessage(value: LocalDataWorkerRequest, transfer: Transferable[] = []) {
    const request = structuredClone(value, { transfer }), { onmessage } = this;
    this.seen.requests.push(request);
    void (async () => {
      const reply = structuredClone(await runLocalDataWorkerRequest(request));
      await this.wait?.();
      const data = this.answer ? this.answer(reply, this) : reply;
      // A reply that was already on its way still arrives after the page stopped listening.
      if (data !== undefined) (this.onmessage ?? onmessage)?.(new MessageEvent('message', { data }));
    })();
  }
  override terminate() { this.seen.terminated++; super.terminate(); }
}

async function workspace(codec: BrowserLocalDataCodec, createWorker: (() => Worker) | null, lists = LISTS, storage = new MemoryStorage(), collections: readonly AnyLocalDataCollectionDefinition[] = [WATCHLISTS_COLLECTION]) {
  const calls = { decoded: 0 };
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec,
    decodeSnapshots: (definitions, captured, used) => { calls.decoded++; return decodeBrowserLocalDataSnapshots(definitions, captured, used); },
    prepareInBackground: (definition, input, used, options) => prepareBrowserLocalDataContent(definition, input, used, options ?? {}),
    ...(createWorker ? { editInBackground: (definition, capture, used, change, options) => editBrowserLocalDataContent(definition, capture, used, change, { ...options, createWorker }) } : {}) });
  await provider.initialize(collections);
  if (!storage.held.get('watchlists')?.records.length) await provider.update(WATCHLISTS_COLLECTION, () => ({ document: structuredClone(lists), result: null }));
  storage.commits = calls.decoded = 0;
  const edit = (change: WatchlistEdit, options = {}) => provider.edit(WATCHLISTS_COLLECTION,
    { change, apply: (current: WatchlistCollection) => applyWatchlistEdit(current, change), resultFrom: (watchlists: WatchlistCollection, measurement?: unknown) => ({ watchlists, measurement }) }, options);
  return { provider, storage, calls, edit, read: () => provider.read<WatchlistCollection>(WATCHLISTS_COLLECTION) };
}
const refusal = (work: () => unknown) => { try { work(); } catch (cause) { return (cause as Error).message; } return assert.fail('the change was accepted'); };
const has = (code: string) => (cause: unknown) => cause instanceof BrowserLocalDataError && cause.code === code;
/** Resolves once `release` is called, and tells when somebody waits for it. */
function gate() {
  let release!: () => void, arrive!: () => void;
  const open = new Promise<void>(resolve => { release = resolve; }), reached = new Promise<void>(resolve => { arrive = resolve; });
  return { wait: () => { arrive(); return open; }, reached, release };
}

// Written out, so that nothing the application calculates decides what is expected. The last value is the time of a save whose
// answer had no time of its own: it orders the check in the list, and never becomes the time of a domain.
const RECEIPT = { observedAtBasis: 'receipt' as const };
const TIMED_CHECKS = [
  ['received-a.example', 'registered', { observedAt: '2026-05-01T01:10:01.001Z', ...RECEIPT }, null],
  ['supplied-a.example', 'registered', { observedAt: '2026-05-01T02:05:02.002Z' }, null],
  ['received-b.example', 'registered', { observedAt: '2026-05-01T03:10:03.003Z', ...RECEIPT }, null],
  ['supplied-b.example', 'registered', { observedAt: '2026-05-01T04:05:04.004Z' }, null],
  ['undated.example', 'registered', {}, '2026-05-01T04:30:24.024Z'],
  ['received-a.example', 'available', { observedAt: '2026-05-01T05:10:05.005Z', ...RECEIPT }, null],
  ['supplied-a.example', 'available', { observedAt: '2026-05-01T06:05:06.006Z' }, null],
] as const;
const TIMED_REVIEW = '2026-05-01T07:30:07.007Z', TIMED_EXPORT = '2026-05-01T08:00:08.008Z';
function assertOriginalTimes(lists: WatchlistCollection, reviews: readonly string[]) {
  const times = lists.Times!, changed = times.history.flatMap(event => event.changes);
  assert.equal(times.updatedAt, '2026-05-01T06:05:06.006Z');
  assert.deepEqual(new Map(times.results.map(row => [row.domain, [row.observedAt ?? null, row.observedAtBasis ?? null]])), new Map([
    ['received-a.example', ['2026-05-01T05:10:05.005Z', 'receipt']], ['supplied-a.example', ['2026-05-01T06:05:06.006Z', null]],
    ['received-b.example', ['2026-05-01T03:10:03.003Z', 'receipt']], ['supplied-b.example', ['2026-05-01T04:05:04.004Z', null]], ['undated.example', [null, null]],
  ]));
  assert.deepEqual(times.history.map(event => event.checkedAt), ['2026-05-01T01:10:01.001Z', '2026-05-01T02:05:02.002Z', '2026-05-01T03:10:03.003Z',
    '2026-05-01T04:05:04.004Z', '2026-05-01T04:30:24.024Z', '2026-05-01T05:10:05.005Z', '2026-05-01T06:05:06.006Z']);
  // Only a supplied time dates a change.
  assert.deepEqual(changed.map(change => [change.domain, change.observedAt]), [['received-a.example', null], ['supplied-a.example', '2026-05-01T06:05:06.006Z']]);
  assert.deepEqual(times.outstanding!.members.map(member => [member.domain, member.reviews.map(row => row.reviewedAt)]).sort(), [['received-a.example', reviews], ['supplied-a.example', []]]);
  assert.deepEqual(lists.Titles, LISTS.Titles, 'a list that nobody touched keeps everything');
}

for (const [label, codecOf] of [
  ['plain', async () => ({ codec: plaintextJsonCodec, lock: null })], ['encrypted', () => unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE)],
] as const) {
  test(`one worker changes ${label} lists, and saves and returns exactly what an ordinary update does`, async () => {
    const { codec } = await codecOf(), { seen, createWorker } = observed();
    const worker = await workspace(codec, createWorker), ordinary = await workspace(codec, null);
    let lists = LISTS;
    for (const change of [REVIEW, reason('title-3.example', 'Watched for its mail.')]) {
      const [saved, expected] = [await worker.edit(change), await ordinary.edit(change)];
      assert.notDeepEqual(saved.watchlists, lists);
      assert.deepEqual(saved, expected);
      assert.ok(saved.measurement);
      assert.deepEqual(await worker.read(), await ordinary.read());
      assert.deepEqual(await worker.read(), saved.watchlists);
      const [manifest, other] = [worker, ordinary].map(({ storage }) => storage.held.get('watchlists')!.manifest);
      assert.deepEqual([manifest!.revision, manifest!.serializedBytes, manifest!.recordCount], [other!.revision, other!.serializedBytes, other!.recordCount]);
      lists = saved.watchlists;
    }
    assert.deepEqual(seen.requests.map(request => request.kind), ['edit', 'edit'], 'each change takes one worker');
    assert.equal(seen.terminated, 2);
    assert.equal(worker.storage.commits, 2);
    assert.equal(worker.calls.decoded, 4, 'only the reads of this test rebuilt the lists in the page');
  });

  test(`a change that leaves ${label} lists as they are writes nothing`, async () => {
    const { codec } = await codecOf(), { seen, createWorker } = observed(), { edit, storage } = await workspace(codec, createWorker);
    const before = structuredClone(storage.held);
    assert.deepEqual((await edit({ kind: 'contexts', name: 'Titles', edits: [] })).watchlists, LISTS);
    assert.equal(seen.requests.length, 1);
    assert.equal(storage.commits, 0);
    assert.deepEqual(storage.held, before);
    if (!codec.sealed) return;
    // Lists in an earlier format are written again even if their content is the same, so they cannot be reported as unchanged.
    const old = await workspace(codec, observed({ answer: reply => ({ ...reply, outcome: { kind: 'unchanged' } }) }).createWorker);
    old.storage.edit(capture => ({ ...capture, manifest: { ...capture.manifest, schemaVersion: capture.manifest.schemaVersion - 1 } }));
    await assert.rejects(old.edit({ kind: 'contexts', name: 'Titles', edits: [] }), has('LOCAL_DATA_INTEGRITY'));
    assert.equal(old.storage.commits, 0);
  });

  test(`a change to ${label} lists that cannot be made keeps its reason and saves nothing`, async () => {
    const { codec } = await codecOf(), { createWorker } = observed(), { edit, storage } = await workspace(codec, createWorker, REVIEWED);
    for (const change of [REVIEW, { ...REVIEW, name: 'Removed' }, { kind: 'unknown', name: 'Titles' } as unknown as WatchlistEdit]) {
      const message = refusal(() => applyWatchlistEdit(structuredClone(REVIEWED), change));
      await assert.rejects(edit(change), (cause: unknown) => cause instanceof Error && cause.message === message);
    }
    assert.equal(storage.commits, 0);
  });

  test(`${label} changes that overlap are both kept, and a review never covers a change that arrived meanwhile`, async () => {
    const { codec } = await codecOf(), { seen, createWorker } = observed(), { edit, storage, read } = await workspace(codec, createWorker);
    await Promise.all([edit(REVIEW), edit(review(LISTS, 25, 40)), edit(reason('title-7.example', 'Watched for its title.'))]);
    assert.equal(storage.commits, 3);
    assert.ok(seen.requests.length > 3, 'a change that met another one was made again from what is saved');
    const lists = await read();
    assert.deepEqual(new Set(waiting(lists).map(row => row.domain)), new Set(waiting(LISTS).slice(40).map(row => row.domain)));
    assert.equal(contextOf(lists, 'title-7.example').reason, 'Watched for its title.');

    // Another tab saves while the worker holds the older lists.
    const reviewed = new Set(REVIEW.kind === 'review' ? REVIEW.requests.map(request => request.domain) : []);
    for (const [document, expected] of [[LATER, applyWatchlistEdit(LATER, REVIEW)], [REVIEWED, null]] as const) {
      const hold = gate(), held = await workspace(codec, observed(hold).createWorker), other = await workspace(codec, null, LISTS, held.storage);
      const change = held.edit(REVIEW).then(({ watchlists }) => watchlists, (cause: Error) => cause.message);
      await hold.reached;
      await other.provider.update(WATCHLISTS_COLLECTION, () => ({ document: structuredClone(document), result: null }));
      hold.release();
      assert.deepEqual(await change, expected ?? refusal(() => applyWatchlistEdit(REVIEWED, REVIEW)));
      const saved = await held.read();
      assert.deepEqual(saved, expected ?? REVIEWED);
      assert.equal(held.storage.commits, expected ? 2 : 1);
      if (expected) assert.deepEqual(new Set(waiting(saved).filter(row => reviewed.has(row.domain)).map(row => row.view!.count)), new Set([1]), 'the newer change of each domain still waits');
    }
  });

  test(`${label} lists keep every source, receipt, list and review time through a save, a review, a reopening and an export`, async () => {
    const { codec, lock } = await codecOf(), { seen, createWorker } = observed(), storage = new MemoryStorage();
    const first = await workspace(codec, createWorker, LISTS, storage);
    for (const [domain, availability, time, savedAt] of TIMED_CHECKS) {
      await first.provider.update<WatchlistCollection, null>(WATCHLISTS_COLLECTION, lists => ({ result: null, document: applyReviewedWatchlistUpdate(lists,
        planWatchlistUpdate(lists, 'Times', [{ domain, availability, scanDepth: 'fast', mutationTypes: [], ...time }], 'fast', 'merge'), savedAt ?? undefined).watchlists }));
    }
    const saved = await first.read();
    assertOriginalTimes(saved, []);
    const { watchlistReview } = waitingWatchlistRows(saved, NOW).lists.get('Times')!.find(row => row.domain === 'received-a.example')!.item;
    assertOriginalTimes((await first.edit({ kind: 'review', name: 'Times', requests: [{ ...watchlistReview!, reviewedAt: TIMED_REVIEW }] })).watchlists, [TIMED_REVIEW]);
    assert.deepEqual(seen.requests.map(request => request.kind), ['edit'], 'the review ran in the worker');
    lock?.();
    await first.provider.close();

    const exported = JSON.parse(serializeWatchlistExport(await (await workspace((await codecOf()).codec, createWorker, LISTS, storage)).read(), TIMED_EXPORT));
    assert.deepEqual([exported.schema, exported.version, exported.exportedAt], [WATCHLIST_SCHEMA, WATCHLIST_EXCHANGE_VERSION, TIMED_EXPORT]);
    assertOriginalTimes(normalizeWatchlistStore(exported).watchlists, [TIMED_REVIEW]);
  });

  test(`${label} lists that are saved together with a decision are returned exactly as they were saved`, async () => {
    const { codec } = await codecOf(), both = [WATCHLISTS_COLLECTION, ANALYST_REVIEW_STATE_COLLECTION];
    const { provider, storage } = await workspace(codec, null, LISTS, new MemoryStorage(), both);
    const { item } = waiting(LISTS)[0]!, before = storage.commits;
    const saved = await provider.updateMany(both, documents => {
      const next = applyWatchlistReviewDecision({ watchlists: documents.get('watchlists') as WatchlistCollection, reviewState: documents.get('analyst_review_state') as AnalystReviewStateStore }, item,
        { disposition: 'resolved', rationale: 'Checked the recorded title.', reviewedAt: NOW });
      return { documents: new Map<string, unknown>([['watchlists', next.watchlists], ['analyst_review_state', next.reviewState]]), resultFrom: documents => documents };
    });
    assert.equal(storage.commits, before + 1, 'both are saved at once');
    const [lists, decisions] = both.map(({ id }) => saved.get(id)!);
    assert.deepEqual(lists!.document, await provider.read(WATCHLISTS_COLLECTION));
    assert.ok(lists!.measurement, 'the size is known without measuring the lists again');
    assert.deepEqual(decisions!.document, await provider.read(ANALYST_REVIEW_STATE_COLLECTION));
    assert.equal(waiting(lists!.document as WatchlistCollection).some(row => row.domain === item.caseDomain), false);
    assert.equal((decisions!.document as AnalystReviewStateStore).records.length, 1);
  });

  test(`cancelling or locking ends a change to ${label} lists at once, and a late reply saves nothing`, async () => {
    for (const ending of ['cancel', 'lock'] as const) {
      const { codec, lock } = await codecOf(), hold = gate(), { seen, createWorker } = observed(hold), { edit, storage } = await workspace(codec, createWorker);
      if (ending === 'lock' && !lock) continue;
      const controller = new AbortController();
      const ended = assert.rejects(edit(REVIEW, { signal: controller.signal }), ending === 'lock' ? has('LOCAL_DATA_LOCKED') : { name: 'AbortError' });
      await hold.reached;
      assert.equal(seen.terminated, 0);
      if (ending === 'lock') lock!(); else controller.abort();
      assert.equal(seen.terminated, 1);
      hold.release();
      await ended;
      assert.equal(storage.commits, 0);
      if (ending === 'lock') await assert.rejects(edit(REVIEW), BrowserLocalDataError);
      assert.equal(seen.requests.length, 1);
    }
  });

  test(`a change to ${label} lists continues in the page only when no worker could be started`, async () => {
    const { codec } = await codecOf(), without = await workspace(codec, () => { throw new Error('no workers here'); });
    const saved = await without.edit(REVIEW);
    assert.deepEqual(saved.watchlists, (await (await workspace(codec, null)).edit(REVIEW)).watchlists);
    assert.deepEqual([without.storage.commits, without.calls.decoded], [1, 1]);

    const other = codec.sealed ? 'prepared' : 'packed', kind = codec.sealed ? 'packed' : 'prepared';
    const outcome = (change: (saved: LocalDataEditOutcome & { content: PackedLocalDataCollection | PreparedLocalDataContent }) => unknown): Answer => reply => {
      assert.ok(reply.kind === 'edited' && reply.outcome.kind === kind, 'the worker did change the lists');
      return { ...reply, outcome: change(reply.outcome) };
    };
    const failures: Record<string, Answer> = {
      'an error in the worker': (_reply, worker) => { worker.onerror?.({ preventDefault() {} } as ErrorEvent); },
      'a reply that cannot be read': (_reply, worker) => { worker.onmessageerror?.(); },
      'no reply value': () => null,
      'another collection': reply => ({ ...reply, collection: 'cases' }),
      'no lists': reply => ({ ...reply, document: null }),
      'no outcome': outcome(() => undefined),
      'an unknown outcome': outcome(saved => ({ ...saved, kind: 'saved' })),
      'an outcome without its records': outcome(() => ({ kind })),
      'an outcome with empty records': outcome(() => ({ kind, content: null })),
      'the records of the other kind of storage': outcome(saved => ({ ...saved, kind: other })),
      'unchanged and records at once': outcome(saved => ({ ...saved, kind: 'unchanged' })),
      ...(codec.sealed ? {
        'no identifiers': (reply: LocalDataWorkerResponse) => ({ ...reply, ids: undefined }),
        'another identifier': (reply: LocalDataWorkerResponse) => ({ ...reply, ids: ['Other'] }),
        'a record without bytes': outcome(saved => ({ ...saved, content: { ...saved.content, records: [{ id: 'Titles', bytes: new Uint8Array() }] } })),
      } : {
        'plain lists that are only said to be unchanged': outcome(() => ({ kind: 'unchanged' })),
        'a record that does not match its size': outcome(saved => ({ ...saved, content: { ...saved.content,
          records: (saved.content as PreparedLocalDataContent).records.map(record => ({ ...record, payloadBytes: record.payloadBytes + 1 })) } })),
      }),
    };
    for (const [name, answer] of Object.entries(failures)) {
      const { seen, createWorker } = observed({ answer }), { edit, storage, calls, read } = await workspace(codec, createWorker);
      await assert.rejects(edit(REVIEW), BrowserLocalDataError, name);
      assert.deepEqual([seen.requests.length, storage.commits, calls.decoded], [1, 0, 0], `${name} is reported, and never tried again in the page`);
      assert.deepEqual(await read(), LISTS, `${name} leaves every change waiting`);
    }
  });

  test(`${label} lists are saved unless the edit says that nothing changed`, async () => {
    const { codec } = await codecOf(), storage = new MemoryStorage();
    await workspace(codec, null, LISTS, storage);
    const answered = async (reply: (edited: EditedLocalDataContent) => unknown) => {
      const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec,
        editInBackground: async (definition, capture, used, change) =>
          reply((await editBrowserLocalDataContent(definition, capture, used, change, { createWorker: observed().createWorker }))!) as EditedLocalDataContent });
      await provider.initialize([WATCHLISTS_COLLECTION]);
      storage.commits = 0;
      return provider.edit(WATCHLISTS_COLLECTION, { change: REVIEW, apply: (lists: WatchlistCollection) => applyWatchlistEdit(lists, REVIEW), resultFrom: lists => lists });
    };
    for (const lost of [{ content: undefined }, { content: null }, { outcome: undefined, content: undefined }]) {
      await assert.rejects(answered(edited => ({ ...edited, ...lost })), has('LOCAL_DATA_INTEGRITY'));
      assert.equal(storage.commits, 0);
    }
    assert.deepEqual(await answered(edited => edited), REVIEWED);
    assert.equal(storage.commits, 1);
  });
}

test('a worker that changes encrypted lists receives no key, no sealed record and no passphrase', async () => {
  const { codec } = await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE), { seen, createWorker } = observed(), { edit, storage } = await workspace(codec, createWorker);
  const sealed = new Set(storage.held.get('watchlists')!.records.flatMap(record => [record.payload, record.lookupKey]));
  await edit(REVIEW);
  const sent: unknown[] = [], visit = (value: unknown) => { sent.push(value); if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) for (const child of Object.values(value)) visit(child); };
  visit(seen.requests);
  assert.ok(sent.some(value => value instanceof Uint8Array));
  assert.equal(sent.some(value => value instanceof CryptoKey || typeof value === 'string' && (value === PASSPHRASE || sealed.has(value))), false);
});

test('small lists, other collections and damaged records never reach the worker that makes a change', async () => {
  const small = observed(), lists = checked(2, 2), quiet = await workspace(plaintextJsonCodec, small.createWorker, lists);
  assert.equal(waiting((await quiet.edit(review(lists, 0, 2))).watchlists).length, 0);
  assert.equal(small.seen.requests.length, 0);
  const reply = await runLocalDataWorkerRequest({ kind: 'edit', collection: 'cases', change: REVIEW, captured: quiet.storage.held.get('watchlists')! });
  assert.equal(reply.kind, 'error');

  const { codec } = await unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE), sealed = observed(), damaged = await workspace(codec, sealed.createWorker);
  damaged.storage.edit(capture => ({ ...capture, records: capture.records.map(record => ({ ...record, payload: record.payload.replace(/.(?=.{40}$)/u, character => character === 'A' ? 'B' : 'A') })) }));
  await assert.rejects(damaged.edit(REVIEW), has('LOCAL_DATA_INTEGRITY'));
  assert.equal(sealed.seen.requests.length, 0);
  const plain = observed(), changed = await workspace(plaintextJsonCodec, plain.createWorker);
  changed.storage.edit(capture => ({ ...capture, records: capture.records.map(record => ({ ...record, payload: record.payload.replace('title-1.example', 'title-x.example') })) }));
  await assert.rejects(changed.edit(REVIEW), has('LOCAL_DATA_INTEGRITY'));
  assert.equal(changed.storage.commits, 0);
});
