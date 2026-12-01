import type { LookupEvidenceReplay } from './analysis/lookup-evidence-replay.ts';
import type { buildLookupEvidenceReplayDiff } from './analysis/lookup-evidence-replay-diff.ts';
import { runBrowserWorkerOperation } from './browser-worker-operation.ts';

export type LookupEvidenceReplayComparison = ReturnType<typeof buildLookupEvidenceReplayDiff>;
type ReadRequest = Readonly<{ kind: 'read'; file: Blob; expectedSha256: string }>;
type CompareRequest = Readonly<{ kind: 'compare'; file: Blob; left: LookupEvidenceReplay }>;
export type LookupEvidenceReplayRequest = ReadRequest | CompareRequest;
export type LookupEvidenceReplayResponse =
  | { kind: 'read'; result: LookupEvidenceReplay }
  | { kind: 'compare'; result: LookupEvidenceReplayComparison }
  | { kind: 'error'; detail: string };

export function runLookupEvidenceReplayWorker(request: ReadRequest, signal: AbortSignal): Promise<LookupEvidenceReplay>;
export function runLookupEvidenceReplayWorker(request: CompareRequest, signal: AbortSignal): Promise<LookupEvidenceReplayComparison>;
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
