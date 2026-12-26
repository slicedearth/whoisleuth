import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { BrowserLocalDataError, BrowserLocalDataProvider, localDataUpdateResult, type BrowserLocalDataUpdater, type BrowserLocalDataUpdateOptions, type LocalDataCollectionDefinition } from '../frontend/src/lib/browser-local-data.ts';
import { prepareCaseAttachmentFiles, readRetainedCaseFile, readRetainedCaseFiles, removeRetainedCaseAttachment, retainCaseAttachments } from '../frontend/src/lib/case-attachments.ts';
import { restoreRetainedCaseFile } from '../frontend/src/lib/case-attachment-recovery.ts';
import { deleteCaseView, loadCaseViews, saveCaseView } from '../frontend/src/lib/case-views.ts';
import { createCase, type CaseRecord } from '../packages/cases/case-model.mts';
import { emptyCaseViewsStore } from '../packages/workspace/case-views.mts';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../packages/contracts/selected-file-limits.mts';
import type { CaseViewFilters } from '../packages/contracts/case-views-contract.mts';
import { localCaseReviewPin, type LocalCaseReviewSummary } from '../packages/cases/case-review-summary.mts';
import {
  createCaseIncident, editCase, editCaseTagBatch, openCase, recordCaseConclusion,
  recordCaseInvestigationContext, recordCaseRecheckOutcome,
} from '../frontend/src/lib/cases.ts';
import { prepareCaseTagBatch } from '../packages/cases/case-tag-batch.mts';
import { clearWatchlists, deleteWatchlist } from '../frontend/src/lib/watchlists.ts';
import { clearCtHistory, removeCtHistory } from '../frontend/src/lib/ct-history.ts';
import { clearShortlist } from '../frontend/src/lib/shortlist.ts';
import { LocalRecordConflictError } from '../frontend/src/lib/local-mutation-outcome.ts';
import { normalizeWatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { normalizeShortlistRecord } from '../packages/workspace/shortlist-model.mts';
import { emptyCtHistoryStore, recordCtHistorySearch } from '../packages/workspace/ct-history.mts';

const NOW = '2026-09-01T00:00:00.000Z';
const FILTERS: CaseViewFilters = { status: '', disposition: '', search: '', sort: 'updated' };

// Only the persistence boundary is substituted; forms, validation, conflict
// checks and collection selection use their production owners.
function localStore(t: TestContext, initial: readonly [string, unknown][]) {
  for (const [name, value] of Object.entries({
    indexedDB: { open: () => assert.fail('The unit boundary must not open a real database.') },
    localStorage: { getItem: () => null, setItem: () => assert.fail('No legacy write is expected.') },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  const state = { documents: new Map(initial), files: new Map<string, Blob | null>(), writes: 0, retry: new Map<string, unknown>(), failure: null as Error | null, options: {} as BrowserLocalDataUpdateOptions };
  t.mock.method(BrowserLocalDataProvider.prototype, 'initialize', async () => ({ state: 'ready', migratedCollections: [] }));
  t.mock.method(BrowserLocalDataProvider.prototype, 'read', async <T,>(definition: LocalDataCollectionDefinition<T>) => state.documents.get(definition.id) as T);
  t.mock.method(BrowserLocalDataProvider.prototype, 'update', async <T, R>(definition: LocalDataCollectionDefinition<T>, updater: BrowserLocalDataUpdater<T, R>, options: BrowserLocalDataUpdateOptions = {}) => {
    if (state.failure) throw state.failure;
    let updated = await updater(state.documents.get(definition.id) as T);
    if (state.retry.has(definition.id)) {
      // Replay the same updater after a peer wins the initial commit attempt.
      state.documents.set(definition.id, state.retry.get(definition.id));
      state.retry.delete(definition.id);
      updated = await updater(state.documents.get(definition.id) as T);
    }
    state.documents.set(definition.id, updated.document); state.options = options; state.writes++;
    return localDataUpdateResult(updated, updated.document);
  });
  t.mock.method(BrowserLocalDataProvider.prototype, 'readFiles', async (definition: LocalDataCollectionDefinition<unknown>, references: readonly { digestSha256: string; byteLength: number }[]) => {
    assert.equal(definition.id, 'cases');
    return new Map(references.map(reference => [reference.digestSha256, state.files.get(reference.digestSha256) ?? null]));
  });
  return state;
}

test('individual removals and clears recheck the reviewed snapshot on every attempt', async t => {
  const state = localStore(t, []);
  const watch = (domain: string) => normalizeWatchlistEntry({ results: [{ domain }], updatedAt: NOW });
  const history = (domain: string) => recordCtHistorySearch(emptyCtHistoryStore(), 'fixture', [domain], { checkedAt: NOW }).store;
  const shortlist = (domain: string) => [normalizeShortlistRecord({ domain, savedAt: NOW })!];
  const lists = { Reviewed: watch('before.example') };
  const replacement = { Reviewed: watch('after.example') };
  const searches = history('before.example');
  const changed = history('after.example');
  const records = shortlist('before.example');
  const cases: [string, unknown, unknown, () => Promise<unknown>][] = [
    ['watchlists', lists, replacement, () => deleteWatchlist('Reviewed', lists.Reviewed)],
    ['watchlists', lists, { ...lists, Added: replacement.Reviewed }, () => clearWatchlists(lists)],
    ['ct_history', searches, changed, () => removeCtHistory(searches.entries[0]!)],
    ['ct_history', searches, changed, () => clearCtHistory(searches)],
    ['shortlist', records, shortlist('after.example'), () => clearShortlist(records)],
  ];
  for (const [id, before, peer, remove] of cases) {
    for (const retry of [false, true]) {
      state.documents.set(id, structuredClone(retry ? before : peer));
      if (retry) state.retry.set(id, peer);
      await assert.rejects(remove(), LocalRecordConflictError);
      assert.equal(state.writes, 0);
      assert.equal(state.retry.size, 0);
      assert.deepEqual(state.documents.get(id), peer);
    }
  }
  state.documents.set('watchlists', { ...lists, Other: replacement.Reviewed });
  assert.deepEqual(Object.keys(await deleteWatchlist('Reviewed', lists.Reviewed)), ['Other']);
  const merged = recordCtHistorySearch(searches, 'second', ['second.example'], { checkedAt: NOW }).store;
  state.documents.set('ct_history', merged);
  assert.deepEqual((await removeCtHistory(searches.entries[0]!)).entries.map(entry => entry.query), ['second']);
  state.documents.set('shortlist', structuredClone(records));
  await clearShortlist(records);
  assert.deepEqual(state.documents.get('shortlist'), []);
});

test('Case tag batches capture the reviewed targets before one provider transaction', async t => {
  const cases = ['first', 'second', 'other'].map(domain => createCase({ domain: `${domain}.example` }, NOW));
  const state = localStore(t, [['cases', cases]]);
  const reviewed = prepareCaseTagBatch(cases, { ids: cases.slice(0, 2).map(row => row.id), operation: 'add', tags: ['reviewed'] });
  const pending = editCaseTagBatch(reviewed);
  (reviewed.intent.ids as string[])[0] = cases[2]!.id; (reviewed.intent.tags as string[])[0] = 'later draft';
  const result = await pending;
  assert.equal(state.writes, 1); assert.equal(result.changed, 2); assert.equal(result.pruned, 0);
  assert.equal(result.cases, state.documents.get('cases'));
  assert.deepEqual(result.cases.map(row => row.tags), [['reviewed'], ['reviewed'], []]);
  assert.deepEqual(cases.map(row => row.tags), [[], [], []]);
});

test('a stale member or failed provider prevents every tag change', async t => {
  const cases = ['first', 'second'].map(domain => createCase({ domain: `${domain}.example` }, NOW));
  const state = localStore(t, [['cases', cases]]);
  const reviewed = prepareCaseTagBatch(cases, { ids: cases.map(row => row.id), operation: 'add', tags: ['reviewed'] });
  const peer = cases.map((row, i) => i ? { ...row, tags: ['peer'] } : row);
  state.documents.set('cases', peer);
  await assert.rejects(editCaseTagBatch(reviewed), /changed or became unavailable/iu);
  assert.equal(state.writes, 0); assert.deepEqual(state.documents.get('cases'), peer);
  state.documents.set('cases', cases); state.failure = new Error('Fixture write failure');
  await assert.rejects(editCaseTagBatch(reviewed), /Fixture write failure/u);
  assert.equal(state.writes, 0); assert.deepEqual(state.documents.get('cases'), cases);
});

test('Case mutations return the admitted record from the same document sent to persistence', async t => {
  const initial = createCase({ domain: 'example.test' }, NOW);
  const state = localStore(t, [['cases', [initial]]]);
  const operations = [
    () => editCase(initial.id, { note: 'Retained analyst note' }),
    () => recordCaseInvestigationContext(initial.id, {
      objective: 'Review the selected page.', incidentUrl: 'https://login.example.test/review', retainExactUrl: false,
    }),
    () => recordCaseRecheckOutcome(initial.id, {
      state: 'changed', observedAt: NOW, completeness: 'complete',
      comparisonSummary: 'The selected observation changed.', source: 'Analyst-reviewed comparison',
    }),
    () => recordCaseConclusion(initial.id, {
      disposition: 'suspicious', reviewReasonCode: 'other_reviewed', summary: 'Review required',
      rationale: 'This observation requires corroboration.',
      evidence: [{ stance: 'supports', pin: { label: 'Supplied observation', value: 'Observed change', source: 'Selected record', observedAt: NOW } }],
    }),
    () => openCase({ domain: 'new.example' }),
    () => createCaseIncident({ domain: 'example.test', title: 'Separate incident' }),
  ];
  for (const operation of operations) {
    const saved = await operation();
    const persisted = state.documents.get('cases') as CaseRecord[];
    assert.equal(saved.cases, persisted);
    assert.equal(saved.record, persisted.find(record => record.id === saved.record.id));
    assert.equal(saved.pruned, 0);
  }
  assert.equal(state.writes, operations.length);
  assert.equal(initial.notes.length, 0, 'The caller snapshot remains unchanged.');
  const before = structuredClone(state.documents.get('cases'));
  await assert.rejects(editCase('missing', { note: 'Not saved' }), /no longer exists/u);
  state.failure = new Error('Fixture write failure');
  await assert.rejects(editCase(initial.id, { note: 'Not saved' }), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('cases'), before);
  assert.equal(state.writes, operations.length);
});

test('an inadmissible changed Case cannot be reported saved or replace the store', async t => {
  // Deliberately violate the provider contract to exercise the result boundary.
  const invalid = { ...createCase({ domain: 'example.test' }, NOW), domain: 'not a domain' };
  const original = [invalid];
  const state = localStore(t, [['cases', original]]);
  await assert.rejects(editCase(invalid.id, { note: 'Must not claim a save' }),
    /changed Case could not be retained\. No data was changed/u);
  assert.equal(state.documents.get('cases'), original);
  assert.equal(state.writes, 0);
  assert.equal(invalid.notes.length, 0);
});

test('selected files preserve exact bytes and independent provenance before one Case mutation', async t => {
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const input = new File(['original bytes'], 'original.txt');
  const selected = await prepareCaseAttachmentFiles([input], 'Selected observation', NOW);
  assert.equal(selected.length, 1);
  const first = selected[0]!;
  assert.equal(await first.file.text(), 'original bytes');
  assert.equal(first.attachment.digestSha256, `sha256:${createHash('sha256').update('original bytes').digest('hex')}`);
  assert.equal(first.attachment.source, 'Selected observation');
  assert.equal(first.attachment.observedAt, NOW);
  const second = { ...first, attachment: { ...first.attachment, id: 'independent-reference', source: 'Another observation' } };
  const result = await retainCaseAttachments(record.id, [first, second]);
  assert.equal(state.writes, 1); assert.equal(result.pruned, 0);
  assert.deepEqual(result.record.attachments?.map(item => item.source), ['Selected observation', 'Another observation']);
  assert.equal(state.options.files?.length, 1);
  assert.equal(await state.options.files![0]!.file.text(), 'original bytes');
  state.files.set(first.attachment.digestSha256, first.file);
  assert.equal(await (await readRetainedCaseFile(first.attachment)).text(), 'original bytes');
  assert.equal((await readRetainedCaseFiles(result.record.attachments!)).length, 2);
  await removeRetainedCaseAttachment(record.id, result.record.attachments![0]!);
  assert.deepEqual((state.documents.get('cases') as CaseRecord[])[0]!.attachments?.map(item => item.id), ['independent-reference']);
});

test('attachment validation rejects invalid selections before reading or writing', async t => {
  const state = localStore(t, [['cases', []]]);
  const file = new File(['x'], 'original.txt');
  const slice = t.mock.method(file, 'slice', () => assert.fail('Invalid provenance must fail before body selection.'));
  await assert.rejects(prepareCaseAttachmentFiles([file], null, 'not-a-date'));
  assert.equal(slice.mock.callCount(), 0);
  for (const files of [[], Array.from({ length: MAX_SELECTED_FILES + 1 }, () => file), [new File([], 'empty.txt')]]) {
    await assert.rejects(prepareCaseAttachmentFiles(files, null, null));
  }
  const oversized = new File(['x'], 'large.txt');
  Object.defineProperty(oversized, 'size', { value: MAX_SELECTED_FILE_TOTAL_BYTES + 1 });
  t.mock.method(oversized, 'slice', () => assert.fail('Oversized files must not be read.'));
  await assert.rejects(prepareCaseAttachmentFiles([oversized], null, null), /64-MiB/u);
  await assert.rejects(retainCaseAttachments('missing', []));
  await assert.rejects(readRetainedCaseFiles([]));
  assert.equal(state.writes, 0);
});

test('local report retention binds the actual file without creating a provider sighting or event time', async t => {
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const selected = await prepareCaseAttachmentFiles([new File(['{"review":"selected"}'], 'review.json')], 'Selected local review', null);
  const reviewSummary: LocalCaseReviewSummary = { title: 'Selected local review', summary: 'Two supplied observations were compared.', reviewedAt: NOW,
    reportDigestSha256: selected[0]!.attachment.digestSha256, completeness: 'inconclusive', limitations: ['The source times are not supplied.'] };
  const saved = await retainCaseAttachments(record.id, selected, { reviewSummary });
  assert.equal(state.writes, 1); assert.equal(saved.record.evidencePins.length, 1);
  assert.deepEqual(saved.record.sightings, []);
  assert.equal(saved.record.evidencePins[0]!.observedAt, null);
  assert.equal(saved.record.evidencePins[0]!.source, 'Selected local review');
  assert.equal(saved.record.evidencePins[0]!.label, 'Local review summary');
  assert.match(saved.record.evidencePins[0]!.value, new RegExp(selected[0]!.attachment.digestSha256));
  assert.match(saved.record.evidencePins[0]!.limitations[0]!, /not a source event time or a provider report/u);
  const repeat = await retainCaseAttachments(record.id, selected.map(item => ({ ...item, attachment: { ...item.attachment, id: 'second-review-reference' } })), { reviewSummary });
  assert.equal(repeat.record.evidencePins.length, 1);
  const before = structuredClone(state.documents.get('cases'));
  await assert.rejects(retainCaseAttachments(record.id, selected, { reviewSummary: { ...reviewSummary, reportDigestSha256: `sha256:${'a'.repeat(64)}` } }), /retained in this operation/u);
  for (const patch of [{ reviewedAt: '2026-09-01' }, { completeness: 'complete' }, { title: 'a'.repeat(1000) }, { summary: '\u001b[31m' }]) assert.throws(() => localCaseReviewPin({ ...reviewSummary, ...patch } as LocalCaseReviewSummary));
  state.failure = new Error('Fixture write failure');
  await assert.rejects(retainCaseAttachments(record.id, selected, { reviewSummary: { ...reviewSummary, summary: 'A changed review.' } }), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('cases'), before);
});

test('missing originals, changed references and failed persistence stay explicit', async t => {
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const [selected] = await prepareCaseAttachmentFiles([new File(['x'], 'original.txt')], null, null);
  assert.ok(selected);
  await assert.rejects(retainCaseAttachments('missing', [selected]), /no longer available/u);
  await assert.rejects(retainCaseAttachments(record.id, [selected, { ...selected, attachment: { ...selected.attachment, id: 'conflict', digestSha256: `sha256:${'a'.repeat(64)}` } }]), /conflicting content/u);
  assert.equal(state.writes, 0);
  const saved = await retainCaseAttachments(record.id, [selected]);
  await assert.rejects(readRetainedCaseFile(selected.attachment), /original bytes are missing/u);
  await assert.rejects(removeRetainedCaseAttachment(record.id, { ...saved.record.attachments![0]!, source: 'Changed elsewhere' }), /another tab/u);
  await assert.rejects(removeRetainedCaseAttachment('missing', selected.attachment), /no longer available/u);
  const before = structuredClone(state.documents.get('cases'));
  state.failure = new Error('Fixture write failure');
  await assert.rejects(removeRetainedCaseAttachment(record.id, saved.record.attachments![0]!), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('cases'), before); assert.equal(state.writes, 1);
  const large = { ...selected.attachment, byteLength: MAX_SELECTED_FILE_TOTAL_BYTES };
  await assert.rejects(readRetainedCaseFiles([large, { ...large, id: 'second-large' }]), /combined 64-MiB/u);
});

test('restoring an original requires a missing body and the same reference in the selected Case', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(NOW) });
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const selected = await prepareCaseAttachmentFiles([new File(['known'], 'original.txt')], 'Selected observation', NOW);
  const saved = (await retainCaseAttachments(record.id, selected)).record;
  const reference = saved.attachments![0]!, signal = new AbortController().signal;
  const sameBytes = new File(['known'], 'a-separate-copy.txt');
  for (const input of [new Blob(['shorter or longer']), new Blob(['wrong'])]) {
    await assert.rejects(restoreRetainedCaseFile(record.id, reference, input, signal), /does not match/u);
  }
  for (const recordInStorage of [record, { ...saved, attachments: [{ ...reference, source: 'Changed source' }] }]) {
    state.documents.set('cases', [recordInStorage]);
    await assert.rejects(restoreRetainedCaseFile(record.id, reference, sameBytes, signal), /changed or was removed/u);
  }
  state.documents.set('cases', [saved]);
  const corrupt = t.mock.method(BrowserLocalDataProvider.prototype, 'readFiles', async () => {
    throw new BrowserLocalDataError('LOCAL_DATA_BINARY_INTEGRITY', 'Stored bytes cannot be verified.');
  });
  await assert.rejects(restoreRetainedCaseFile(record.id, reference, sameBytes, signal), { code: 'LOCAL_DATA_BINARY_INTEGRITY' });
  corrupt.mock.restore();
  state.files.set(reference.digestSha256, sameBytes);
  await assert.rejects(restoreRetainedCaseFile(record.id, reference, sameBytes, signal), /already available/u);
  assert.equal(state.writes, 1);
  state.files.clear();
  const restored = await restoreRetainedCaseFile(record.id, reference, sameBytes, signal);
  assert.deepEqual(restored.record, saved);
  assert.deepEqual(state.documents.get('cases'), [saved]);
  assert.equal(state.writes, 2);
  assert.equal(state.options.files?.length, 1);
  assert.equal(await state.options.files![0]!.file.text(), 'known');
});

test('saved Case views detach submitted filters and retain identity through deliberate edits', async t => {
  const state = localStore(t, [['case_views', emptyCaseViewsStore()]]);
  const input = { name: 'Review next', filters: { ...FILTERS, search: 'selected evidence' } };
  const pending = saveCaseView(input);
  input.name = 'Mutated caller'; input.filters.search = 'changed';
  const first = await pending;
  assert.equal(first.view.name, 'Review next'); assert.equal(first.view.filters.search, 'selected evidence');
  assert.deepEqual(await loadCaseViews(), first.store);
  const edited = await saveCaseView({ name: 'Follow up', filters: FILTERS }, first.view);
  assert.equal(edited.view.id, first.view.id); assert.equal(edited.view.createdAt, first.view.createdAt);
  assert.equal(edited.store.views.length, 1);
  assert.deepEqual((await deleteCaseView(edited.view)).views, []);
  assert.equal(state.writes, 3);
});

test('stale and failed saved-view writes cannot silently overwrite another tab', async t => {
  const state = localStore(t, [['case_views', emptyCaseViewsStore()]]);
  const first = await saveCaseView({ name: 'First', filters: FILTERS });
  const changed = await saveCaseView({ name: 'Other tab', filters: FILTERS }, first.view);
  await assert.rejects(saveCaseView({ name: 'Stale edit', filters: FILTERS }, first.view), { name: 'LocalRecordConflictError' });
  await assert.rejects(deleteCaseView(first.view), { name: 'LocalRecordConflictError' });
  const writes = state.writes;
  await assert.rejects(saveCaseView({ name: '', filters: FILTERS }));
  state.failure = new Error('Fixture write failure');
  await assert.rejects(deleteCaseView(changed.view), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('case_views'), changed.store); assert.equal(state.writes, writes);
});

test('saving a website snapshot cannot evict another at the domain or workspace limit', async t => {
  const { retainWebsiteSnapshot } = await import('../frontend/src/lib/website-snapshots.ts');
  const { MAX_WEBSITE_SNAPSHOTS, MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN, normalizeWebsiteSnapshotStore } =
    await import('../packages/workspace/website-snapshot-model.mts');
  const state = localStore(t, []);
  for (const perDomain of [true, false]) {
    const length = perDomain ? MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN : MAX_WEBSITE_SNAPSHOTS;
    const local = normalizeWebsiteSnapshotStore(Array.from({ length }, (_, index) => ({
      id: `test-${index}`, domain: perDomain ? 'same.example' : `name-${index}.example`, observedAt: NOW, savedAt: NOW,
    }))).snapshots;
    assert.equal(local.length, length);
    state.documents.set('website_snapshots', local);
    const writes = state.writes;
    const next = { ...local[0]!, observedAt: '2026-09-02T00:00:00.000Z', savedAt: '2026-09-02T00:00:00.000Z' };
    await assert.rejects(retainWebsiteSnapshot({ ...next, id: 'additional' }), /snapshot storage is full/u);
    assert.equal(state.writes, writes);
    assert.deepEqual(state.documents.get('website_snapshots'), local);
    const updated = await retainWebsiteSnapshot(next);
    assert.equal(updated.length, length);
    assert.equal(updated.find(item => item.id === next.id)?.observedAt, next.observedAt);
  }
});

test('a full certificate search history preserves all queries while accepting repeat searches', async t => {
  const { saveCtHistorySearch } = await import('../frontend/src/lib/ct-history.ts');
  const history = await import('../packages/workspace/ct-history.mts');
  let local = history.emptyCtHistoryStore();
  for (let i = 0; i < history.MAX_CT_HISTORY_SEARCHES; i++) {
    local = history.recordCtHistorySearch(local, `query ${i}`, [`d${i}.example`], { checkedAt: NOW }).store;
  }
  assert.equal(local.entries.length, history.MAX_CT_HISTORY_SEARCHES);
  const state = localStore(t, [['ct_history', local]]);
  const options = { certificateCount: 1, truncated: false, checkedAt: '2026-09-02T00:00:00.000Z' };
  await assert.rejects(saveCtHistorySearch('additional', ['new.example'], options), /history is full/u);
  assert.equal(state.writes, 0);
  assert.deepEqual(state.documents.get('ct_history'), local);
  const updated = await saveCtHistorySearch('query 0', ['new.example'], options);
  assert.equal(updated.store.entries.length, local.entries.length);
  assert.deepEqual(updated.store.entries[0]?.domains, ['new.example']);
});
