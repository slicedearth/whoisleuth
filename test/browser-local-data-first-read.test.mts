import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createBrowserWorkspaceEncryption, unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import {
  BrowserLocalDataError, BrowserLocalDataProvider, decodeLocalDataSnapshots, plaintextJsonCodec, type BrowserLocalDataCodec,
} from '../frontend/src/lib/browser-local-data.ts';
import { BULK_SESSIONS_COLLECTION, CASES_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { prepareBrowserLocalDataContent } from '../frontend/src/lib/browser-local-data-preparation.ts';
import { decodeBrowserLocalDataSnapshots } from '../frontend/src/lib/browser-local-data-worker.ts';
import { runLocalDataWorkerRequest, type LocalDataWorkerRequest } from '../frontend/src/lib/browser-local-data-worker-model.ts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { richBulkSessionStore } from './bulk-session-fixture.mts';
import { localDataManifestMatches, type LocalDataCapture, type LocalDataStorage, type LocalDataStorageCommit } from '../packages/workspace/local-data-storage.mts';
import { reviewWatchlistStorage } from '../packages/workspace/watchlist-storage-review.mts';
import { applyReviewedWatchlistUpdate, planWatchlistUpdate, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';

const ID = '00000000-0000-4000-8000-000000000001', PASSPHRASE = 'synthetic workspace fixture phrase';
const encryption = await createBrowserWorkspaceEncryption(ID, PASSPHRASE);
const unlock = () => unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE);
/** Titles that differ everywhere, so that a list of a few domains takes as much space as a large one. */
const title = (...parts: readonly unknown[]) => [1, 2, 3].map(part => createHash('sha512').update(JSON.stringify([part, ...parts])).digest('base64')).join('');
const checked = (domains: number, checks: number) => Array.from({ length: checks }, (_, hour) => new Date(Date.UTC(2026, 5, 1, hour)).toISOString())
  .reduce<WatchlistCollection>((lists, checkedAt, hour) => applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, 'Titles', Array.from({ length: domains }, (_, index) => ({
    domain: `title-${index}.example`, scanDepth: 'deep' as const, observedAt: checkedAt, availability: 'registered' as const, activityStatus: 'parked' as const, pageTitle: title(index, hour),
    webCollectionQuality: { version: 1 as const, page: 'complete' as const, favicon: 'complete' as const, combined: 'complete' as const }, mutationTypes: [],
  })), 'deep', 'merge'), checkedAt).watchlists, {});
/** Large enough to be kept for the first reader. */
const LISTS = checked(120, 2), CHANGED = checked(120, 3), OTHER = checked(119, 2), BUSY = checked(480, 3).Titles!;

class MemoryStorage implements LocalDataStorage {
  held = new Map<string, LocalDataCapture>();
  commits = 0;
  async manifests(ids: readonly string[]) { return ids.map(id => this.held.get(id)?.manifest); }
  async capture(ids: readonly string[]) { return ids.map(id => structuredClone(this.held.get(id)!)); }
  async files(_collection: string, keys: readonly string[]) { return keys.map(() => undefined); }
  async commit(change: LocalDataStorageCommit) {
    for (const [id, expected] of change.expected) if (!localDataManifestMatches(this.held.get(id)?.manifest, expected)) {
      throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'The saved records changed.');
    }
    for (const collection of change.collections) this.held.set(collection.manifest.collection, structuredClone(collection));
    this.commits++;
  }
  async close() {}
  edit(change: (capture: LocalDataCapture) => LocalDataCapture) { this.held.set('watchlists', change(structuredClone(this.held.get('watchlists')!))); }
}

/** Does what the local worker does, with the same copying on the way in and out. */
class LocalWorker {
  static started = 0;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  constructor() { LocalWorker.started++; }
  postMessage(value: LocalDataWorkerRequest) {
    const request = structuredClone(value);
    void runLocalDataWorkerRequest(request).then(reply => this.onmessage?.(new MessageEvent('message', { data: structuredClone(reply) })));
  }
  terminate() { this.onmessage = null; }
}
const createWorker = () => new LocalWorker() as unknown as Worker;

/** One saved workspace, opened again as a new page would. `decoded` counts how often the stored lists were rebuilt. */
async function opened(codec: BrowserLocalDataCodec, lists = LISTS) {
  const storage = new MemoryStorage(), writer = new BrowserLocalDataProvider({ storageAdapter: storage, codec });
  await writer.initialize([WATCHLISTS_COLLECTION]);
  await writer.update(WATCHLISTS_COLLECTION, () => ({ document: structuredClone(lists), result: null }));
  storage.commits = 0;
  const calls = { decoded: 0 };
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec, decodeSnapshots: async (definitions, captured, used) => {
    calls.decoded += definitions.length;
    return decodeLocalDataSnapshots(definitions, captured, used);
  } });
  await provider.initialize([WATCHLISTS_COLLECTION]);
  assert.equal(calls.decoded, 1);
  return { storage, writer, provider, calls, read: () => provider.read(WATCHLISTS_COLLECTION) };
}

for (const [label, codecOf] of [['plain', async () => plaintextJsonCodec], ['encrypted', async () => (await unlock()).codec]] as const) {
  test(`the first reader of ${label} records gets the document that opening verified, and no two readers share one`, async () => {
    const { calls, read } = await opened(await codecOf());
    const first = await read();
    assert.equal(calls.decoded, 1);
    assert.deepEqual(first, LISTS);
    first.Titles!.results.length = 0;
    const second = await read();
    assert.equal(calls.decoded, 2);
    assert.deepEqual(second, LISTS);
    assert.notEqual(await read(), second);
  });

  test(`a stored change after ${label} records opened is read, and damage under an unchanged manifest is refused`, async () => {
    const codec = await codecOf();
    const changed = await opened(codec), next = CHANGED;
    await changed.writer.update(WATCHLISTS_COLLECTION, () => ({ document: next, result: null }));
    assert.deepEqual(await changed.read(), next);
    assert.equal(changed.calls.decoded, 2);
    const other = await opened(codec, OTHER), otherRecords = other.storage.held.get('watchlists')!.records;
    for (const [name, edit] of Object.entries<(capture: LocalDataCapture) => LocalDataCapture>({
      'other records under the same manifest': capture => ({ ...capture, records: otherRecords }),
      'an altered payload': ({ manifest, records: [first, ...rest] }) => ({ manifest, records: [{ ...first!, payload: first!.payload.replace(/.(?=.{40}$)/u, character => character === 'A' ? 'B' : 'A') }, ...rest] }),
      'a missing record': ({ manifest }) => ({ manifest, records: [] }),
      'a different place': ({ manifest, records }) => ({ manifest, records: records.map(record => ({ ...record, ordinal: record.ordinal + 1 })) }),
    })) {
      const damaged = await opened(codec);
      damaged.storage.edit(edit);
      await assert.rejects(damaged.read(), (cause: unknown) => cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_INTEGRITY', name);
      // The document that opened earlier is not offered afterwards either.
      await assert.rejects(damaged.read(), BrowserLocalDataError, name);
    }
  });

  test(`saving unchanged ${label} lists writes nothing, and a save returns the lists as they are stored`, async () => {
    const { storage, provider, read } = await opened(await codecOf());
    const same = await provider.update(WATCHLISTS_COLLECTION, current => ({ document: current, resultFrom: saved => saved }));
    assert.deepEqual(same, LISTS);
    assert.equal(storage.commits, 0);
    // Three lists whose waiting changes each take half of the space for them cannot all keep every value.
    const document = { One: BUSY, Three: BUSY, Two: BUSY };
    const saved = await provider.update(WATCHLISTS_COLLECTION, () => ({ document, resultFrom: lists => lists }));
    assert.equal(storage.commits, 1);
    assert.notDeepEqual(saved, document);
    const reread = await read();
    assert.deepEqual(saved, reread);
  });

  test(`${label} lists that changed after they were read or saved are measured as they are now`, async () => {
    const codec = await codecOf(), { storage } = await opened(codec, { Large: LISTS.Titles!, Small: checked(1, 1).Titles! });
    const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec,
      decodeSnapshots: (definitions, captured, used) => decodeBrowserLocalDataSnapshots(definitions, captured, used, { createWorker }),
      prepareInBackground: (definition, input, used, options) => prepareBrowserLocalDataContent(definition, input, used, { ...options, createWorker }) });
    await provider.initialize([WATCHLISTS_COLLECTION]);
    const agrees = (lists: WatchlistCollection, measurement: unknown) => {
      assert.deepEqual(measurement, reviewWatchlistStorage(structuredClone(lists)), 'the sizes that come with a document are its own');
      assert.deepEqual(reviewWatchlistStorage(lists), measurement);
      const small = structuredClone(lists.Small!);
      delete lists.Large;
      assert.deepEqual(reviewWatchlistStorage(lists), reviewWatchlistStorage({ Small: small }));
      delete lists.Small;
      assert.deepEqual(reviewWatchlistStorage(lists), reviewWatchlistStorage({}));
    };
    for (const reading of ['first', 'later']) {
      const { document, measurement } = await provider.readMeasured(WATCHLISTS_COLLECTION);
      assert.ok(measurement, reading);
      agrees(document, measurement);
    }
    const started = LocalWorker.started;
    await provider.update(WATCHLISTS_COLLECTION, current => ({ document: { ...current, Large: CHANGED.Titles! }, resultFrom: agrees }));
    assert.equal(LocalWorker.started, started + 2, 'one worker reads the lists and one prepares them');
    assert.deepEqual((await provider.read<WatchlistCollection>(WATCHLISTS_COLLECTION)).Large, CHANGED.Titles);
  });

  test(`a background update of ${label} lists refuses what cannot be saved, and returns exactly what is stored`, async () => {
    const codec = await codecOf(), { storage } = await opened(codec);
    const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec,
      prepareInBackground: (definition, input, used, options) => prepareBrowserLocalDataContent(definition, input, used, { ...options, createWorker }) });
    await provider.initialize([WATCHLISTS_COLLECTION]);
    const change = (edit: (row: Record<string, unknown>) => void) => (current: WatchlistCollection) => {
      const document = structuredClone(current);
      edit(document.Titles!.results[0] as unknown as Record<string, unknown>);
      return document;
    };
    for (const [name, edit] of Object.entries<(row: Record<string, unknown>) => void>({
      'a function': row => { row.later = () => 1; }, 'a value read by code': row => { Object.defineProperty(row, 'later', { enumerable: true, get: () => 1 }); },
    })) {
      const reason = (() => { try { WATCHLISTS_COLLECTION.normalize(change(edit)(LISTS)); return null; } catch (cause) { return (cause as Error).message; } })();
      const before = LocalWorker.started;
      const update = provider.update(WATCHLISTS_COLLECTION, current => {
        const document = change(edit)(current);
        return { document, resultFrom: saved => saved };
      });
      if (reason === null) assert.fail(`${name} was accepted by the ordinary reader`);
      await assert.rejects(update, (cause: unknown) => cause instanceof Error && cause.message === reason, name);
      assert.equal(LocalWorker.started, before, `${name} is refused before anything is copied`);
    }
    assert.equal(storage.commits, 0);
    // A number that JSON has no text for is not a registrar's name, and an unknown field is not part of a list. Neither is saved or returned.
    const returned: WatchlistCollection[] = [];
    for (const value of [Infinity, Number.NaN, 'Named Registrar']) {
      const saved = await provider.update<WatchlistCollection, WatchlistCollection>(WATCHLISTS_COLLECTION, current => {
        const document = change(row => { row.registrarName = value; row.self = row; })(current);
        returned.push(document);
        return { document, resultFrom: lists => lists };
      });
      assert.notEqual(saved, returned.at(-1), 'what the caller still holds is not handed back as the saved document');
      assert.deepEqual(saved, await provider.read(WATCHLISTS_COLLECTION));
      assert.equal(saved.Titles!.results[0]!.registrarName ?? null, typeof value === 'string' ? value : null);
    }
    assert.equal(storage.commits, 1, 'only the name changed what is stored');
  });
}

test('only the lists wait for their first reader, and other large collections are read again when they are needed', async () => {
  const definitions = [WATCHLISTS_COLLECTION, CASES_COLLECTION, BULK_SESSIONS_COLLECTION] as const, storage = new MemoryStorage(), codec = plaintextJsonCodec;
  const writer = new BrowserLocalDataProvider({ storageAdapter: storage, codec });
  await writer.initialize([...definitions]);
  await writer.update(WATCHLISTS_COLLECTION, () => ({ document: structuredClone(LISTS), result: null }));
  await writer.update(BULK_SESSIONS_COLLECTION, () => ({ document: BULK_SESSIONS_COLLECTION.normalize(richBulkSessionStore(1_000)), result: null }));
  await writer.update(CASES_COLLECTION, () => ({ document: Array.from({ length: 400 }, (_, index) => createCase({ domain: `case-${index}.example` }, '2026-06-01T00:00:00.000Z')), result: null }));
  for (const { id } of definitions.slice(1)) assert.ok(storage.held.get(id)!.manifest.serializedBytes > 256 * 1024, `${id} is large`);
  const decoded: string[] = [];
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec, decodeSnapshots: async (selected, captured, used) => {
    decoded.push(...selected.map(definition => definition.id));
    return decodeLocalDataSnapshots(selected, captured, used);
  } });
  await provider.initialize([...definitions]);
  assert.deepEqual(decoded.splice(0), definitions.map(definition => definition.id));
  await provider.readMany([...definitions]);
  assert.deepEqual(decoded.splice(0), ['cases', 'bulk_sessions']);
  await provider.readMany([...definitions]);
  assert.deepEqual(decoded, definitions.map(definition => definition.id));
});

test('the document that opened with a workspace is dropped by a lock, by closing and after 30 seconds', async context => {
  const unlocked = await unlock(), locked = await opened(unlocked.codec);
  unlocked.lock();
  await assert.rejects(locked.read(), BrowserLocalDataError);
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const waiting = await opened(plaintextJsonCodec), late = await opened(plaintextJsonCodec), closed = await opened(plaintextJsonCodec);
  await closed.provider.close();
  await assert.rejects(closed.read(), BrowserLocalDataError);
  context.mock.timers.tick(29_999);
  await waiting.read();
  assert.equal(waiting.calls.decoded, 1);
  context.mock.timers.tick(1);
  assert.deepEqual(await late.read(), LISTS);
  assert.equal(late.calls.decoded, 2);
});
