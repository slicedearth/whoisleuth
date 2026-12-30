import {
  comparableWatchlistValue, memberObservedAt, watchlistActiveDomains, type CompactWatchlistRecord,
} from '../../../../packages/workspace/watchlist-history.mts';
import type { WatchlistCollection } from '../../../../packages/workspace/watchlist-store.mts';

export const coverageLabels = {
  missing: 'No result saved',
  limited: 'Inconclusive registration',
  unrecorded: 'No matching checkpoint',
  incomplete: 'Incomplete or unverified checkpoint',
  ambiguous: 'Several checkpoints at the same time',
  receipt: 'Receipt time only',
  undated: 'Observation time unknown',
  future: 'After the review time',
  older: 'Older than the window',
  recent: 'Within the window',
} as const;
export type CoverageState = keyof typeof coverageLabels;
export type CoverageRow = Readonly<{
  name: string; domain: string; state: CoverageState; observedAt: string | null;
}>;

export function dateCoverage(observedAt: string, start: string, end: string): CoverageState {
  if (observedAt > end) return 'future';
  return observedAt < start ? 'older' : 'recent';
}

function classify(row: CompactWatchlistRecord | undefined, observedAt: string | null, start: string, end: string): CoverageState {
  if (!row) return 'missing';
  if (comparableWatchlistValue('availability', row) === undefined) return 'limited';
  if (!observedAt) return row.observedAtBasis === 'receipt' ? 'receipt' : 'undated';
  return dateCoverage(observedAt, start, end);
}

/** One result per active membership. A baseline, another list or yesterday's list-wide scan does not date a member. */
export function watchlistRegistrationCoverage(lists: WatchlistCollection, days: number, asOf: number) {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new RangeError('Choose a window of 1 to 365 days.');
  const end = new Date(asOf).toISOString(), start = new Date(asOf - days * 86_400_000).toISOString();
  const rows: CoverageRow[] = [], paused: string[] = [];
  for (const [name, entry] of Object.entries(lists)) {
    if (entry.membershipRecovery) {
      paused.push(name);
      continue;
    }
    const results = new Map(entry.results.map(row => [row.domain, row]));
    for (const domain of watchlistActiveDomains(entry)) {
      const row = results.get(domain);
      const observedAt = memberObservedAt(row);
      rows.push({ name, domain, observedAt, state: classify(row, observedAt, start, end) });
    }
  }
  return { rows, paused, start, end };
}
