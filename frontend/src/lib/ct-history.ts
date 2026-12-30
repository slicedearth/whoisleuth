import { reviewedDeletion } from './local-mutation-outcome.ts';
import {
  deleteCtHistoryEntry,
  emptyCtHistoryStore,
  enforceCtHistoryBudget,
  recordCtHistorySearch,
  type CtHistoryEntry,
  type CtHistoryStore,
} from './analysis/ct-history.ts';
import { readBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { LEGACY_CT_HISTORY_KEY } from './browser-local-data-contract.ts';

export type { CtHistoryEvent, CtHistoryEntry, CtHistoryStore } from './analysis/ct-history.ts';
export type CtHistoryComparison = ReturnType<typeof recordCtHistorySearch>['comparison'];

export async function loadCtHistory(): Promise<CtHistoryStore> {
  return readBrowserLocalData('ct_history') as Promise<CtHistoryStore>;
}

function boundedCtHistory(store: CtHistoryStore): CtHistoryStore {
  return enforceCtHistoryBudget(store) as CtHistoryStore;
}

export async function saveCtHistorySearch(query: string, domains: string[], options: { certificateCount: number; truncated: boolean; checkedAt?: string }): Promise<{ store: CtHistoryStore; comparison: CtHistoryComparison }> {
  return updateBrowserLocalData('ct_history', (current) => {
    const result = recordCtHistorySearch(current, query, domains, options) as { store: CtHistoryStore; comparison: CtHistoryComparison };
    if (result.comparison.unordered) {
      throw new Error('The search time was not later than the saved history. Results are shown without updating the baseline or classifying changes.');
    }
    const store = boundedCtHistory(result.store);
    const retained = new Set(store.entries.map(entry => entry.query));
    if (!retained.has(result.comparison.query) || current.entries.some(entry => !retained.has(entry.query))) {
      throw new Error('Certificate search history is full. Remove a saved search before saving another.');
    }
    return { document: store, result: { ...result, store } };
  });
}

export async function removeCtHistory(expected: CtHistoryEntry): Promise<CtHistoryStore> {
  const { query } = expected;
  const verify = reviewedDeletion(expected, 'certificate search history');
  return updateBrowserLocalData('ct_history', (current) => {
    verify(current.entries.find((entry) => entry.query === query));
    const store = boundedCtHistory(deleteCtHistoryEntry(current, query) as CtHistoryStore);
    return { document: store, result: store };
  });
}

export async function clearCtHistory(expected: CtHistoryStore): Promise<CtHistoryStore> {
  const verify = reviewedDeletion(expected, 'certificate history collection');
  return updateBrowserLocalData('ct_history', (current) => {
    verify(current);
    const store = emptyCtHistoryStore();
    return { document: store, result: store };
  });
}
