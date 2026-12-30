import { runBrowserWorkerOperation } from './browser-worker-operation.ts';
import type { BackupInput, BackupComparison } from './analysis/workspace-backup-comparison.ts';
import { matchesBackupSelection, type BackupCandidates, type RecoverySelection } from './analysis/workspace-backup-selection.ts';
import type { LocalDataWorkerRequest, LocalDataWorkerResponse } from './browser-local-data-worker-model.ts';

const unreadable = 'Could not read the backup review.';
function reviewInWorker<Result>(request: LocalDataWorkerRequest, signal: AbortSignal, read: (reply: LocalDataWorkerResponse) => Result) {
  return runBrowserWorkerOperation<LocalDataWorkerRequest, Result>(request, {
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
      if (!reply) throw new Error(unreadable);
      return read(reply);
    },
  });
}

export function compareInWorker(a: BackupInput, b: BackupInput, signal: AbortSignal) {
  return reviewInWorker<BackupComparison>({ kind: 'compare-backups', files: [a, b] }, signal, reply => {
    if (reply.kind !== 'backups-compared' || !reply.result?.first || !reply.result.second || !Array.isArray(reply.result.sections)) throw new Error(unreadable);
    return reply.result;
  });
}

export function selectInWorker(selection: RecoverySelection, signal: AbortSignal) {
  return reviewInWorker<BackupCandidates>({ kind: 'select-backup-records', selection }, signal, reply => {
    if (reply.kind !== 'backup-records-selected' || !matchesBackupSelection(reply.result, selection.choices)
      || !Array.isArray(reply.result.omittedBrands) || reply.result.encrypted !== selection.identity.encrypted) throw new Error(unreadable);
    return reply.result;
  });
}
