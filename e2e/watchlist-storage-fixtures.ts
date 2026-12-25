import { createHash } from 'node:crypto';
import { MAX_WATCHLIST_STORE_BYTES } from '../packages/contracts/workspace-portability.mts';
import type { WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
import { reviewWatchlistStorage } from '../packages/workspace/watchlist-storage-review.mts';
import { applyReviewedWatchlistUpdate, planWatchlistUpdate, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';

const at = (hour: number) => new Date(Date.UTC(2026, 5, 1) + hour * 3_600_000).toISOString();
/** Text that differs everywhere cannot be stored more briefly. */
const noise = (...parts: readonly unknown[]) => [1, 2, 3].map(part => createHash('sha512').update(JSON.stringify([part, ...parts])).digest('base64')).join('');

export const noisyWatchlistRows = (prefix: string, count: number, hour: number): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({
  domain: `${prefix}${index}.example`, scanDepth: 'deep', observedAt: at(hour), availability: 'registered', registrationSource: 'rdap',
  registrarName: noise(prefix, index, 'registrar'), pageTitle: noise(prefix, index, hour), activityStatus: 'parked', hasPasswordField: false,
  webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [],
}));

/** Every domain changes three mail values at every check, so the opened list has far more records than its saved form. */
export const mailWatchlistRows = (prefix: string, count: number, hour: number): WatchlistComparableRecord[] => Array.from({ length: count }, (_, index) => ({
  domain: `${prefix}${index}.example`, scanDepth: 'deep', observedAt: at(hour), availability: 'registered',
  hasMx: hour % 2 === 1, hasSpf: hour % 2 === 1, hasDmarc: hour % 2 === 1, mutationTypes: [],
}));

/** The ordinary reviewed save. */
export const saveWatchlistRows = (lists: WatchlistCollection, name: string, rows: readonly WatchlistComparableRecord[], hour: number) =>
  applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, name, rows, 'deep', 'merge'), at(hour)).watchlists;

/** One list whose waiting changes still keep every value, but are close to their limit. */
export function nearlyShortenedWatchlists(): WatchlistCollection {
  let lists = saveWatchlistRows({}, 'Busy', noisyWatchlistRows('b', 480, 0), 0);
  for (let hour = 1; hour <= 12; hour++) {
    if (reviewWatchlistStorage(lists).notices.some(notice => notice.id === 'shortening')) return lists;
    lists = saveWatchlistRows(lists, 'Busy', noisyWatchlistRows('b', 480, hour), hour);
  }
  throw new Error('The watchlist fixture never reached its warning.');
}

/** Lists that leave no room for one more record of ordinary detail. */
export function fullWatchlists(): WatchlistCollection {
  let lists: WatchlistCollection = {}, index = 0;
  for (let count = 500; count;) {
    const next = { ...lists, ...saveWatchlistRows({}, `List ${index}`, noisyWatchlistRows(`l${index}x`, count, 0), 0) };
    if (reviewWatchlistStorage(next).bytes > MAX_WATCHLIST_STORE_BYTES) count = Math.floor(count / 2);
    else { lists = next; index++; }
  }
  return lists;
}
