import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { unzipSync } from 'fflate';
import { createLocalApplicationStorage } from '../frontend/src/lib/local-application-storage.ts';
import { BrowserLocalDataError, BrowserLocalDataProvider, BrowserLocalDataUpgradeError, prepareLocalDataContent, type LocalDataCollectionDefinition } from '../frontend/src/lib/browser-local-data.ts';
import { localDataManifestMatches, type LocalDataCapture, type LocalDataStorage, type LocalDataStorageCommit, type LocalDataStoredBinary } from '../packages/workspace/local-data-storage.mts';
import { reconstructLocalDataDocument } from '../frontend/src/lib/browser-local-data-content.ts';
import { BROWSER_LOCAL_COLLECTIONS, CAMPAIGNS_COLLECTION, CASES_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { deferred } from './deferred.mts';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { currentCaseFixture, CURRENT_CASE_TIME } from './support/current-case.mts';

const DEFINITION: LocalDataCollectionDefinition<string[]> = {
  id: 'fixture', label: 'Fixture records', legacyKey: 'fixture-legacy', schemaVersion: 1,
  maximumBytes: 1024, maximumRecords: 10, empty: () => [], acceptLegacyRoot: Array.isArray,
  normalize: value => {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('Invalid fixture.');
    return value;
  },
  version: () => 1, serialize: JSON.stringify,
  split: values => values.map((value, index) => ({ id: String(index), value })),
  join: records => records.map(record => record.value),
};
const SECOND = { ...DEFINITION, id: 'second', legacyKey: 'second-legacy' };

test('the established storage entry point preserves codec, error and preparation identity', async () => {
  const entry = await import('../frontend/src/lib/browser-local-data.ts');
  const content = await import('../frontend/src/lib/browser-local-data-content.ts');
  assert.equal(entry.BrowserLocalDataError, content.BrowserLocalDataError);
  assert.equal(entry.plaintextJsonCodec, content.plaintextJsonCodec);
  assert.equal(entry.prepareLocalDataContent, content.prepareLocalDataContent);
  assert.equal(entry.decodeLocalDataSnapshots, content.decodeLocalDataSnapshots);
});

test('reading a collection measures only text, within its limit and against its recorded size', async () => {
  const store = memoryStorage(), provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await provider.initialize([DEFINITION]);
  await provider.update(DEFINITION, () => ({ document: ['é\u2028'], result: null }));
  const { manifest } = store.collections.get(DEFINITION.id)!;
  const read = (serialize: () => unknown, changes: Partial<LocalDataCapture['manifest']> = {}) =>
    reconstructLocalDataDocument<string[]>({ ...DEFINITION, serialize: serialize as () => string }, { ...manifest, ...changes }, [{ id: '0', value: 'é\u2028' }]);
  const saved = JSON.stringify(['é\u2028']);
  assert.deepEqual(read(() => saved).document, ['é\u2028']);
  for (const value of [undefined, null, 9, {}, [saved], new String(saved)]) {
    assert.throws(() => read(() => value), { name: 'BrowserLocalDataError', code: 'INVALID_LOCAL_DATA', message: 'Fixture records did not serialise to text.' });
  }
  const widest = 'é'.repeat(DEFINITION.maximumBytes / 2);
  assert.deepEqual(read(() => widest, { serializedBytes: DEFINITION.maximumBytes }).document, ['é\u2028']);
  for (const schemaVersion of [1, 0]) {
    assert.throws(() => read(() => `${widest}a`, { schemaVersion }),
      { name: 'BrowserLocalDataError', code: 'LOCAL_DATA_QUOTA', message: 'Fixture records exceeds its 1024-byte application limit.' });
  }
  assert.throws(() => read(() => `${saved} `), { name: 'BrowserLocalDataError', code: 'LOCAL_DATA_INTEGRITY', message: 'Fixture records byte count does not match its verified manifest.' });
  assert.deepEqual(read(() => `${saved} `, { schemaVersion: 0 }).document, ['é\u2028'], 'an older format is measured only against the limit');
});

test('adapter commits construct the same valid manifest when the supplied clock is invalid', async () => {
  const store = memoryStorage();
  const provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter, now: () => new Date(NaN) });
  await provider.initialize([DEFINITION]);
  await provider.update(DEFINITION, () => ({ document: ['saved'], result: null }));
  const manifest = store.collections.get(DEFINITION.id)!.manifest;
  assert.equal(manifest.revision, 2);
  assert.ok(Number.isFinite(Date.parse(manifest.updatedAt)));
  assert.deepEqual(await provider.read(DEFINITION), ['saved']);
});

function memoryStorage() {
  const collections = new Map<string, LocalDataCapture>();
  const binaries = new Map<string, LocalDataStoredBinary>();
  const changes: LocalDataStorageCommit[] = [];
  const captures: string[][] = [];
  let beforeCommit: (() => Promise<void>) | undefined;
  let failure: Error | undefined;
  let closed = 0;
  const adapter: LocalDataStorage = {
    async manifests(ids) { return structuredClone(ids.map(id => collections.get(id)?.manifest)); },
    async capture(ids) { captures.push([...ids]); return structuredClone(ids.map(id => {
      const collection = collections.get(id);
      if (!collection) throw new BrowserLocalDataError('LOCAL_DATA_MISSING', 'Missing fixture.');
      return collection;
    })); },
    async files(collection, keys) { return structuredClone(keys.map(key => binaries.get(`${collection}/${key}`))); },
    async commit(change) {
      const before = beforeCommit; beforeCommit = undefined;
      await before?.();
      if (failure) throw failure;
      for (const [id, expected] of change.expected) if (!localDataManifestMatches(collections.get(id)?.manifest, expected)) {
        throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'Concurrent fixture change.');
      }
      changes.push(structuredClone(change));
      for (const capture of change.collections) collections.set(capture.manifest.collection, structuredClone(capture));
      for (const binary of change.binaries) {
        for (const key of binary.remove) binaries.delete(`${binary.collection}/${key}`);
        for (const record of binary.writes) binaries.set(`${binary.collection}/${record.lookupKey}`, structuredClone(record));
      }
    },
    async close() { closed++; },
  };
  return { adapter, collections, binaries, changes, captures, get closed() { return closed; },
    beforeCommit(value: () => Promise<void>) { beforeCommit = value; }, fail(value: Error) { failure = value; } };
}

test('an explicit storage adapter does not open, inspect or migrate browser storage', async () => {
  const store = memoryStorage();
  const provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter,
    indexedDB: { open: () => { throw new Error('Unexpected IndexedDB access.'); } } as unknown as IDBFactory,
    storage: { getItem: () => { throw new Error('Unexpected legacy access.'); }, setItem: () => assert.fail(), removeItem: () => assert.fail() },
  });
  const initialization = await provider.initialize([DEFINITION]);
  assert.deepEqual(initialization.retainedLegacyKeys, []);
  assert.equal(store.collections.get('fixture')?.manifest.source, 'empty');
  assert.deepEqual(await provider.read(DEFINITION), []);
  assert.equal(provider.createdDatabase, false);
  await assert.rejects(provider.restoreLegacyCopies([DEFINITION]), { code: 'LOCAL_DATA_LEGACY_UNAVAILABLE' });
  await provider.close(); assert.equal(store.closed, 1);
});

test('opening saved collections uses one verified snapshot without rewriting or caching records', async () => {
  const store = memoryStorage(), first = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await first.initialize([DEFINITION, SECOND]);
  await first.updateMany([DEFINITION, SECOND], () => ({ documents: new Map([['fixture', ['first']], ['second', ['second']]]), result: null }));
  const commits = store.changes.length;
  store.captures.length = 0;
  const reopened = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await reopened.initialize([DEFINITION, SECOND]);
  assert.deepEqual(store.captures, [['fixture', 'second']]);
  assert.equal(store.changes.length, commits);
  await first.update(SECOND, () => ({ document: ['later'], result: null }));
  assert.deepEqual([...await reopened.readMany([DEFINITION, SECOND])], [['fixture', ['first']], ['second', ['later']]]);
});

test('display revisions avoid reading records and never stand in for a verified snapshot', async () => {
  const store = memoryStorage(), provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await provider.initialize([DEFINITION, SECOND]);
  const definitions = [DEFINITION, SECOND];
  const initial = await provider.readManySnapshot(definitions);
  store.captures.length = 0;
  assert.equal(await provider.readManySnapshotIdentity(definitions), initial.identity);
  assert.deepEqual(store.captures, []);
  await provider.update(SECOND, () => ({ document: ['saved elsewhere'], result: null }));
  const latest = await provider.readManySnapshotIdentity(definitions);
  assert.notEqual(latest, initial.identity);
  assert.equal((await provider.readManySnapshot(definitions)).identity, latest);
  const collection = store.collections.get(SECOND.id)!;
  store.collections.set(SECOND.id, { ...collection, records: [] });
  assert.equal(await provider.readManySnapshotIdentity(definitions), latest);
  await assert.rejects(provider.readManySnapshot(definitions), { code: 'LOCAL_DATA_INTEGRITY' });
  store.collections.delete(SECOND.id);
  assert.equal(await provider.readManySnapshotIdentity(definitions), null);
  await provider.close();
});

test('creating a missing collection captures existing revisions together and preserves their records', async () => {
  const store = memoryStorage(), first = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await first.initialize([DEFINITION, SECOND]);
  await first.update(DEFINITION, () => ({ document: ['keep'], result: null }));
  const before = structuredClone([...store.collections]);
  store.captures.length = 0;
  const reopened = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await reopened.initialize([DEFINITION, SECOND, CAMPAIGNS_COLLECTION]);
  assert.deepEqual(store.captures, [['fixture', 'second'], ['fixture', 'second', 'campaigns']]);
  for (const [id, value] of before) assert.deepEqual(store.collections.get(id), value);
  assert.deepEqual(await reopened.read(CAMPAIGNS_COLLECTION), []);
});

test('an unlisted collection leaves saved work untouched until the exact upgrade is approved', async () => {
  const store = memoryStorage(), first = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await first.initialize([DEFINITION]);
  await first.update(DEFINITION, () => ({ document: ['keep'], result: null }));
  const before = structuredClone([...store.collections]);
  const reopened = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  const review = await reopened.initialize([DEFINITION, SECOND]).then(() => assert.fail('Expected a review'), cause => {
    assert.ok(cause instanceof BrowserLocalDataUpgradeError);
    return cause.review;
  });
  assert.deepEqual(review.added.map(item => item.id), ['second']);
  assert.deepEqual([...store.collections], before);
  await reopened.initialize([DEFINITION, SECOND], { reviewedUpgrade: review.identity });
  assert.deepEqual(await reopened.read(DEFINITION), ['keep']);
  assert.deepEqual(await reopened.read(SECOND), []);
});

test('batched initialisation rejects a corrupt later collection without changing any saved record', async () => {
  const store = memoryStorage(), first = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await first.initialize([DEFINITION, SECOND]);
  await first.update(SECOND, () => ({ document: ['retained'], result: null }));
  const invalid = store.collections.get('second')!;
  store.collections.set('second', { ...invalid, manifest: { ...invalid.manifest, digest: 'a'.repeat(43) } });
  const before = structuredClone([...store.collections]), commits = store.changes.length;
  await assert.rejects(new BrowserLocalDataProvider({ storageAdapter: store.adapter }).initialize([DEFINITION, SECOND]),
    cause => cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_INTEGRITY');
  assert.deepEqual([...store.collections], before); assert.equal(store.changes.length, commits);
});

test('adding evidence Case storage preserves previous Case metadata, manifests and file bytes exactly', async () => {
  const store = memoryStorage(), old = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await old.initialize(BROWSER_LOCAL_COLLECTIONS.filter(owner => owner.id !== 'evidence_cases'));
  const bytes = new TextEncoder().encode('previous original');
  const reference = { digestSha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length };
  const record = currentCaseFixture({ attachments: [{ ...reference, id:'original', fileName:'original.bin', mediaType:'application/octet-stream',
    source:null, observedAt:null, retainedAt:CURRENT_CASE_TIME }] });
  await old.update(CASES_COLLECTION, () => ({ document: [record], result:null }), { files:[{ reference, file:new Blob([bytes]) }] });
  const saved = structuredClone(store.collections), files = structuredClone(store.binaries);
  const upgraded = new BrowserLocalDataProvider({ storageAdapter:store.adapter, requireExistingCollections:true });
  await assert.rejects(upgraded.initialize(BROWSER_LOCAL_COLLECTIONS), { code:'LOCAL_DATA_MISSING' });
  assert.deepEqual(store.collections, saved); assert.deepEqual(store.binaries, files);
  await upgraded.initialize(BROWSER_LOCAL_COLLECTIONS, { createMissingCollections:['evidence_cases','case_views'] });
  assert.equal(store.collections.size, saved.size + 1);
  for (const [id, capture] of saved) assert.deepEqual(store.collections.get(id), capture);
  assert.deepEqual(store.binaries, files);
  assert.deepEqual(await upgraded.read(CASES_COLLECTION), [record]);
});

test('an existing evidence Case v1 manifest reopens without rewriting its compact byte count', async () => {
  const definition = BROWSER_LOCAL_COLLECTIONS.find(owner => owner.id === 'evidence_cases');
  assert.ok(definition);
  const store = memoryStorage(), original = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await original.initialize([{ ...definition, serialize: JSON.stringify }]);
  const prior = structuredClone(store.collections.get(definition.id));
  const reopened = new BrowserLocalDataProvider({ storageAdapter: store.adapter, requireExistingCollections: true });
  await reopened.initialize([definition]);
  assert.equal(store.changes.length, 1);
  assert.deepEqual(store.collections.get(definition.id), prior);
});

test('adapter updates retain the existing pure updater, full-revision conflict retry and observer isolation', async () => {
  const store = memoryStorage();
  const first = new BrowserLocalDataProvider({ storageAdapter: store.adapter, oncommit: () => { throw new Error('Observer failure.'); } });
  const second = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await first.initialize([DEFINITION]); await second.initialize([DEFINITION]);
  store.beforeCommit(async () => { await second.update(DEFINITION, current => ({ document: [...current, 'other tab'], result: null })); });
  let calls = 0;
  const result = await first.update(DEFINITION, current => { calls++; return { document: [...current, 'current tab'], result: 42 }; });
  assert.equal(calls, 2); assert.equal(result, 42);
  assert.deepEqual(await first.read(DEFINITION), ['other tab', 'current tab']);
  assert.equal(store.collections.get('fixture')?.manifest.revision, 3);
  const commits = store.changes.length;
  await first.update(DEFINITION, document => ({ document, result: null }));
  assert.equal(store.changes.length, commits);
});

for (const outcome of ['acknowledged', 'cancelled before commit', 'cancelled after commit', 'acknowledgement lost'] as const) {
  test(`reconciles concurrent workspace saves when ${outcome}`, async context => {
    // Use the same digest without an unscheduled native background completion.
    // Only fixture I/O is modelled; the provider still verifies each snapshot.
    context.mock.method(globalThis.crypto.subtle, 'digest', async (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
      assert.equal(algorithm, 'SHA-256');
      assert.ok(bytes instanceof Uint8Array);
      return Uint8Array.from(createHash('sha256').update(bytes).digest()).buffer;
    });
    await fc.assert(fc.property(fc.scheduler(), async scheduler => {
      const store = memoryStorage();
      const controller = new AbortController();
      const firstReads = deferred<void>();
      const readRevisions: number[] = [];
      let racing = false;
      const step = async (label: string) => {
        if (racing) await scheduler.schedule(Promise.resolve(), label);
      };
      const acknowledged: string[] = [];
      const providerFor = (writer: 'local' | 'peer') => new BrowserLocalDataProvider({
        now: () => new Date(CURRENT_CASE_TIME),
        storageAdapter: {
          ...store.adapter,
          async capture(ids) {
            const snapshot = await store.adapter.capture(ids);
            // Both writers actually read the same saved revision before any
            // commit; their response order, preparation and retry can vary.
            if (racing && readRevisions.length < 2) {
              readRevisions.push(snapshot[0]!.manifest.revision);
              if (readRevisions.length === 2) firstReads.resolve();
              await firstReads.promise;
            }
            await step(`${writer} snapshot ready`);
            return snapshot;
          },
          async commit(change) {
            await step(`${writer} starts the transaction`);
            await store.adapter.commit(change);
            if (racing && writer === 'local' && outcome === 'cancelled after commit') controller.abort();
            await step(`${writer} transaction reply`);
            if (racing && writer === 'local' && outcome === 'acknowledgement lost') {
              throw new BrowserLocalDataError('LOCAL_DATA_TIMEOUT', 'Fixture reply lost after the write.');
            }
          },
        },
        async prepareInBackground(...args) {
          const prepared = await prepareLocalDataContent(...args);
          await step(`${writer} preparation ready`);
          if (writer === 'local' && outcome === 'cancelled before commit') controller.abort();
          return prepared;
        },
        oncommit: () => { if (racing) acknowledged.push(writer); },
      });
      const local = providerFor('local'), peer = providerFor('peer');
      try {
        await local.initialize([DEFINITION]);
        await local.update(DEFINITION, () => ({ document: ['retained'], result: null }));
        await peer.initialize([DEFINITION]);
        const before = store.collections.get(DEFINITION.id)!.manifest.revision;
        let proposals = 0;
        const add = (entry: string) => (document: string[]) => {
          proposals++;
          return { document: [...document, entry], result: entry };
        };
        racing = true;
        const results = await scheduler.waitFor(Promise.allSettled([
          local.update(DEFINITION, add('local'), { preparation: 'background', signal: controller.signal }),
          peer.update(DEFINITION, add('peer'), { preparation: 'background' }),
        ]));
        racing = false;

        const [localResult, peerResult] = results;
        const cancelled = outcome === 'cancelled before commit';
        const unknown = outcome === 'acknowledgement lost';
        assert.deepEqual(peerResult, { status: 'fulfilled', value: 'peer' });
        if (cancelled || unknown) {
          assert.equal(localResult.status, 'rejected');
          if (cancelled) assert.equal(localResult.reason.name, 'AbortError');
          else {
            assert.equal(localResult.reason.code, 'LOCAL_DATA_COMMIT_UNKNOWN');
            await assert.rejects(local.update(DEFINITION, () => assert.fail('Do not retry an uncertain write.')), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
          }
        } else {
          assert.deepEqual(localResult, { status: 'fulfilled', value: 'local' });
        }
        assert.deepEqual(readRevisions, [before, before]);
        assert.equal(proposals, cancelled ? 2 : 3, 'Only a confirmed conflict may rerun the stale writer.');
        assert.deepEqual(acknowledged.sort(), cancelled || unknown ? ['peer'] : ['local', 'peer']);
        assert.equal(store.collections.get(DEFINITION.id)!.manifest.revision, before + (cancelled ? 1 : 2));
        assert.deepEqual((await peer.read(DEFINITION)).sort(), cancelled ? ['peer', 'retained'] : ['local', 'peer', 'retained']);
      } finally {
        await local.close();
        await peer.close();
      }
    }), fastCheckParameters(16, 0x5a_7e));
  });
}

test('multi-collection adapter updates compare unchanged dependencies and commit together', async () => {
  const store = memoryStorage();
  const provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await provider.initialize([DEFINITION, SECOND]);
  await provider.updateMany([DEFINITION, SECOND], current => ({
    documents: new Map([[DEFINITION.id, ['saved']], [SECOND.id, current.get(SECOND.id)]]), result: 'done',
  }));
  const commit = store.changes.at(-1)!;
  assert.equal(commit.expected.size, 2); assert.equal(commit.collections.length, 1);
  assert.deepEqual([...await provider.readMany([DEFINITION, SECOND])], [['fixture', ['saved']], ['second', []]]);
});

test('adapter data still passes independent digest, schema, order and decoded-record verification', async () => {
  for (const corrupt of [
    (capture: LocalDataCapture) => ({ ...capture, manifest: { ...capture.manifest, schemaVersion: 99 } }),
    (capture: LocalDataCapture) => ({ ...capture, manifest: { ...capture.manifest, digest: 'a'.repeat(43) } }),
    (capture: LocalDataCapture) => ({ ...capture, records: [{ ...capture.records[0]!, ordinal: 5 }] }),
  ]) {
    const store = memoryStorage(), provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
    await provider.initialize([DEFINITION]);
    await provider.update(DEFINITION, () => ({ document: ['saved'], result: null }));
    store.collections.set('fixture', corrupt(store.collections.get('fixture')!));
    await assert.rejects(provider.read(DEFINITION), cause => cause instanceof BrowserLocalDataError);
  }
});

test('a workspace receipt must match both the dispatched operation and its bytes before another save', async () => {
  for (const fault of ['id', 'digest'] as const) {
    const store = memoryStorage();
    let mode: 'initial' | 'wrong' | 'exact' = 'initial';
    let writes = 0, receipts = 0;
    const storageAdapter = { ...store.adapter, async commit(change: LocalDataStorageCommit) {
      if (mode === 'initial') return store.adapter.commit(change);
      let operationId = '', digest = '';
      const local = createLocalApplicationStorage('http://127.0.0.1:4321', '00000000-0000-4000-8000-000000000001', async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path === '/api/local-workspace/commit') {
          writes++;
          const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer());
          operationId = JSON.parse(new TextDecoder().decode(unzipSync(bytes)['transaction.json']!)).operationId;
          digest = createHash('sha256').update(bytes).digest('hex');
          await store.adapter.commit(change);
          throw new Error('Reply lost after commit');
        }
        assert.equal(path, '/api/local-workspace/receipt/' + operationId);
        receipts++;
        return Response.json({
          operationId: mode === 'wrong' && fault === 'id' ? '00000000-0000-4000-8000-000000000002' : operationId,
          digest: mode === 'wrong' && fault === 'digest' ? '0'.repeat(64) : digest,
        });
      });
      await local.commit(change);
    } };
    const opened = new BrowserLocalDataProvider({ storageAdapter });
    await opened.initialize([DEFINITION]);
    mode = 'wrong';
    await assert.rejects(opened.update(DEFINITION, () => ({ document: ['saved'], result: null })), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
    await assert.rejects(opened.update(DEFINITION, () => assert.fail('Must reopen first')), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
    assert.deepEqual([writes, receipts], [1, 1]);
    await opened.close();
    const fresh = new BrowserLocalDataProvider({ storageAdapter });
    await fresh.initialize([DEFINITION]);
    assert.deepEqual(await fresh.read(DEFINITION), ['saved']);
    mode = 'exact';
    await fresh.update(DEFINITION, current => ({ document: [...current, 'next'], result: null }));
    assert.deepEqual(await fresh.read(DEFINITION), ['saved', 'next']);
    assert.deepEqual([writes, receipts], [2, 2]);
    await fresh.close();
  }
});

test('unknown adapter commit outcomes block all later mutations without rerunning the updater', async () => {
  for (const failure of [new Error('Lost transport.'), new BrowserLocalDataError('LOCAL_DATA_COMMIT_UNKNOWN', 'Unknown.'), new BrowserLocalDataError('LOCAL_DATA_TIMEOUT', 'No acknowledgement.')]) {
    const store = memoryStorage(), provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
    await provider.initialize([DEFINITION, SECOND]);
    store.fail(failure);
    let calls = 0;
    await assert.rejects(provider.update(DEFINITION, current => { calls++; return { document: [...current, 'once'], result: null }; }), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
    await assert.rejects(provider.update(SECOND, current => { calls++; return { document: current, result: null }; }), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
    assert.equal(calls, 1);
  }
});

test('confirmed adapter write failures preserve drafts and allow a deliberate retry', async () => {
  const store = memoryStorage(), provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await provider.initialize([DEFINITION]);
  store.fail(new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'Insufficient space.'));
  let calls = 0;
  for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(provider.update(DEFINITION, current => {
    calls++; return { document: [...current, 'draft'], result: null };
  }), { code: 'LOCAL_DATA_QUOTA' });
  assert.equal(calls, 2); assert.deepEqual(await provider.read(DEFINITION), []);
});

test('retained file bytes and references share the adapter transaction and are verified on retrieval', async () => {
  const bytes = new TextEncoder().encode('retained fixture'), digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const reference = { digestSha256: digest, byteLength: bytes.byteLength };
  const definition = { ...DEFINITION, binaryReferences: (values: string[]) => values.length ? [reference] : [] };
  const store = memoryStorage(), provider = new BrowserLocalDataProvider({ storageAdapter: store.adapter });
  await provider.initialize([definition]);
  await provider.update(definition, () => ({ document: ['attachment'], result: null }), { files: [{ reference, file: new Blob([bytes]) }] });
  const change = store.changes.at(-1)!;
  assert.equal(change.collections.length, 1); assert.equal(change.binaries[0]?.writes.length, 1);
  assert.equal(await (await provider.readFiles(definition, [reference])).get(digest)?.text(), 'retained fixture');
  await provider.update(definition, () => ({ document: [], result: null }));
  assert.equal(store.binaries.size, 0);
  await assert.rejects(provider.readFiles(definition, [reference]), { code: 'LOCAL_DATA_BINARY_UNREFERENCED' });
});
