import { MESSAGE_INTAKE_KINDS, MAX_MESSAGE_INTAKE_BYTES, type MessageIntakeKind, type MessageIntakeResult } from '../../../packages/contracts/message-intake.mts';
import { reviewSelectedInput } from '../../../packages/investigation/selected-input-review.mts';
import type { PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { compareSelectedPaymentInputs, PAYMENT_INPUT_FORMATS, type PaymentChangeReview, type PaymentInputFormat } from '../../../packages/investigation/payment-change-review.mts';
import { MAX_DKIM_KEY_BYTES, MAX_DKIM_MESSAGE_BYTES, type DkimVerification } from '../../../packages/contracts/dkim-verification.mts';

export type MessageIntakeRequest = Readonly<{ kind: MessageIntakeKind; file: Blob; reviewedAt: string }>;
export type MessageIntakeResponse = Readonly<{ kind: 'review'; result: MessageIntakeResult }> | Readonly<{ kind: 'error' }>;
type PaymentFile = Readonly<{ kind: PaymentInputFormat; file: Blob }>;
export type PaymentReviewRequest = Readonly<{ kind: 'payment-change'; earlier: PaymentFile; incoming: PaymentFile; reviewedAt: string }>;
export type PaymentReviewResponse = Readonly<{ kind: 'payment-change'; result: PaymentChangeReview }> | Readonly<{ kind: 'error' }>;
export type DkimReviewRequest = Readonly<{ kind: 'dkim'; message: Blob; key: Blob; signatureIndex?: number }>;
export type DkimReviewResponse = Readonly<{ kind: 'dkim'; result: DkimVerification }> | Readonly<{ kind: 'error' }>;

export async function runMessageIntakeOperation(request: MessageIntakeRequest, pdfWorker?: PDFWorker): Promise<MessageIntakeResponse> {
  let bytes: Uint8Array | null = null;
  try {
    if (!request || !MESSAGE_INTAKE_KINDS.includes(request.kind) || !(request.file instanceof Blob) || request.file.size < 1 || request.file.size > MAX_MESSAGE_INTAKE_BYTES) return { kind: 'error' };
    bytes = new Uint8Array(await request.file.arrayBuffer());
    const result = await reviewSelectedInput(bytes, request.kind, request.reviewedAt, pdfWorker);
    return { kind: 'review', result };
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
