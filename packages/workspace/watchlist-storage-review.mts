// Says in plain words how much room the watchlists have left, by the same rule
// that a save applies, and what to do before detail is shortened or refused.

import {
  MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_OUTSTANDING_STEPS, MAX_WATCHLIST_STORE_BYTES,
} from '../contracts/workspace-portability.mts';
import { watchlistOutstanding, watchlistReviewContexts } from './watchlist-history.mts';
import { outstandingDetail } from './watchlist-outstanding.mts';
import {
  applyReviewedWatchlistUpdate, openLimitShare, planWatchlistUpdate, STORAGE_EFFECT_CHANGED, WatchlistStorageError, watchlistStorageUse,
  type WatchlistCollection, type WatchlistShortening, type WatchlistStorageUse, type WatchlistUpdatePreview,
} from './watchlist-store.mts';

/** From these shares on, the next save may shorten waiting changes, or may be refused. */
const NEAR_SHORTENING = 0.8, NEAR_FULL = 0.9;

/** The domains of one list whose waiting changes are not all listed with their values. A domain can be in more than one of these. */
export interface WatchlistDetailCounts {
  /** Changes keep only their fields, times and counts. */
  summary: number;
  /** A field lists fewer values than it does while there is room. */
  reduced: number;
  /** A field has more changes than the usual number of values, which is no sign of a lack of room. */
  limited: number;
}

type StorageNotice = Readonly<{ id: 'full' | 'opening' | 'shortening' | 'shortened' | 'reduced'; title: string; text: string }>;

export interface WatchlistStorageReview extends WatchlistStorageUse {
  maximumBytes: number;
  /** The room for waiting changes. It is smaller than its own limit once the other data needs that space. */
  maximumWaitingBytes: number;
  /** The part of `waitingBytes` that at least one change still needs. The rest makes room when space is needed. */
  openWaitingBytes: number;
  reviewedBytes: ReadonlyMap<string, number>;
  /** The part of the nearest limit for opened lists that each list takes. */
  openShares: ReadonlyMap<string, number>;
  /** What each list no longer shows of its waiting changes. */
  detail: ReadonlyMap<string, WatchlistDetailCounts>;
  /** What to know now, the most urgent first. Empty while there is enough room. */
  notices: readonly StorageNotice[];
}

export const storageSize = (bytes: number) => bytes >= 1024 * 1024 * 0.95
  ? `${(bytes / 1024 / 1024).toLocaleString('en-AU', { maximumFractionDigits: 1 })} MiB` : `${Math.ceil(bytes / 1024).toLocaleString('en-AU')} KiB`;

/** A part as a whole percentage, never rounded up to a full one. */
export const share = (part: number, whole = 1) => `${Math.min(100, Math.floor(part / Math.max(1, whole) * 100))}%`;
const domainCount = (count: number) => `${count.toLocaleString('en-AU')} ${count === 1 ? 'domain' : 'domains'}`;

/** `use` is only for lists that were packed a moment ago and that nothing could change since. */
export function reviewWatchlistStorage(watchlists: WatchlistCollection, use = watchlistStorageUse(watchlists)): WatchlistStorageReview {
  const rest = use.bytes - use.waitingBytes;
  const openWaitingBytes = use.waitingBytes - [...use.reviewedBytes.values()].reduce((sum, size) => sum + size, 0);
  const maximumWaitingBytes = Math.max(0, Math.min(MAX_WATCHLIST_OUTSTANDING_BYTES, MAX_WATCHLIST_STORE_BYTES - rest));
  const detail = new Map(Object.entries(watchlists).map(([name, entry]): [string, WatchlistDetailCounts] => {
    const contexts = watchlistReviewContexts(entry), members = watchlistOutstanding(entry).members.map(member => outstandingDetail(member, contexts));
    const count = (kind: keyof WatchlistDetailCounts) => members.filter(member => member[kind]).length;
    return [name, { summary: count('summary'), reduced: count('reduced'), limited: count('limited') }];
  }));
  const total = (kind: keyof WatchlistDetailCounts) => [...detail.values()].reduce((sum, counts) => sum + counts[kind], 0), summary = total('summary'), reduced = total('reduced');
  const largest = (size: (list: WatchlistStorageUse['lists'][number]) => number) => [...use.lists].sort((left, right) => size(right) - size(left))[0]?.name ?? '';
  const full = rest / MAX_WATCHLIST_STORE_BYTES, open = openLimitShare(use);
  const notices: StorageNotice[] = [];
  if (full >= NEAR_FULL) notices.push({ id: 'full', title: `Watchlists use ${share(full)} of their saved space.`,
    text: `A save that does not fit is refused, and your saved lists stay as they are. To make room, export the lists that you no longer need and then delete them. “${largest(list => list.bytes - list.waitingBytes)}” takes the most.` });
  if (open.share >= NEAR_FULL) notices.push({ id: 'opening', title: `Opened watchlists use ${share(open.share)} of their limit.`,
    text: `This limit is separate from the saved size, which is ${storageSize(use.bytes)} of ${storageSize(MAX_WATCHLIST_STORE_BYTES)}. Similar records take little space when they are saved, and much more when they are opened. A save that would pass the limit is refused, and your saved lists stay as they are. To make room, export the lists that you no longer need and then delete them. “${largest(list => open.lists.get(list.name)!)}” takes the most when opened.` });
  if (openWaitingBytes >= maximumWaitingBytes * NEAR_SHORTENING && openWaitingBytes) notices.push({ id: 'shortening', title: `Changes awaiting review use ${share(openWaitingBytes, maximumWaitingBytes)} of their space.`,
    text: `When there is no more room, the least significant changes keep fewer values, or only their fields, times and counts. To keep the values, export the lists now or review changes. “${largest(list => list.waitingBytes - use.reviewedBytes.get(list.name)!)}” has the most.` });
  if (summary) notices.push({ id: 'shortened', title: `${domainCount(summary)} ${summary === 1 ? 'has' : 'have'} waiting changes without values.`,
    text: 'Their fields, times and counts are complete. An export or backup from before they were shortened still has the values.' });
  if (reduced) notices.push({ id: 'reduced', title: `${domainCount(reduced)} ${reduced === 1 ? 'lists' : 'list'} fewer values of a waiting change than usual.`,
    text: `While there is room, a field lists up to ${MAX_WATCHLIST_OUTSTANDING_STEPS} later values. Here it lists the latest and fewer of the earlier ones. Every change is still counted. An export or backup from before they were shortened still has the values.` });
  return { ...use, maximumBytes: MAX_WATCHLIST_STORE_BYTES, maximumWaitingBytes, openWaitingBytes, openShares: open.lists, detail, notices };
}

/** One line for each kind of value that a list no longer shows. */
export function storageDetailText({ summary, reduced, limited }: WatchlistDetailCounts = { summary: 0, reduced: 0, limited: 0 }): string[] {
  return [
    summary ? `${domainCount(summary)}: some waiting changes keep only their fields, times and counts.` : '',
    reduced ? `${domainCount(reduced)}: a field lists fewer values than usual and counts the others.` : '',
    limited ? `${domainCount(limited)}: a field has more than ${MAX_WATCHLIST_OUTSTANDING_STEPS} waiting changes, so it lists ${MAX_WATCHLIST_OUTSTANDING_STEPS} values and counts the others. This is the usual limit.` : '',
  ].filter(Boolean);
}

type UpdateRequest = Parameters<typeof planWatchlistUpdate> extends [unknown, ...infer Rest] ? Rest : never;

export interface WatchlistStorageForecast {
  /** Why the save would be refused, or null when it fits. */
  refusal: string | null;
  shortened: WatchlistShortening;
}

/** What a reviewed update would do to the saved detail. It applies the update to a copy, and nothing is saved. */
export function forecastWatchlistUpdate(current: WatchlistCollection, reviewed: WatchlistUpdatePreview): WatchlistStorageForecast {
  try {
    return { refusal: null, shortened: applyReviewedWatchlistUpdate(current, reviewed).shortened };
  } catch (cause) {
    // Every other reason is reported by the save itself.
    return { refusal: cause instanceof WatchlistStorageError ? cause.message : null, shortened: [] };
  }
}

/** A planned update and what it does to saved detail, both taken from the same lists. They are reviewed and confirmed together. */
export type ReviewedWatchlistUpdate = Readonly<{ plan: WatchlistUpdatePreview; forecast: WatchlistStorageForecast }>;

export function reviewWatchlistUpdate(current: WatchlistCollection, ...update: UpdateRequest): ReviewedWatchlistUpdate {
  const plan = planWatchlistUpdate(current, ...update);
  return { plan, forecast: forecastWatchlistUpdate(current, plan) };
}

/** Apply exactly what was confirmed. Another list can change what fits, so a different effect needs a new review. */
export function applyConfirmedWatchlistUpdate(current: WatchlistCollection, { plan, forecast }: ReviewedWatchlistUpdate) {
  const result = applyReviewedWatchlistUpdate(current, plan);
  if (forecast.refusal !== null || JSON.stringify(result.shortened) !== JSON.stringify(forecast.shortened)) {
    throw new Error(STORAGE_EFFECT_CHANGED);
  }
  return result;
}

/** Says which values go so that the lists fit, or null when none do. */
export function shorteningText(shortened: WatchlistShortening): string | null {
  const summary = shortened.filter(item => !item.values).length, reduced = shortened.length - summary, lists = [...new Set(shortened.map(item => `“${item.list}”`))];
  const keeps = (count: number) => `${domainCount(count)} ${count === 1 ? 'keeps' : 'keep'}`;
  if (!shortened.length) return null;
  return [reduced ? `${keeps(reduced)} the latest value of each changed field, but fewer of the earlier ones.` : '',
    summary ? `${keeps(summary)} only the changed fields, their times and counts.` : '', `Every change is still counted. Affected ${lists.length === 1 ? 'list' : 'lists'}: ${lists.slice(0, 3).join(', ')}${lists.length > 3 ? ` and ${lists.length - 3} more` : ''}.`].filter(Boolean).join(' ');
}

/** What to add to the message of a finished save or import. Empty when every value stayed. */
export function shortenedText(shortened: WatchlistShortening): string {
  const text = shorteningText(shortened);
  return text ? ` To fit the storage limit, waiting changes were shortened. ${text}` : '';
}

/** What the preview of a save says about room, or null when all detail is kept. */
export function storageForecastText({ refusal, shortened }: WatchlistStorageForecast): string | null {
  if (refusal) return `This save would be refused. ${refusal}`;
  const text = shorteningText(shortened);
  return text && `To fit the storage limit, this save would shorten waiting changes. ${text} To keep the values, review changes or export the list first.`;
}
