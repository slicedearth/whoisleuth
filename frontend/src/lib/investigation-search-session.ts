import type { InvestigationProjectionInput, InvestigationStoreName } from './analysis/investigation-projection.ts';
import type { InvestigationHistoryFilters, InvestigationSearchResponse } from './analysis/investigation-search.ts';
import type { InvestigationContextPreview } from './analysis/investigation-context-preview.ts';
import type { RetainedInfrastructureSnapshotReview } from '../../../packages/investigation/retained-infrastructure-snapshots.mts';
import type { InvestigationInfrastructure, InvestigationInfrastructureOptions,
  InvestigationInfrastructureRelationships } from './analysis/investigation-infrastructure.ts';
import type { SavedInvestigationHistory, InvestigationSearchSummary, SearchWorkerOperation, SearchWorkerRequest, SearchWorkerResponse } from './investigation-search-worker-model.ts';

export type InvestigationSearchSession = Readonly<{
  summary: InvestigationSearchSummary;
  search: (query: string, options?: Readonly<{ page?: number; pageSize?: number }>) => Promise<InvestigationSearchResponse>;
  preview: (query: string, page?: number) => Promise<InvestigationContextPreview>;
  history: (entityId: string, page?: number, filters?: InvestigationHistoryFilters) => Promise<SavedInvestigationHistory>;
  infrastructure: (options?: InvestigationInfrastructureOptions) => Promise<InvestigationInfrastructure>;
  infrastructureSnapshots: (selectedIds?: readonly string[], page?: number) => Promise<RetainedInfrastructureSnapshotReview>;
  infrastructureRelationships: (entityId: string, page?: number, topologyQuery?: string) => Promise<InvestigationInfrastructureRelationships>;
  dispose: () => void;
}>;
type Pending = {
  request: SearchWorkerRequest;
  resolve: (reply: SearchWorkerResponse) => void;
  reject: (error: Error) => void;
};

/** One active operation and the latest queued query per operation bound work without cancelling unrelated views. */
export async function createInvestigationSearchSession(
  collections: InvestigationProjectionInput | Blob,
  unavailableStores: readonly InvestigationStoreName[],
  options: Readonly<{ signal?: AbortSignal; createWorker?: () => Worker }> = {},
): Promise<InvestigationSearchSession> {
  if (options.signal?.aborted) throw new DOMException('Saved-work search was cancelled.', 'AbortError');
  const worker = options.createWorker ? options.createWorker()
    : new Worker(new URL('./workers/investigation-search.worker.ts', import.meta.url), { type: 'module', name: 'saved-work-search' });
  let sequence = 0;
  let active: Pending | null = null;
  const queued = new Map<SearchWorkerOperation['kind'], Pending>();
  let closed = false;
  let closeReason: Error = new DOMException('Saved-work search was cancelled.', 'AbortError');
  let timer: ReturnType<typeof setTimeout> | undefined;

  function close(error: Error) {
    if (closed) return;
    closed = true;
    closeReason = error;
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    active?.reject(error);
    for (const pending of queued.values()) pending.reject(error);
    active = null;
    queued.clear();
  }
  function abort() { close(new DOMException('Saved-work search was cancelled.', 'AbortError')); }
  function start(pending: Pending) {
    active = pending;
    timer = setTimeout(() => close(new Error('Saved-work search did not respond. Reload the page to retry.')), 60_000);
    try { worker.postMessage(pending.request); }
    catch { close(new Error('Saved-work search could not receive the retained data. No saved records were changed.')); }
  }
  function request(operation: SearchWorkerOperation): Promise<SearchWorkerResponse> {
    if (closed) return Promise.reject(closeReason);
    return new Promise((resolve, reject) => {
      const pending: Pending = { request: { ...operation, id: ++sequence }, resolve, reject };
      if (!active) start(pending);
      else {
        queued.get(operation.kind)?.reject(new DOMException('A newer saved-work query replaced this query.', 'AbortError'));
        queued.set(operation.kind, pending);
      }
    });
  }
  worker.onmessage = (event: MessageEvent<SearchWorkerResponse>) => {
    if (closed || !active || event.data?.id !== active.request.id) return;
    const completed = active;
    clearTimeout(timer);
    active = null;
    const reply = event.data;
    if (reply.kind === 'error') completed.reject(new Error(reply.detail));
    else if (reply.kind !== completed.request.kind) completed.reject(new Error('Saved-work search returned an unexpected operation.'));
    else completed.resolve(reply);
    const next = queued.values().next().value;
    if (next) { queued.delete(next.request.kind); start(next); }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    close(new Error('The saved-work search worker is unavailable. Reload the page to retry.'));
  };
  worker.onmessageerror = () => close(new Error('Saved-work search returned unreadable data.'));
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) abort();
  try {
    const initial = await request(collections instanceof Blob ? { kind: 'build_selected_cases', file: collections }
      : { kind: 'build', collections, unavailableStores });
    if (initial.kind !== 'build' && initial.kind !== 'build_selected_cases') throw new Error('Saved-work search could not be prepared.');
    return Object.freeze({
      summary: initial.summary,
      async search(query: string, parameters: Readonly<{ page?: number; pageSize?: number }> = {}) {
        const reply = await request({ kind: 'search', query, ...parameters });
        if (reply.kind !== 'search') throw new Error('Saved-work search could not return results.');
        return reply.result;
      },
      async preview(query: string, page?: number) {
        const reply = await request({ kind: 'preview', query, ...(page === undefined ? {} : { page }) });
        if (reply.kind !== 'preview') throw new Error('Saved context could not return results.');
        return reply.result;
      },
      async history(entityId: string, page?: number, filters?: InvestigationHistoryFilters) {
        const reply = await request({ kind: 'history', entityId, ...(page === undefined ? {} : { page }), ...(filters ? { filters: { ...filters } } : {}) });
        if (reply.kind !== 'history') throw new Error('Saved history could not return results.');
        return reply.result;
      },
      async infrastructure(parameters: InvestigationInfrastructureOptions = {}) {
        const reply = await request({ kind: 'infrastructure', options: parameters });
        if (reply.kind !== 'infrastructure') throw new Error('Retained infrastructure could not return results.');
        return reply.result;
      },
      async infrastructureRelationships(entityId: string, page?: number, topologyQuery = '') {
        const reply = await request({ kind: 'infrastructure_relationships', entityId, ...(topologyQuery ? { topologyQuery } : {}), ...(page === undefined ? {} : { page }) });
        if (reply.kind !== 'infrastructure_relationships') throw new Error('Retained relationships could not return results.');
        return reply.result;
      },
      async infrastructureSnapshots(selectedIds: readonly string[] = [], page = 1) {
        // Reactive arrays are not structured-cloneable. Capture plain values before queueing.
        const reply = await request({ kind: 'infrastructure_snapshots', selectedIds: [...selectedIds], page });
        if (reply.kind !== 'infrastructure_snapshots') throw new Error('Retained infrastructure snapshots could not return results.');
        return reply.result;
      },
      dispose: abort,
    });
  } catch (error) {
    close(error instanceof Error ? error : new Error('Saved-work search could not be prepared.'));
    throw error;
  }
}
