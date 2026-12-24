import { reviewedDeletion } from './local-mutation-outcome.ts';
import { singleWatchlistDestination } from './analysis/lookup-watchlist-handoff.ts';
import { downloadLocalFile } from './download-local-file.ts';
import {
  appendWatchlistScan,
  projectWatchlistDomainHistory as projectDomainHistory,
  watchlistHistoryDomains as historyDomains,
} from './analysis/watchlist-history.ts';
import { httpSecurityHeaderLabel } from './analysis/http-summary.ts';
import {
  serializeWatchlistExport,
  mergeWatchlistStores,
  normalizeWatchlistName,
  serializeWatchlistStore,
  resolveWatchlistMutationTarget,
  planWatchlistUpdate,
  assertWatchlistCheckOrder,
  applyReviewedWatchlistUpdate,
  type WatchlistUpdatePreview,
  planHostedWatchlistRestore,
  applyReviewedHostedWatchlistRestore,
  type HostedWatchlistRestorePreview,
} from './analysis/watchlist-store.ts';
import { normalizeDomain } from '../../../packages/evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../../../packages/evidence/observation.mts';
import { applyCandidateWatchHandoff, planCandidateWatchHandoff, setWatchDomainContexts, type CandidateWatchInput, type CandidateWatchPlan, type WatchDomainContextEdit } from '../../../packages/workspace/candidate-watch-handoff.mts';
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
import { readBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { LEGACY_WATCHLIST_KEY } from './browser-local-data-contract.ts';
export { MAX_WATCHLIST_PORTABLE_BYTES } from '../../../packages/contracts/workspace-portability.mts';
export { parseWatchlistExport } from './analysis/watchlist-store.ts';

export const WATCHLIST_KEY = LEGACY_WATCHLIST_KEY;
export { watchlistActiveDomains } from './analysis/watchlist-history.ts';

export type {
  WatchlistChange,
  WatchlistEntry,
  WatchlistHistoryEvent as WatchlistEvent,
  WatchlistHistoryGroup,
};
export type Watchlists = WatchlistCollection;
export type WatchlistDomainHistory = NonNullable<ReturnType<typeof projectDomainHistory>>;

export async function loadWatchlists(): Promise<Watchlists> {
  return readBrowserLocalData('watchlists');
}

export async function addCandidateWatchlist(input: CandidateWatchInput, expectedPlan: CandidateWatchPlan) {
  const now = new Date().toISOString();
  return updateBrowserLocalData('watchlists', current => {
    if (JSON.stringify(planCandidateWatchHandoff(current, input)) !== JSON.stringify(expectedPlan)) throw new Error('The watchlist destination changed after the preview. Preview it again; nothing was overwritten.');
    const result = applyCandidateWatchHandoff(current, input, now);
    return { document: result.watchlists, result: result.plan };
  });
}

export async function updateWatchContexts(name: string, edits: readonly WatchDomainContextEdit[]) {
  const changedAt = new Date().toISOString();
  const captured = structuredClone(edits);
  return updateBrowserLocalData('watchlists', current => {
    const document = setWatchDomainContexts(current, name, captured.map(edit => ({ ...edit, input: { ...edit.input, changedAt } })));
    return { document, result: document };
  });
}

function boundedWatchlists(all: Watchlists): Watchlists {
  return JSON.parse(serializeWatchlistStore(all)).watchlists as Watchlists;
}

export { resolveWatchlistMutationTarget };
export { planHostedWatchlistRestore, type HostedWatchlistRestorePreview };

export async function previewWatchlistUpdate(name: string, results: readonly WatchlistComparableRecord[], mode: 'fast' | 'deep', operation: 'merge' | 'replace') {
  const captured = structuredClone(results);
  return planWatchlistUpdate(await loadWatchlists(), name, captured, mode, operation);
}

export async function saveReviewedWatchlistUpdate(reviewed: WatchlistUpdatePreview) {
  return updateBrowserLocalData('watchlists', current => {
    const result = applyReviewedWatchlistUpdate(current, reviewed);
    return { document: result.watchlists, result: result.changes };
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
): Promise<{ changes: WatchlistChange[]; created: boolean; name: string }> {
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
    return {
      document: boundedWatchlists(all),
      result: { changes, created: !previous, name: effectiveName },
    };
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

export async function importWatchlists(value:unknown){return updateBrowserLocalData('watchlists',(current)=>{const result=mergeWatchlistStores(current,value);const watchlists=boundedWatchlists(result.watchlists as Watchlists);return{document:watchlists,result:{added:result.added,updated:result.updated,skipped:result.skipped}};});}

export async function exportWatchlists(){const blob=new Blob([serializeWatchlistExport(await loadWatchlists())],{type:'application/json'});downloadLocalFile(blob, `whoisleuth-watchlists-${new Date().toISOString().slice(0,10)}.json`);}

export const fieldLabels:Record<string,string>={availability:'Availability',registrarName:'Registrar',nameservers:'Nameservers',createdDate:'Creation date',expiryDate:'Expiry date',privacyProtected:'WHOIS privacy',hasMx:'MX',hasSpf:'SPF',hasDmarc:'DMARC',activityStatus:'Website activity',pageTitle:'Page title',httpEvidenceStatus:'HTTP evidence status',httpFinalOrigin:'Final website origin',httpResponseStatus:'HTTP response status',httpTransportSecurity:'Website transport',httpRedirectCount:'HTTP redirect count',httpCrossOriginRedirect:'Cross-origin redirect',httpHttpsDowngrade:'HTTPS downgrade',httpContentType:'Website content type',httpSecurityHeaders:'Observed security headers',faviconHash:'Favicon',faviconMatch:'Official favicon match',faviconNearMatch:'Official favicon near-match',hasPasswordField:'Password form',phishingLanguageMatch:'Phishing language',reusesOfficialAssets:'Official asset reuse',riskScore:'Risk score'};
export function formatValue(value:unknown,field=''){if(Array.isArray(value))return (field==='httpSecurityHeaders'?value.map(item=>httpSecurityHeaderLabel(String(item))):value).join(', ')||'None';if(typeof value==='boolean')return value?'Yes':'No';return value==null||value===''?'None':String(value);}
export function watchlistHistoryDomains(entry:WatchlistEntry|null){return historyDomains(entry);}
export function projectWatchlistDomainHistory(entry:WatchlistEntry|null,domain:string):WatchlistDomainHistory|null{return projectDomainHistory(entry,domain);}
