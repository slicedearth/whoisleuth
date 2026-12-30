import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, test, type TestContext } from 'node:test';

import { BrowserLocalDataError, BrowserLocalDataProvider, BrowserLocalDataUpgradeError, plaintextJsonCodec, type BrowserLocalDataCodec } from '../frontend/src/lib/browser-local-data.ts';
import { BROWSER_LOCAL_COLLECTIONS, CASES_COLLECTION, CASE_DRAFTS_COLLECTION, PROFILES_COLLECTION, SHORTLIST_COLLECTION, WATCHLISTS_COLLECTION, type BrowserLocalCollectionId } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { browserLocalDataCollection, createBrowserLocalDataService, initializeBrowserLocalData, readBrowserLocalData } from '../frontend/src/lib/browser-local-data-service.ts';
import { prepareBrowserWorkspaceCopy } from '../frontend/src/lib/browser-workspace-copy.ts';
import { unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import { BulkShortlistWorkspace } from '../frontend/src/lib/controllers/bulk-shortlist-workspace.ts';
import { createCaseDraftRecovery, type CaseDraftRecoveryState } from '../frontend/src/lib/controllers/case-draft-recovery.ts';
import { LookupCaseController } from '../frontend/src/lib/controllers/lookup-case-controller.ts';
import { LookupCaseWorkspace } from '../frontend/src/lib/controllers/lookup-case-workspace.ts';
import { loadLocalInvestigationSearchSession } from '../frontend/src/lib/investigation-search.ts';
import { createInvestigationSearchWorkerHandler, type SearchWorkerRequest } from '../frontend/src/lib/investigation-search-worker-model.ts';
import { unavailableNextStep } from '../frontend/src/lib/local-context-load.ts';
import { loadReviewSession } from '../frontend/src/lib/review-session.ts';
import * as shortlist from '../frontend/src/lib/shortlist.ts';
import { loadWebsiteSnapshots } from '../frontend/src/lib/website-snapshots.ts';
import { createEncryptedWorkspaceArchiveDownload, createWorkspaceArchiveDownload, prepareLocalWorkspaceArchive } from '../frontend/src/lib/workspace-archive.ts';
import { LOCAL_DATA_DATABASE_NAME } from '../packages/contracts/browser-local-storage.mts';
import { BROWSER_LOCAL_COLLECTION_MANIFEST, type NewerFormatScope } from '../packages/contracts/browser-local-collection-manifest.mts';
import type { CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import type { LocalDataCapture, LocalDataManifest } from '../packages/workspace/local-data-storage.mts';
import { MemoryStorage } from './local-data-fixture.mts';
import { LOCAL_DATA_BINARY_STORE, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_RECORD_STORE, MemoryIndexedDb } from './memory-indexeddb.mts';
import { ENCRYPTED, frozenRows, PLAIN, type FrozenWorkspace } from './support/frozen-workspace.mts';

const NEWER = { id: 'watchlists', label: 'Watchlists', records: 2, savedVersion: 99, currentVersion: WATCHLISTS_COLLECTION.schemaVersion };
/** What a newer format of each collection closes. A collection may close only itself while nothing else reads as empty, changed or complete without it. */
const CLOSES: Readonly<Record<BrowserLocalCollectionId, NewerFormatScope>> = {
  watchlists: 'section', case_views: 'section', investigation_templates: 'section',
  cases: 'workspace', case_drafts: 'workspace', brand_profiles: 'workspace', analyst_review_state: 'workspace', campaigns: 'workspace', detection_rules: 'workspace',
  relationship_observations: 'workspace', bulk_sessions: 'workspace', website_snapshots: 'workspace', shortlist: 'workspace', bulk_review: 'workspace',
  evidence_cases: 'workspace', review_session: 'workspace', ct_history: 'workspace',
};
const COLLECTION_IDS = BROWSER_LOCAL_COLLECTIONS.map(({ id }) => id as BrowserLocalCollectionId), CLOSABLE = COLLECTION_IDS.filter(id => CLOSES[id] === 'section');
const copies = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => copies.get(key) ?? null,
  setItem: (key: string, value: string) => { copies.set(key, value); }, removeItem: (key: string) => { copies.delete(key); } } });
beforeEach(() => copies.clear());

const unlocked = await unlockBrowserWorkspaceEncryption(ENCRYPTED.workspace.id, ENCRYPTED.workspace.encryption, ENCRYPTED.workspace.passphrase);
const KINDS = [['a plain', PLAIN, plaintextJsonCodec], ['an encrypted', ENCRYPTED, unlocked.codec]] as const satisfies readonly (readonly [string, FrozenWorkspace, BrowserLocalDataCodec])[];

/** Answers as the saved-work search worker does, with the same copying on the way in and out. */
class SearchWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  readonly #handle = createInvestigationSearchWorkerHandler(reply => { queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: structuredClone(reply) }))); });
  postMessage(request: SearchWorkerRequest) { this.#handle(structuredClone(request)); }
  terminate() { this.onmessage = null; }
}

/** One saved workspace, and the service that the console opens it with. */
function saved(rows: Map<string, LocalDataCapture>, codec: BrowserLocalDataCodec = plaintextJsonCodec) {
  const storage = new MemoryStorage();
  storage.held = rows;
  const provider = () => new BrowserLocalDataProvider({ storageAdapter: storage, codec, requireExistingCollections: codec !== plaintextJsonCodec });
  const service = () => createBrowserLocalDataService({ loadCollections: async () => BROWSER_LOCAL_COLLECTIONS, createProvider: provider });
  return { storage, provider, service, before: structuredClone(rows) };
}
const code = (expected: string) => (cause: unknown) => cause instanceof BrowserLocalDataError && cause.code === expected;
const change = (rows: Map<string, LocalDataCapture>, id: string, manifest: Partial<LocalDataManifest>, records = rows.get(id)!.records) =>
  rows.set(id, { manifest: { ...rows.get(id)!.manifest, ...manifest }, records });

/** The literal values that the fixed rows hold, read through the opened workspace. */
async function readsUnrelatedWork(service: ReturnType<ReturnType<typeof saved>['service']>) {
  const [record] = await service.read('cases'), profiles = await service.read('brand_profiles');
  assert.deepEqual([record?.domain, record?.brandProfileIds, record?.actions[0]?.reference], ['response-history.example', ['brand-example'], 'LEGACY-RESPONSE-42']);
  assert.deepEqual(profiles.map(({ id, name, officialDomains }) => [id, name, officialDomains]), [['brand-example', 'Example Brand', ['brand.example']]]);
  assert.deepEqual((await service.read('shortlist')).map(({ domain }) => domain), ['short.example']);
}

for (const [kind, source, codec] of KINDS) describe(`${kind} workspace`, () => {
  test('opens for changes when every section is in a format that this version reads', async () => {
    const { service: open } = saved(frozenRows(source), codec), service = open(), state = await service.initialize();
    assert.equal(state.state === 'ready' && state.initialization.readOnly, undefined);
    await readsUnrelatedWork(service);
    assert.deepEqual((await service.read('watchlists')).Review?.results.map(({ domain }) => domain), ['watched.example']);
    await service.updateMany(['shortlist'], documents => ({ documents, result: null }));
  });

  test('stays readable beside a newer Watchlist section, which is named and never answered as empty', async () => {
    const { storage, service: open, before } = saved(frozenRows(source, { newer: true }), codec);
    // The second opening finds what the first one left.
    for (let opening = 0; opening < 2; opening++) {
      const service = open(), state = await service.initialize();
      assert.deepEqual(state.state === 'ready' && [state.initialization.readOnly, state.initialization.migratedCollections], [{ newer: [NEWER], absent: [] }, []]);
      await readsUnrelatedWork(service);
      await assert.rejects(service.read('watchlists'), code('LOCAL_DATA_FUTURE_SCHEMA'));
      assert.deepEqual([storage.commits, storage.held], [0, before]);
    }
  });

  test('closes only itself, or the whole workspace, for a newer format of each collection', async () => {
    for (const id of COLLECTION_IDS) {
      const rows = frozenRows(source);
      change(rows, id, { schemaVersion: 99 });
      const { storage, service: open, before } = saved(rows, codec), service = open(), state = await service.initialize();
      if (CLOSES[id] === 'workspace') assert.equal(state.state === 'error' && state.code, 'LOCAL_DATA_FUTURE_SCHEMA', id);
      else {
        assert.deepEqual(state.state === 'ready' && state.initialization.readOnly?.newer.map(section => [section.id, section.savedVersion]), [[id, 99]], id);
        for (const other of COLLECTION_IDS) {
          if (other === id) await assert.rejects(service.read(other), code('LOCAL_DATA_FUTURE_SCHEMA'), id);
          else await service.read(other);
          await assert.rejects(service.update(other, document => ({ document, result: null })), code('LOCAL_DATA_READ_ONLY'), `${id} beside ${other}`);
        }
        await readsUnrelatedWork(service);
      }
      assert.deepEqual([storage.commits, storage.held], [0, before], id);
    }
  });

  test('names every closed section when several are newer', async () => {
    const rows = frozenRows(source);
    for (const id of CLOSABLE) change(rows, id, { schemaVersion: 99 });
    const { service: open } = saved(rows, codec), service = open(), state = await service.initialize();
    assert.deepEqual(state.state === 'ready' && new Set(state.initialization.readOnly?.newer.map(({ id }) => id)), new Set(CLOSABLE));
    await readsUnrelatedWork(service);
  });

  test('is still read-only when it opens again after a failure, and a failed read can be repeated', async () => {
    const { storage, service: open, before } = saved(frozenRows(source, { newer: true }), codec), service = open(), capture = storage.capture.bind(storage);
    const fail = async () => { throw new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'The storage did not answer.'); };
    storage.capture = fail;
    const failed = await service.initialize();
    assert.equal(failed.state === 'error' && failed.code, 'LOCAL_DATA_READ_FAILED');
    storage.capture = capture;
    const state = await service.initialize();
    assert.deepEqual(state.state === 'ready' && state.initialization.readOnly?.newer, [NEWER]);
    storage.capture = fail;
    await assert.rejects(service.read('cases'), code('LOCAL_DATA_READ_FAILED'));
    await assert.rejects(service.read('watchlists'), code('LOCAL_DATA_FUTURE_SCHEMA'), 'a closed section is not reported as a failed read');
    storage.capture = capture;
    await readsUnrelatedWork(service);
    await assert.rejects(service.update('cases', document => ({ document, result: null })), code('LOCAL_DATA_READ_ONLY'));
    assert.deepEqual([storage.commits, storage.held], [0, before]);
  });

  test('refuses every change while a newer section is closed', async () => {
    const { storage, provider: open, before } = saved(frozenRows(source, { newer: true }), codec), provider = open();
    await provider.initialize(BROWSER_LOCAL_COLLECTIONS);
    const cases = await provider.read(CASES_COLLECTION), refused = code('LOCAL_DATA_READ_ONLY');
    await assert.rejects(provider.readMany([CASES_COLLECTION, WATCHLISTS_COLLECTION]), code('LOCAL_DATA_FUTURE_SCHEMA'), 'a combined read never leaves a section out');
    let asked = 0;
    await assert.rejects(provider.update(CASES_COLLECTION, document => { asked++; return { document, result: null }; }), refused);
    await assert.rejects(provider.update(WATCHLISTS_COLLECTION, () => { asked++; return { document: {}, result: null }; }), refused);
    await assert.rejects(provider.updateMany([CASES_COLLECTION, PROFILES_COLLECTION], documents => { asked++; return { documents, result: null }; }), refused);
    assert.equal(asked, 0, 'a change is refused before its caller works on it');
    assert.deepEqual([await provider.read(CASES_COLLECTION), storage.commits, storage.held], [cases, 0, before]);
  });

  test('reads an older section beside a newer one without converting it', async () => {
    const { storage, service: open, before } = saved(frozenRows(source, { older: ['cases'], newer: true }), codec), service = open();
    assert.equal((await service.initialize()).state, 'ready');
    await readsUnrelatedWork(service);
    assert.deepEqual([storage.commits, storage.held], [0, before]);
  });

  test('converts older sections once after a review, also when the first attempt was interrupted', async () => {
    const { storage, service: open, before } = saved(frozenRows(source, { older: ['cases', 'watchlists'] }), codec);
    const commit = storage.commit.bind(storage);
    storage.commit = async () => { throw new Error('The application stopped.'); };
    const first = open(), reviewed = await first.initialize();
    assert.ok(reviewed.state === 'upgrade');
    assert.equal((await first.approveUpgrade(reviewed.review)).state, 'error');
    assert.deepEqual(storage.held, before);
    storage.commit = commit;
    const next = open(), again = await next.initialize();
    assert.ok(again.state === 'upgrade');
    assert.equal(again.review.identity, reviewed.review.identity);
    assert.equal((await next.approveUpgrade(again.review)).state, 'ready');
    assert.equal(storage.commits, 1);
    await readsUnrelatedWork(next);
    assert.deepEqual(Object.keys(await next.read('watchlists')), ['Review', 'Second']);
  });

  test('converts nothing when a newer version saved the Watchlists after the review', async () => {
    const { storage, service: open } = saved(frozenRows(source, { older: ['cases', 'watchlists'] }), codec), service = open(), reviewed = await service.initialize();
    assert.ok(reviewed.state === 'upgrade');
    storage.held.set('watchlists', frozenRows(source, { newer: true }).get('watchlists')!);
    const before = structuredClone(storage.held), state = await service.approveUpgrade(reviewed.review);
    assert.deepEqual(state.state === 'ready' && state.initialization.readOnly?.newer, [NEWER]);
    assert.deepEqual([storage.commits, storage.held], [0, before]);
  });

  test('refuses damage, another newer section and other protection as a whole, and changes nothing', async () => {
    const cases: readonly (readonly [string, string, (rows: Map<string, LocalDataCapture>) => unknown])[] = [
      ['a damaged record of another section', 'LOCAL_DATA_INTEGRITY', rows => change(rows, 'cases', {}, [])],
      ['a damaged digest of another section', 'LOCAL_DATA_INTEGRITY', rows => change(rows, 'brand_profiles', { digest: 'A'.repeat(43) })],
      ['invalid metadata of the newer section', 'LOCAL_DATA_INTEGRITY', rows => change(rows, 'watchlists', { recordCount: -1 })],
      ['metadata of the newer section that names another one', 'LOCAL_DATA_INTEGRITY', rows => change(rows, 'watchlists', { collection: 'cases' })],
      ['a format that is not a number', 'LOCAL_DATA_INTEGRITY', rows => change(rows, 'watchlists', { schemaVersion: Number.NaN })],
      ['a retired format', 'LOCAL_DATA_RETIRED_SCHEMA', rows => change(rows, 'watchlists', { schemaVersion: 1 })],
      ['newer Cases', 'LOCAL_DATA_FUTURE_SCHEMA', rows => change(rows, 'cases', { schemaVersion: 99 })],
      ['the newer section in other protection', 'LOCAL_DATA_LOCKED', rows => change(rows, 'watchlists', { codec: 'another-codec-v1' })],
      ['the newer section alone', 'LOCAL_DATA_FUTURE_SCHEMA', rows => { for (const id of [...rows.keys()]) if (id !== 'watchlists') rows.delete(id); }],
    ];
    for (const [label, expected, damage] of cases) {
      const rows = frozenRows(source, { newer: true });
      damage(rows);
      const { storage, service: open, before } = saved(rows, codec), state = await open().initialize();
      assert.equal(state.state === 'error' && state.code, expected, label);
      assert.deepEqual([storage.commits, storage.held], [0, before], label);
    }
  });

  test('does not judge the size of a newer section by the limits of this version', async () => {
    const rows = frozenRows(source, { newer: true });
    change(rows, 'watchlists', { recordCount: WATCHLISTS_COLLECTION.maximumRecords + 1, serializedBytes: WATCHLISTS_COLLECTION.maximumBytes + 1 });
    const { service: open, provider } = saved(rows, codec), service = open(), state = await service.initialize();
    assert.equal(state.state === 'ready' && state.initialization.readOnly?.newer[0]?.records, WATCHLISTS_COLLECTION.maximumRecords + 1);
    await readsUnrelatedWork(service);
    const reader = provider();
    await reader.initialize(BROWSER_LOCAL_COLLECTIONS);
    const footprint = await reader.readFootprint();
    assert.deepEqual(footprint.filter(({ newerVersion }) => newerVersion !== undefined).map(({ id, newerVersion, recorded }) => [id, newerVersion, recorded]),
      [['watchlists', 99, { count: WATCHLISTS_COLLECTION.maximumRecords + 1, bytes: WATCHLISTS_COLLECTION.maximumBytes + 1 }]]);
  });

  test('has no encrypted copy that would leave the newer section out', async () => {
    const { provider: open } = saved(frozenRows(source, { newer: true }), codec), provider = open();
    await provider.initialize(BROWSER_LOCAL_COLLECTIONS);
    await assert.rejects(prepareBrowserWorkspaceCopy(provider, BROWSER_LOCAL_COLLECTIONS), code('LOCAL_DATA_FUTURE_SCHEMA'));
  });
});

test('an encrypted workspace always holds every section, so one that is not saved closes it', async () => {
  const rows = frozenRows(ENCRYPTED, { newer: true });
  rows.delete('brand_profiles');
  const state = await saved(rows, unlocked.codec).service().initialize();
  assert.equal(state.state === 'error' && state.code, 'LOCAL_DATA_MISSING');
});

test('each collection states what a newer format closes', () => {
  assert.deepEqual(Object.fromEntries(BROWSER_LOCAL_COLLECTION_MANIFEST.map(({ id, newerFormatCloses }) => [id, newerFormatCloses])), CLOSES);
});

describe('in browser storage', () => {
  /** The object stores as a browser holds them, from the fixed rows. */
  function browser(t: TestContext, rows: Map<string, LocalDataCapture>, codec: BrowserLocalDataCodec = plaintextJsonCodec) {
    const indexedDB = new MemoryIndexedDb();
    for (const [name, value] of Object.entries({ indexedDB, IDBKeyRange: MemoryIndexedDb.IDBKeyRange, sessionStorage: { getItem: () => null } })) {
      Object.defineProperty(globalThis, name, { configurable: true, value });
      t.after(() => { Reflect.deleteProperty(globalThis, name); });
    }
    const captures = [...rows.values()];
    indexedDB.databases.set(LOCAL_DATA_DATABASE_NAME, new Map<string, Record<string, unknown>[]>([[LOCAL_DATA_MANIFEST_STORE, captures.map(({ manifest }) => ({ ...manifest }))],
      [LOCAL_DATA_RECORD_STORE, captures.flatMap(({ records }) => records.map(record => ({ ...record })))], [LOCAL_DATA_BINARY_STORE, []]]));
    const provider = () => new BrowserLocalDataProvider({ indexedDB: indexedDB as unknown as IDBFactory, storage: localStorage, codec, requireExistingCollections: codec !== plaintextJsonCodec });
    return { indexedDB, provider, before: structuredClone(indexedDB.databases) };
  }

  test('older browser copies are neither read into the workspace nor replaced', async t => {
    const { indexedDB, provider: open, before } = browser(t, frozenRows(PLAIN, { newer: true })), provider = open();
    copies.set(WATCHLISTS_COLLECTION.legacyKey, 'an unread copy');
    await provider.initialize(BROWSER_LOCAL_COLLECTIONS);
    await assert.rejects(provider.restoreLegacyCopies([CASES_COLLECTION, SHORTLIST_COLLECTION]), code('LOCAL_DATA_READ_ONLY'));
    assert.deepEqual([[...copies], indexedDB.writes, indexedDB.databases], [[[WATCHLISTS_COLLECTION.legacyKey, 'an unread copy']], 0, before]);
  });

  test('a section that is not saved is named, and is neither added nor answered as empty', async t => {
    const rows = frozenRows(PLAIN, { newer: true });
    rows.delete('brand_profiles');
    const { indexedDB, provider: open, before } = browser(t, rows), provider = open();
    assert.deepEqual((await provider.initialize(BROWSER_LOCAL_COLLECTIONS)).readOnly, { newer: [NEWER], absent: [{ id: 'brand_profiles', label: PROFILES_COLLECTION.label }] });
    await assert.rejects(provider.read(PROFILES_COLLECTION), code('LOCAL_DATA_READ_ONLY'));
    await assert.rejects(provider.read(WATCHLISTS_COLLECTION), code('LOCAL_DATA_FUTURE_SCHEMA'));
    assert.equal((await provider.read(CASES_COLLECTION)).length, 1);
    assert.deepEqual([indexedDB.writes, indexedDB.databases], [0, before]);
  });

  test('a newer copy that was never saved in the workspace is refused as a whole, because nothing here can be told apart from it', async t => {
    const rows = frozenRows(PLAIN);
    rows.delete('watchlists');
    const { indexedDB, provider, before } = browser(t, rows), copy = JSON.stringify({ schema: 'whoisleuth.watchlists', version: 99, watchlists: {} });
    copies.set(WATCHLISTS_COLLECTION.legacyKey, copy);
    await assert.rejects(provider().initialize(BROWSER_LOCAL_COLLECTIONS), code('LOCAL_DATA_FUTURE_SCHEMA'));
    assert.deepEqual([[...copies.values()], indexedDB.writes, indexedDB.databases], [[copy], 0, before]);
  });

  test('records without the metadata of their section are still damage', async t => {
    const { indexedDB, provider, before } = browser(t, frozenRows(PLAIN, { newer: true }));
    for (const databases of [indexedDB.databases, before]) {
      const manifests = databases.get(LOCAL_DATA_DATABASE_NAME)!.get(LOCAL_DATA_MANIFEST_STORE)!;
      manifests.splice(manifests.findIndex(({ collection }) => collection === 'cases'), 1);
    }
    await assert.rejects(provider().initialize(BROWSER_LOCAL_COLLECTIONS), code('LOCAL_DATA_INTEGRITY'));
    assert.deepEqual([indexedDB.writes, indexedDB.databases], [0, before]);
  });

  test('a conversion that stops while it is written leaves the older sections, and is reviewed again', async t => {
    const { indexedDB, provider, before } = browser(t, frozenRows(PLAIN, { older: ['cases', 'watchlists'] }));
    const approve = async () => {
      const workspace = provider(), review = await workspace.initialize(BROWSER_LOCAL_COLLECTIONS).then(() => null, (cause: unknown) => cause instanceof BrowserLocalDataUpgradeError ? cause.review : null);
      assert.ok(review);
      await workspace.initialize(BROWSER_LOCAL_COLLECTIONS, { reviewedUpgrade: review.identity });
      return workspace;
    };
    indexedDB.onsave = step => { if (step === 'writing') { indexedDB.onsave = null; throw new DOMException('The storage is full.', 'QuotaExceededError'); } };
    await assert.rejects(approve());
    assert.equal(indexedDB.onsave, null, 'the save was reached');
    assert.deepEqual([indexedDB.writes, indexedDB.databases], [0, before]);
    assert.deepEqual(Object.keys(await (await approve()).read(WATCHLISTS_COLLECTION)), ['Review', 'Second']);
  });

  for (const [kind, source, codec] of KINDS) test(`${kind} workspace still gives the original files of its Cases, byte for byte, while a section is closed`, async t => {
    const { indexedDB, provider: open } = browser(t, frozenRows(source), codec), content = 'original fixture bytes', editor = open();
    const reference = { digestSha256: `sha256:${createHash('sha256').update(content).digest('hex')}`, byteLength: content.length };
    const attachment: CaseAttachment = { ...reference, id: 'original-one', fileName: 'notice.bin', mediaType: 'application/octet-stream', source: null, observedAt: null, retainedAt: '2026-08-02T00:00:00.000Z' };
    await editor.initialize(BROWSER_LOCAL_COLLECTIONS);
    await editor.update(CASES_COLLECTION, ([record]) => ({ document: [{ ...record!, attachments: [attachment] }], result: null }), { files: [{ reference, file: new Blob([content]) }] });
    const manifests = indexedDB.databases.get(LOCAL_DATA_DATABASE_NAME)!.get(LOCAL_DATA_MANIFEST_STORE)!, position = manifests.findIndex(({ collection }) => collection === 'watchlists');
    manifests[position] = { ...manifests[position], schemaVersion: 99 };
    const before = structuredClone(indexedDB.databases), writes = indexedDB.writes, provider = open();
    assert.equal(before.get(LOCAL_DATA_DATABASE_NAME)!.get(LOCAL_DATA_BINARY_STORE)!.length, 1);
    assert.equal((await provider.initialize(BROWSER_LOCAL_COLLECTIONS)).readOnly?.newer[0]?.id, 'watchlists');
    assert.equal(await (await provider.readFiles(CASES_COLLECTION, [reference])).get(reference.digestSha256)?.text(), content);
    const footprint = new Map((await provider.readFootprint()).map(item => [item.id, item.referencedOriginals]));
    assert.deepEqual([footprint.get('cases'), footprint.get('evidence_cases')], [{ count: 1, bytes: content.length }, { count: 0, bytes: 0 }]);
    // Neither removing the reference nor saving the same file again reaches the storage.
    await assert.rejects(provider.update(CASES_COLLECTION, () => ({ document: [], result: null })), code('LOCAL_DATA_READ_ONLY'));
    await assert.rejects(provider.update(CASES_COLLECTION, document => ({ document, result: null }), { files: [{ reference, file: new Blob([content]) }] }), code('LOCAL_DATA_READ_ONLY'));
    assert.deepEqual([indexedDB.writes, indexedDB.databases], [writes, before]);
  });

  test('original files of a section that is not saved are refused, and never counted as none', async t => {
    const rows = frozenRows(PLAIN, { newer: true });
    rows.delete('evidence_cases');
    const { indexedDB, provider: open, before } = browser(t, rows), provider = open();
    await provider.initialize(BROWSER_LOCAL_COLLECTIONS);
    await assert.rejects(provider.readFiles(await browserLocalDataCollection('evidence_cases'), [{ digestSha256: `sha256:${'0'.repeat(64)}`, byteLength: 1 }]), code('LOCAL_DATA_READ_ONLY'));
    assert.equal((await provider.readFootprint()).find(({ id }) => id === 'evidence_cases')?.referencedOriginals, null);
    assert.deepEqual([indexedDB.writes, indexedDB.databases], [0, before]);
  });

  test('the console prepares no backup, restores nothing and says what it cannot read', async t => {
    const rows = frozenRows(PLAIN, { newer: true });
    for (const id of CLOSABLE) change(rows, id, { schemaVersion: 99 });
    const unsaved = ['relationship_observations', 'shortlist', 'evidence_cases', 'review_session', 'website_snapshots'] as const;
    for (const id of unsaved) rows.delete(id);
    const { indexedDB, before } = browser(t, rows);
    copies.set('whois-rdap-theme', 'dark');
    assert.deepEqual((await initializeBrowserLocalData()).state, 'ready');
    assert.equal((await readBrowserLocalData('cases'))[0]?.domain, 'response-history.example');
    await assert.rejects(createWorkspaceArchiveDownload(), code('LOCAL_DATA_FUTURE_SCHEMA'));
    await assert.rejects(createEncryptedWorkspaceArchiveDownload('a separate backup phrase'), code('LOCAL_DATA_FUTURE_SCHEMA'));
    const restore = await prepareLocalWorkspaceArchive(JSON.parse(readFileSync(new URL('./fixtures/case-lifecycle/workspace-archive-v10-case-v24-empty-current.json', import.meta.url), 'utf8')));
    for (const sections of [['settings'], ['cases']]) {
      await assert.rejects(restore.preview(sections), code('LOCAL_DATA_FUTURE_SCHEMA'));
      await assert.rejects(restore.merge(sections), code('LOCAL_DATA_FUTURE_SCHEMA'));
    }

    // Saved-work search answers from what it could read, and names the section that it could not.
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: SearchWorker });
    t.after(() => { Reflect.deleteProperty(globalThis, 'Worker'); });
    const search = await loadLocalInvestigationSearchSession();
    assert.deepEqual([search.summary.state, search.summary.sources.cases.state, search.summary.sources.relationshipObservations.state], ['ready', 'supported', 'unavailable']);
    assert.ok((await search.search('response-history.example')).totalMatches > 0);
    assert.equal((await search.search('watched.example')).totalMatches, 0, 'the unread list is not searched');
    search.dispose();

    // Another attempt is suggested only for what may still be read.
    const retry = (ids: readonly string[]) => `Reload for ${ids.join()}.`;
    assert.equal(unavailableNextStep(['cases'], retry), 'Reload for cases.');
    for (const id of [...CLOSABLE, ...unsaved]) assert.doesNotMatch(unavailableNextStep([id], retry), /reload/iu, id);
    for (const read of [() => readBrowserLocalData('evidence_cases'), loadReviewSession, loadWebsiteSnapshots]) await assert.rejects(read(), code('LOCAL_DATA_READ_ONLY'));
    assert.match(unavailableNextStep(['cases', 'watchlists'], retry), /^Reload for cases\. .*\(Watchlists\)/u);
    const bulk = new BulkShortlistWorkspace({ loadStorage: async () => shortlist, publish: () => {}, confirm: () => true, registerUndo: () => assert.fail('nothing was changed to undo') });
    await bulk.clear();
    assert.deepEqual([bulk.state.sourceState, bulk.state.records], ['unavailable', []]);
    assert.match(bulk.state.status, /^The shortlist is unavailable\. /u);
    assert.doesNotMatch(bulk.state.status, /reload/iu);
    assert.deepEqual([[...copies], indexedDB.writes, indexedDB.databases], [[['whois-rdap-theme', 'dark']], 0, before]);
  });
});

test('an unfinished Case form says that it is only on the page, and keeps its values', async () => {
  const { provider: open } = saved(frozenRows(PLAIN, { newer: true })), provider = open();
  await provider.initialize(BROWSER_LOCAL_COLLECTIONS);
  let fields = { summary: '' }, state: CaseDraftRecoveryState | undefined, unprotected = false;
  const draft = createCaseDraftRecovery({ caseId: 'case-v12-response', form: 'decision', uuid: () => 'draft-one', readFields: () => fields,
    restoreFields: () => assert.fail('nothing was saved to restore'), resetFields: () => { fields = { summary: '' }; },
    notify: (next, unsafe) => { state = next; unprotected = unsafe; },
    storage: { read: () => provider.read(CASE_DRAFTS_COLLECTION), update: async edit => { await provider.update(CASE_DRAFTS_COLLECTION, document => ({ document: edit(document), result: null })); } } });
  await draft.refresh();
  fields = { summary: 'Unfinished observation' };
  draft.changed();
  await assert.rejects(draft.flush(), code('LOCAL_DATA_READ_ONLY'));
  // The saved drafts can be read, so only the save has no other attempt.
  assert.deepEqual([state?.status, state?.readClosed, unprotected, fields.summary], ['read_only', false, true, 'Unfinished observation']);
  assert.match(state?.message ?? '', /read-only.*only on this page/su);
});

test('one read-only opening keeps closed, unsaved, readable and failing sections apart', async () => {
  const rows = frozenRows(PLAIN, { newer: true });
  rows.delete('case_drafts');
  const { storage, provider: open, before } = saved(rows), provider = open(), capture = storage.capture.bind(storage);
  const { readOnly } = await provider.initialize(BROWSER_LOCAL_COLLECTIONS);
  assert.deepEqual([readOnly?.newer.map(({ id }) => id), readOnly?.absent.map(({ id }) => id)], [['watchlists'], ['case_drafts']]);
  const unused = async () => assert.fail('no other change is tried');
  let drafts: CaseDraftRecoveryState | undefined;
  const recovery = createCaseDraftRecovery({ caseId: 'case-v12-response', form: 'decision', readFields: () => ({}), restoreFields: () => {}, resetFields: () => {},
    notify: next => { drafts = next; }, storage: { read: () => provider.read(CASE_DRAFTS_COLLECTION), update: unused } });
  const controller = new LookupCaseController({ addNote: unused, edit: unused, getForDomain: async domain => (await provider.read(CASES_COLLECTION)).filter(record => record.domain === domain),
    open: async () => provider.update(CASES_COLLECTION, () => assert.fail('a refused save prepares nothing')) });
  const lookup = new LookupCaseWorkspace({ controller, context: () => ({ domain: 'response-history.example', revision: 1 }), publish: () => {}, select: () => {} });
  const shown = async () => {
    await Promise.all([recovery.refresh(), lookup.refresh()]);
    return [drafts?.readClosed, lookup.state.sourceState, lookup.state.record?.id];
  };
  assert.deepEqual(await shown(), [true, 'ready', 'case-v12-response']);
  assert.match(drafts?.readError ?? '', /not saved in this workspace/u);

  // A failed read of the Cases can be tried again. The drafts stay closed throughout.
  storage.capture = async () => { throw new BrowserLocalDataError('LOCAL_DATA_READ_FAILED', 'The storage did not answer.'); };
  assert.deepEqual(await shown(), [true, 'unavailable', undefined]);
  storage.capture = capture;
  assert.deepEqual(await shown(), [true, 'ready', 'case-v12-response']);

  // A refused save says why, and does not make the Case that was read look unreadable.
  assert.equal(await lookup.perform(() => controller.open('response-history.example', { capturedAt: null }, 'fast')), 'rejected');
  assert.deepEqual([lookup.state.sourceState, lookup.state.record?.id], ['ready', 'case-v12-response']);
  assert.match(lookup.state.status, /read-only/u);
  assert.deepEqual([storage.commits, storage.held], [0, before]);
});
