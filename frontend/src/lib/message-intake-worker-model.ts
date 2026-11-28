import { MESSAGE_INTAKE_KINDS, MAX_MESSAGE_INTAKE_BYTES, type MessageIntakeKind, type MessageIntakeResult } from '../../../packages/contracts/message-intake.mts';
import { reviewSelectedInput } from '../../../packages/investigation/selected-input-review.mts';
import type { PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { compareSelectedPaymentInputs, PAYMENT_INPUT_FORMATS, type PaymentChangeReview, type PaymentInputFormat } from '../../../packages/investigation/payment-change-review.mts';

export type MessageIntakeRequest = Readonly<{ kind: MessageIntakeKind; file: Blob; reviewedAt: string }>;
export type MessageIntakeResponse = Readonly<{ kind: 'review'; result: MessageIntakeResult }> | Readonly<{ kind: 'error' }>;
type PaymentFile = Readonly<{ kind: PaymentInputFormat; file: Blob }>;
export type PaymentReviewRequest = Readonly<{ kind: 'payment-change'; earlier: PaymentFile; incoming: PaymentFile; reviewedAt: string }>;
export type PaymentReviewResponse = Readonly<{ kind: 'payment-change'; result: PaymentChangeReview }> | Readonly<{ kind: 'error' }>;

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
