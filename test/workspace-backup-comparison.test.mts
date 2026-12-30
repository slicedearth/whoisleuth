import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { buildWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { encryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { runLocalDataWorkerRequest } from '../frontend/src/lib/browser-local-data-worker-model.ts';
import { compareBackupFiles } from '../frontend/src/lib/analysis/workspace-backup-comparison.ts';

const first = '2026-04-15T10:31:00.000Z';
const second = '2026-05-15T11:04:00.000Z';
const selected = (value: unknown, passphrase = '') => ({ file: new Blob([JSON.stringify(value)]), passphrase });
const sample = { ...createCase({ domain: 'one.test' }, first), id: 'case-one',
  notes: [{ id: 'note-one', body: 'A private note', createdAt: first }] };
const list = { updatedAt: first, results: [{ domain: 'one.test', availability: 'registered' }], history: [], baseline: [] };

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
  assert.deepEqual(changed.find(row => row.id === 'cases')?.changes, [{ key: 'case-one', state: 'Changed' }]);
  assert.deepEqual(changed.find(row => row.id === 'watchlists')?.changes,
    [{ key: 'First', state: 'Only A' }, { key: 'Second', state: 'Only B' }]);
  assert.doesNotMatch(JSON.stringify(result), /one\.test|private-file|private note|sha256:|Analyst-retained/u);
});
