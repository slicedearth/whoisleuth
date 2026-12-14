import { readCaseAttachment, type CaseAttachment } from '../../../packages/cases/case-attachment-model.mts';
import { identifySelectedRecoveryFiles, matchesRecoveryOriginal } from '../../../packages/workspace/workspace-recovery.mts';
import { browserLocalDataCollection, browserLocalDataProvider } from './browser-local-data-service.ts';
import { currentBrowserWorkspaceId } from './browser-workspace-context.ts';

// Restoring missing bytes is the only Case attachment action that uses workspace
// recovery matching, so pages that only list, retain or read originals do not load it.

/** Reattach verified bytes to an unchanged reference, not a new observation. */
export async function restoreRetainedCaseFile(caseId: string, expected: CaseAttachment, file: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const reference = readCaseAttachment(expected), workspace = currentBrowserWorkspaceId();
  const mismatch = () => new Error('The selected file does not match the recorded size and SHA-256. Nothing was restored.');
  if (file.size !== reference.byteLength) throw mismatch();
  const [provider, definition] = await Promise.all([browserLocalDataProvider(), browserLocalDataCollection('cases')]);
  const references = new Map([[reference.digestSha256, reference]]);
  for await (const selected of identifySelectedRecoveryFiles([file], signal)) {
    if (!matchesRecoveryOriginal(references, selected.reference)) throw mismatch();
    return provider.update(definition, async current => {
      if (currentBrowserWorkspaceId() !== workspace) throw new Error('The workspace changed. Nothing was restored.');
      const record = current.find(item => item.id === caseId);
      const existing = record?.attachments?.find(item => item.id === reference.id);
      if (!record || !existing || JSON.stringify(readCaseAttachment(existing)) !== JSON.stringify(reference)) {
        throw new Error('The file reference changed or was removed. Refresh the Case before restoring it.');
      }
      // Check on every revision attempt. An unreadable body is not missing, and
      // a concurrent write invalidates the provider's expected Case revision.
      const stored = await provider.readFiles(definition, [selected.reference]);
      if (stored.get(reference.digestSha256) !== null) throw new Error('The retained file is already available. Nothing was replaced.');
      return { document: current, result: { cases: current, record, pruned: 0 } };
    }, { files: [selected], signal });
  }
  throw mismatch();
}
