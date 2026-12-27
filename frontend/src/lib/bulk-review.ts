import {
  BULK_REVIEW_SCHEMA,
  BULK_REVIEW_SCHEMA_VERSION,
  enforceBulkReviewBudget,
  removeBulkReviewPreset,
  setBulkReviewRowState,
  upsertBulkReviewPreset,
  type BulkReviewPresetView,
  type BulkReviewPreset,
  type BulkReviewState,
  type BulkReviewRow,
  type BulkReviewStore,
} from './analysis/bulk-review-model.ts';
import { readBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { assertAnalystUndoCurrent } from './analysis/analyst-undo.ts';
import { assertLocalRecordCurrent } from './local-mutation-outcome.ts';
import { normalizeDomain } from '../../../packages/evidence/domain-name.mts';

export type {
  BulkReviewFilter,
  BulkReviewPreset,
  BulkReviewPresetView,
  BulkReviewRow,
  BulkReviewState,
  BulkReviewStore,
} from './analysis/bulk-review-model.ts';
export { BULK_REVIEW_STATES } from './analysis/bulk-review-model.ts';

export async function loadBulkReviewStore(): Promise<BulkReviewStore> {
  return enforceBulkReviewBudget(await readBrowserLocalData('bulk_review'));
}

export async function reviewTogether(expected: ReadonlyMap<string,BulkReviewState>,state:BulkReviewState){
  if(!expected.size || expected.size>100)throw new Error('Select 1 to 100 visible rows.');
  return updateBrowserLocalData('bulk_review',current=>{
    let store=current;
    const previous=current.rows.filter(r=>expected.has(r.domain));
    for(const [domain,prior] of expected){
      if(normalizeDomain(domain)!==domain || (previous.find(r=>r.domain===domain)?.state??'unreviewed')!==prior)
        throw new Error('A selected row changed. Reload the list before reviewing it.');
      if(state!==prior)store=setBulkReviewRowState(store,domain,state);
    }
    const updated=store.rows.filter(r=>expected.has(r.domain));
    if(updated.length!==expected.size||store.rows.length!==current.rows.length-previous.length+updated.length||store.presets.length!==current.presets.length)
      throw new Error('Not enough review storage. No changes saved.');
    return {document:store,result:{store,previous,updated}};
  });
}
export async function undoTogether(previous:BulkReviewRow[],updated:BulkReviewRow[]){
  return updateBrowserLocalData('bulk_review',current=>{
    for(const row of updated)assertAnalystUndoCurrent(current.rows.find(r=>r.domain===row.domain)??null,row);
    const rows=[...previous,...current.rows.filter(r=>!updated.some(u=>u.domain===r.domain))];
    const store=enforceBulkReviewBudget({...current,rows});
    if(store.rows.length!==rows.length||store.presets.length!==current.presets.length)throw new Error('Insufficient space to restore review states.');
    return {document:store,result:store};
  });
}

export async function saveBulkReviewPreset(input: {
  id?: string;
  name: string;
  view: BulkReviewPresetView;
}, expected: BulkReviewPreset | null = null): Promise<BulkReviewStore> {
  return updateBrowserLocalData('bulk_review', (current) => {
    assertLocalRecordCurrent(current.presets.find((preset) => preset.id === input.id), expected, 'saved view');
    const store = upsertBulkReviewPreset(current, input);
    return { document: store, result: store };
  });
}

export async function deleteBulkReviewPreset(id: string, expected: BulkReviewPreset | null = null): Promise<BulkReviewStore> {
  return updateBrowserLocalData('bulk_review', (current) => {
    assertLocalRecordCurrent(current.presets.find((preset) => preset.id === id), expected, 'saved view');
    const store = removeBulkReviewPreset(current, id);
    return { document: store, result: store };
  });
}

export async function changeBulkReviewRowState(domain: string, state: BulkReviewState) {
  const target = normalizeDomain(domain);
  return updateBrowserLocalData('bulk_review', (current) => {
    const previous = current.rows.find((row) => row.domain === target) ?? null;
    const store = setBulkReviewRowState(current, target, state);
    const expectedCount = current.rows.length + (state === 'unreviewed' ? (previous ? -1 : 0) : (previous ? 0 : 1));
    if (store.rows.length !== expectedCount || store.presets.length !== current.presets.length) {
      throw new Error('Saved review storage is full. Clear an older row review state before adding this one. Existing saved work was preserved.');
    }
    const undo = {
      domain: target,
      previous: structuredClone(previous),
      expected: structuredClone(store.rows.find((row) => row.domain === target) ?? null),
    };
    return { document: store, result: { store, undo } };
  });
}

export async function restoreBulkReviewRow(undo: Readonly<{ domain: string; previous: BulkReviewRow | null; expected: BulkReviewRow | null }>): Promise<BulkReviewStore> {
  return updateBrowserLocalData('bulk_review', (current) => {
    assertAnalystUndoCurrent(current.rows.find((row) => row.domain === undo.domain) ?? null, undo.expected);
    const remaining = current.rows.filter((row) => row.domain !== undo.domain);
    const rows = undo.previous ? [undo.previous, ...remaining] : remaining;
    const store = enforceBulkReviewBudget({ ...current, rows });
    if (store.rows.length !== rows.length || store.presets.length !== current.presets.length) {
      throw new Error('Undo would exceed saved review storage. Current saved work was preserved.');
    }
    return { document: store, result: store };
  });
}
