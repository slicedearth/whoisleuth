import { browserLocalDataCollection, browserLocalDataProvider, updateBrowserLocalData } from './browser-local-data-service.ts';
import { evidenceCaseStore, normalizeEvidenceCases, readEvidenceCase, type EvidenceCase } from '../../../packages/cases/evidence-case.mts';
import { sha256ArtifactBytes } from '../../../packages/evidence/artifact-integrity.mts';
import { decodeArtifactPng, readArtifactPngDimensions } from './artifact-preview.ts';
import type { RetainedFileInput } from '../../../packages/evidence/retained-file.mts';

/** Keep the declared screenshot's bytes; do not carry its user-supplied filesystem name. */
export async function prepareEvidenceCase(title: string, file: Blob) {
  await readArtifactPngDimensions(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const screenshot = { digestSha256: await sha256ArtifactBytes(bytes), byteLength: file.size };
    return readEvidenceCase({ id: crypto.randomUUID(), title: title.trim(), createdAt: new Date().toISOString(), screenshot, messages: [] });
  } finally { bytes.fill(0); }
}

/** Capture both snapshots before waiting. A concurrent edit or deletion is never overwritten. */
export async function changeEvidenceCase(previous: EvidenceCase | null, next: EvidenceCase | null, file?: Blob, signal?: AbortSignal) {
  const before = previous && readEvidenceCase(previous), after = next && readEvidenceCase(next);
  const id = before?.id ?? after?.id;
  if (!id || (after && after.id !== id)) throw new TypeError('Choose one evidence Case.');
  signal?.throwIfAborted();
  if (file) {
    const bitmap = await decodeArtifactPng(file, signal ?? new AbortController().signal);
    bitmap.close();
  }
  signal?.throwIfAborted();
  const files: RetainedFileInput[] = after && file ? [{ reference: after.screenshot, file }] : [];
  return updateBrowserLocalData('evidence_cases', current => {
    const existing = current.records.find(item => item.id === id) ?? null;
    if (JSON.stringify(existing) !== JSON.stringify(before)) throw new Error('The Case already exists, changed or was removed. Reopen its current metadata before continuing.');
    const records = existing ? current.records.flatMap(item => item.id !== id ? [item] : after ? [after] : [])
      : [...current.records, ...(after ? [after] : [])];
    const document = normalizeEvidenceCases(evidenceCaseStore(records));
    return { document, result: document.records };
  }, { files, ...(signal ? { signal } : {}) });
}
export async function readEvidenceScreenshot(record: EvidenceCase) {
  const reference = readEvidenceCase(record).screenshot;
  const [provider, definition] = await Promise.all([browserLocalDataProvider(), browserLocalDataCollection('evidence_cases')]);
  const file = (await provider.readFiles(definition, [reference])).get(reference.digestSha256);
  if (!file) throw new Error('The screenshot reference exists, but the original bytes are missing. Select the matching original PNG to restore them.');
  return file;
}
