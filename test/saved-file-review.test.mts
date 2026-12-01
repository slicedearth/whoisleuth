import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { identifySavedFile, readCaseImportFile, readWorkspaceBackupFile } from '../frontend/src/lib/analysis/saved-file-review.ts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { buildCaseExport, caseStoreSavePreviewIsCurrent, prepareCaseImport } from '../packages/cases/case-storage-model.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { encryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { ENCRYPTED_INVESTIGATION_PACKAGE_MAGIC } from '../packages/contracts/investigation-package-limits.mts';
import { prepareWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';

const now = '2026-11-01T00:00:00.000Z';
const fixture = async (path: string) => new Blob([await readFile(new URL(path, import.meta.url), 'utf8')]);
const json = (value: unknown) => new Blob([JSON.stringify(value)]);

test('saved-file selection recognises the published forms without returning private values', async () => {
  const replay = buildLookupEvidence({ query: 'selected.example', type: 'domain', registrableDomain: 'selected.example' }, { generatedAt: now });
  const cases = buildCaseExport([createCase({ domain: 'private.example', title: 'Confidential description' }, now)], now);
  for (const [file, type] of [
    [json(replay), 'replay'], [await fixture('./fixtures/cli-lookup-v1.json'), 'private_lookup'],
    [json(cases), 'cases'], [await fixture('./fixtures/case-lifecycle/workspace-archive-v10-empty-current.json'), 'workspace'],
    [await fixture('./fixtures/case-lifecycle/encrypted-workspace-archive-v1.json'), 'encrypted_workspace'],
    [await fixture('./fixtures/case-lifecycle/case-response-packet-v14.json'), 'response_packet'],
  ] as const) {
    const result = await identifySavedFile(file);
    assert.equal(result?.id, type);
    assert.equal(result?.supported, true);
    assert.doesNotMatch(JSON.stringify(result), /selected\.example|private\.example|Confidential/u);
  }
});

test('backup selection hands the exact file to its verifier without reading it again', async (t) => {
  const file = await fixture('./fixtures/case-lifecycle/workspace-archive-v10-empty-current.json');
  const read = t.mock.method(file, 'arrayBuffer');
  const format = await identifySavedFile(file);
  const handoff = format?.openBackup?.();
  assert.ok(handoff);
  const prepared = await prepareWorkspaceArchive(handoff.value);
  assert.equal(prepared.read().sourceVersion, format?.version);
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(handoff.reference, (await readWorkspaceBackupFile(file)).reference);

  const raw = structuredClone(handoff.value);
  const manifest = raw.manifest as { sections: { checksum: string }[] };
  manifest.sections[0]!.checksum = `sha256:${'0'.repeat(64)}`;
  const damaged = await identifySavedFile(json(raw));
  assert.ok(damaged?.openBackup, 'Identification does not claim that checksums were verified.');
  await assert.rejects(prepareWorkspaceArchive(damaged.openBackup().value), /checksum/u);
});

test('recognises package containers from bounded bytes without claiming archive contents', async () => {
  const built = await buildInvestigationPackage({
    workflow: 'Saved evidence review', configurationDigestSha256: null,
    artifacts: [{ mediaType: 'application/json', content: new TextEncoder().encode('{"selected":"evidence"}') }],
  }, now, '2.11.0');
  const zip = await identifySavedFile(new Blob([Uint8Array.from(built.bytes)]));
  assert.equal(zip?.label, 'ZIP archive');
  assert.equal(zip?.id, 'package');
  assert.equal(zip?.version, null);
  const encrypted = await encryptInvestigationPackage(built.bytes, 'fixture package passphrase');
  const file = new Blob([Uint8Array.from(encrypted)]);
  // Container recognition does not need the complete file or a passphrase.
  file.arrayBuffer = async () => { throw new Error('Container recognition must only read its prefix.'); };
  assert.equal((await identifySavedFile(file))?.supported, true);
  encrypted[ENCRYPTED_INVESTIGATION_PACKAGE_MAGIC.length] = 255;
  assert.equal((await identifySavedFile(new Blob([Uint8Array.from(encrypted)])))?.supported, false);
});

test('Case import reviews the actual changes against the saved Cases without changing them', async () => {
  const newer = '2026-11-02T00:00:00.000Z';
  const existing = createCase({ domain: 'existing.example' }, now);
  const unchanged = createCase({ domain: 'unchanged.example' }, now);
  const incoming = createCase({ domain: 'incoming.example' }, now);
  const saved = [existing, unchanged];
  const changed = updateCase(saved, existing.id, { tags: ['review'] }, newer).record;
  const file = json(buildCaseExport([changed, unchanged, incoming], newer));
  const review = prepareCaseImport(saved, await readCaseImportFile(file));
  assert.equal(review.added, 1);
  assert.equal(review.updated, 1);
  assert.deepEqual(review.changes.map(item => [item.domain, item.kind]).sort(), [
    ['existing.example', 'update'], ['incoming.example', 'add'],
  ]);
  assert.deepEqual(existing.tags, []);
  assert.deepEqual(review.cases.find(record => record.id === existing.id)?.tags, ['review']);
  assert.equal(prepareCaseImport(review.cases, await readCaseImportFile(file)).changes.length, 0);
  const peer = updateCase(saved, existing.id, { note: 'Same-clock local change' }, now).cases;
  assert.equal(caseStoreSavePreviewIsCurrent(peer, review), false);
});

test('future, malformed and ambiguous exports do not silently route into an importer', async () => {
  const future = json({ version: CASE_SCHEMA_VERSION + 1, cases: [] });
  assert.equal((await identifySavedFile(future))?.supported, false);
  assert.throws(() => prepareCaseImport([], { version: CASE_SCHEMA_VERSION + 1, cases: [] }));
  const bad = json({ schema: 'not-a-saved-format', version: CASE_SCHEMA_VERSION, cases: [] });
  assert.equal(await identifySavedFile(bad), null);
  await assert.rejects(async () => prepareCaseImport([], await readCaseImportFile(bad)));
  assert.equal(await identifySavedFile(json({ version: CASE_SCHEMA_VERSION, cases: [], packet: {}, integrity: {} })), null);
  await assert.rejects(identifySavedFile(new Blob(['{"version":1,"version":2,"cases":[]}'])));
  await assert.rejects(identifySavedFile(new Blob([new Uint8Array([0xc0, 0xaf])])));
});
