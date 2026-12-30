import { addCaseAttachments, assertDerivedCaseAttachmentSource, readCaseAttachment, removeCaseAttachment, type CaseAttachment } from '../../../packages/cases/case-attachment-model.mts';
import { enforceStoreBudget } from '../../../packages/cases/case-storage-model.mts';
import type { CaseRecord } from '../../../packages/cases/case-model.mts';
import { updateCase } from '../../../packages/cases/case-record-operations.mts';
import { localCaseReviewPin, type LocalCaseReviewSummary } from '../../../packages/cases/case-review-summary.mts';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../../../packages/contracts/selected-file-limits.mts';
import { captureRetainedFiles } from '../../../packages/evidence/retained-file.mts';
import { sha256ArtifactBytes } from '../../../packages/evidence/artifact-integrity.mts';
import { declareImageDerivation } from '../../../packages/evidence/image-regions.mts';
import type { BrowserCaptureAttachmentReview, SelectedInvestigationFile } from './investigation-package-worker-model.ts';
import { investigationFileMediaType } from '../../../packages/investigation/investigation-manifest.mts';
import { mergeExternalFindingsIntoCase, parseExternalFindingsDocument, type ExternalFindingsDocument } from '../../../packages/interchange/external-findings-import.mts';
import { browserLocalDataCollection, browserLocalDataProvider, updateBrowserLocalData } from './browser-local-data-service.ts';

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

/**
 * One reference for the manifest and one for each distinct declaration that has matching bytes. Equal copies prove the same
 * content once, so they add no reference, and declarations of the same content share one body. The Case capacity is checked
 * before any file is read or any reference is made.
 */
export async function prepareCaptureAttachments(manifest: Blob, source: string,
  review: Pick<BrowserCaptureAttachmentReview, 'artifacts' | 'matches' | 'contents'> | null, retained: number): Promise<readonly SelectedCaseAttachment[]> {
  const declared = new Map<string, Readonly<{ declaration: BrowserCaptureAttachmentReview['artifacts'][number]; file: Blob }>>();
  for (const [index, match] of (review?.matches ?? []).entries()) {
    if (match.state !== 'matched') continue;
    const declaration = review!.artifacts[index]!, file = review!.contents.get(match.matchingIds[0]!);
    if (!file) throw new Error('A reviewed capture file is no longer available. Select the files again.');
    const key = JSON.stringify([declaration.fileName, declaration.mimeType, declaration.observedAt, declaration.bytes, declaration.sha256]);
    if (!declared.has(key)) declared.set(key, { declaration, file });
  }
  const needed = declared.size + 1;
  if (needed > MAX_SELECTED_FILES - retained) {
    throw new Error(`This manifest and its matching attachments need ${needed} file references, but this Case already has ${retained} of ${MAX_SELECTED_FILES}. Nothing was saved. Remove retained files that you no longer need, or import without retaining the originals.`);
  }
  const retainedAt = new Date().toISOString(), bytes = new Uint8Array(await manifest.arrayBuffer());
  try {
    return [
      { file: manifest, attachment: readCaseAttachment({ id: crypto.randomUUID(), fileName: manifest instanceof File ? manifest.name : 'capture-manifest.json',
        mediaType: 'application/json', source, observedAt: null, retainedAt, byteLength: bytes.length, digestSha256: await sha256ArtifactBytes(bytes) }) },
      ...[...declared.values()].map(({ declaration, file }) => ({ file, attachment: readCaseAttachment({ id: crypto.randomUUID(), fileName: declaration.fileName,
        mediaType: declaration.mimeType, source, observedAt: declaration.observedAt, retainedAt, byteLength: declaration.bytes, digestSha256: `sha256:${declaration.sha256}` }) })),
    ];
  } finally { bytes.fill(0); }
}

function preserveExistingEvidence(cases: CaseRecord[]) {
  const bounded = enforceStoreBudget(cases);
  if (bounded.pruned) throw new Error('The file references do not fit the Case metadata budget. Export or remove saved data first; existing evidence was not pruned.');
  return bounded;
}

/** The exact Case state (the existing response-context comparison) and retained source file a derived review was prepared from. */
export type ExpectedCaseReviewSource = Readonly<{ responseContext: string; attachment: Pick<CaseAttachment, 'id' | 'digestSha256' | 'byteLength' | 'retainedAt'> }>;

export async function retainCaseAttachments(caseId: string, input: readonly SelectedCaseAttachment[], context?:
  { findings: ExternalFindingsDocument; reviewSummary?: never; expectedSource?: never }
  | { reviewSummary: LocalCaseReviewSummary; findings?: never; expectedSource?: ExpectedCaseReviewSource }) {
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
    const expected = context?.expectedSource;
    // Checked inside the write: a review of an older Case revision or a changed source file is refused.
    if (expected && (JSON.stringify(original) !== expected.responseContext || !(original.attachments ?? []).some(item => item.id === expected.attachment.id
      && item.digestSha256 === expected.attachment.digestSha256 && item.byteLength === expected.attachment.byteLength && item.retainedAt === expected.attachment.retainedAt))) {
      throw new Error('The Case or its reviewed proposal changed after this review was prepared. Nothing was saved; review it again.');
    }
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
