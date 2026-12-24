import type { PageMap } from './analysis/pdf-placements.ts';
import { runBrowserWorkerOperation } from './browser-worker-operation.ts';
import type { MessageIntakeRequest, MessageIntakeResponse, PaymentReviewRequest, PaymentReviewResponse,
  DkimReviewRequest, DkimReviewResponse, MessageBatchRequest, MessageBatchResponse, ArcStructureRequest, ArcStructureResponse } from './message-intake-worker-model.ts';
import { MAX_MESSAGE_PARTS } from '../../../packages/contracts/message-intake.mts';
import { DKIM_VERIFICATION_SCHEMA, DKIM_VERIFICATION_VERSION } from '../../../packages/contracts/dkim-verification.mts';
import { MESSAGE_INTAKE_SCHEMA, MESSAGE_INTAKE_VERSION, MAX_INTAKE_LINKS, MAX_MESSAGE_BATCH_GROUPS } from '../../../packages/contracts/message-intake.mts';
import { validateIntakeExtensions } from '../../../packages/investigation/intake-context.mts';
import { validatePhoneReview } from '../../../packages/investigation/intake-phones.mts';
import { readHarRedirectProjection, type HarRedirectProjection } from '../../../packages/investigation/har-redirect-declarations.mts';
import type { MessageIntakeResult } from '../../../packages/contracts/message-intake.mts';

/** The reviewed result, with a HAR's transient redirect projection kept beside it rather than inside its report. */
export type MessageIntakeReview = MessageIntakeResult & Readonly<{ harRedirects?: HarRedirectProjection; pageMap?: PageMap }>;

const createWorker = () => new Worker(new URL('./workers/message-intake.worker.ts', import.meta.url), { type: 'module', name: 'message-intake' });

export function runMessageIntakeWorker(request: MessageIntakeRequest, signal?: AbortSignal): Promise<MessageIntakeReview> {
  return runBrowserWorkerOperation(request, {
    ...(signal ? { signal } : {}),
    createWorker,
    messages: { cancelled: 'Input review cancelled. Nothing was saved.', unavailable: 'Local input review is unavailable. Nothing was saved.',
      timeout: 'Input review did not finish. Nothing was saved.', unreadable: 'Input review returned unreadable data.', send: 'The selected input could not be sent for local review.' },
    readResponse(value) {
      const reply = value as MessageIntakeResponse | null;
      if (reply?.kind !== 'review' || reply.result?.report.schema !== MESSAGE_INTAKE_SCHEMA || reply.result.report.schemaVersion !== MESSAGE_INTAKE_VERSION
        || !Array.isArray(reply.result.report.links) || reply.result.report.links.length > MAX_INTAKE_LINKS || !Array.isArray(reply.result.targets)
        || reply.result.targets.length !== reply.result.report.links.length) throw new Error('This input could not be reviewed. Check its format, size and nesting; PNGs must be still images. Nothing was saved.');
      validateIntakeExtensions(reply.result.report);
      validatePhoneReview(reply.result);
      if (reply.pageMap !== undefined) {
        const map = reply.pageMap;
        const valid = (box: number[]) => Array.isArray(box) && box.length === 4 &&
          box.every(n => Number.isFinite(n) && n >= 0 && n <= 1) && box[0]! < box[2]! && box[1]! < box[3]!;
        if (request.kind !== 'pdf' || !map || typeof map.partial !== 'boolean' || !Array.isArray(map.rows) ||
          map.rows.length > 96 || !map.rows.every(row => Number.isInteger(row.page) && row.page > 0 &&
            Number.isFinite(row.aspect) && row.aspect > 0 && row.aspect <= 20 && valid(row.area) &&
            (row.overlay === null || valid(row.overlay)) && [row.scan,row.click,row.basis].every(v => typeof v === 'string' && v.length <= 300))) {
          throw new Error('The PDF placement summary could not be read.');
        }
        return {...reply.result,pageMap:map};
      }
      if (reply.harRedirects === undefined) return reply.result;
      const harRedirects = request.kind === 'har' ? readHarRedirectProjection(reply.harRedirects) : null;
      if (!harRedirects) throw new Error('This input could not be reviewed. Check its format, size and nesting; PNGs must be still images. Nothing was saved.');
      return { ...reply.result, harRedirects };
    },
  });
}

export function runMessageBatchWorker(request: MessageBatchRequest, signal: AbortSignal) {
  return runBrowserWorkerOperation(request, {
    signal, createWorker,
    messages: { cancelled: 'Email comparison cancelled.', unavailable: 'Local email comparison is unavailable.',
      timeout: 'The selected emails did not finish processing.', unreadable: 'The selected emails could not be compared.', send: 'The selected files could not be read.' },
    readResponse(value) {
      const reply = value as MessageBatchResponse | null;
      if (reply?.kind !== 'email-batch' || reply.result.files.length !== request.files.length || reply.result.groups.length > MAX_MESSAGE_BATCH_GROUPS)
        throw new Error('Select two to twelve EML files, up to 16 MiB combined.');
      return reply.result;
    },
  });
}

export function runPaymentReviewWorker(request: PaymentReviewRequest, signal: AbortSignal) {
  return runBrowserWorkerOperation(request, {
    signal, createWorker,
    messages: { cancelled: 'Payment comparison cancelled.', unavailable: 'Local comparison is unavailable.',
      timeout: 'The selected files did not finish processing.', unreadable: 'The selected files could not be compared.', send: 'The selected files could not be read.' },
    readResponse(value) {
      const reply = value as PaymentReviewResponse | null;
      if (reply?.kind !== 'payment-change') throw new Error('Select two supported, non-empty files to compare.');
      return reply.result;
    },
  });
}

export function runDkimReviewWorker(request: DkimReviewRequest, signal: AbortSignal) {
  return runBrowserWorkerOperation(request, {
    signal, createWorker,
    messages: { cancelled: 'DKIM verification cancelled.', unavailable: 'Local verification is unavailable.',
      timeout: 'The selected DKIM evidence did not finish processing.', unreadable: 'DKIM evidence could not be checked.', send: 'The selected files could not be read.' },
    readResponse(value) {
      const reply = value as DkimReviewResponse | null;
      if (reply?.kind !== 'dkim' || reply.result?.schema !== DKIM_VERIFICATION_SCHEMA || reply.result.schemaVersion !== DKIM_VERIFICATION_VERSION)
        throw new Error('Select the original message and a UTF-8 public-key declaration within the file limits.');
      return reply.result;
    },
  });
}

export function runArcStructureWorker(request: ArcStructureRequest, signal: AbortSignal) {
  return runBrowserWorkerOperation(request, {
    signal, createWorker,
    messages: { cancelled: 'ARC structure preview cancelled.', unavailable: 'Local preview is unavailable.',
      timeout: 'The selected email did not finish processing.', unreadable: 'The ARC structure could not be read.', send: 'The selected email could not be read.' },
    readResponse(value) {
      const reply = value as ArcStructureResponse | null;
      if (reply?.kind !== 'arc-structure' || !Array.isArray(reply.result.parts) || reply.result.parts.length > MAX_MESSAGE_PARTS)
        throw new Error('The selected email could not be read within the message limits. Nothing was kept.');
      return reply.result;
    },
  });
}
