import { buildInvestigationProjection, type InfrastructureSourcePin, type InvestigationProjection, type InvestigationProjectionInput, type InvestigationStoreName } from './analysis/investigation-projection.ts';
import {
  buildInvestigationSearchIndex, createInvestigationSearchQuery, investigationHistory, markInvestigationSearchSourcesUnavailable, recentInvestigationResults,
  type InvestigationHistory, type InvestigationHistoryFilters,
  type InvestigationSearchIndex, type InvestigationSearchResponse, type InvestigationSearchResult,
} from './analysis/investigation-search.ts';
import { projectInvestigationContextPreview, type InvestigationContextPreview } from './analysis/investigation-context-preview.ts';
import { investigationInfrastructure, investigationInfrastructureRelationships,
  type InvestigationInfrastructure, type InvestigationInfrastructureOptions,
  type InvestigationInfrastructureRelationships } from './analysis/investigation-infrastructure.ts';
import { reviewRetainedInfrastructureSnapshots, type RetainedInfrastructureSnapshotReview } from '../../../packages/investigation/retained-infrastructure-snapshots.mts';
import { CASE_SCHEMA_VERSION, MAX_EDITABLE_CASE_INPUT_BYTES } from '../../../packages/contracts/case-portability.mts';

export type InvestigationSearchSummary = Pick<InvestigationSearchIndex,
  'state' | 'sources' | 'entityCount' | 'termCount' | 'truncated' | 'limitations'> & {
    recentResults: InvestigationSearchResult[];
  };
export type SavedInvestigationHistory = Omit<InvestigationHistory, 'entries'> & {
  entries: (InvestigationHistory['entries'][number] & { sourcePin?: InfrastructureSourcePin })[];
};
export type SearchWorkerOperation =
  | { kind: 'build'; collections: InvestigationProjectionInput; unavailableStores: readonly InvestigationStoreName[] }
  | { kind: 'build_selected_cases'; file: Blob }
  | { kind: 'search'; query: string; page?: number; pageSize?: number }
  | { kind: 'preview'; query: string; page?: number }
  | { kind: 'history'; entityId: string; page?: number; filters?: InvestigationHistoryFilters }
  | { kind: 'infrastructure'; options: InvestigationInfrastructureOptions }
  | { kind: 'infrastructure_snapshots'; selectedIds?: string[]; page?: number }
  | { kind: 'infrastructure_relationships'; entityId: string; page?: number; topologyQuery?: string };
export type SearchWorkerRequest = SearchWorkerOperation & { id: number };
export type SearchWorkerResponse = { id: number } & (
  | { kind: 'build' | 'build_selected_cases'; summary: InvestigationSearchSummary }
  | { kind: 'search'; result: InvestigationSearchResponse }
  | { kind: 'preview'; result: InvestigationContextPreview }
  | { kind: 'history'; result: SavedInvestigationHistory }
  | { kind: 'infrastructure'; result: InvestigationInfrastructure }
  | { kind: 'infrastructure_snapshots'; result: RetainedInfrastructureSnapshotReview }
  | { kind: 'infrastructure_relationships'; result: InvestigationInfrastructureRelationships }
  | { kind: 'error'; detail: string }
);

export function investigationSearchSummary(index: InvestigationSearchIndex): InvestigationSearchSummary {
  return {
    state: index.state, sources: index.sources, entityCount: index.entityCount, termCount: index.termCount,
    truncated: index.truncated, limitations: index.limitations, recentResults: recentInvestigationResults(index),
  };
}

/** Owns one disposable index and exact query execution inside a worker. */
export function createInvestigationSearchWorkerHandler(send: (response: SearchWorkerResponse) => void) {
  let index: InvestigationSearchIndex | null = null;
  let projection: InvestigationProjection | null = null;
  let search: ReturnType<typeof createInvestigationSearchQuery> | null = null;
  let generation = 0;
  let selectedCaseFile = false;
  const sourcePins = new Map<string, InfrastructureSourcePin>();
  function reset() {
    generation++;
    selectedCaseFile = false;
    sourcePins.clear();
    index = null; projection = null; search = null;
  }
  function build(collections: InvestigationProjectionInput, unavailableStores: readonly InvestigationStoreName[], fileOnly = false) {
    const prepared = buildInvestigationProjection(collections, fileOnly ? {} : {
      onSourcePin(id, source) { if (source) sourcePins.set(id, source); else sourcePins.delete(id); },
    });
    const next = markInvestigationSearchSourcesUnavailable(buildInvestigationSearchIndex(prepared), unavailableStores);
    if (fileOnly) for (const entry of next.entries) { entry.href = ''; entry.action = 'Retained in the selected Case file'; }
    const query = createInvestigationSearchQuery(next);
    projection = prepared;
    index = next;
    search = query;
    selectedCaseFile = fileOnly;
    return investigationSearchSummary(next);
  }
  async function buildFromFile(id: number, file: Blob, turn: number) {
    let bytes: Uint8Array | undefined;
    try {
      if (!(file instanceof Blob) || !file.size || file.size > MAX_EDITABLE_CASE_INPUT_BYTES) throw new RangeError();
      const { readEditableCaseExport } = await import('../../../packages/cases/case-export-input.mts');
      if (turn !== generation) return;
      bytes = new Uint8Array(await file.arrayBuffer());
      if (turn !== generation) return;
      const cases = readEditableCaseExport(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      const summary = build({ cases: { version: CASE_SCHEMA_VERSION, cases } }, [], true);
      send({ id, kind: 'build_selected_cases', summary });
    } catch {
      if (turn === generation) send({ id, kind: 'error', detail: 'Could not search this file. Select a supported ordinary Case export within the file and record limits.' });
    } finally { bytes?.fill(0); }
  }
  return (request: SearchWorkerRequest): void => {
    if (!request || !Number.isSafeInteger(request.id) || request.id < 1) return;
    const id = request.id;
    try {
      if (request.kind === 'build') {
        reset();
        send({ id, kind: 'build', summary: build(request.collections, request.unavailableStores) });
      } else if (request.kind === 'build_selected_cases') {
        reset();
        void buildFromFile(id, request.file, generation);
      } else if (!index || !search) {
        send({ id: request.id, kind: 'error', detail: 'Saved-work search has not been prepared.' });
      } else if (selectedCaseFile && request.kind !== 'search' && request.kind !== 'history') {
        send({ id, kind: 'error', detail: 'Only search and history are available for a selected Case export.' });
      } else if (request.kind === 'search') {
        send({ id: request.id, kind: 'search', result: search(request.query, {
          ...(request.page === undefined ? {} : { page: request.page }),
          ...(request.pageSize === undefined ? {} : { pageSize: request.pageSize }),
        }) });
      } else if (request.kind === 'preview') {
        send({ id: request.id, kind: 'preview', result: projectInvestigationContextPreview(index, request.query, request.page) });
      } else if (request.kind === 'history') {
        const result = investigationHistory(projection, request.entityId, request.page, request.filters);
        const entries = result.entries.map(entry => {
          if (selectedCaseFile) return { ...entry, href: '', action: 'Retained in the selected Case file' };
          const sourcePin = sourcePins.get(entry.id);
          return sourcePin?.caseId === entry.recordId ? { ...entry, sourcePin } : entry;
        });
        // Storage-read failures belong to the same session as search results.
        send({ id, kind: 'history', result: { ...result, entries, partial: result.partial || index.truncated,
          limitations: [...new Set([...result.limitations, ...index.limitations])] } });
      } else if (request.kind === 'infrastructure') {
        send({ id, kind: 'infrastructure', result: investigationInfrastructure(projection, index, request.options) });
      } else if (request.kind === 'infrastructure_snapshots') {
        const result = reviewRetainedInfrastructureSnapshots(projection, request.selectedIds, request.page);
        send({ id, kind: 'infrastructure_snapshots', result: { ...result, partial: result.partial || index.truncated } });
      } else if (request.kind === 'infrastructure_relationships') {
        const result = investigationInfrastructureRelationships(projection, request.entityId, request.page, request.topologyQuery);
        send({ id, kind: 'infrastructure_relationships', result: { ...result,
          partial: result.partial || index.truncated,
          limitations: [...new Set([...result.limitations, ...index.limitations])].slice(0, 20) } });
      } else {
        send({ id, kind: 'error', detail: 'Saved-work search received an unsupported operation.' });
      }
    } catch {
      send({ id: request.id, kind: 'error', detail: 'Saved-work search could not process the retained data. No saved records were changed.' });
    }
  };
}
