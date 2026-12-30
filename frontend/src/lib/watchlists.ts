import { reviewedDeletion } from './local-mutation-outcome.ts';
import { singleWatchlistDestination } from './analysis/lookup-watchlist-handoff.ts';
import { downloadLocalFile } from './download-local-file.ts';
import {
  appendWatchlistScan,
  openedHistoryDomains,
  projectOpenedDomainHistory,
} from './analysis/watchlist-history.ts';
import {
  serializeWatchlistExport,
  mergeWatchlistStores,
  normalizeWatchlistName,
  assertWatchlistStoreBudget,
  resolveWatchlistMutationTarget,
  assertWatchlistCheckOrder,
  planHostedWatchlistRestore,
  applyReviewedHostedWatchlistRestore,
  type HostedWatchlistRestorePreview,
  fitProducedWatchlists,
  type WatchlistShortening,
} from './analysis/watchlist-store.ts';
import { normalizeDomain } from '../../../packages/evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../../../packages/evidence/observation.mts';
import { applyWatchlistEdit, type WatchlistEdit } from './local-data-edits.ts';
import { applyCandidateWatchHandoff, planCandidateWatchHandoff, type CandidateWatchInput, type CandidateWatchPlan, type WatchDomainContextEdit } from '../../../packages/workspace/candidate-watch-handoff.mts';
import { applyConfirmedWatchlistUpdate, reviewWatchlistUpdate, type ReviewedWatchlistUpdate, type WatchlistStorageReview } from '../../../packages/workspace/watchlist-storage-review.mts';
import { buildWatchlistsWithoutHistory, isWatchlistCapabilityFile, mergeWatchlistCapabilityFile, serializeWatchlistCapabilityFile } from '../../../packages/workspace/watchlist-capability-file.mts';
import type { OutstandingReviewRequest } from '../../../packages/workspace/watchlist-outstanding.mts';
import type {
  WatchlistCollection,
  WatchlistEntry,
} from './analysis/watchlist-store.ts';
import type {
  WatchlistChange,
  WatchlistComparableRecord,
  WatchlistHistoryEvent,
  WatchlistHistoryGroup,
} from './analysis/watchlist-history.ts';
import { editBrowserLocalData, measureBrowserLocalData, readBrowserLocalData, readMeasuredBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { LEGACY_WATCHLIST_KEY } from './browser-local-data-contract.ts';
export { MAX_WATCHLIST_PORTABLE_BYTES } from '../../../packages/contracts/workspace-portability.mts';
export { parseWatchlistExport } from './analysis/watchlist-store.ts';
export { unknownWatchlistParts } from '../../../packages/workspace/watchlist-capability-file.mts';

export const WATCHLIST_KEY = LEGACY_WATCHLIST_KEY;

export type {
  WatchlistChange,
  WatchlistEntry,
  WatchlistHistoryEvent as WatchlistEvent,
  WatchlistHistoryGroup,
};
export type Watchlists = WatchlistCollection;
export type WatchlistDomainHistory = NonNullable<ReturnType<typeof projectOpenedDomainHistory>>;

export async function loadWatchlists(): Promise<Watchlists> {
  return readBrowserLocalData('watchlists');
}

/** Lists as they were just read or saved, with their storage review when one was made then. Other lists still have to be measured. */
export type MeasuredWatchlists = Readonly<{ watchlists: Watchlists; storage: WatchlistStorageReview | null }>;
export const measuredWatchlists = (watchlists: Watchlists, measurement?: unknown): MeasuredWatchlists =>
  ({ watchlists, storage: measurement as WatchlistStorageReview | undefined ?? null });

export async function loadMeasuredWatchlists(): Promise<MeasuredWatchlists> {
  const { document, measurement } = await readMeasuredBrowserLocalData('watchlists');
  return measuredWatchlists(document, measurement);
}

/** The storage review of lists that this page received and that are still stored, made in a worker. Null when it has to be made here. */
export const measureWatchlists = async (shown: Watchlists, signal: AbortSignal): Promise<WatchlistStorageReview | null> =>
  await measureBrowserLocalData('watchlists', shown, { signal }) as WatchlistStorageReview | undefined ?? null;

export async function addCandidateWatchlist(input: CandidateWatchInput, expectedPlan: CandidateWatchPlan) {
  const now = new Date().toISOString();
  return updateBrowserLocalData('watchlists', current => {
    if (JSON.stringify(planCandidateWatchHandoff(current, input)) !== JSON.stringify(expectedPlan)) throw new Error('The watchlist destination changed after the preview. Preview it again; nothing was overwritten.');
    const result = applyCandidateWatchHandoff(current, input, now);
    return { document: result.watchlists, result: result.plan };
  });
}

/** `shown` is what the page has from its last read or save. A change to a few domains of exactly that version takes much less work. */
const editWatchlists = (shown: Watchlists, change: WatchlistEdit): Promise<MeasuredWatchlists> => editBrowserLocalData('watchlists',
  { change, shown, apply: current => applyWatchlistEdit(current, change), resultFrom: measuredWatchlists });

export async function updateWatchContexts(shown: Watchlists, name: string, edits: readonly WatchDomainContextEdit[]) {
  const changedAt = new Date().toISOString();
  return editWatchlists(shown, { kind: 'contexts', name, edits: structuredClone(edits).map(edit => ({ ...edit, input: { ...edit.input, changedAt } })) });
}

/** Mark exactly the changes that were shown as reviewed. A change saved after that refuses the whole request. */
export async function saveWatchlistReviews(shown: Watchlists, name: string, reviewed: readonly Omit<OutstandingReviewRequest, 'reviewedAt'>[]): Promise<MeasuredWatchlists> {
  const reviewedAt = new Date().toISOString();
  return editWatchlists(shown, { kind: 'review', name, requests: reviewed.map(({ domain, brandProfileId, token }) => ({ domain, brandProfileId, token, reviewedAt })) });
}

function boundedWatchlists(all: Watchlists): Watchlists {
  return assertWatchlistStoreBudget(all).watchlists;
}

export { resolveWatchlistMutationTarget };
export { planHostedWatchlistRestore, type HostedWatchlistRestorePreview };

/** What an update would change, and what it would do to saved detail by the rule that the save applies. */
export async function previewWatchlistUpdate(name: string, results: readonly WatchlistComparableRecord[], mode: 'fast' | 'deep', operation: 'merge' | 'replace') {
  const captured = structuredClone(results);
  return reviewWatchlistUpdate(await loadWatchlists(), name, captured, mode, operation);
}

export async function saveReviewedWatchlistUpdate(reviewed: ReviewedWatchlistUpdate) {
  return updateBrowserLocalData('watchlists', current => {
    const result = applyConfirmedWatchlistUpdate(current, reviewed);
    return { document: result.watchlists, result: { changes: result.changes, shortened: result.shortened } };
  });
}

export async function clearWatchlists(expected: Watchlists): Promise<void> {
  const verify = reviewedDeletion(expected, 'watchlist collection');
  await updateBrowserLocalData('watchlists', (current) => {
    verify(current);
    return { document: {}, result: undefined };
  });
}

export function mergeHostedWatchlist(
  current: Watchlists,
  name: string,
  hostedEntry: Omit<WatchlistEntry, 'domainMetadata'>,
): Watchlists {
  return applyReviewedHostedWatchlistRestore(current, planHostedWatchlistRestore(current, name, hostedEntry));
}

export async function restoreHostedWatchlist(reviewed: HostedWatchlistRestorePreview): Promise<Watchlists> {
  return updateBrowserLocalData('watchlists', current => {
    const document = applyReviewedHostedWatchlistRestore(current, reviewed);
    return { document, result: document };
  });
}

export async function saveSingleDomainWatchlist(
  name: string,
  result: WatchlistComparableRecord,
  mode: 'fast' | 'deep',
  observedAt?: string,
): Promise<{ changes: WatchlistChange[]; created: boolean; name: string; shortened: WatchlistShortening }> {
  const normalizedName = normalizeWatchlistName(name);
  if (!normalizedName) throw new Error('Watchlist names must be 1–100 characters and use a safe name.');
  const domain = normalizeDomain(result.domain);
  if (!domain) throw new Error('The Lookup target is not a valid watchlist domain.');
  const checkedAt = normalizeExplicitIsoTimestamp(observedAt);
  if (observedAt !== undefined && checkedAt === null) throw new Error('The Lookup observation time is unavailable.');
  return updateBrowserLocalData('watchlists', (current) => {
    const all = { ...current } as Watchlists;
    const target = resolveWatchlistMutationTarget(all, normalizedName);
    const effectiveName = target.name;
    const previous = target.previous;
    if (previous && !singleWatchlistDestination(previous, domain)) {
      throw new Error('That name belongs to a different or multi-domain watchlist. Choose another name so unrelated domains are not presented as rechecked.');
    }
    // Compare within the write so a newer check saved by another tab wins.
    assertWatchlistCheckOrder(previous, checkedAt);
    // The caller supplies when this result was observed, not when it is saved.
    const { entry, changes } = appendWatchlistScan(previous, [{ ...result, domain, ...(checkedAt ? { observedAt: checkedAt } : {}) }], { mode, checkedAt });
    Object.defineProperty(all, effectiveName, {
      value: entry,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    const { watchlists, shortened } = fitProducedWatchlists(all);
    return { document: watchlists, result: { changes, created: !previous, name: effectiveName, shortened } };
  });
}

export async function deleteWatchlist(name: string, expected: WatchlistEntry): Promise<Watchlists> {
  const verify = reviewedDeletion(expected, 'watchlist');
  return updateBrowserLocalData('watchlists', (current) => {
    verify(Object.hasOwn(current, name) ? current[name] : undefined);
    const all = { ...current };
    delete all[name];
    const document = boundedWatchlists(all);
    return { document, result: document };
  });
}

/** `leaveOut` names the optional parts of a file with capabilities that a person agreed to leave out. */
export async function importWatchlists(value: unknown, leaveOut: readonly string[] = []) {
  return updateBrowserLocalData('watchlists', current => {
    const { added, updated, skipped, shortened, omitted, ...result } = isWatchlistCapabilityFile(value)
      ? mergeWatchlistCapabilityFile(current, value, leaveOut) : { ...mergeWatchlistStores(current, value), omitted: null };
    return { document: boundedWatchlists(result.watchlists as Watchlists), result: { added, updated, skipped, shortened, omitted } };
  });
}

/** The default export, or one without check history, which states in the file what it leaves out. */
export async function exportWatchlists(withoutHistory = false) {
  const watchlists = await loadWatchlists();
  const text = withoutHistory ? serializeWatchlistCapabilityFile(buildWatchlistsWithoutHistory(watchlists)) : serializeWatchlistExport(watchlists);
  downloadLocalFile(new Blob([text], { type: 'application/json' }), `whoisleuth-watchlists-${withoutHistory ? 'without-history-' : ''}${new Date().toISOString().slice(0, 10)}.json`);
}

// Every entry here came from storage, whose reader and writer already normalised all of it.
export const watchlistActiveDomains = ({ membershipRecovery, domainMetadata }: WatchlistEntry): string[] => membershipRecovery ? [] : domainMetadata.map(({ domain }) => domain);
export const watchlistHistoryDomains = (entry: WatchlistEntry | null) => entry ? openedHistoryDomains(entry) : { domains: [], omittedDomains: 0 };
export const projectWatchlistDomainHistory = (entry: WatchlistEntry | null, domain: string): WatchlistDomainHistory | null => entry ? projectOpenedDomainHistory(entry, domain) : null;
