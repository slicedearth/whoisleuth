import { runBrowserWorkerOperation } from './browser-worker-operation.ts';
import type { BackupInput, BackupComparison } from './analysis/workspace-backup-comparison.ts';
import type { LocalDataWorkerRequest, LocalDataWorkerResponse } from './browser-local-data-worker-model.ts';

export function compareInWorker(a: BackupInput, b: BackupInput, signal: AbortSignal) {
  const unreadable = 'Could not read the backup comparison.';
  return runBrowserWorkerOperation<LocalDataWorkerRequest, BackupComparison>({ kind: 'compare-backups', files: [a, b] }, {
    signal,
    createWorker: () => new Worker(new URL('./workers/browser-local-data.worker.ts', import.meta.url), {
      type: 'module', name: 'backup-comparison',
    }),
    messages: {
      unreadable, cancelled: 'Comparison cancelled.', timeout: 'Backup comparison timed out.',
      unavailable: 'Backup comparison is unavailable in this browser.', send: 'Could not open the files for comparison.',
    },
    readResponse(value) {
      const reply = value as LocalDataWorkerResponse | null;
      if (reply?.kind === 'error') throw new Error(reply.detail);
      if (reply?.kind !== 'backups-compared' || !reply.result?.first || !reply.result.second || !Array.isArray(reply.result.sections)) throw new Error(unreadable);
      return reply.result;
    },
  });
}
