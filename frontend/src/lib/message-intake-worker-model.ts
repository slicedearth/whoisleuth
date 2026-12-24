import { supplierConversation, type ConversationReview } from './analysis/supplier-conversation.ts';
import { pdfPlacementMap, type PageMap } from './analysis/pdf-placements.ts';
import { MESSAGE_INTAKE_KINDS, MAX_MESSAGE_INTAKE_BYTES, MAX_MESSAGE_BATCH_FILES, MAX_MESSAGE_BATCH_GROUPS,
  type MessageIntakeKind, type MessageIntakeResult } from '../../../packages/contracts/message-intake.mts';
import { reviewSelectedInput } from '../../../packages/investigation/selected-input-review.mts';
import { createHarRedirectCollector, type HarRedirectProjection } from '../../../packages/investigation/har-redirect-declarations.mts';
import type { PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { compareSelectedPaymentInputs, PAYMENT_INPUT_FORMATS, type PaymentChangeReview, type PaymentInputFormat } from '../../../packages/investigation/payment-change-review.mts';
import { MAX_DKIM_KEY_BYTES, MAX_DKIM_MESSAGE_BYTES, type DkimVerification } from '../../../packages/contracts/dkim-verification.mts';
import { reviewMessageInput } from '../../../packages/investigation/message-intake.mts';
import { reviewArcPartStructure, type ArcHeaderStructure, type ArcPartStructure } from '../../../packages/investigation/arc-header-structure.mts';

export type MessageIntakeRequest = Readonly<{ kind: MessageIntakeKind; file: Blob; reviewedAt: string }>;
/** harRedirects is a transient browser projection beside the result, never part of the report, its download or a Case. */
export type MessageIntakeResponse = Readonly<{ kind: 'review'; result: MessageIntakeResult; pageMap?: PageMap; harRedirects?: HarRedirectProjection }> | Readonly<{ kind: 'error' }>;
type PaymentFile = Readonly<{ kind: PaymentInputFormat; file: Blob }>;
export type PaymentReviewRequest = Readonly<{ kind: 'payment-change'; earlier: PaymentFile; incoming: PaymentFile; reviewedAt: string }>;
export type PaymentReviewResponse = Readonly<{ kind: 'payment-change'; result: PaymentChangeReview }> | Readonly<{ kind: 'error' }>;
export type ArcStructureRequest = Readonly<{ kind: 'arc-structure'; message: Blob; reviewedAt: string }>;
export type ArcStructureResponse = Readonly<{ kind: 'arc-structure'; result: ArcHeaderStructure }> | Readonly<{ kind: 'error' }>;
export type DkimReviewRequest = Readonly<{ kind: 'dkim'; message: Blob; key: Blob; signatureIndex?: number }>;
export type DkimReviewResponse = Readonly<{ kind: 'dkim'; result: DkimVerification }> | Readonly<{ kind: 'error' }>;

export type MessageBatchRequest = Readonly<{ kind: 'email-batch'; files: readonly Blob[]; reviewedAt: string }>;
export type MessageBatchReview = Readonly<{
  files: readonly ('reviewed' | 'partial' | 'unavailable')[];
  groups: readonly Readonly<{ digest: string; entries: readonly Readonly<{ file: number; part: number; originalFile: boolean }>[] }>[];
  omittedGroups: number;
  conversation: ConversationReview;
}>;
export type MessageBatchResponse = Readonly<{ kind: 'email-batch'; result: MessageBatchReview }> | Readonly<{ kind: 'error' }>;

export async function runMessageBatchOperation(request: MessageBatchRequest): Promise<MessageBatchResponse> {
  const selected = request.files;
  if (!Array.isArray(selected) || selected.length < 2 || selected.length > MAX_MESSAGE_BATCH_FILES
    || selected.some(file => !(file instanceof Blob) || file.size < 1)
    || selected.reduce((total, file) => total + file.size, 0) > MAX_MESSAGE_INTAKE_BYTES) return { kind: 'error' };
  const files: ('reviewed' | 'partial' | 'unavailable')[] = [];
  const conversation = supplierConversation();
  const outerDigests: string[] = [];
  type Occurrence = { file: number; part: number; originalFile: boolean };
  const byDigest = new Map<string, Occurrence[]>();
  for (const [file, blob] of selected.entries()) {
    let bytes: Uint8Array | undefined;
    try {
      bytes = new Uint8Array(await blob.arrayBuffer());
      const parts = new Map<string, Occurrence>();
      const { report } = await reviewMessageInput(bytes, 'email', request.reviewedAt, undefined, undefined, (identity, headers, plain) => {
        conversation.observe(file,identity,headers,plain);
        if (!parts.has(identity.digestSha256)) parts.set(identity.digestSha256,
          { file, part: identity.part, originalFile: identity.parentPart === null });
      });
      files.push(report.coverage.state);
      outerDigests.push(report.source.digestSha256);
      for (const [digest, occurrence] of parts) {
        const group = byDigest.get(digest);
        if (group) group.push(occurrence); else byDigest.set(digest, [occurrence]);
      }
    } catch {
      files.push('unavailable');
      outerDigests.push('');
    } finally { bytes?.fill(0); }
  }
  const groups = [...byDigest].flatMap(([digest, entries]) => entries.length > 1
    && (entries.some(entry => entry.originalFile) || new Set(entries.map(entry => outerDigests[entry.file])).size > 1)
    ? [{ digest, entries }] : []);
  return { kind: 'email-batch', result: {
    files, conversation: conversation.finish(files), groups: groups.slice(0, MAX_MESSAGE_BATCH_GROUPS), omittedGroups: Math.max(0, groups.length - MAX_MESSAGE_BATCH_GROUPS),
  } };
}

/** Reuses the email parser and its limits; only the derived ARC structure leaves the worker. */
export async function runArcStructureOperation(request: ArcStructureRequest): Promise<ArcStructureResponse> {
  let bytes: Uint8Array | null = null;
  try {
    if (!(request?.message instanceof Blob) || request.message.size < 1 || request.message.size > MAX_MESSAGE_INTAKE_BYTES) return { kind: 'error' };
    bytes = new Uint8Array(await request.message.arrayBuffer());
    const parts: ArcPartStructure[] = [];
    let messageParts = 0;
    const { report } = await reviewMessageInput(bytes, 'email', request.reviewedAt, undefined, undefined, undefined, (part, headers) => {
      messageParts++;
      const structure = reviewArcPartStructure(part, headers);
      if (structure) parts.push(structure);
    });
    return { kind: 'arc-structure', result: { parts, messageParts,
      // Headers that could not be grouped, or were beyond the per-part bound, leave the structure incomplete.
      coverage: report.coverage.state === 'reviewed' && !parts.some(part => part.bounded || part.ungrouped) ? 'reviewed' : 'partial' } };
  } catch { return { kind: 'error' }; }
  finally { bytes?.fill(0); }
}

export async function runMessageIntakeOperation(request: MessageIntakeRequest, pdfWorker?: PDFWorker): Promise<MessageIntakeResponse> {
  let bytes: Uint8Array | null = null;
  try {
    if (!request || !MESSAGE_INTAKE_KINDS.includes(request.kind) || !(request.file instanceof Blob) || request.file.size < 1 || request.file.size > MAX_MESSAGE_INTAKE_BYTES) return { kind: 'error' };
    bytes = new Uint8Array(await request.file.arrayBuffer());
    // A HAR's declared redirect destinations are collected during the same single read; only origins leave the worker.
    const redirects = request.kind === 'har' ? createHarRedirectCollector() : null;
    const placements = request.kind === 'pdf' ? pdfPlacementMap() : null;
    const result = await reviewSelectedInput(bytes, request.kind, request.reviewedAt, pdfWorker, redirects ? { harObserver: redirects.add } : placements ? {pdfObserver:placements} : {});
    return { kind: 'review', result, ...(placements ? {pageMap: placements.result} : {}), ...(redirects ? { harRedirects: redirects.result() } : {}) };
  } catch { return { kind: 'error' }; }
  finally { bytes?.fill(0); }
}

export async function runPaymentReviewOperation(request: PaymentReviewRequest, pdfWorker?: PDFWorker): Promise<PaymentReviewResponse> {
  const buffers: Uint8Array[] = [];
  try {
    if (![request.earlier, request.incoming].every(value => PAYMENT_INPUT_FORMATS.includes(value?.kind)
      && value.file instanceof Blob && value.file.size > 0 && value.file.size <= MAX_MESSAGE_INTAKE_BYTES)) return { kind: 'error' };
    const load = async ({ file, kind }: PaymentFile) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      buffers.push(bytes);
      return { kind, bytes };
    };
    return { kind: 'payment-change', result: await compareSelectedPaymentInputs(await load(request.earlier), await load(request.incoming), request.reviewedAt, pdfWorker) };
  } catch { return { kind: 'error' }; }
  finally { for (const buffer of buffers) buffer.fill(0); }
}

export async function runDkimReviewOperation(request: DkimReviewRequest): Promise<DkimReviewResponse> {
  let message: Uint8Array | null = null, key: Uint8Array | null = null;
  try {
    if (!(request.message instanceof Blob) || request.message.size < 1 || request.message.size > MAX_DKIM_MESSAGE_BYTES
      || !(request.key instanceof Blob) || request.key.size < 1 || request.key.size > MAX_DKIM_KEY_BYTES) return { kind: 'error' };
    message = new Uint8Array(await request.message.arrayBuffer());
    key = new Uint8Array(await request.key.arrayBuffer());
    const { verifyDkimWithSelectedKey } = await import('../../../packages/evidence/dkim-verification.mts');
    return { kind: 'dkim', result: await verifyDkimWithSelectedKey(message, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(key), request.signatureIndex) };
  } catch { return { kind: 'error' }; }
  finally { message?.fill(0); key?.fill(0); }
}
