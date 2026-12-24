import { reviewedDeletion } from './local-mutation-outcome.ts';
import { downloadLocalFile } from './download-local-file.ts';
import {
  buildShortlistExport,
  MAX_SHORTLIST_ENTRIES,
  mergeShortlistStores,
  setShortlistSelection as applyShortlistSelection,
  serializeShortlistStore,
  type ShortlistRecord,
} from './analysis/shortlist-model.ts';
import { readBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { LEGACY_SHORTLIST_KEY } from './browser-local-data-contract.ts';
import { assertAnalystUndoCurrent } from './analysis/analyst-undo.ts';
import { serialiseWorkspacePortableJson } from '../../../packages/contracts/workspace-portability.mts';
export { MAX_SHORTLIST_IMPORT_BYTES } from '../../../packages/contracts/workspace-portability.mts';

export const SHORTLIST_KEY = LEGACY_SHORTLIST_KEY;

export type { ShortlistRecord };

export async function loadShortlist(): Promise<ShortlistRecord[]> {
  return readBrowserLocalData('shortlist');
}

function boundedShortlist(records: ShortlistRecord[]): ShortlistRecord[] {
  return JSON.parse(serializeShortlistStore(records)).entries as ShortlistRecord[];
}

export async function setShortlistSelection(raw: unknown[], selected: boolean, existing: 'refresh' | 'retain' = 'refresh') {
  return updateBrowserLocalData('shortlist', (current) => {
    const result = applyShortlistSelection(current, raw, selected, new Date().toISOString(), existing);
    const records = boundedShortlist(result.entries);
    const before = new Map(current.map((record) => [record.domain, record]));
    const after = new Map(records.map((record) => [record.domain, record]));
    const undo = [...new Set([...before.keys(), ...after.keys()])].flatMap((domain) => {
      const previous = before.get(domain) ?? null;
      const expected = after.get(domain) ?? null;
      return JSON.stringify(previous) === JSON.stringify(expected) ? [] : [{ domain, previous: structuredClone(previous), expected: structuredClone(expected) }];
    });
    return {
      document: records,
      result: {
        added: result.added,
        updated: result.updated,
        retained: result.retained,
        removed: result.removed,
        skipped: result.skipped,
        records,
        undo,
      },
    };
  });
}

/** A candidate is a selected name, not a collected result or a new score. */
export function shortlistCandidateDomains(domains: readonly string[]) {
  if (domains.length > MAX_SHORTLIST_ENTRIES) throw new RangeError(`Select at most ${MAX_SHORTLIST_ENTRIES} candidates to shortlist.`);
  return setShortlistSelection(domains.map(domain => ({ domain })), true, 'retain');
}

export function candidateShortlistSummary(result: Awaited<ReturnType<typeof shortlistCandidateDomains>>): string {
  return `${result.added} added to Shortlist · ${result.retained} already saved and unchanged · ${result.skipped} skipped. New rows have unknown availability and no score.`;
}
export async function restoreShortlistSelection(undo: Awaited<ReturnType<typeof setShortlistSelection>>['undo']): Promise<ShortlistRecord[]> {
  return updateBrowserLocalData('shortlist', (current) => {
    const records = new Map(current.map((record) => [record.domain, record]));
    // Validate the complete compensation before making any replacement.
    for (const change of undo) assertAnalystUndoCurrent(records.get(change.domain) ?? null, change.expected);
    for (const change of undo) {
      if (change.previous) records.set(change.domain, change.previous);
      else records.delete(change.domain);
    }
    if (records.size > MAX_SHORTLIST_ENTRIES) throw new Error('Undo would exceed the shortlist limit. Current saved work was preserved.');
    const document = boundedShortlist([...records.values()]);
    return { document, result: document };
  });
}

export async function clearShortlist(expected: readonly ShortlistRecord[]): Promise<void> {
  const verify = reviewedDeletion(expected, 'shortlist');
  await updateBrowserLocalData('shortlist', (current) => {
    verify(current);
    return { document: [], result: undefined };
  });
}

export async function importShortlist(value: unknown) {
  return updateBrowserLocalData('shortlist', (current) => {
    const result = mergeShortlistStores(current, value);
    return {
      document: boundedShortlist(result.entries),
      result: { added: result.added, updated: result.updated, skipped: result.skipped },
    };
  });
}

export async function exportShortlist() {
  downloadLocalFile(new Blob([serialiseWorkspacePortableJson(buildShortlistExport(await loadShortlist()))], { type: 'application/json' }), `whoisleuth-shortlist-${new Date().toISOString().slice(0, 10)}.json`);
}
