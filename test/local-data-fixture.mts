import { createHash } from 'node:crypto';
import { BrowserLocalDataError } from '../frontend/src/lib/browser-local-data.ts';
import { runLocalDataWorkerRequest, type LocalDataWorkerRequest } from '../frontend/src/lib/browser-local-data-worker-model.ts';
import { localDataManifestMatches, type LocalDataCapture, type LocalDataStorage, type LocalDataStorageCommit } from '../packages/workspace/local-data-storage.mts';
import { applyReviewedWatchlistUpdate, planWatchlistUpdate, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';

/** Titles that differ everywhere, so that a list of a few domains takes as much space as a large one. */
const title = (...parts: readonly unknown[]) => [1, 2, 3].map(part => createHash('sha512').update(JSON.stringify([part, ...parts])).digest('base64')).join('');
export const checked = (domains: number, checks: number) => Array.from({ length: checks }, (_, hour) => new Date(Date.UTC(2026, 5, 1, hour)).toISOString())
  .reduce<WatchlistCollection>((lists, checkedAt, hour) => applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, 'Titles', Array.from({ length: domains }, (_, index) => ({
    domain: `title-${index}.example`, scanDepth: 'deep' as const, observedAt: checkedAt, availability: 'registered' as const, activityStatus: 'parked' as const, pageTitle: title(index, hour),
    webCollectionQuality: { version: 1 as const, page: 'complete' as const, favicon: 'complete' as const, combined: 'complete' as const }, mutationTypes: [],
  })), 'deep', 'merge'), checkedAt).watchlists, {});

export class MemoryStorage implements LocalDataStorage {
  held = new Map<string, LocalDataCapture>();
  commits = 0;
  async manifests(ids: readonly string[]) { return ids.map(id => this.held.get(id)?.manifest); }
  async capture(ids: readonly string[]) { return ids.map(id => structuredClone(this.held.get(id)!)); }
  async files(_collection: string, keys: readonly string[]) { return keys.map(() => undefined); }
  async commit(change: LocalDataStorageCommit) {
    for (const [id, expected] of change.expected) if (!localDataManifestMatches(this.held.get(id)?.manifest, expected)) {
      throw new BrowserLocalDataError('LOCAL_DATA_CONFLICT', 'The saved records changed.');
    }
    for (const collection of change.collections) this.held.set(collection.manifest.collection, structuredClone(collection));
    this.commits++;
  }
  async close() {}
  edit(change: (capture: LocalDataCapture) => LocalDataCapture) { this.held.set('watchlists', change(structuredClone(this.held.get('watchlists')!))); }
}

/** Does what the local worker does, with the same copying on the way in and out. */
export class LocalWorker {
  static started = 0;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  constructor() { LocalWorker.started++; }
  postMessage(value: LocalDataWorkerRequest) {
    const request = structuredClone(value);
    void runLocalDataWorkerRequest(request).then(reply => this.onmessage?.(new MessageEvent('message', { data: structuredClone(reply) })));
  }
  terminate() { this.onmessage = null; }
}
export const createWorker = () => new LocalWorker() as unknown as Worker;
