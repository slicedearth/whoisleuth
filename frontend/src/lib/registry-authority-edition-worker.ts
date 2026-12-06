import { runBrowserWorkerOperation } from './browser-worker-operation.ts';
import type { RegistryEditionRequest, RegistryEditionReply } from './registry-authority-edition-worker-model.ts';

export function inspectRegistryEditionOffThread(request: RegistryEditionRequest, signal: AbortSignal) {
  return runBrowserWorkerOperation(request, {
    signal, timeoutMs: 15_000,
    createWorker: () => new Worker(new URL('./workers/registry-authority-edition.worker.ts', import.meta.url), {
      type: 'module', name: 'registry-authority-edition',
    }),
    messages: {
      cancelled: 'Selected edition review was cancelled.',
      unavailable: 'Local edition review is unavailable. Choose the file again to retry.',
      timeout: 'Local edition review did not finish.',
      unreadable: 'Local edition review returned unreadable data.',
      send: 'The selected file could not be opened for local review.',
    },
    readResponse(value) {
      const reply = value as RegistryEditionReply | null;
      if (reply?.ok !== true || !reply.review || reply.review.edition.kind !== request.selection.kind) {
        throw new Error('Could not read this source edition. Check the format, scope and file limits.');
      }
      return reply.review;
    },
  });
}
