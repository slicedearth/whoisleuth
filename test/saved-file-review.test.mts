import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { identifySavedFile, previewSavedCaseFile } from '../frontend/src/lib/analysis/saved-file-review.ts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { buildCaseExport } from '../packages/cases/case-storage-model.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';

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
  ] as const) {
    const result = await identifySavedFile(file);
    assert.equal(result?.id, type);
    assert.equal(result?.supported, true);
    assert.doesNotMatch(JSON.stringify(result), /selected\.example|private\.example|Confidential/u);
  }
  assert.deepEqual(await previewSavedCaseFile(json(cases)), {
    count: 1, skipped: 0, brandProfileReferencesOmitted: 0, authoredHistoryOmitted: 0, evidenceHistoryOmitted: 0,
  });
});

test('future, malformed and ambiguous exports do not silently route into an importer', async () => {
  const future = json({ version: CASE_SCHEMA_VERSION + 1, cases: [] });
  assert.equal((await identifySavedFile(future))?.supported, false);
  await assert.rejects(previewSavedCaseFile(future));
  const bad = json({ schema: 'not-a-saved-format', version: CASE_SCHEMA_VERSION, cases: [] });
  assert.equal(await identifySavedFile(bad), null);
  await assert.rejects(previewSavedCaseFile(bad));
  assert.equal(await identifySavedFile(json({ version: CASE_SCHEMA_VERSION, cases: [], packet: {}, integrity: {} })), null);
  await assert.rejects(identifySavedFile(new Blob(['{"version":1,"version":2,"cases":[]}'])));
  await assert.rejects(identifySavedFile(new Blob([new Uint8Array([0xc0, 0xaf])])));
});
