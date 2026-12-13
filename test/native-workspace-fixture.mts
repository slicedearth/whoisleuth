import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createCase } from '../packages/cases/case-model.mts';
import { buildWorkspaceArchive, readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { matchRecoveryFiles, workspaceAttachmentGroups } from '../packages/workspace/workspace-recovery.mts';
import { decryptWorkspaceArchive, encryptWorkspaceArchive } from '../frontend/src/lib/analysis/workspace-archive-crypto.ts';
import { prepareCaseReviewHandoff, readPackagedCaseReview } from '../frontend/src/lib/case-review-package.ts';
import { runInvestigationPackageOperation } from '../frontend/src/lib/investigation-package-worker-model.ts';

const generatedAt = '2026-09-01T00:00:00.000Z';
const passphrase = 'synthetic workspace handoff only';
const suffix = `afé-${'x'.repeat(190)}.bin`;
const originals = ['C', 'c'].map((prefix, i) => {
  const body = Uint8Array.of(0, 13, 10, 128, 255, i);
  return {
    attachment: {
      id: `original-${i}`, fileName: prefix + suffix, mediaType: 'application/octet-stream' as const,
      source: 'Selected original', retainedAt: generatedAt, observedAt: generatedAt, byteLength: body.length,
      digestSha256: `sha256:${createHash('sha256').update(body).digest('hex')}`,
    },
    file: new Blob([body]),
  };
});

// The two handoff files have distinct transport names. The original names
// are metadata only, even on a case-insensitive or normalising file system.
export async function makeWorkspaceFixture() {
  const record = { ...createCase({ domain: 'handoff.example' }, generatedAt), id: 'case-handoff',
    title: 'Café review', attachments: originals.map(item => item.attachment) };
  const backup = await encryptWorkspaceArchive(await buildWorkspaceArchive({ cases: [record] }, { generatedAt }), passphrase);
  const handoff = await prepareCaseReviewHandoff(record, record.attachments.map(item => item.id),
    new AbortController().signal, async () => [...originals].reverse());
  const built = await runInvestigationPackageOperation({ kind: 'build', input: {
    files: handoff.files, workflow: 'Case review', generatedAt, applicationVersion: '2.12.0',
  } });
  assert.equal(built.kind, 'build');
  return { backup: JSON.stringify(backup), bundle: Buffer.from(await built.result.file.arrayBuffer()).toString('base64') };
}

export async function checkWorkspaceFixture({ backup, bundle }: Awaited<ReturnType<typeof makeWorkspaceFixture>>) {
  const restored = await readWorkspaceArchive(await decryptWorkspaceArchive(JSON.parse(backup), passphrase));
  const groups = workspaceAttachmentGroups(restored);
  const review = await runInvestigationPackageOperation({ kind: 'inspect', input: {
    file: new Blob([Buffer.from(bundle, 'base64')]),
  } });
  assert.equal(review.kind, 'inspect');
  const packaged = await readPackagedCaseReview(review.result);
  assert.equal(packaged.record.title, 'Café review');
  assert.equal(packaged.missing.length, 0);
  assert.deepEqual(packaged.record.attachments, originals.map(item => item.attachment));
  const files = [...packaged.files].filter(([id]) => id !== packaged.entryId).map(([, file]) => file);
  const matched = await matchRecoveryFiles(groups, files.reverse());
  assert.deepEqual(matched.map(item => item.reference.digestSha256).sort(),
    originals.map(item => item.attachment.digestSha256).sort());
  await assert.rejects(matchRecoveryFiles(groups, [...files, new Blob([new Uint8Array(6)])]));
}
