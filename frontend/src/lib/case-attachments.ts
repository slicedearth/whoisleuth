import { addCaseAttachments, assertDerivedCaseAttachmentSource, readCaseAttachment, removeCaseAttachment, type CaseAttachment } from '../../../packages/cases/case-attachment-model.mts';
import { enforceStoreBudget } from '../../../packages/cases/case-storage-model.mts';
import type { CaseRecord } from '../../../packages/cases/case-model.mts';
import { updateCase } from '../../../packages/cases/case-record-operations.mts';
import { localCaseReviewPin, type LocalCaseReviewSummary } from '../../../packages/cases/case-review-summary.mts';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../../../packages/contracts/selected-file-limits.mts';
import { captureRetainedFiles } from '../../../packages/evidence/retained-file.mts';
import { sha256ArtifactBytes } from '../../../packages/evidence/artifact-integrity.mts';
import { declareImageDerivation } from '../../../packages/evidence/image-regions.mts';
import { identifySelectedRecoveryFiles, matchesRecoveryOriginal } from '../../../packages/workspace/workspace-recovery.mts';
import type { SelectedInvestigationFile } from './investigation-package-worker-model.ts';
import { investigationFileMediaType } from '../../../packages/investigation/investigation-manifest.mts';
import { mergeExternalFindingsIntoCase, parseExternalFindingsDocument, type ExternalFindingsDocument } from '../../../packages/interchange/external-findings-import.mts';
import { browserLocalDataCollection, browserLocalDataProvider, updateBrowserLocalData } from './browser-local-data-service.ts';
import { currentBrowserWorkspaceId } from './browser-workspace-context.ts';

export type SelectedCaseAttachment = Readonly<{ attachment: CaseAttachment; file: Blob }>;

export async function prepareCaseAttachmentFiles(files: readonly File[], source: string | null, observedAt: string | null): Promise<readonly SelectedCaseAttachment[]> {
  if (!Array.isArray(files) || !files.length || files.length > MAX_SELECTED_FILES) throw new Error(`Select between 1 and ${MAX_SELECTED_FILES} files.`);
  let total = 0;
  const selected = files.map(file => {
    if (!(file instanceof File) || !file.size || file.size > MAX_SELECTED_FILE_TOTAL_BYTES - total) throw new Error('Selected files are empty or exceed the combined 64-MiB limit.');
    total += file.size;
    // Validate declared provenance before reading any body bytes.
    const attachment = readCaseAttachment({ id: crypto.randomUUID(), fileName: file.name, mediaType: investigationFileMediaType(file.name),
      source, observedAt, retainedAt: new Date().toISOString(), byteLength: file.size, digestSha256: `sha256:${'0'.repeat(64)}` });
    return { file: file.slice(), attachment };
  });
  const result: SelectedCaseAttachment[] = [];
  for (const item of selected) {
    const bytes = new Uint8Array(await item.file.arrayBuffer());
    try {
      result.push({ file: item.file, attachment: readCaseAttachment({ ...item.attachment, digestSha256: await sha256ArtifactBytes(bytes) }) });
    } finally { bytes.fill(0); }
  }
  return result;
}

function preserveExistingEvidence(cases: CaseRecord[]) {
  const bounded = enforceStoreBudget(cases);
  if (bounded.pruned) throw new Error('The file references do not fit the Case metadata budget. Export or remove saved data first; existing evidence was not pruned.');
  return bounded;
}

export async function retainCaseAttachments(caseId: string, input: readonly SelectedCaseAttachment[], context?:
  { findings: ExternalFindingsDocument; reviewSummary?: never } | { reviewSummary: LocalCaseReviewSummary; findings?: never }) {
  if (!Array.isArray(input) || !input.length || input.length > MAX_SELECTED_FILES) throw new Error(`Select between 1 and ${MAX_SELECTED_FILES} attachments to retain.`);
  const now = new Date().toISOString();
  const selected = input.map(item => ({ attachment: readCaseAttachment({ ...item.attachment, retainedAt: now }), file: item.file }));
  const bodies = new Map<Blob, { reference: { digestSha256: string; byteLength: number }; file: Blob }>();
  for (const { attachment, file } of selected) {
    const reference = { digestSha256: attachment.digestSha256, byteLength: attachment.byteLength };
    const previous = bodies.get(file);
    if (previous && JSON.stringify(previous.reference) !== JSON.stringify(reference)) throw new Error('One selected file has conflicting content declarations.');
    bodies.set(file, { reference, file });
  }
  const files = captureRetainedFiles([...bodies.values()]);
  // The bounded parser detaches fields synchronously, including reactive views.
  if (context?.findings && context.reviewSummary) throw new TypeError('Select an imported finding or a local review summary, not both.');
  const imported = context?.findings ? parseExternalFindingsDocument(context.findings) : null;
  const reviewPin = context?.reviewSummary ? localCaseReviewPin(context.reviewSummary) : null;
  if (context?.reviewSummary && !selected.some(item => item.attachment.digestSha256 === context.reviewSummary.reportDigestSha256)) throw new TypeError('The local review summary must identify a report retained in this operation.');
  return updateBrowserLocalData('cases', current => {
    const original = current.find(record => record.id === caseId);
    if (!original) throw new Error('The Case is no longer available. No files were retained.');
    for (const item of selected) assertDerivedCaseAttachmentSource(original, item.attachment);
    let merged = imported ? mergeExternalFindingsIntoCase(current, caseId, imported) : { cases: current, record: original };
    if (reviewPin && !original.evidencePins.some(pin => pin.label === reviewPin.label && pin.source === reviewPin.source && pin.value === reviewPin.value && pin.observedAt === null
      && pin.completeness === reviewPin.completeness && pin.truncated === false && JSON.stringify(pin.limitations) === JSON.stringify(reviewPin.limitations))) {
      merged = updateCase(current, caseId, { evidencePin: reviewPin }, now);
    }
    const record = addCaseAttachments(merged.record, selected.map(item => item.attachment), now);
    const { cases } = preserveExistingEvidence(merged.cases.map(item => item.id === caseId ? record : item));
    return { document: cases, result: { cases, record: cases.find(item => item.id === caseId)!, pruned: 0 } };
  }, { files });
}

export async function removeRetainedCaseAttachment(caseId: string, expected: CaseAttachment) {
  const reference = readCaseAttachment(expected), now = new Date().toISOString();
  return updateBrowserLocalData('cases', current => {
    const original = current.find(record => record.id === caseId);
    if (!original) throw new Error('The Case is no longer available.');
    const record = removeCaseAttachment(original, reference.id, reference, now);
    const cases = current.map(item => item.id === caseId ? record : item);
    return { document: cases, result: { cases, record, pruned: 0 } };
  });
}

/** Reattach verified bytes to an unchanged reference, not a new observation. */
export async function restoreRetainedCaseFile(caseId: string, expected: CaseAttachment, file: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const reference = readCaseAttachment(expected), workspace = currentBrowserWorkspaceId();
  const mismatch = () => new Error('The selected file does not match the recorded size and SHA-256. Nothing was restored.');
  if (file.size !== reference.byteLength) throw mismatch();
  const [provider, definition] = await Promise.all([browserLocalDataProvider(), browserLocalDataCollection('cases')]);
  const references = new Map([[reference.digestSha256, reference]]);
  for await (const selected of identifySelectedRecoveryFiles([file], signal)) {
    if (!matchesRecoveryOriginal(references, selected.reference)) throw mismatch();
    return provider.update(definition, async current => {
      if (currentBrowserWorkspaceId() !== workspace) throw new Error('The workspace changed. Nothing was restored.');
      const record = current.find(item => item.id === caseId);
      const existing = record?.attachments?.find(item => item.id === reference.id);
      if (!record || !existing || JSON.stringify(readCaseAttachment(existing)) !== JSON.stringify(reference)) {
        throw new Error('The file reference changed or was removed. Refresh the Case before restoring it.');
      }
      // Check on every revision attempt. An unreadable body is not missing, and
      // a concurrent write invalidates the provider's expected Case revision.
      const stored = await provider.readFiles(definition, [selected.reference]);
      if (stored.get(reference.digestSha256) !== null) throw new Error('The retained file is already available. Nothing was replaced.');
      return { document: current, result: { cases: current, record, pruned: 0 } };
    }, { files: [selected], signal });
  }
  throw mismatch();
}

export class MissingCaseFileError extends Error {
  constructor() {
    super('The reference is retained, but its original bytes are missing from this workspace.');
    this.name = 'MissingCaseFileError';
  }
}

export async function readRetainedCaseFile(attachment: CaseAttachment): Promise<Blob> {
  return (await readRetainedCaseFiles([attachment]))[0]!.file;
}

/** Re-read selected bytes for each export; keep each reference's own provenance. */
export async function prepareCaseAttachmentExport(attachments: readonly CaseAttachment[], signal: AbortSignal,
  readFiles: typeof readRetainedCaseFiles = readRetainedCaseFiles): Promise<readonly SelectedInvestigationFile[]> {
  signal.throwIfAborted();
  const files = await readFiles(attachments);
  signal.throwIfAborted();
  return files.map(({ attachment, file }) => ({ file, mediaType: attachment.mediaType,
    source: { identity: attachment.source, observedAt: attachment.observedAt },
    imageDerivation: attachment.derivation ? declareImageDerivation(attachment.derivation) : null }));
}

export async function readRetainedCaseFiles(attachments: readonly CaseAttachment[]): Promise<readonly SelectedCaseAttachment[]> {
  return (await readSelectedCaseFileBodies(attachments)).map(file => {
    if (!file) throw new MissingCaseFileError();
    return file;
  });
}

export async function readSelectedCaseFileBodies(attachments: readonly CaseAttachment[]): Promise<readonly (SelectedCaseAttachment | null)[]> {
  if (!Array.isArray(attachments) || !attachments.length || attachments.length > MAX_SELECTED_FILES) throw new Error(`Select between 1 and ${MAX_SELECTED_FILES} retained file references.`);
  const selected = attachments.map(readCaseAttachment);
  if (selected.reduce((total, item) => total + item.byteLength, 0) > MAX_SELECTED_FILE_TOTAL_BYTES) throw new Error('The selected files exceed the combined 64-MiB export limit. Select a smaller group; no files were omitted automatically.');
  const [provider, definition] = await Promise.all([browserLocalDataProvider(), browserLocalDataCollection('cases')]);
  const files = await provider.readFiles(definition, selected.map(item => ({ digestSha256: item.digestSha256, byteLength: item.byteLength })));
  return selected.map(attachment => {
    const file = files.get(attachment.digestSha256);
    return file ? { attachment, file } : null;
  });
}
