import type { LookupEvidenceReplay } from './analysis/lookup-evidence-replay.ts';
import type { DnsExposureReplay, ZeekDnsPreview } from '../../../packages/interchange/zeek-dns-preview.mts';
import { runBrowserWorkerOperation } from './browser-worker-operation.ts';
import type {
  LookupEvidenceDnsChangeRead, LookupEvidenceRenewalBatch, LookupEvidenceReplayComparison, LookupEvidenceReplayRequest, LookupEvidenceReplayResponse,
} from './lookup-evidence-replay-worker-model.ts';

export type { LookupEvidenceRenewalRow, LookupEvidenceReplayComparison } from './lookup-evidence-replay-worker-model.ts';

export function runLookupEvidenceReplayWorker(request: Extract<LookupEvidenceReplayRequest, { kind: 'read' }>, signal: AbortSignal): Promise<LookupEvidenceReplay>;
export function runLookupEvidenceReplayWorker(request: Extract<LookupEvidenceReplayRequest, { kind: 'compare' }>, signal: AbortSignal): Promise<LookupEvidenceReplayComparison>;
export function runLookupEvidenceReplayWorker(request: Extract<LookupEvidenceReplayRequest, { kind: 'renewal' }>, signal: AbortSignal): Promise<LookupEvidenceRenewalBatch>;
export function runLookupEvidenceReplayWorker(request: Extract<LookupEvidenceReplayRequest, { kind: 'zeek' }>, signal: AbortSignal): Promise<ZeekDnsPreview>;
export function runLookupEvidenceReplayWorker(request: Extract<LookupEvidenceReplayRequest, { kind: 'zeek_cohort' }>, signal: AbortSignal): Promise<DnsExposureReplay>;
export function runLookupEvidenceReplayWorker(request: Extract<LookupEvidenceReplayRequest, { kind: 'dns_change' }>, signal: AbortSignal): Promise<LookupEvidenceDnsChangeRead>;
export function runLookupEvidenceReplayWorker(request: LookupEvidenceReplayRequest, signal: AbortSignal) {
  return runBrowserWorkerOperation(request, {
    signal,
    createWorker: () => new Worker(new URL('./workers/lookup-evidence-replay.worker.ts', import.meta.url), {
      type: 'module', name: 'lookup-evidence-replay',
    }),
    messages: {
      cancelled: 'Local evidence replay was cancelled.',
      unavailable: 'The local evidence replay worker is unavailable. Choose the file again to retry.',
      timeout: 'Local evidence replay did not finish.',
      unreadable: 'Local evidence replay returned unreadable data.',
      send: 'The selected evidence file could not be sent for local processing.',
    },
    readResponse(value) {
      const reply = value as LookupEvidenceReplayResponse | null;
      if (reply?.kind === 'error') throw new Error(reply.detail);
      if (reply?.kind !== request.kind || !reply.result) throw new Error('Local evidence replay returned an unexpected result.');
      return reply.result;
    },
  });
}
