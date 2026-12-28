import { downloadLocalFile } from './download-local-file.ts';
import {
  buildWebsiteSnapshotExport,
  deleteWebsiteSnapshot as removeSnapshot,
  mergeWebsiteSnapshots,
  saveWebsiteSnapshot as retainSnapshot,
  serializeWebsiteSnapshotStore,
  type WebsiteProfileSnapshot,
} from './analysis/website-snapshot-model.ts';
import { reviewedDeletion } from './local-mutation-outcome.ts';
import { readBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { serialiseWorkspacePortableJson } from '../../../packages/contracts/workspace-portability.mts';

export { MAX_WEBSITE_SNAPSHOT_IMPORT_BYTES } from './analysis/website-snapshot-model.ts';
export type { WebsiteProfileSnapshot, WebsiteSnapshotChange } from './analysis/website-snapshot-model.ts';
export { compareWebsiteSnapshots } from './analysis/website-snapshot-model.ts';

function bounded(values: WebsiteProfileSnapshot[]): WebsiteProfileSnapshot[] {
  return JSON.parse(serializeWebsiteSnapshotStore(values)).snapshots as WebsiteProfileSnapshot[];
}
export async function loadWebsiteSnapshots(): Promise<WebsiteProfileSnapshot[]> {
  return readBrowserLocalData('website_snapshots');
}
export async function retainWebsiteSnapshot(raw: unknown): Promise<WebsiteProfileSnapshot[]> {
  return updateBrowserLocalData('website_snapshots', (current) => {
    const snapshots = bounded(retainSnapshot(current, raw));
    const retained = new Set(snapshots.map(snapshot => snapshot.id));
    if (current.some(snapshot => !retained.has(snapshot.id))) {
      throw new Error('Website snapshot storage is full. Delete a saved snapshot for this domain or free space in the workspace before saving another.');
    }
    return { document: snapshots, result: snapshots };
  });
}
/** Delete the snapshot that was shown, never a refreshed one that took its ID. */
export async function deleteWebsiteSnapshot(expected: WebsiteProfileSnapshot): Promise<WebsiteProfileSnapshot[]> {
  const { id } = expected, verify = reviewedDeletion(expected, 'website snapshot');
  return updateBrowserLocalData('website_snapshots', (current) => {
    verify(current.find((item) => item.id === id));
    const snapshots = bounded(removeSnapshot(current, id));
    return { document: snapshots, result: snapshots };
  });
}
export async function importWebsiteSnapshots(raw: unknown) {
  return updateBrowserLocalData('website_snapshots', (current) => {
    const result = mergeWebsiteSnapshots(current, raw);
    const snapshots = bounded(result.snapshots);
    return { document: snapshots, result: { ...result, snapshots } };
  });
}
export async function exportWebsiteSnapshots(): Promise<void> {
  const body = serialiseWorkspacePortableJson(buildWebsiteSnapshotExport(await loadWebsiteSnapshots()));
  downloadLocalFile(new Blob([body], { type: 'application/json' }), `whoisleuth-website-snapshots-${new Date().toISOString().slice(0, 10)}.json`);
}
