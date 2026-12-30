import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { createCase, type CaseRecord } from '../packages/cases/case-model.mts';
import { normalizeBrandProfile, type BrandProfile } from '../packages/workspace/brand-profile-model.mts';
import { normalizeShortlistRecord } from '../packages/workspace/shortlist-model.mts';
import { buildWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import type { AnyLocalDataCollectionDefinition } from '../frontend/src/lib/browser-local-data-content.ts';
import { BrowserLocalDataError, BrowserLocalDataProvider } from '../frontend/src/lib/browser-local-data.ts';
import { ACTIVE_PROFILE_KEY } from '../frontend/src/lib/brand-profiles.ts';
import { THEME_STORAGE_KEY } from '../frontend/src/lib/theme.ts';
import { prepareLocalWorkspaceArchive } from '../frontend/src/lib/workspace-archive.ts';
import { compareBackupFiles, selectBackupCandidates } from '../frontend/src/lib/analysis/workspace-backup-comparison.ts';
import { sha256ArtifactDigest } from '../frontend/src/lib/analysis/artifact-integrity.ts';
import { analystReviewMaterialFingerprint, analystReviewSubjectKey } from '../packages/monitoring/analyst-review-state.mts';
import { emptyAnalystReviewStateStore } from '../packages/monitoring/analyst-review-state-store.mts';
import { rethrowUnknownWorkspaceCommit } from '../frontend/src/lib/analysis/workspace-import-outcome.ts';

test('preserves an unknown workspace-import commit outcome exactly', () => {
  const commitUnknown = new BrowserLocalDataError(
    'LOCAL_DATA_COMMIT_UNKNOWN',
    'The browser-local update may have committed. Reload before retrying.',
  );
  assert.throws(
    () => rethrowUnknownWorkspaceCommit(commitUnknown),
    (cause: unknown) => {
      assert.equal(cause, commitUnknown);
      assert.ok(cause instanceof BrowserLocalDataError);
      assert.equal(cause.code, 'LOCAL_DATA_COMMIT_UNKNOWN');
      assert.equal(cause.message, 'The browser-local update may have committed. Reload before retrying.');
      return true;
    },
  );
  assert.doesNotThrow(() => rethrowUnknownWorkspaceCommit(new Error('Rolled back failure')));
});

const NOW = '2026-09-01T00:00:00.000Z';

/** The page's import over stored collections. Only the storage boundary is substituted. */
function localWorkspace(t: TestContext, stored: Readonly<Record<string, unknown>>) {
  const settings = new Map<string, string>([[ACTIVE_PROFILE_KEY, 'saved-profile'], [THEME_STORAGE_KEY, 'dark']]);
  const localStorage = {
    getItem: (key: string) => settings.get(key) ?? null,
    setItem: (key: string, saved: string) => { settings.set(key, saved); },
    removeItem: (key: string) => { settings.delete(key); },
  };
  for (const [name, value] of Object.entries({
    indexedDB: { open: () => assert.fail('The unit boundary must not open a real database.') },
    localStorage, sessionStorage: { getItem: () => null }, window: Object.assign(new EventTarget(), { localStorage }),
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  const state = { documents: new Map(Object.entries(stored)), settings, writes: 0, beforeWrite() {}, afterWrite() {} };
  const read = (definition: AnyLocalDataCollectionDefinition) => state.documents.get(definition.id) ?? definition.empty();
  const readAll = (definitions: readonly AnyLocalDataCollectionDefinition[]) => new Map(definitions.map(definition => [definition.id, read(definition)]));
  // Like the stored revisions, the identity changes whenever a document does.
  const identity = (definitions: readonly AnyLocalDataCollectionDefinition[]) => JSON.stringify([...readAll(definitions)]);
  t.mock.method(BrowserLocalDataProvider.prototype, 'initialize', async () => ({ state: 'ready', migratedCollections: [] }));
  t.mock.method(BrowserLocalDataProvider.prototype, 'read', async (definition: AnyLocalDataCollectionDefinition) => read(definition));
  t.mock.method(BrowserLocalDataProvider.prototype, 'readManySnapshot', async (definitions: readonly AnyLocalDataCollectionDefinition[]) =>
    ({ documents: readAll(definitions), identity: identity(definitions) }));
  t.mock.method(BrowserLocalDataProvider.prototype, 'readManySnapshotIdentity', async (definitions: readonly AnyLocalDataCollectionDefinition[]) => identity(definitions));
  t.mock.method(BrowserLocalDataProvider.prototype, 'updateMany', async (
    definitions: readonly AnyLocalDataCollectionDefinition[],
    updater: (documents: ReadonlyMap<string, unknown>) => { documents: ReadonlyMap<string, unknown>; result: unknown },
  ) => {
    state.beforeWrite();
    const { documents, result } = updater(readAll(definitions));
    for (const [id, document] of documents) state.documents.set(id, document);
    state.writes++;
    state.afterWrite();
    return result;
  });
  return state;
}

test('selected decision checks guard a mixed import on each write, without blocking other review subjects', async t => {
  const item = { ...createCase({ domain: 'selected.example' }, NOW), id: 'chosen' };
  const subjectKey = analystReviewSubjectKey('case', [item.id, item.domain]);
  const decision = { subjectKey, evidenceFamily: 'case' as const, reviewedFingerprint: analystReviewMaterialFingerprint([item.id]),
    disposition: 'resolved' as const, reviewedAt: NOW, reviewDueAt: null, expiresAt: null, rationale: 'Private decision',
    caseIds: [item.id], campaignIds: [], history: [], historyOmitted: 0 };
  const empty = emptyAnalystReviewStateStore();
  const source = { passphrase: '', file: new Blob([JSON.stringify(await buildWorkspaceArchive({
    cases: [item], analystReviewState: { ...empty, records: [decision] },
    watchlists: { Selected: { updatedAt: NOW, results: [{ domain: item.domain, availability: 'registered' }], history: [], baseline: [] } },
  }, { generatedAt: NOW }))]) };
  const baseline = { passphrase: '', file: new Blob([JSON.stringify(await buildWorkspaceArchive({}, { generatedAt: NOW }))]) };
  const { first } = await compareBackupFiles([source, baseline]);
  const selected = await selectBackupCandidates({ source, identity: first, choices: [
    { section: 'cases', key: item.id }, { section: 'watchlists', key: 'Selected' }, { section: 'analystReviewState', key: subjectKey },
  ] });
  const ids = [...selected.sections];
  const state = localWorkspace(t, {});
  const review = await prepareLocalWorkspaceArchive(selected.subset, selected);
  const { cases } = await review.reviewCases(ids);
  const { records, preview } = await review.reviewRecords(ids);
  assert.equal(preview.sections.find(section => section.id === 'analystReviewState')?.added, 1);
  assert.deepEqual(preview.decisionChanges, [{ key: subjectKey, before: 'Not saved', after: 'Resolved', state: 'New' }]);
  const concurrent = { ...decision, disposition: 'open' as const, reviewedAt: '2026-08-30T00:00:00.000Z' };
  state.beforeWrite = () => state.documents.set('analyst_review_state', { ...empty, records: [concurrent] });
  await assert.rejects(review.merge(ids, cases, records), /decision.*changed/iu);
  assert.equal(state.writes, 0);
  assert.equal(state.documents.has('cases'), false);
  assert.equal(state.documents.has('watchlists'), false);
  state.beforeWrite = () => {};
  await assert.rejects(review.merge(ids, cases, records), /decision.*changed/iu);
  const refreshed = await review.preview(ids);
  assert.equal(refreshed.sections.find(section => section.id === 'analystReviewState')?.updated, 1);
  assert.deepEqual(refreshed.decisionChanges, [{ key: subjectKey, before: 'Open', after: 'Resolved', state: 'Updated' }]);
  assert.doesNotMatch(JSON.stringify(refreshed), /Private decision/u);

  // A same-time change matters even when the counts and disposition do not change.
  const revised = { ...concurrent, rationale: 'Different decision' };
  state.documents.set('analyst_review_state', { ...empty, records: [revised] });
  await assert.rejects(review.merge(ids, cases, records), /decision.*changed/iu);
  assert.deepEqual((await review.preview(['cases', 'watchlists'])).decisionChanges, []);
  await assert.rejects(review.merge(ids, cases, records), /decision.*changed/iu);
  assert.equal(state.writes, 0);
  await review.preview(ids);
  const other = { ...structuredClone(concurrent), subjectKey: analystReviewSubjectKey('case', ['other']), caseIds: ['other'] };
  state.beforeWrite = () => state.documents.set('analyst_review_state', { ...empty, records: [other, revised] });
  await review.merge(ids, cases, records);
  assert.equal(state.writes, 1);
  assert.deepEqual(Object.keys(state.documents.get('watchlists') as object), ['Selected']);
  assert.deepEqual((state.documents.get('cases') as CaseRecord[]).map(row => row.id), ['chosen']);
  const saved = (state.documents.get('analyst_review_state') as typeof empty).records;
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.find(row => row.subjectKey === other.subjectKey), other);
  const recovered = saved.find(row => row.subjectKey === subjectKey)!;
  assert.equal(recovered.disposition, 'resolved');
  assert.equal(recovered.history[0]?.rationale, revised.rationale);

  state.beforeWrite = () => {};
  const unchanged = await review.preview(ids);
  assert.deepEqual(unchanged.decisionChanges, [{ key: subjectKey, before: 'Resolved', after: 'Resolved', state: 'Unchanged' }]);
  state.documents.set('analyst_review_state', empty);
  await assert.rejects(review.merge(ids), /decision.*changed/iu);
  assert.equal(state.writes, 1);
  await review.preview(['cases']);
  await review.merge(['cases']);
  assert.equal(state.writes, 2);
  assert.deepEqual(state.documents.get('analyst_review_state'), empty);
});

test('selecting one Case keeps omitted Brand identity guards through preview, concurrent rename and subsequent import', async t => {
  const brand = (name: string) => normalizeBrandProfile({ id: 'profile-one', name, officialDomains: ['private.invalid'] }, { nowIso: NOW })!;
  const pending = { ...createCase({ domain: 'pending.example' }, NOW), brandProfileIds: ['profile-one'] };
  const file = async (cases: readonly CaseRecord[]) => ({
    file: new Blob([JSON.stringify(await buildWorkspaceArchive({ cases, brandProfiles: [brand('Original')], settings: { theme: 'light' } }, { generatedAt: NOW }))]),
    passphrase: '',
  });
  const source = await file([pending, createCase({ domain: 'omitted.example' }, NOW)]);
  const comparison = await compareBackupFiles([source, await file([])]);
  const candidates = await selectBackupCandidates({ source, identity: comparison.first, choices: [{ section: 'cases', key: pending.id }] });
  assert.doesNotMatch(JSON.stringify(candidates), /omitted\.example|private\.invalid/u);
  const state = localWorkspace(t, { brand_profiles: [brand('Renamed')] });
  const review = await prepareLocalWorkspaceArchive(candidates.subset, candidates);
  assert.deepEqual((await review.preview()).sections.map(item => [item.id, item.status]), [['cases', 'blocked']]);
  await assert.rejects(review.merge(['cases']), /no longer ready/u);
  state.documents.set('brand_profiles', [brand('Original')]);
  assert.deepEqual((await review.preview()).sections.map(item => [item.id, item.status, item.recordCount]), [['cases', 'ready', 1]]);
  await assert.rejects(review.merge(['cases', 'settings']), /no longer ready/u);
  await assert.rejects(review.preview(['brandProfiles']), /no longer ready/u);
  const checked = await review.reviewCases(['cases']);
  assert.equal(checked.preview.sections.length, 1);
  state.beforeWrite = () => { state.documents.set('brand_profiles', [brand('Renamed')]); };
  await assert.rejects(review.merge(['cases'], checked.cases), /Brand Profile identifier collision/u);
  assert.equal(state.writes, 0);
  state.beforeWrite = () => {};
  state.documents.set('brand_profiles', [brand('Original')]);
  await review.merge(['cases'], (await review.reviewCases(['cases'])).cases);
  assert.equal(state.writes, 1);
  assert.deepEqual((state.documents.get('cases') as CaseRecord[]).map(record => record.id), [pending.id]);
  assert.equal(state.settings.get(THEME_STORAGE_KEY), 'dark');
});

test('a Brand renamed during an import never receives another Brand\'s Cases or active preference', async t => {
  const brand = (name: string): BrandProfile => normalizeBrandProfile({ id: 'profile-one', name, officialDomains: ['official.invalid'] }, { nowIso: NOW })!;
  const record = { ...createCase({ domain: 'review.example' }, NOW), brandProfileIds: ['profile-one'] };
  const subject = ['brand_candidate', 'profile-one', 'review.example'];
  const archive = await buildWorkspaceArchive({
    analystReviewState: { schema: 'whoisleuth.analyst-review-state', version: 1, records: [{
      subjectKey: analystReviewSubjectKey('rule', subject), reviewedFingerprint: analystReviewMaterialFingerprint(subject), evidenceFamily: 'rule',
      disposition: 'resolved', rationale: 'Reviewed', reviewedAt: NOW, reviewDueAt: null, expiresAt: null, caseIds: [], campaignIds: [], history: [], historyOmitted: 0,
    }] },
    brandProfiles: [brand('Original')], cases: [record], shortlist: [normalizeShortlistRecord({ domain: 'listed.example' })],
    settings: { activeProfileId: 'profile-one', theme: 'light' },
  }, { generatedAt: NOW });
  const state = localWorkspace(t, {});
  const rename = () => { state.documents.set('brand_profiles', [brand('Renamed')]); };
  async function restore(selected: string[], renamed: 'never' | 'before' | 'after', source: unknown = archive, brands = [brand('Original')]) {
    state.documents.clear();
    state.documents.set('brand_profiles', brands);
    state.settings.set(ACTIVE_PROFILE_KEY, 'saved-profile').set(THEME_STORAGE_KEY, 'dark');
    state.writes = 0;
    state.beforeWrite = () => { if (renamed === 'before') rename(); };
    state.afterWrite = () => { if (renamed === 'after') rename(); };
    const prepared = await prepareLocalWorkspaceArchive(source);
    let refused = '', skipped: number[] = [];
    try { skipped = (await prepared.merge(selected)).results.map(result => result.skipped); }
    catch (cause) { refused = cause instanceof Error ? cause.message : 'unknown'; }
    return {
      refused, skipped, writes: state.writes,
      cases: (state.documents.get('cases') as CaseRecord[] | undefined)?.map(item => item.brandProfileIds),
      listed: (state.documents.get('shortlist') as unknown[] | undefined)?.length,
      brands: (state.documents.get('brand_profiles') as BrandProfile[]).map(item => item.name),
      settings: [state.settings.get(ACTIVE_PROFILE_KEY), state.settings.get(THEME_STORAGE_KEY)],
    };
  }
  // A choice that is now blocked is not the same as no choice, and neither writes anything.
  for (const [selected, message] of [[['settings'], /no longer ready\. Review the backup again/u], [['shortlist', 'settings'], /no longer ready/u], [[], /Select at least one/u]] as const) {
    state.documents.clear();
    state.documents.set('brand_profiles', [brand('Original')]);
    state.settings.set(ACTIVE_PROFILE_KEY, 'second-profile').set(THEME_STORAGE_KEY, 'dark');
    const prepared = await prepareLocalWorkspaceArchive(archive);
    assert.equal((await prepared.preview()).sections.find(section => section.id === 'settings')?.status, 'ready');
    rename();
    state.writes = 0;
    await assert.rejects(prepared.merge([...selected]), message);
    assert.equal(state.writes, 0);
    assert.deepEqual([state.settings.get(ACTIVE_PROFILE_KEY), state.settings.get(THEME_STORAGE_KEY), state.documents.has('shortlist')], ['second-profile', 'dark', false]);
    // The next preview shows the blocked section, unselected and with its reason.
    const settings = (await prepared.preview([...selected])).sections.find(section => section.id === 'settings');
    assert.deepEqual([settings?.status, settings?.selected, Boolean(settings?.reason)], ['blocked', false, true]);
  }

  const unchanged = await restore(['cases', 'settings'], 'never');
  assert.deepEqual(unchanged, { refused: '', skipped: [0, 0], writes: 1, cases: [['profile-one']], listed: undefined, brands: ['Original'], settings: ['profile-one', 'light'] });

  // Refused before anything is written, so the peer's rename and the preferences stay.
  const refused = await restore(['cases', 'settings'], 'before');
  assert.match(refused.refused, /No archive changes were kept.*Brand Profile identifier collision/u);
  assert.deepEqual({ ...refused, refused: '' }, { refused: '', skipped: [], writes: 0, cases: undefined, listed: undefined, brands: ['Renamed'], settings: ['saved-profile', 'dark'] });

  // Saved review decisions can be about a Brand too.
  assert.deepEqual(await restore(['analystReviewState'], 'never').then(({ refused: message, writes }) => [message, writes]), ['', 1]);
  const undecided = await restore(['analystReviewState'], 'before');
  assert.deepEqual([undecided.writes, state.documents.has('analyst_review_state')], [0, false]);
  assert.match(undecided.refused, /No archive changes were kept.*identifier/u);

  // A newer Brand section cannot show which Brand it means, so one saved here during the import is not assumed to be it.
  const newer = structuredClone(archive), section = newer.sections.brandProfiles, entry = newer.manifest.sections.find(item => item.id === 'brandProfiles')!;
  Reflect.set(section, 'version', 99);
  Object.assign(entry, { version: 99, bytes: new TextEncoder().encode(JSON.stringify(section)).byteLength, checksum: await sha256ArtifactDigest(section) });
  for (const id of ['cases', 'analystReviewState']) {
    assert.deepEqual(await restore([id], 'never', newer, []).then(({ refused: message, writes }) => [message, writes]), ['', 1], id);
    const unconfirmed = await restore([id], 'before', newer, []);
    assert.match(unconfirmed.refused, /No archive changes were kept.*Update the app/u, id);
    assert.deepEqual([unconfirmed.writes, unconfirmed.brands], [0, ['Renamed']], id);
  }
  assert.equal((await restore(['shortlist'], 'before', newer, [])).listed, 1);

  // Sections that do not refer to a Brand are saved and kept; only the active preference is skipped.
  for (const renamed of ['before', 'after'] as const) {
    assert.deepEqual(await restore(['shortlist', 'settings'], renamed),
      { refused: '', skipped: [0, 1], writes: 1, cases: undefined, listed: 1, brands: ['Renamed'], settings: ['saved-profile', 'light'] }, renamed);
  }
});
