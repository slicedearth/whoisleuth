import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserWorkspaceEncryption, unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import {
  BrowserLocalDataError, BrowserLocalDataProvider, decodeLocalDataSnapshots, plaintextJsonCodec, type BrowserLocalDataCodec,
} from '../frontend/src/lib/browser-local-data.ts';
import { BULK_SESSIONS_COLLECTION, CASES_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { prepareBrowserLocalDataContent } from '../frontend/src/lib/browser-local-data-preparation.ts';
import { decodeBrowserLocalDataSnapshots } from '../frontend/src/lib/browser-local-data-worker.ts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { richBulkSessionStore } from './bulk-session-fixture.mts';
import { caseStoreAtCapacity } from './workspace-backup-capacity-fixture.mts';
import { reviewWatchlistStorage } from '../packages/workspace/watchlist-storage-review.mts';
import type { WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import type { LocalDataCapture } from '../packages/workspace/local-data-storage.mts';
import { checked, createWorker, LocalWorker, MemoryStorage } from './local-data-fixture.mts';

const ID = '00000000-0000-4000-8000-000000000001', PASSPHRASE = 'synthetic workspace fixture phrase';
const encryption = await createBrowserWorkspaceEncryption(ID, PASSPHRASE);
const unlock = () => unlockBrowserWorkspaceEncryption(ID, encryption, PASSPHRASE);
/** Large enough to be kept for the first reader. */
const LISTS = checked(120, 2), CHANGED = checked(120, 3), OTHER = checked(119, 2), BUSY = checked(480, 3).Titles!;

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
    const agrees = (saved: WatchlistCollection, measurement: unknown, locked = false) => {
      // Lists that come with their sizes to be edited later are locked, so only a copy of them can change.
      if (locked) assert.throws(() => { delete saved.Large; }, TypeError);
      const lists = locked ? { ...saved } : saved;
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
      agrees(document, measurement, true);
    }
    const started = LocalWorker.started;
    await provider.update(WATCHLISTS_COLLECTION, current => ({ document: { ...current, Large: CHANGED.Titles! }, resultFrom: (saved, measurement) => agrees(saved, measurement) }));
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

const largeCases = () => caseStoreAtCapacity().cases.slice(0, 4);

test('a large encrypted Case save starts verification before acknowledgement, and still rereads every stored record', async () => {
  const { codec } = await unlock(), storage = new MemoryStorage();
  let startsDuringCommit = 0;
  const commit = storage.commit.bind(storage);
  let pending = false, reads = 0;
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec, decodeSnapshots: async (definitions, captured, used) => {
    reads++;
    if (pending) startsDuringCommit++;
    return decodeLocalDataSnapshots(definitions, captured, used);
  } });
  await provider.initialize([CASES_COLLECTION]);
  storage.commit = async change => {
    pending = true;
    await Promise.resolve();
    await commit(change);
    pending = false;
  };
  const records = largeCases(), expected = structuredClone(records);
  assert.equal(await provider.update(CASES_COLLECTION, () => ({ document: records, result: 'saved' })), 'saved');
  assert.equal(startsDuringCommit, 1);
  const atCommit = reads;
  records[0]!.tags.push('changed-by-caller');
  const reread = await provider.read(CASES_COLLECTION);
  assert.deepEqual(reread, expected);
  assert.equal(reads, atCommit);
  reread[0]!.notes.length = 0;
  assert.deepEqual(await provider.read(CASES_COLLECTION), expected);
  assert.equal(reads, atCommit + 1);
});

test('a newer encrypted Case write wins, and an altered record is not hidden by a matching manifest', async () => {
  const { codec } = await unlock(), storage = new MemoryStorage();
  const writer = new BrowserLocalDataProvider({ storageAdapter: storage, codec });
  const other = new BrowserLocalDataProvider({ storageAdapter: storage, codec });
  await writer.initialize([CASES_COLLECTION]);
  await other.initialize([CASES_COLLECTION]);
  await writer.update(CASES_COLLECTION, () => ({ document: largeCases(), result: null }));
  await other.update(CASES_COLLECTION, current => {
    current[1]!.tags = ['from-other-tab'];
    return { document: current, result: null };
  });
  const saved = await writer.read(CASES_COLLECTION);
  assert.deepEqual(saved[1]!.tags, ['from-other-tab']);
  const records = storage.held.get('cases')!.records;
  records[0] = { ...records[0]!, payload: '!' + records[0]!.payload.slice(1) };
  await assert.rejects(other.read(CASES_COLLECTION), (cause: unknown) =>
    cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_INTEGRITY');
});

test('a failed verification is a read failure, not a failed save or a reason to write the change again', async () => {
  const { codec } = await unlock(), storage = new MemoryStorage();
  const failure = new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', 'Unreadable fixture');
  let fail = true;
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec, decodeSnapshots: async (definitions, captured, used) => {
    if (fail && captured[0]!.records.length) throw failure;
    return decodeLocalDataSnapshots(definitions, captured, used);
  } });
  await provider.initialize([CASES_COLLECTION]);
  storage.commits = 0;
  const document = largeCases();
  assert.equal(await provider.update(CASES_COLLECTION, () => ({ document, result: 'saved' })), 'saved');
  fail = false;
  await assert.rejects(provider.read(CASES_COLLECTION), error => error === failure);
  assert.deepEqual(await provider.read(CASES_COLLECTION), document);
  assert.equal(storage.commits, 1);
});

test('a rejected Case write leaves no readback, and locking before acknowledgement clears an in-flight one', async () => {
  const unlocked = await unlock(), storage = new MemoryStorage();
  const provider = new BrowserLocalDataProvider({ storageAdapter: storage, codec: unlocked.codec });
  await provider.initialize([CASES_COLLECTION]);
  const commit = storage.commit.bind(storage), save = () => provider.update(CASES_COLLECTION, () => ({ document: largeCases(), result: 'saved' }));
  const refusal = new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'Write refused');
  storage.commit = async () => { throw refusal; };
  await assert.rejects(save(), cause => cause === refusal);
  assert.deepEqual(await provider.read(CASES_COLLECTION), []);
  storage.commit = async change => { await commit(change); unlocked.lock(); };
  assert.equal(await save(), 'saved');
  await assert.rejects(provider.read(CASES_COLLECTION), BrowserLocalDataError);
  const fresh = new BrowserLocalDataProvider({ storageAdapter: storage, codec: (await unlock()).codec });
  await fresh.initialize([CASES_COLLECTION]);
  assert.deepEqual(await fresh.read(CASES_COLLECTION), largeCases());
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
