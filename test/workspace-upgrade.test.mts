import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, test, type TestContext } from 'node:test';

import { BrowserLocalDataError, BrowserLocalDataProvider, BrowserLocalDataUpgradeError, plaintextJsonCodec, type AnyLocalDataCollectionDefinition,
  type BrowserLocalDataCodec, type BrowserLocalDataUpgradeReview } from '../frontend/src/lib/browser-local-data.ts';
import { ANALYST_REVIEW_STATE_COLLECTION, BROWSER_LOCAL_COLLECTIONS, CASES_COLLECTION, CASE_VIEWS_COLLECTION, SHORTLIST_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { approveBrowserLocalDataUpgrade, createBrowserLocalDataService, initializeBrowserLocalData, readBrowserLocalData } from '../frontend/src/lib/browser-local-data-service.ts';
import { createBrowserWorkspaceEncryption, unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption.ts';
import { createUpgradeBackupDownload, decryptLocalWorkspaceArchive } from '../frontend/src/lib/workspace-archive.ts';
import { BROWSER_LOCAL_COLLECTION_MANIFEST } from '../packages/contracts/browser-local-collection-manifest.mts';
import { SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS } from '../packages/contracts/case-portability.mts';
import { WATCHLIST_EXCHANGE_VERSION, WATCHLIST_EXPORT_SUPPORTED_VERSIONS } from '../packages/contracts/workspace-portability.mts';
import { analystReviewMaterialFingerprint, analystReviewSubjectKey } from '../packages/monitoring/analyst-review-state.mts';
import { readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { WORKSPACE_RELEASES, workspaceRelease, type WorkspaceRelease } from '../packages/workspace/workspace-releases.mts';
import { backupOpensIn, narrowsWhenAdded, openingNeedsReview, releaseLeftBehind, wayBack, workspaceAccess, type SavedCollectionFormat, type WayBack,
  type WorkspaceAccess } from '../packages/workspace/workspace-upgrade.mts';
import type { LocalDataCapture, LocalDataStorageCommit } from '../packages/workspace/local-data-storage.mts';
import { MemoryStorage } from './local-data-fixture.mts';
import { LOCAL_DATA_BINARY_STORE, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_RECORD_STORE, MemoryIndexedDb } from './memory-indexeddb.mts';
import { currentCaseFixture } from './support/current-case.mts';
import { earlierWatchlists, LISTS_7, type SavedLists } from './support/earlier-watchlists.mts';

const NOW = '2026-07-19T02:00:00.000Z', LATER = '2026-08-01T00:00:00.000Z';
const PASSPHRASE = 'synthetic workspace fixture phrase', WORKSPACE = '00000000-0000-4000-8000-000000000001';
const SUBJECT = ['case', 'case-one', 'case-one', 'review.example'];
const DECISION = { subjectKey: analystReviewSubjectKey('case', SUBJECT), evidenceFamily: 'case' as const, reviewedFingerprint: analystReviewMaterialFingerprint(SUBJECT),
  disposition: 'resolved' as const, rationale: 'Reviewed', reviewedAt: NOW, reviewDueAt: null, expiresAt: null, caseIds: [], campaignIds: [], history: [], historyOmitted: 0 };

/** Only what the theme, the active Brand and an older browser copy are read from. */
const preferences = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => preferences.get(key) ?? null,
  setItem: (key: string, value: string) => { preferences.set(key, value); }, removeItem: (key: string) => { preferences.delete(key); } } });
beforeEach(() => preferences.clear());

async function saveLists(storage: MemoryStorage, lists: SavedLists, schemaVersion = 7, codec: BrowserLocalDataCodec = plaintextJsonCodec) {
  const earlier = await earlierWatchlists(lists, schemaVersion, codec);
  storage.edit(({ manifest }) => ({ manifest: { ...manifest, ...earlier.manifest, revision: manifest.revision + 1 }, records: earlier.records }));
}

/** A workspace with a Case, a saved view, a decision and the given lists, and the service that the console opens it with. */
async function earlierWorkspace(options: Readonly<{ lists?: SavedLists; version?: number; codec?: BrowserLocalDataCodec; empty?: boolean; without?: string }> = {}) {
  const storage = new MemoryStorage(), codec = options.codec ?? plaintextJsonCodec;
  const provider = () => new BrowserLocalDataProvider({ storageAdapter: storage, codec, requireExistingCollections: codec !== plaintextJsonCodec && storage.held.size > 0 });
  const writer = provider();
  await writer.initialize(BROWSER_LOCAL_COLLECTIONS);
  if (!options.empty) {
    await writer.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
    await writer.update(SHORTLIST_COLLECTION, () => ({ document: SHORTLIST_COLLECTION.normalize([{ domain: 'short.example', savedAt: NOW }]), result: null }));
    await writer.update(CASE_VIEWS_COLLECTION, document => ({ document: { ...document, views: [{ id: 'first-view', name: 'Review next',
      filters: { status: '' as const, disposition: '' as const, search: '', sort: 'updated' as const }, createdAt: NOW, updatedAt: NOW }] }, result: null }));
    await writer.update(ANALYST_REVIEW_STATE_COLLECTION, document => ({ document: { ...document, records: [{ ...DECISION }] }, result: null }));
  }
  await saveLists(storage, options.lists ?? LISTS_7, options.version ?? 7, codec);
  if (options.without) storage.held.delete(options.without);
  storage.commits = 0;
  const service = createBrowserLocalDataService({ loadCollections: async () => BROWSER_LOCAL_COLLECTIONS, createProvider: provider });
  return { storage, service, saved: structuredClone(storage.held) };
}

function reviewOf(state: ReturnType<ReturnType<typeof createBrowserLocalDataService>['state']>): BrowserLocalDataUpgradeReview {
  assert.equal(state.state, 'upgrade', state.state === 'error' ? state.detail : state.state);
  return state.review;
}
const conversions = (review: BrowserLocalDataUpgradeReview) => review.collections.filter(({ savedVersion, currentVersion }) => savedVersion !== currentVersion)
  .map(({ id, records, savedVersion, currentVersion }) => [id, records, savedVersion, currentVersion]);

describe('the rule for a review', () => {
  const saved = (id: string, records: number, savedVersion: number | null, currentVersion = savedVersion ?? 1): SavedCollectionFormat => ({ id, records, savedVersion, currentVersion });
  const lists = { id: 'watchlists', currentVersion: 9 };

  test('asks when saved work would no longer open in the earlier version, and never about a new, current or empty workspace', () => {
    const cases = saved('cases', 1, 24), older = saved('watchlists', 0, 7, 9);
    for (const [expected, collections, absent] of [
      [true, [cases, older], []], [true, [cases], [lists]], [true, [saved('cases', 1, 12, 24)], []], [true, [saved('cases', 1, null, 24)], []],
      [false, [], [lists]], [false, [saved('cases', 0, 24), older], []], [false, [saved('cases', 0, 24)], [lists]],
      [true, [cases, saved('watchlists', 3, 9)], [{ id: 'unlisted', currentVersion: 1 }]],
      [false, [cases, saved('watchlists', 3, 9)], []], [false, [cases, saved('watchlists', 3, 9)], [{ id: 'campaigns', currentVersion: 1 }]],
    ] satisfies [boolean, SavedCollectionFormat[], { id: string; currentVersion: number }[]][]) {
      assert.equal(openingNeedsReview(collections, absent), expected, JSON.stringify([collections, absent]));
    }
  });
});

describe('what a published release does with a workspace', () => {
  const saved = (id: string, records: number, savedVersion: number | null, currentVersion = savedVersion ?? 1): SavedCollectionFormat => ({ id, records, savedVersion, currentVersion });
  const lists = { id: 'watchlists', currentVersion: 9 }, earlier = workspaceRelease('2.14'), current = workspaceRelease('3.0');
  const access = (release: WorkspaceRelease | null, formats: Readonly<Record<string, number | null>>) =>
    workspaceAccess(release, Object.entries(formats).map(([id, version]) => ({ id, version })));

  test('2.14 is recorded with the formats that it was published with', () => {
    // Written out here, so a later format can change neither copy unnoticed.
    assert.deepEqual(earlier, {
      id: '2.14', closesAlone: [], archive: [5, 10],
      collections: { evidence_cases: [1, 1], review_session: [1, 2], case_drafts: [1, 1], case_views: [1, 1], cases: [12, 24], campaigns: [1, 1], brand_profiles: [6, 12],
        watchlists: [2, 7], shortlist: [3, 3], ct_history: [3, 3], detection_rules: [1, 2], relationship_observations: [1, 2], bulk_sessions: [4, 8],
        website_snapshots: [4, 6], investigation_templates: [2, 3], bulk_review: [1, 2], analyst_review_state: [1, 2] },
      sections: { cases: [12, 24], campaigns: [1, 1], brandProfiles: [6, 12], watchlists: [2, 7], shortlist: [3, 3], detectionRules: [1, 2], relationshipObservations: [1, 2],
        bulkSessions: [4, 8], websiteSnapshots: [4, 6], investigationTemplates: [2, 3], bulkReview: [1, 2], analystReviewState: [1, 1], caseViews: [1, 1] },
    });
  });

  test('the entry of this version names exactly what it reads', async () => {
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const own = workspaceRelease(version.split('.').slice(0, 2).join('.')) ?? WORKSPACE_RELEASES.at(-1)!;
    assert.deepEqual(own.collections, Object.fromEntries(BROWSER_LOCAL_COLLECTION_MANIFEST.map(({ id, minimumReadableVersion, schemaVersion }) => [id, [minimumReadableVersion, schemaVersion]])),
      'A release that reads another format needs its own entry. A published entry stays as it is.');
    assert.deepEqual(new Set(own.closesAlone), new Set(BROWSER_LOCAL_COLLECTION_MANIFEST.filter(({ newerFormatCloses }) => newerFormatCloses === 'section').map(({ id }) => id)));
    assert.deepEqual(own.archive, [SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS[0], SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.at(-1)]);
    assert.deepEqual(own.sections.watchlists, [WATCHLIST_EXPORT_SUPPORTED_VERSIONS[0], WATCHLIST_EXPORT_SUPPORTED_VERSIONS.at(-1)]);
    const formats = BROWSER_LOCAL_COLLECTION_MANIFEST.map(({ id, schemaVersion }) => saved(id, 1, schemaVersion));
    assert.equal(backupOpensIn(own, formats), WATCHLIST_EXPORT_SUPPORTED_VERSIONS.includes(WATCHLISTS_COLLECTION.schemaVersion));
    assert.equal(backupOpensIn(own, formats.map(format => format.id === 'watchlists' ? saved('watchlists', 1, WATCHLIST_EXCHANGE_VERSION) : format)), true);
  });

  test('separates editing, converting, reading only and refusing', () => {
    for (const [release, formats, expected] of [
      [earlier, { cases: 24, watchlists: 7 }, 'edit'], [earlier, { cases: 12, watchlists: 7 }, 'convert'], [earlier, {}, 'edit'],
      // Any newer format closes all of 2.14, and one that is too old closes any release.
      [earlier, { cases: 24, watchlists: 8 }, 'refused'], [earlier, { cases: 25 }, 'refused'], [earlier, { cases: 11 }, 'refused'], [current, { cases: 11, watchlists: 9 }, 'refused'],
      [current, { cases: 24, watchlists: 9 }, 'edit'], [current, { cases: 24, watchlists: 7 }, 'convert'], [current, { cases: 25, watchlists: 9 }, 'refused'],
      // Only these sections stay closed on their own, beside something that opens. Then nothing older is converted either.
      [current, { cases: 24, watchlists: 10 }, 'read'], [current, { cases: 12, case_views: 2 }, 'read'], [current, { cases: 24, investigation_templates: 4 }, 'read'],
      [current, { watchlists: 10 }, 'refused'], [current, { cases: 25, watchlists: 10 }, 'refused'], [current, { cases: 24, watchlists: 10, brand_profiles: 13 }, 'refused'],
      // Nothing is guessed.
      [current, { cases: null }, 'refused'], [current, { cases: 24, unlisted: 1 }, 'refused'], [current, { cases: 24, constructor: 1 }, 'refused'],
      [current, { cases: 24.5 }, 'refused'], [current, { cases: Number.NaN }, 'refused'], [workspaceRelease('9.9'), { cases: 24 }, 'refused'], [workspaceRelease(undefined), {}, 'refused'],
    ] satisfies [WorkspaceRelease | null, Record<string, number | null>, WorkspaceAccess][]) assert.equal(access(release, formats), expected, JSON.stringify([release?.id, formats]));
  });

  test('says what an opening takes from a release, and names the newest one that is left behind', () => {
    const cases = saved('cases', 1, 24);
    assert.deepEqual([releaseLeftBehind([cases, lists])?.id, releaseLeftBehind([cases])], ['2.14', null]);
    // A format after 3.0 leaves 3.0 behind, which then reads the rest of the workspace.
    const later = { id: 'watchlists', currentVersion: 10 };
    assert.equal(releaseLeftBehind([cases, later])?.id, '3.0');
    for (const [release, collections, absent, expected] of [
      [earlier, [cases], [lists], 'closed'], [earlier, [cases, saved('watchlists', 1, 7, 9)], [], 'closed'], [earlier, [saved('cases', 1, 12, 24)], [], 'kept'],
      [earlier, [saved('cases', 1, 11, 24)], [lists], 'unknown'], [earlier, [cases, saved('watchlists', 1, 9)], [], 'unknown'], [earlier, [cases, saved('watchlists', 1, null, 9)], [], 'unknown'],
      [current, [cases, saved('watchlists', 1, 7, 9)], [], 'kept'], [current, [cases], [later], 'read'], [current, [cases, saved('watchlists', 1, 10)], [], 'kept'],
      [current, [cases], [{ id: 'unlisted', currentVersion: 1 }], 'closed'], [null, [cases], [], 'unknown'],
    ] satisfies [WorkspaceRelease | null, SavedCollectionFormat[], { id: string; currentVersion: number }[], WayBack][]) {
      assert.equal(wayBack(release, collections, absent), expected, JSON.stringify([release?.id, collections, absent]));
    }
    assert.deepEqual([lists, later, { id: 'cases', currentVersion: 24 }, { id: 'unlisted', currentVersion: 1 }].map(narrowsWhenAdded), [true, true, false, true]);
  });

  test('offers a backup only to a release that imports every section of it', () => {
    for (const [release, collections, expected] of [
      [earlier, [saved('cases', 1, 12, 24), saved('watchlists', 1, 7, 9)], true],
      // A list that was never saved is an empty section. A saved one is never rewritten in an older format.
      [earlier, [saved('cases', 1, 24)], true], [earlier, [saved('watchlists', 0, 9)], true], [earlier, [saved('watchlists', 1, 8, 9)], false], [earlier, [saved('watchlists', 1, null, 9)], false],
      [current, [saved('watchlists', 1, 8, 9)], true], [current, [saved('watchlists', 1, 10)], false],
      [earlier, [saved('cases', 1, 24), saved('unlisted', 1, 1)], false], [null, [saved('cases', 1, 24)], false],
    ] satisfies [WorkspaceRelease | null, SavedCollectionFormat[], boolean][]) assert.equal(backupOpensIn(release, collections), expected, JSON.stringify([release?.id, collections]));
    const written = { cases: 24, campaigns: 1, brandProfiles: 12, watchlists: 9, shortlist: 3, detectionRules: 2, relationshipObservations: 2, bulkSessions: 8,
      websiteSnapshots: 6, investigationTemplates: 3, bulkReview: 2, analystReviewState: 1, caseViews: 1 }, { caseViews, ...without } = written;
    assert.equal(backupOpensIn(earlier, [], written), true);
    // A newer, additional or missing section makes that release refuse or skip part of the file.
    for (const sections of [{ ...written, cases: 25 }, { ...written, later: caseViews }, without]) assert.equal(backupOpensIn(earlier, [], sections), false, JSON.stringify(sections));
  });
});

describe('opening a workspace that 2.14 saved', () => {
  test('changes nothing and refuses every reader until the exact review is approved, then converts once', async () => {
    const { storage, service, saved } = await earlierWorkspace();
    const review = reviewOf(await service.initialize());
    assert.deepEqual(conversions(review), [['watchlists', 2, 7, WATCHLISTS_COLLECTION.schemaVersion]]);
    assert.deepEqual([review.encrypted, review.added, review.collections.find(({ id }) => id === 'cases')?.records], [false, [], 1]);
    await assert.rejects(service.read('cases'), BrowserLocalDataUpgradeError);
    await assert.rejects(service.updateMany(['shortlist'], documents => ({ documents, result: null })), BrowserLocalDataUpgradeError);
    assert.deepEqual([storage.commits, storage.held], [0, saved]);

    assert.equal((await service.approveUpgrade(review)).state, 'ready');
    assert.equal(storage.commits, 1);
    assert.equal(storage.held.get('watchlists')?.manifest.schemaVersion, WATCHLISTS_COLLECTION.schemaVersion);
    assert.deepEqual(storage.held.get('cases'), saved.get('cases'));
    const lists = await service.read('watchlists');
    assert.deepEqual(Object.keys(lists), ['Review', 'Second']);
    assert.equal(lists.Review?.history[0]?.changes[0]?.before, 'Earlier registrar');

    const reopened = createBrowserLocalDataService({ loadCollections: async () => BROWSER_LOCAL_COLLECTIONS, createProvider: () => new BrowserLocalDataProvider({ storageAdapter: storage }) });
    assert.equal((await reopened.initialize()).state, 'ready', 'a converted workspace is not reviewed again');
    assert.equal(storage.commits, 1);
  });

  test('reviews an absent Watchlist collection beside other records, and creates it only when approved', async () => {
    const { storage, service, saved } = await earlierWorkspace({ without: 'watchlists' });
    const review = reviewOf(await service.initialize());
    assert.deepEqual([conversions(review), review.added], [[], [{ id: 'watchlists', label: 'Watchlists', currentVersion: WATCHLISTS_COLLECTION.schemaVersion }]]);
    assert.deepEqual([storage.commits, storage.held], [0, saved]);
    assert.equal((await service.approveUpgrade(review)).state, 'ready');
    assert.deepEqual([storage.held.get('watchlists')?.manifest.source, await service.read('watchlists')], ['empty', {}]);
  });

  test('opens a new workspace, and one without a record, as before', async () => {
    for (const without of [undefined, 'watchlists']) {
      const { storage, service } = await earlierWorkspace({ empty: true, lists: {}, ...(without ? { without } : {}) });
      assert.equal((await service.initialize()).state, 'ready');
      assert.equal(storage.held.get('watchlists')?.manifest.schemaVersion, WATCHLISTS_COLLECTION.schemaVersion);
    }
    const fresh = new MemoryStorage();
    const service = createBrowserLocalDataService({ loadCollections: async () => BROWSER_LOCAL_COLLECTIONS, createProvider: () => new BrowserLocalDataProvider({ storageAdapter: fresh }) });
    assert.equal((await service.initialize()).state, 'ready');
  });

  test('converts nothing with an approval of other data, and shows the changed workspace instead', async () => {
    const { storage, service } = await earlierWorkspace();
    const review = reviewOf(await service.initialize());
    // The earlier version saves another list in a second tab.
    await saveLists(storage, { ...LISTS_7, Third: LISTS_7.Second });
    const changed = structuredClone(storage.held), stale = await service.approveUpgrade(review);
    assert.deepEqual([conversions(reviewOf(stale)), stale.state === 'upgrade' && stale.changed], [[['watchlists', 3, 7, WATCHLISTS_COLLECTION.schemaVersion]], true]);
    assert.deepEqual([storage.commits, storage.held], [0, changed]);
    // Another collection counts too, because the backup holds it.
    const next = reviewOf(stale);
    storage.held.set('shortlist', structuredClone((await earlierWorkspace({ empty: true })).saved.get('shortlist')!));
    const again = await service.approveUpgrade(next);
    assert.equal(again.state === 'upgrade' && again.changed, true);
    assert.equal((await service.approveUpgrade(reviewOf(again))).state, 'ready');
    assert.deepEqual(Object.keys(await service.read('watchlists')), ['Review', 'Second', 'Third']);
  });

  test('a change during the conversion leaves every collection as it was saved', async t => {
    const { storage, service } = await earlierWorkspace({ without: 'campaigns' });
    const review = reviewOf(await service.initialize()), commit = storage.commit.bind(storage);
    const write = t.mock.method(storage, 'commit', async (change: LocalDataStorageCommit) => {
      write.mock.restore();
      await saveLists(storage, { Second: LISTS_7.Second });
      return commit(change);
    });
    const state = await service.approveUpgrade(review);
    assert.deepEqual([conversions(reviewOf(state)), state.state === 'upgrade' && state.changed], [[['watchlists', 1, 7, WATCHLISTS_COLLECTION.schemaVersion]], true]);
    assert.deepEqual([storage.commits, storage.held.has('campaigns')], [0, false]);
  });

  test('a failed conversion keeps the saved formats, and the same review can be approved again', async t => {
    const { storage, service, saved } = await earlierWorkspace();
    const review = reviewOf(await service.initialize());
    const write = t.mock.method(storage, 'commit', async () => { throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'No space is left.'); });
    const failed = await service.approveUpgrade(review);
    assert.equal(failed.state === 'error' && failed.code, 'LOCAL_DATA_QUOTA');
    assert.deepEqual(storage.held, saved);
    write.mock.restore();
    assert.equal(reviewOf(await service.initialize()).identity, review.identity);
    assert.equal((await service.approveUpgrade(review)).state, 'ready');
  });

  test('damaged, newer and unreadable data is refused before any review, and stays as it is', async () => {
    const damage: readonly (readonly [string, string, (capture: LocalDataCapture) => LocalDataCapture])[] = [
      ['LOCAL_DATA_INTEGRITY', 'watchlists', ({ manifest, records }) => ({ manifest, records: records.slice(1) })],
      ['LOCAL_DATA_FUTURE_SCHEMA', 'cases', ({ manifest, records }) => ({ manifest: { ...manifest, schemaVersion: CASES_COLLECTION.schemaVersion + 1 }, records })],
      ['LOCAL_DATA_RETIRED_SCHEMA', 'watchlists', ({ manifest, records }) => ({ manifest: { ...manifest, schemaVersion: 1 }, records })],
    ];
    for (const [code, id, change] of damage) {
      const { storage, service } = await earlierWorkspace();
      storage.held.set(id, change(storage.held.get(id)!));
      const before = structuredClone(storage.held), state = await service.initialize();
      assert.equal(state.state === 'error' && state.code, code);
      assert.deepEqual([storage.commits, storage.held], [0, before]);
    }
  });
});

test('the console opens an older browser copy only after its review, and keeps that copy', async t => {
  const indexedDB = new MemoryIndexedDb();
  for (const [name, value] of Object.entries({ indexedDB, IDBKeyRange: MemoryIndexedDb.IDBKeyRange, sessionStorage: { getItem: () => null } })) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { Reflect.deleteProperty(globalThis, name); });
  }
  // A current Case beside no list at all, which 2.14 would still open.
  const copy = CASES_COLLECTION.serialize([currentCaseFixture()]);
  preferences.set(CASES_COLLECTION.legacyKey, copy);
  const absent = reviewOf(await initializeBrowserLocalData());
  assert.deepEqual([conversions(absent), absent.added.map(({ id }) => id)], [[], ['watchlists']]);
  // The older version saves lists before the approval.
  const lists = JSON.stringify({ schema: 'whoisleuth.watchlists', version: 7, watchlists: LISTS_7 });
  preferences.set(WATCHLISTS_COLLECTION.legacyKey, lists);
  const state = await approveBrowserLocalDataUpgrade(absent), review = reviewOf(state);
  assert.equal(state.state === 'upgrade' && state.changed, true);
  assert.deepEqual(review.collections.map(({ id, source, records, savedVersion }) => [id, source, records, savedVersion]),
    [['cases', 'legacy-localstorage', 1, CASES_COLLECTION.schemaVersion], ['watchlists', 'legacy-localstorage', 2, 7]]);
  const { archive } = await createUpgradeBackupDownload(review, null, LATER);
  assert.deepEqual(archive.sections.watchlists, { schema: 'whoisleuth.watchlists', version: 7, exportedAt: LATER, watchlists: LISTS_7 });
  const [database] = indexedDB.databases.keys();
  assert.deepEqual([indexedDB.writes, indexedDB.rows(database!, LOCAL_DATA_MANIFEST_STORE)], [0, []]);

  assert.equal((await approveBrowserLocalDataUpgrade(review)).state, 'ready');
  assert.equal(indexedDB.writes, 1);
  assert.deepEqual(Object.keys(await readBrowserLocalData('watchlists')), ['Review', 'Second']);
  assert.deepEqual([preferences.get(CASES_COLLECTION.legacyKey), preferences.get(WATCHLISTS_COLLECTION.legacyKey)], [copy, lists]);
});

describe('an older browser copy', () => {
  const older = JSON.stringify({ schema: 'whoisleuth.watchlists', version: 7, watchlists: LISTS_7 });
  const reopened = (t: TestContext) => {
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: MemoryIndexedDb.IDBKeyRange });
    t.after(() => { Reflect.deleteProperty(globalThis, 'IDBKeyRange'); });
    const indexedDB = new MemoryIndexedDb();
    const service = createBrowserLocalDataService({ loadCollections: async () => BROWSER_LOCAL_COLLECTIONS,
      createProvider: () => new BrowserLocalDataProvider({ indexedDB: indexedDB as unknown as IDBFactory, storage: localStorage }) });
    return { indexedDB, service, saved: () => [...indexedDB.databases.values()].flatMap(stores => [...stores.values()].flat()) };
  };

  test('in the current formats opens without a review', async t => {
    const collections: readonly AnyLocalDataCollectionDefinition[] = BROWSER_LOCAL_COLLECTIONS;
    for (const definition of collections) preferences.set(definition.legacyKey, definition.serialize(definition.normalize(definition.empty())));
    preferences.set(CASES_COLLECTION.legacyKey, CASES_COLLECTION.serialize([currentCaseFixture()]));
    preferences.set(ANALYST_REVIEW_STATE_COLLECTION.legacyKey,
      ANALYST_REVIEW_STATE_COLLECTION.serialize({ ...ANALYST_REVIEW_STATE_COLLECTION.empty(), records: [{ ...DECISION }] }));
    const { service } = reopened(t);
    assert.equal((await service.initialize()).state, 'ready');
    assert.equal((await service.read('analyst_review_state')).records.length, 1);
  });

  for (const step of ['started', 'writing'] as const) for (const [change, before, after] of [
    ['changed', older, JSON.stringify({ schema: 'whoisleuth.watchlists', version: 7, watchlists: { Second: LISTS_7.Second } })],
    ['removed', older, null], ['added', null, older],
  ] as const) test(`${change} ${step === 'started' ? 'just before' : 'during'} the save is reviewed again, and nothing is saved`, async t => {
    preferences.set(CASES_COLLECTION.legacyKey, CASES_COLLECTION.serialize([currentCaseFixture()]));
    if (before) preferences.set(WATCHLISTS_COLLECTION.legacyKey, before);
    const { indexedDB, service, saved } = reopened(t), review = reviewOf(await service.initialize());
    indexedDB.onsave = now => {
      if (now !== step) return;
      indexedDB.onsave = null;
      if (after) preferences.set(WATCHLISTS_COLLECTION.legacyKey, after); else preferences.delete(WATCHLISTS_COLLECTION.legacyKey);
    };
    const state = await service.approveUpgrade(review), next = reviewOf(state);
    assert.equal(indexedDB.onsave, null, 'the save was reached');
    assert.equal(state.state === 'upgrade' && state.changed, true);
    assert.deepEqual([indexedDB.writes, saved()], [0, []]);
    assert.equal((await service.approveUpgrade(next)).state, 'ready');
    assert.deepEqual(Object.keys(await service.read('watchlists')), after ? Object.keys(JSON.parse(after).watchlists) : []);
  });

  test('added while a new workspace is created is reviewed instead of left behind', async t => {
    const { indexedDB, service, saved } = reopened(t);
    indexedDB.onsave = step => { if (step === 'writing') { indexedDB.onsave = null; preferences.set(WATCHLISTS_COLLECTION.legacyKey, older); } };
    assert.deepEqual(conversions(reviewOf(await service.initialize())), [['watchlists', 2, 7, WATCHLISTS_COLLECTION.schemaVersion]]);
    assert.deepEqual([indexedDB.writes, saved()], [0, []]);
  });

  test('changed while its backup is prepared gives no file', async t => {
    preferences.set(WATCHLISTS_COLLECTION.legacyKey, older);
    const { service } = reopened(t), review = reviewOf(await service.initialize());
    // The records are read and counted, so the change arrives after the copy was read.
    const read = t.mock.method(localStorage, 'getItem', (key: string) => {
      if (key === WATCHLISTS_COLLECTION.legacyKey) { read.mock.restore(); queueMicrotask(() => { preferences.delete(key); }); }
      return preferences.get(key) ?? null;
    });
    await assert.rejects(createUpgradeBackupDownload(review, null, LATER, service.readUpgradeSource), { code: 'LOCAL_DATA_CONFLICT' });
  });
});

test('records or files without their collection are damage, not a collection to add', async () => {
  for (const store of [LOCAL_DATA_RECORD_STORE, LOCAL_DATA_BINARY_STORE]) {
    const indexedDB = new MemoryIndexedDb(), open = () => new BrowserLocalDataProvider({ indexedDB: indexedDB as unknown as IDBFactory, storage: localStorage });
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: MemoryIndexedDb.IDBKeyRange });
    const writer = open();
    await writer.initialize(BROWSER_LOCAL_COLLECTIONS);
    const manifests = indexedDB.rows(writer.databaseName, LOCAL_DATA_MANIFEST_STORE);
    manifests.splice(manifests.findIndex(({ collection }) => collection === 'watchlists'), 1);
    indexedDB.rows(writer.databaseName, store).push({ key: ['watchlists', 'Retained'], collection: 'watchlists', ordinal: 0 });
    const before = structuredClone(indexedDB.databases), { writes } = indexedDB;
    await assert.rejects(open().initialize(BROWSER_LOCAL_COLLECTIONS), { code: 'LOCAL_DATA_INTEGRITY' });
    assert.deepEqual([indexedDB.databases, indexedDB.writes], [before, writes]);
  }
  Reflect.deleteProperty(globalThis, 'IDBKeyRange');
});

describe('an encrypted workspace', async () => {
  const encryption = await createBrowserWorkspaceEncryption(WORKSPACE, PASSPHRASE);
  const unlock = async (t: TestContext) => {
    const unlocked = await unlockBrowserWorkspaceEncryption(WORKSPACE, encryption, PASSPHRASE);
    t.after(unlocked.lock);
    return unlocked;
  };

  test('is reviewed after it is unlocked, and only an encrypted backup leaves it', async t => {
    const { codec } = await unlock(t), { storage, service, saved } = await earlierWorkspace({ codec });
    const review = reviewOf(await service.initialize());
    assert.deepEqual([review.encrypted, conversions(review)], [true, [['watchlists', 2, 7, WATCHLISTS_COLLECTION.schemaVersion]]]);
    let read = false;
    await assert.rejects(createUpgradeBackupDownload(review, null, LATER, async source => { read = true; return service.readUpgradeSource(source); }), /encrypted/u);
    assert.equal(read, false);
    const { content, filename } = await createUpgradeBackupDownload(review, 'a separate backup phrase', LATER, service.readUpgradeSource);
    assert.match(filename, /encrypted/u);
    for (const secret of ['saved.example', 'Review', 'short.example']) assert.equal(content.includes(secret), false, secret);
    const { sections } = await readWorkspaceArchive(await decryptLocalWorkspaceArchive(JSON.parse(content), 'a separate backup phrase'));
    assert.equal(sections.find(({ id }) => id === 'watchlists')?.version, 7);
    assert.deepEqual([storage.commits, storage.held], [0, saved]);
    assert.equal((await service.approveUpgrade(review)).state, 'ready');
    assert.equal(JSON.stringify([...storage.held]).includes('saved.example'), false);
  });

  test('keeps its explicit step for a missing collection, before and after the review', async t => {
    const { codec } = await unlock(t);
    for (const id of ['watchlists', 'case_views']) {
      const { storage, service, saved } = await earlierWorkspace({ codec, without: id });
      const refused = await service.initialize();
      assert.equal(refused.state === 'error' && refused.code, 'LOCAL_DATA_MISSING', id);
      const review = reviewOf(await service.initialize({ createMissingCollections: [id] }));
      assert.deepEqual(review.createMissingCollections, [id]);
      assert.deepEqual(review.added.map(item => item.id), id === 'watchlists' ? [id] : []);
      assert.deepEqual([storage.commits, storage.held], [0, saved]);
      assert.equal((await service.approveUpgrade(review)).state, 'ready');
    }
  });
});

describe('the backup before the conversion', () => {
  test('keeps every portable record, with Watchlists exactly as they are saved', async () => {
    const { storage, service, saved } = await earlierWorkspace();
    const review = reviewOf(await service.initialize());
    const { archive, content } = await createUpgradeBackupDownload(review, null, LATER, service.readUpgradeSource);
    assert.deepEqual(archive.sections.watchlists, { schema: 'whoisleuth.watchlists', version: 7, exportedAt: LATER, watchlists: LISTS_7 });
    const sections = new Map((await readWorkspaceArchive(JSON.parse(content))).sections.map(section => [section.id, section]));
    assert.ok([...sections.values()].every(({ status }) => status === 'ready'));
    assert.deepEqual(['cases', 'watchlists', 'shortlist', 'caseViews', 'analystReviewState', 'campaigns'].map(id => sections.get(id)?.recordCount), [1, 2, 1, 1, 1, 0]);
    assert.deepEqual([storage.commits, storage.held], [0, saved]);
  });

  test('gives an absent list an empty section the previous reader can open', async () => {
    const { service } = await earlierWorkspace({ without: 'watchlists' });
    const { archive } = await createUpgradeBackupDownload(reviewOf(await service.initialize()), null, LATER, service.readUpgradeSource);
    const previous = [...WORKSPACE_RELEASES].reverse().find(release => release.collections.watchlists[1] < WATCHLISTS_COLLECTION.schemaVersion);
    assert.ok(previous);
    assert.deepEqual(archive.sections.watchlists, { schema: 'whoisleuth.watchlists', version: previous.sections.watchlists[1], exportedAt: LATER, watchlists: {} });
  });

  test('prepares no file from other data than the reviewed data, or one that 2.14 could not open', async () => {
    const { storage, service } = await earlierWorkspace();
    const review = reviewOf(await service.initialize());
    await saveLists(storage, { Second: LISTS_7.Second });
    await assert.rejects(createUpgradeBackupDownload(review, null, LATER, service.readUpgradeSource),
      (cause: unknown) => cause instanceof BrowserLocalDataUpgradeError && cause.changed && cause.review.identity !== review.identity);
    // Converted in another tab after the review.
    const current = reviewOf(await service.initialize());
    await service.approveUpgrade(current);
    await assert.rejects(createUpgradeBackupDownload(current, null, LATER, service.readUpgradeSource), { code: 'LOCAL_DATA_CONFLICT' });

    const later = await earlierWorkspace({ version: 8, lists: { Second: { updatedAt: NOW } } }), newer = reviewOf(await later.service.initialize());
    // Exercise the 2.14 to 3.0 boundary even after a later release can back up version 8.
    const toThree = { ...newer, collections: newer.collections.map(entry => entry.id === 'watchlists' ? { ...entry, currentVersion: 9 } : entry) };
    await assert.rejects(createUpgradeBackupDownload(toThree, null, LATER, () => assert.fail('No saved record is read.')), /2\.14/u);
  });

  test('prepares no file when a section would lose a record', async () => {
    const { service } = await earlierWorkspace(), review = reviewOf(await service.initialize());
    await assert.rejects(createUpgradeBackupDownload(review, null, LATER, async source => {
      const { documents, older } = await service.readUpgradeSource(source);
      return { documents: new Map([...documents, ['shortlist', []]]), older };
    }), /every saved record/u);
  });
});
