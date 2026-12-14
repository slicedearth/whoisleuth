import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { buildCaseExport } from '../packages/cases/case-storage-model.mts';
import { caseReviewDocument, caseReviewFileSelection, readCaseReviewDocument, matchCaseReviewFiles } from '../packages/cases/case-review-package.mts';
import { addCaseAttachments, readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { canonicalArtifactJsonV2, sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../packages/contracts/selected-file-limits.mts';
import { MAX_INVESTIGATION_MANIFEST_ARTIFACTS, MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES } from '../packages/contracts/investigation-package-limits.mts';
import { MAX_EDITABLE_CASE_OUTPUT_BYTES } from '../packages/contracts/case-portability.mts';
import { prepareCaseReviewHandoff, assertCaseReviewHandoffCurrent, readPackagedCaseReview, caseOriginalFileState, compareCaseOriginalChecks } from '../frontend/src/lib/case-review-package.ts';
import { inspectCaseOriginalFiles } from '../packages/workspace/workspace-recovery.mts';
import { runInvestigationPackageOperation } from '../frontend/src/lib/investigation-package-worker-model.ts';
import { verifyOfflineArtifact, formatOfflineArtifactVerification } from '../cli/artifact-verify.mts';
import { verifyOfflineInvestigationPackage } from '../cli/investigation-package-review.mts';
import { readFile } from 'node:fs/promises';

const NOW = '2026-09-13T00:00:00.000Z';
const fresh = () => createCase({ domain: 'review.example', title: 'One reviewed incident', note: 'A retained private note.' }, NOW);
async function fixture(count = 2) {
  const originals = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const bytes = new Uint8Array([index + 1]);
    const attachment = readCaseAttachment({ id: `file-${index}`, fileName: `capture-${index}.bin`, mediaType: 'application/octet-stream', source: `Declared source ${index}`, observedAt: null, retainedAt: NOW,
      byteLength: bytes.length, digestSha256: await sha256ArtifactBytes(bytes) });
    return { attachment, file: new Blob([bytes]) };
  }));
  const record = addCaseAttachments(fresh(), originals.map(item => item.attachment), NOW);
  const read = async () => originals;
  return { record, originals, read };
}
async function build(files: Awaited<ReturnType<typeof prepareCaseReviewHandoff>>['files'], passphrase?: string) {
  const result = await runInvestigationPackageOperation({ kind: 'build', input: { files, workflow: 'Case review', generatedAt: NOW, applicationVersion: '2.4.0', ...(passphrase ? { passphrase } : {}) } });
  assert.equal(result.kind, 'build'); if (result.kind !== 'build') throw new Error('Package failed.'); return result.result;
}
async function inspect(file: Blob, passphrase?: string) {
  const result = await runInvestigationPackageOperation({ kind: 'inspect', input: { file, ...(passphrase ? { passphrase } : {}) } });
  assert.equal(result.kind, 'inspect'); if (result.kind !== 'inspect') throw new Error('Inspection failed.'); return result.result;
}

test('handoff uses one exact ordinary Case export and refuses added fields or historical shapes', () => {
  const record = fresh();
  assert.deepEqual(readCaseReviewDocument(caseReviewDocument(record, NOW)), record);
  const source = buildCaseExport([record], NOW);
  assert.throws(() => readCaseReviewDocument(JSON.stringify({ ...source, unfinishedForms: ['private draft'] })), /additional fields/u);
  const missingClosure = buildCaseExport([record], NOW); missingClosure.cases[0]!.status = 'resolved';
  assert.throws(() => readCaseReviewDocument(JSON.stringify(missingClosure)), /repair|truncate/u);
  source.cases[0]!.notes[0]!.body += 'x'.repeat(2_001);
  assert.throws(() => readCaseReviewDocument(JSON.stringify(source)), /repair|truncate/u);
  assert.throws(() => readCaseReviewDocument(JSON.stringify(buildCaseExport([record, { ...record, id: 'another-case' }], NOW))), /exactly one/u);
});

test('selection reports missing bodies, deduplicates bytes and never chooses one source as authoritative', async () => {
  const { record, originals } = await fixture();
  const first = originals[0]!.attachment;
  const duplicated = addCaseAttachments(record, [{ ...first, id: 'another-observation', source: 'Different declared source' }], NOW);
  const chosen = caseReviewFileSelection(duplicated, [first.id]);
  assert.equal(chosen.files.length, 1); assert.equal(chosen.omitted.length, 1);
  const ready = await prepareCaseReviewHandoff(duplicated, [first.id], new AbortController().signal, async () => originals);
  assert.equal(ready.files.length, 2);
  assert.equal(ready.files[1]!.source.observedAt, null);
  assert.doesNotMatch(ready.files[1]!.source.identity!, /Declared source|Different declared source/u);
  assert.deepEqual(readCaseReviewDocument(await ready.files[0]!.file.text()), duplicated);
  const matches = matchCaseReviewFiles(duplicated, [{ id: 'body', digestSha256: first.digestSha256, byteLength: first.byteLength }]);
  assert.deepEqual(matches.map(item => item.entries), [['body'], [], ['body']]);
  assert.throws(() => caseReviewFileSelection(record, ['unknown']), /no longer/u);
  assert.throws(() => caseReviewFileSelection(record, [first.id, first.id]), /invalid/u);
});

test('missing files, cancellation and changed Cases stop preparation or publication', async () => {
  const { record, originals, read } = await fixture();
  await assert.rejects(prepareCaseReviewHandoff(record, [originals[0]!.attachment.id], new AbortController().signal, async () => []), /missing/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(prepareCaseReviewHandoff(record, [], controller.signal, read), /abort/iu);
  const expected = canonicalArtifactJsonV2(record);
  await assertCaseReviewHandoffCurrent(expected, record.id, async () => [record]);
  await assert.rejects(assertCaseReviewHandoffCurrent(expected, record.id, async () => [{ ...record, title: 'Changed after review' }]), /changed/u);
  await assert.rejects(assertCaseReviewHandoffCurrent(expected, record.id, async () => []), /changed/u);
});

test('original-byte inspection covers exact selected references, not names, matching bytes or later provenance', async () => {
  const { record, originals } = await fixture();
  const selected = originals[0]!.attachment;
  const otherObservation = { ...selected, id: 'separate-observation', source: 'Another observation of these bytes' };
  const selection = caseReviewFileSelection(addCaseAttachments(record, [otherObservation], NOW), [selected.id]);
  const result = await inspectCaseOriginalFiles([{ id: record.id, attachments: selection.selected }], async group => {
    assert.deepEqual(group.map(item => item.id), [selected.id]);
    return new Map([[selected.digestSha256, originals[0]!.file]]);
  });
  const inspection = { ...result, checkedReferences: selection.selected };
  assert.equal(caseOriginalFileState(inspection, selected), 'verified');
  for (const unselected of [originals[1]!.attachment, otherObservation,
    { ...selected, source: 'Changed provenance' }, { ...selected, byteLength: selected.byteLength + 1 },
    { ...selected, digestSha256: originals[1]!.attachment.digestSha256 }]) {
    assert.equal(caseOriginalFileState(inspection, unselected), 'not_checked');
  }
  assert.equal(caseOriginalFileState(null, selected), 'not_checked');
  const missing = await inspectCaseOriginalFiles([{ id: record.id, attachments: selection.selected }], async () => new Map());
  assert.equal(caseOriginalFileState({ ...missing, checkedReferences: selection.selected }, selected), 'missing');
  const unreadable = await inspectCaseOriginalFiles([{ id: record.id, attachments: selection.selected }], async () => { throw new Error('Private storage detail'); });
  assert.equal(caseOriginalFileState({ ...unreadable, checkedReferences: selection.selected }, selected), 'unverified');
});

test('completed file comparisons use full reference identity and never turn an unselected reference into missing bytes', async () => {
  const { record, originals } = await fixture();
  const [first, second] = originals.map(item => item.attachment);
  const check = async (references: NonNullable<typeof record.attachments>, present: boolean) => ({
    ...await inspectCaseOriginalFiles([{ id: record.id, attachments: references }], async () => present
      ? new Map(originals.map(item => [item.attachment.digestSha256, item.file])) : new Map()),
    checkedReferences: references,
  });
  const previous = await check([first!, second!], true), current = await check([first!], false);
  const compared = compareCaseOriginalChecks(previous, current);
  assert.deepEqual(compared, { compared: 1, changed: [{ referenceId: first!.id, before: 'verified', after: 'missing' }], newlyChecked: 0, notRechecked: 1 });
  assert.equal(caseOriginalFileState(current, second!), 'not_checked');
  assert.deepEqual(compareCaseOriginalChecks(null, current), { compared: 0, changed: [], newlyChecked: 1, notRechecked: 0 });
  assert.deepEqual(compareCaseOriginalChecks(current, current), { compared: 1, changed: [], newlyChecked: 0, notRechecked: 0 });
  for (const changed of [
    { ...first!, source: 'Different source' }, { ...first!, observedAt: NOW },
    { ...first!, fileName: 'Different label.bin' }, { ...first!, id: 'another-reference' },
    { ...first!, retainedAt: '2026-09-14T00:00:00.000Z' },
    { ...first!, digestSha256: second!.digestSha256 }, { ...first!, byteLength: first!.byteLength + 1 },
  ]) {
    const next = await check([changed], false);
    assert.deepEqual(compareCaseOriginalChecks(current, next), { compared: 0, changed: [], newlyChecked: 1, notRechecked: 1 });
  }
  assert.equal(previous.verified, 2); assert.equal(current.missing, 1);
});

test('encrypted handoff round trip preserves exact Case and original bytes and identifies partial returns', async () => {
  const { record, originals, read } = await fixture();
  const ready = await prepareCaseReviewHandoff(record, originals.map(item => item.attachment.id), new AbortController().signal, read);
  const passphrase = 'Fixture-only review envelope';
  const built = await build(ready.files, passphrase);
  const locked = await runInvestigationPackageOperation({ kind: 'inspect', input: { file: built.file, passphrase: 'A different fixture phrase' } });
  assert.equal(locked.kind, 'error');
  const checked = await readPackagedCaseReview(await inspect(built.file, passphrase));
  assert.equal(checked.encryption, 'verified'); assert.deepEqual(checked.record, record); assert.equal(checked.missing.length, 0);
  for (const item of checked.attachments) assert.deepEqual(new Uint8Array(await checked.files.get(item.entries[0]!)!.arrayBuffer()),
    new Uint8Array(await originals.find(original => original.attachment.id === item.attachment.id)!.file.arrayBuffer()));
  const partial = await prepareCaseReviewHandoff(record, [originals[0]!.attachment.id], new AbortController().signal, read);
  const reviewed = await readPackagedCaseReview(await inspect((await build(partial.files)).file));
  assert.equal(reviewed.missing.length, 1); assert.equal(reviewed.missing[0]!.attachment.id, originals[1]!.attachment.id);
});

test('review never selects an arbitrary Case or accepts an unverified package', async () => {
  const { record } = await fixture();
  const one = await prepareCaseReviewHandoff(record, [], new AbortController().signal);
  const two = [...one.files, { ...one.files[0]!, file: new Blob([caseReviewDocument(fresh(), NOW)]) }];
  const ambiguous = await inspect((await build(two)).file);
  await assert.rejects(readPackagedCaseReview(ambiguous), /exactly one/u);
  await assert.rejects(readPackagedCaseReview({ ...ambiguous, identityVerified: false }), /Every package file/u);
  const future = JSON.parse(await one.files[0]!.file.text()); future.version += 1;
  await assert.rejects(readPackagedCaseReview(await inspect((await build([{ ...one.files[0]!, file: new Blob([JSON.stringify(future)]) }])).file)), /schema|re-export/iu);
});

test('a complete maximum-reference Case fits one bounded container without changing file-retention limits', async () => {
  assert.equal(MAX_SELECTED_FILES, 128);
  assert.equal(MAX_SELECTED_FILE_TOTAL_BYTES, 64 * 1024 * 1024);
  assert.equal(MAX_INVESTIGATION_MANIFEST_ARTIFACTS, MAX_SELECTED_FILES + 1);
  assert.equal(MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES, MAX_SELECTED_FILE_TOTAL_BYTES + MAX_EDITABLE_CASE_OUTPUT_BYTES);
  const { record, originals, read } = await fixture(MAX_SELECTED_FILES);
  const ready = await prepareCaseReviewHandoff(record, originals.map(item => item.attachment.id), new AbortController().signal, read);
  const built = await build(ready.files);
  assert.equal(built.manifest.artifacts.length, 129);
  const checked = await readPackagedCaseReview(await inspect(built.file));
  assert.equal(checked.attachments.length, 128); assert.equal(checked.missing.length, 0);
});

test('offline CLI verification distinguishes exact Case structure from package identity and original completeness', async () => {
  const { record, originals, read } = await fixture();
  const raw = caseReviewDocument(record, NOW);
  const ordinary = await verifyOfflineArtifact(raw);
  assert.equal(ordinary.artifact.kind, 'case_export'); assert.equal(ordinary.state, 'structure_valid');
  assert.equal(ordinary.artifact.schema, null); // Ordinary Case exports have no wire schema identifier.
  assert.match(formatOfflineArtifactVerification(ordinary), /case_export · no schema identifier v/u);
  assert.equal(ordinary.checks.contentIntegrity, 'not_checked'); assert.equal(ordinary.summary.recordCount, 1);
  const published = await verifyOfflineArtifact(await readFile(new URL('./fixtures/case-lifecycle/case-export-v15.json', import.meta.url), 'utf8'));
  assert.equal(published.artifact.version, 15); assert.equal(published.state, 'structure_valid');
  const ready = await prepareCaseReviewHandoff(record, originals.map(item => item.attachment.id), new AbortController().signal, read);
  const passphrase = 'CLI handoff fixture passphrase';
  const full = await verifyOfflineInvestigationPackage(new Uint8Array(await (await build(ready.files, passphrase)).file.arrayBuffer()), passphrase);
  assert.equal(full.state, 'verified'); assert.equal(full.checks.authenticatedEncryption, 'verified');
  assert.deepEqual(full.package!.caseFiles, [{ entryId: 'artifact-1', caseCount: 1, references: 2, matched: 2, missing: 0 }]);
  assert.ok(!JSON.stringify(full).includes(record.id)); assert.ok(!JSON.stringify(full).includes(record.domain));
  assert.ok(!JSON.stringify(full).includes(originals[0]!.attachment.fileName));
  assert.match(formatOfflineArtifactVerification(full), /2 of 2 references matched; 0 missing/u);
  const partial = await verifyOfflineInvestigationPackage(new Uint8Array(await (await build(ready.files.slice(0, 2))).file.arrayBuffer()));
  assert.equal(partial.state, 'partial'); assert.equal(partial.checks.contentIntegrity, 'verified');
  assert.equal(partial.package!.caseFiles[0]!.missing, 1);
  const invalid = JSON.parse(raw); invalid.cases[0].notes[0].body += 'x'.repeat(2_001);
  await assert.rejects(verifyOfflineArtifact(JSON.stringify(invalid)), /repair|truncate/u);
});

test('matching keeps reference order, every exact entry in candidate order and separate lists for equal bytes', async () => {
  const attachment = async (id: string, bytes: Uint8Array, source: string) => readCaseAttachment({ id, fileName: `${id}.bin`, mediaType: 'application/octet-stream',
    source, observedAt: null, retainedAt: NOW, byteLength: bytes.length, digestSha256: await sha256ArtifactBytes(bytes) })!;
  const [one, two, three] = [new Uint8Array([1]), new Uint8Array([2, 2]), new Uint8Array([3, 3, 3])];
  // Two references to equal bytes with different declared sources, one other reference and one whose bytes are absent.
  const references = [await attachment('first', one, 'Declared source A'), await attachment('same-bytes', one, 'Declared source B'),
    await attachment('second', two, 'Declared source C'), await attachment('absent', three, 'Declared source D')];
  const record = addCaseAttachments(fresh(), references, NOW);
  const candidates = [
    { id: 'entry-two', digestSha256: references[2]!.digestSha256, byteLength: 2 },
    { id: 'entry-one', digestSha256: references[0]!.digestSha256, byteLength: 1 },
    // The same digest with another length is not the same bytes and never matches.
    { id: 'entry-wrong-length', digestSha256: references[0]!.digestSha256, byteLength: 9 },
    { id: 'entry-one-copy', digestSha256: references[0]!.digestSha256, byteLength: 1 },
  ];
  const matched = matchCaseReviewFiles(record, candidates);
  assert.deepEqual(matched.map(item => [item.attachment.id, item.attachment.source, item.entries]), [
    ['first', 'Declared source A', ['entry-one', 'entry-one-copy']], ['same-bytes', 'Declared source B', ['entry-one', 'entry-one-copy']],
    ['second', 'Declared source C', ['entry-two']], ['absent', 'Declared source D', []],
  ]);
  // Each reference owns its list: changing one never changes another reference's result.
  matched[0]!.entries.push('changed');
  assert.deepEqual(matched[1]!.entries, ['entry-one', 'entry-one-copy']);
  // Same result as a direct comparison of every reference with every candidate.
  const direct = (readCaseAttachmentsOf(record)).map(reference => candidates.filter(file => file.digestSha256 === reference.digestSha256 && file.byteLength === reference.byteLength).map(file => file.id));
  assert.deepEqual(matchCaseReviewFiles(record, candidates).map(item => item.entries), direct);
  assert.deepEqual(matchCaseReviewFiles(fresh(), candidates), []);

  // Through the real package writer, verifier and readers: equal bytes are packaged once, both references keep their
  // own source and match that one verified entry, and the absent reference stays missing.
  const files = [{ attachment: references[0]!, file: new Blob([one]) }, { attachment: references[1]!, file: new Blob([one]) }, { attachment: references[2]!, file: new Blob([two]) }];
  const ready = await prepareCaseReviewHandoff(record, ['first', 'same-bytes', 'second'], new AbortController().signal, async () => files);
  const built = await build(ready.files);
  const reviewed = await readPackagedCaseReview(await inspect(built.file));
  assert.deepEqual(reviewed.attachments.map(item => [item.attachment.id, item.attachment.source, item.entries.length]), [
    ['first', 'Declared source A', 1], ['same-bytes', 'Declared source B', 1], ['second', 'Declared source C', 1], ['absent', 'Declared source D', 0],
  ]);
  assert.equal(reviewed.attachments[0]!.entries[0], reviewed.attachments[1]!.entries[0]);
  assert.deepEqual(reviewed.missing.map(item => item.attachment.id), ['absent']);
  const cli = await verifyOfflineInvestigationPackage(new Uint8Array(await built.file.arrayBuffer()));
  assert.deepEqual(cli.package!.caseFiles, [{ entryId: 'artifact-1', caseCount: 1, references: 4, matched: 3, missing: 1 }]);
});

function readCaseAttachmentsOf(record: ReturnType<typeof fresh>) {
  return (record.attachments ?? []) as readonly { digestSha256: string; byteLength: number }[];
}
