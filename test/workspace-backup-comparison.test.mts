import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { emptyAnalystReviewStateStore } from '../packages/monitoring/analyst-review-state-store.mts';
import { buildSavedWorkspaceArchive, buildWorkspaceArchive, readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { encryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { runLocalDataWorkerRequest } from '../frontend/src/lib/browser-local-data-worker-model.ts';
import { compareBackupFiles } from '../frontend/src/lib/analysis/workspace-backup-comparison.ts';
import { matchesBackupSelection, type RecoveryChoice } from '../frontend/src/lib/analysis/workspace-backup-selection.ts';

const first = '2026-04-15T10:31:00.000Z';
const second = '2026-05-15T11:04:00.000Z';
const selected = (value: unknown, passphrase = '') => ({ file: new Blob([JSON.stringify(value)]), passphrase });
const sample = { ...createCase({ domain: 'one.test' }, first), id: 'case-one',
  notes: [{ id: 'note-one', body: 'A private note', createdAt: first }] };
const list = { updatedAt: first, results: [{ domain: 'one.test', availability: 'registered' }], history: [], baseline: [] };
const subjectKey = 'review:case:' + 'a'.repeat(64);
const reviewState = (disposition: string) => ({ ...emptyAnalystReviewStateStore(), records: [{
  subjectKey, disposition, reviewedFingerprint: 'material:' + 'b'.repeat(64), evidenceFamily: 'case',
  reviewedAt: first, reviewDueAt: null, expiresAt: null, rationale: 'private explanation',
  caseIds: [sample.id], campaignIds: [], history: [], historyOmitted: 0,
}] });

test('same IDs reveal changed fields and decision categories without sending analyst text or targets', async () => {
  const decision = { id: 'decision-one', summary: 'private summary', rationale: 'private reasoning',
    confidenceBasis: '', evidencePinIds: [], createdAt: first };
  const backup = (other: boolean) => buildWorkspaceArchive({
    cases: [{ ...sample, status: other ? 'monitoring' : 'reviewing', decisions: [{ ...decision,
      rationale: other ? 'updated private reasoning' : decision.rationale, confidence: other ? 'high' : 'low' }] }],
    watchlists: { First: { ...list, updatedAt: other ? second : first } },
    analystReviewState: reviewState(other ? 'resolved' : 'open'),
  }, { generatedAt: first });
  const result = await compareBackupFiles([selected(await backup(false)), selected(await backup(true))]);
  const change = (id: string) => result.sections.find(item => item.id === id)?.changes?.[0];
  assert.deepEqual(change('cases')?.fields, [
    { label: 'Status', a: 'Reviewing', b: 'Monitoring' }, { label: 'Decisions', a: '1 item', b: '1 item' },
  ]);
  assert.deepEqual(change('cases')?.decisions, [{ key: 'decision-one', state: 'Changed', fields: [
    { label: 'Rationale', a: 'Recorded', b: 'Recorded' }, { label: 'Confidence', a: 'low', b: 'high' },
  ] }]);
  // A saved-list history entry also holds the check time.
  assert.deepEqual(change('watchlists')?.fields?.map(field => field.label), ['History', 'Last update']);
  assert.deepEqual(change('analystReviewState')?.fields, [{ label: 'Disposition', a: 'Open', b: 'Resolved' }]);
  assert.doesNotMatch(JSON.stringify(result), /one\.test|private|material:|sha256:/u);
});

test('Cases unique to either backup keep their decision IDs without revealing the decision text', async () => {
  const decision = { id: 'd1', summary: 'Private decision', rationale: 'Private reason', confidence: 'low',
    confidenceBasis: '', evidencePinIds: [], createdAt: first };
  const one = selected(await buildWorkspaceArchive({ cases: [{ ...sample, decisions: [decision] }] }, { generatedAt: first }));
  const empty = selected(await buildWorkspaceArchive({}, { generatedAt: second }));
  for (const [a, b, state] of [[one, empty, 'Only A'], [empty, one, 'Only B']] as const) {
    const result = await compareBackupFiles([a, b]);
    assert.deepEqual(result.sections.find(item => item.id === 'cases')?.changes, [
      { key: sample.id, state, decisions: [{ key: 'd1', state }] },
    ]);
    assert.doesNotMatch(JSON.stringify(result), /private|one\.test/iu);
  }
});

test('even across encrypted and plain backups, file order and export time alone do not change the report', async () => {
  const input = { cases: [sample], watchlists: { First: list } };
  const a = await buildWorkspaceArchive(input, { generatedAt: second });
  const b = await buildWorkspaceArchive(input, { generatedAt: first });
  const phrase = 'fictional comparison fixture';
  const encrypted = await encryptWorkspaceArchive(b, phrase);
  const response = await runLocalDataWorkerRequest({ kind: 'compare-backups', files: [selected(a), selected(encrypted, phrase)] });
  assert.equal(response.kind, 'backups-compared');
  const result = response.result;
  assert.deepEqual([result.first.created, result.second.created, result.second.encrypted], [second, first, true]);
  assert.ok(result.sections.length > 10);
  assert.deepEqual(result.sections.filter(row => row.state !== 'Same'), []);
  assert.doesNotMatch(JSON.stringify(result), /one\.test|fictional comparison fixture|private note|sha256:/u);
  const refused = await runLocalDataWorkerRequest({ kind: 'compare-backups', files: [selected(a), selected(encrypted, 'wrong backup passphrase')] });
  assert.equal(refused.kind, 'error');
  assert.match(refused.detail, /backup B/u);
  assert.doesNotMatch(JSON.stringify(refused), /one\.test|wrong backup passphrase|private note|sha256:/u);
  Object.assign(a.sections.cases.cases[0]!, { domain: 'two.test' });
  await assert.rejects(compareBackupFiles([selected(a), selected(b)]), /backup A/u);
});

test('opening a historical backup does not turn synthetic empty sections into comparable data', async () => {
  const old = JSON.parse(readFileSync(new URL('fixtures/workspace-populated-v5-public.json', import.meta.url), 'utf8'));
  const fresh = await buildWorkspaceArchive({}, { generatedAt: second });
  const { sections } = await compareBackupFiles([selected(old), selected(fresh)]);
  for (const id of ['analystReviewState', 'caseViews']) {
    const section = sections.find(item => item.id === id)!;
    assert.deepEqual([section.state, section.a, section.b], ['Not comparable', null, 0]);
  }
  assert.equal(sections.find(item => item.id === 'cases')!.state, 'Different formats');
  const repeated = await compareBackupFiles([selected(old), selected(old)]);
  assert.equal(repeated.sections.find(item => item.id === 'cases')!.state, 'Same');
  assert.equal(repeated.sections.find(item => item.id === 'analystReviewState')!.state, 'Not comparable');
});

test('same ID on different domains is a conflict and duplicate records cannot establish equivalence', async () => {
  const a = await buildWorkspaceArchive({ cases: [sample] }, { generatedAt: first });
  const b = await buildWorkspaceArchive({ cases: [{ ...sample, domain: 'two.test' }] }, { generatedAt: first });
  const conflict = await compareBackupFiles([selected(a), selected(b)]);
  assert.deepEqual(conflict.sections.find(section => section.id === 'cases')?.changes, [{ key: sample.id, state: 'Identity conflict' }]);
  const ambiguous = await buildSavedWorkspaceArchive({}, { cases: { ...a.sections.cases, cases: [sample, sample] } }, { generatedAt: first });
  const result = await compareBackupFiles([selected(ambiguous), selected(ambiguous)]);
  assert.equal(result.sections.find(section => section.id === 'cases')?.state, 'Not comparable');
  assert.equal(result.originals, null);
  assert.equal(result.originalCases, null);
  const answer = await runLocalDataWorkerRequest({ kind: 'select-backup-records', selection: {
    source: selected(ambiguous), identity: result.first, choices: [{ section: 'cases', key: sample.id }],
  } });
  assert.equal(answer.kind, 'error');
});

test('same totals can hide a swapped list, a changed Case or a different original', async () => {
  const attached = (letter: string) => ({ id: 'attachment', fileName: 'private-file.txt', mediaType: 'application/octet-stream',
    source: 'Analyst-retained source', observedAt: first, retainedAt: first, digestSha256: 'sha256:' + letter.repeat(64), byteLength: 23 });
  const backup = (name: string, digest: string) => buildWorkspaceArchive({
    watchlists: { [name]: list }, cases: [{ ...sample, attachments: [attached(digest)] }],
  }, { generatedAt: first });
  const result = await compareBackupFiles([selected(await backup('First', 'a')), selected(await backup('Second', 'b'))]);
  assert.deepEqual(result.originals, { onlyA: 1, onlyB: 1, both: 0 });
  const changed = result.sections.filter(row => row.state !== 'Same');
  assert.deepEqual(changed.map(row => row.id).sort(), ['cases', 'watchlists']);
  assert.deepEqual(result.originalCases, [{ caseId: 'case-one', onlyA: 1, onlyB: 1 }]);
  assert.deepEqual(changed.find(row => row.id === 'cases')?.changes, [{ key: 'case-one', state: 'Changed',
    fields: [{ label: 'Attachment references', a: '1 item', b: '1 item' }] }]);
  assert.deepEqual(changed.find(row => row.id === 'watchlists')?.changes,
    [{ key: 'First', state: 'Only A' }, { key: 'Second', state: 'Only B' }]);
  assert.doesNotMatch(JSON.stringify(result), /one\.test|private-file|private note|sha256:|Analyst-retained/u);
});

test('shared original requirements count once, with each Case still listed; inconsistent lengths stay unknown', async () => {
  const file = { id: 'retained', fileName: 'not-for-comparison.bin', mediaType: 'application/octet-stream',
    source: null, observedAt: first, retainedAt: first, digestSha256: 'sha256:' + 'c'.repeat(64), byteLength: 8 };
  const one = { ...sample, attachments: [file] };
  const a = selected(await buildWorkspaceArchive({ cases: [one, { ...one, id: 'case-two', domain: 'two.test' }] }, { generatedAt: first }));
  const empty = selected(await buildWorkspaceArchive({}, { generatedAt: second }));
  const result = await compareBackupFiles([a, empty]);
  assert.deepEqual(result.originals, { onlyA: 1, both: 0, onlyB: 0 });
  assert.deepEqual(result.originalCases, [
    { caseId: 'case-one', onlyA: 1, onlyB: 0 }, { caseId: 'case-two', onlyA: 1, onlyB: 0 },
  ]);
  const b = selected(await buildWorkspaceArchive({ cases: [{ ...sample, attachments: [{ ...file, byteLength: 9 }] }] }, { generatedAt: second }));
  const inconsistent = await compareBackupFiles([a, b]);
  assert.equal(inconsistent.originals, null);
  assert.equal(inconsistent.originalCases, null);
  assert.doesNotMatch(JSON.stringify(result), /not-for-comparison|sha256:|one\.test|two\.test/u);
});

test('one encrypted source yields only the requested records; unknown, duplicate, stale and oversized selections fail closed', async () => {
  const a = await buildWorkspaceArchive({}, { generatedAt: first });
  const b = await buildWorkspaceArchive({
    cases: [sample, { ...sample, id: 'other', domain: 'other.example' }],
    brandProfiles: [{ id: 'profile', name: 'Example', officialDomains: ['profile.example'] }],
    watchlists: { First: list, Excluded: list }, analystReviewState: reviewState('resolved'),
    settings: { theme: 'light' },
  }, { generatedAt: second });
  const phrase = 'synthetic recovery exercise';
  const source = selected(await encryptWorkspaceArchive(b, phrase), phrase);
  const result = await compareBackupFiles([selected(a), source]);
  assert.equal(result.sections.find(row => row.id === 'brandProfiles')?.changes?.[0]?.key, 'profile');
  const request = (choices: readonly RecoveryChoice[], file = source) => runLocalDataWorkerRequest({ kind: 'select-backup-records',
    selection: { source: file, identity: result.second, choices } });
  const item = { section: 'cases', key: sample.id } as const;
  const choices = [item, { section: 'watchlists', key: 'First' }, { section: 'brandProfiles', key: 'profile' },
    { section: 'analystReviewState', key: subjectKey }] as const;
  const chosen = await request(choices);
  assert.equal(chosen.kind, 'backup-records-selected');
  assert.equal(matchesBackupSelection(chosen.result, choices), true);
  assert.equal(matchesBackupSelection(chosen.result, choices.slice(1)), false);
  assert.equal(matchesBackupSelection(chosen.result, [...choices.slice(1), { section: 'cases', key: 'other' }]), false);
  assert.equal(chosen.result.encrypted, true);
  assert.deepEqual(chosen.result.sections, ['cases', 'watchlists', 'brandProfiles', 'analystReviewState']);
  const sections = (await readWorkspaceArchive(chosen.result.subset)).sections;
  const body = (id: string) => sections.find(section => section.id === id)?.data;
  assert.deepEqual(body('cases'), { ...b.sections.cases, cases: [sample] });
  assert.deepEqual(body('watchlists'), { ...b.sections.watchlists, watchlists: { First: b.sections.watchlists.watchlists.First } });
  assert.deepEqual(body('brandProfiles'), b.sections.brandProfiles);
  assert.deepEqual(body('analystReviewState'), reviewState('resolved'));
  assert.doesNotMatch(JSON.stringify(chosen), /other\.example|Excluded|synthetic recovery exercise|light/u);
  const replacement = selected(await encryptWorkspaceArchive(b, phrase), phrase);
  for (const response of [await request([]), await request([item, item]), await request([{ section: 'cases', key: 'missing' }]),
    await request(Array.from({ length: 51 }, (_, i) => ({ section: 'cases', key: 'id-' + i }))),
    await request([item], replacement), await request([item], { file: source.file, passphrase: 'different synthetic passphrase' })]) {
    assert.equal(response.kind, 'error');
    assert.doesNotMatch(JSON.stringify(response), /one\.test|synthetic|private|sha256:/u);
  }
});
