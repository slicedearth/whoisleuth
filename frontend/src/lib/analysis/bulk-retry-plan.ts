import {
  normalizeBulkSessionResult,
  type BulkSessionResult,
} from './bulk-session-model.ts';
import { isCompletedBulkSource, limitedBulkSources } from './bulk-source-coverage.ts';

import { bulkQueryLimit } from './bulk-limits.ts';
import type { BrowserLocalCollectionLoadState } from '../browser-local-data-service.ts';

export const MAX_BULK_RETRY_ROWS = 200;
export { BULK_REVIEW_STALE_AFTER_DAYS } from '../../../../packages/investigation/bulk-review-policy.mts';
import { BULK_REVIEW_STALE_AFTER_DAYS } from '../../../../packages/investigation/bulk-review-policy.mts';

export type BulkRetryReason = 'error' | 'limited_source' | 'stale';
export type BulkRetryPlanRow = Readonly<{
  domain: string;
  reasons: readonly BulkRetryReason[];
  limitedSources: readonly string[];
}>;

type BulkRetryFreshness = 'current' | 'stale' | 'unknown';

export type BulkRetryPlan = Readonly<{
  mode: 'deep' | 'fast';
  lookupRequests: number;
  rows: readonly BulkRetryPlanRow[];
  destinations: readonly string[];
  capped: boolean;
  freshness: Readonly<Record<BulkRetryFreshness, number>>;
  limitations: readonly string[];
}>;

export type BulkRetryScope<Row> =
  | Readonly<{ rows: readonly Row[]; withheld: null }>
  | Readonly<{ rows: null; withheld: 'loading' | 'unavailable' | 'hidden' }>;

/** The results that a reviewed retry may cover: the selected ones that the filters show, or the whole filtered view when no result is selected.
 * It covers nothing while the selection is not known or the filters hide all of it, because neither means that nothing is selected. */
export function bulkRetryScope<Row>({ selectionState, selected, hidden, filtered }: Readonly<{
  selectionState: BrowserLocalCollectionLoadState;
  selected: readonly Row[];
  hidden: number;
  filtered: readonly Row[];
}>): BulkRetryScope<Row> {
  if (selectionState !== 'ready') return { rows: null, withheld: selectionState === 'unavailable' ? 'unavailable' : 'loading' };
  if (selected.length) return { rows: selected, withheld: null };
  return hidden ? { rows: null, withheld: 'hidden' } : { rows: filtered, withheld: null };
}

function freshness(value: BulkSessionResult, now: number): BulkRetryFreshness {
  const age = now - Date.parse(value.observedAt ?? '');
  if (!Number.isFinite(age) || age < 0) return 'unknown';
  return age >= BULK_REVIEW_STALE_AFTER_DAYS * 86_400_000 ? 'stale' : 'current';
}

function retryRow(value: BulkSessionResult, isStale: boolean): BulkRetryPlanRow | null {
  const limitedSources = limitedBulkSources(value.domain, value.sourceCoverage)
    .sort()
    .slice(0, 12);
  const reasons: BulkRetryReason[] = [];
  if (value.status === 'error') reasons.push('error');
  if (limitedSources.length) reasons.push('limited_source');
  if (isStale) reasons.push('stale');
  return reasons.length ? { domain: value.domain, reasons, limitedSources } : null;
}

export function buildBulkRetryPlan(
  values: readonly unknown[],
  mode: 'deep' | 'fast',
  now = Date.now(),
): BulkRetryPlan {
  const counts = { current: 0, stale: 0, unknown: 0 };
  const candidates: BulkRetryPlanRow[] = [];
  for (const raw of values) {
    const value = normalizeBulkSessionResult(raw);
    if (!value) continue;
    const state = freshness(value, now);
    counts[state]++;
    const candidate = retryRow(value, state === 'stale');
    if (candidate) candidates.push(candidate);
  }
  const rows = candidates.slice(0, Math.min(MAX_BULK_RETRY_ROWS, bulkQueryLimit(mode)));
  return {
    mode,
    lookupRequests: rows.length,
    rows,
    destinations: mode === 'deep'
      ? ['registry RDAP', 'registrar RDAP when advertised', 'WHOIS', 'DNS resolvers', 'target HTTP(S)', 'target TLS']
      : ['registry RDAP', 'authoritative DNS delegation when registration sources are inconclusive'],
    capped: candidates.length > rows.length,
    freshness: counts,
    limitations: [
      'This repeats the selected lookup profile; the current API does not request only one upstream source.',
      `Evidence is marked stale after ${BULK_REVIEW_STALE_AFTER_DAYS} days for review purposes; this is the age of the local check, not of an upstream record.`,
      'Optional third-party intelligence providers are not contacted by Bulk.',
      'Sources deliberately skipped by the selected scan profile or deployment policy do not independently trigger a retry.',
      'A retry can remain partial or fail and does not convert unavailable evidence into absence.',
    ],
  };
}

function registrationState(availability: string): string {
  // A listing is a website signal on an already registered domain.
  return availability === 'for_sale' ? 'registered' : availability;
}

export function preservePriorBulkResult(
  previousRaw: unknown,
  currentRaw: unknown,
): { preserve: boolean; reason: string } {
  const previous = normalizeBulkSessionResult(previousRaw);
  const current = normalizeBulkSessionResult(currentRaw);
  if (!previous || !current || previous.domain !== current.domain || previous.status !== 'complete') {
    return { preserve: false, reason: '' };
  }
  if (current.status === 'error') {
    return { preserve: true, reason: 'The retry failed. Showing the previous result.' };
  }
  // The server decides registration. A source-level negative alone cannot decide it.
  const state = registrationState(current.availability);
  if (state !== registrationState(previous.availability)
    && ['registered', 'available', 'expiring'].includes(state)
    && ['high', 'medium'].includes(current.confidence)) {
    return { preserve: false, reason: '' };
  }
  if (previous.scanDepth === 'deep' && current.scanDepth === 'fast') {
    return { preserve: true, reason: 'The retry returned only Fast evidence. Showing the previous Deep result.' };
  }
  const currentSources = new Map(current.sourceCoverage.map((item) => [item.source, item.state]));
  const regressed = previous.sourceCoverage
    .filter((item) => isCompletedBulkSource(item.state))
    .map((item) => item.source)
    .filter((source) => !isCompletedBulkSource(currentSources.get(source)));
  return regressed.length
    ? {
        preserve: true,
        reason: `The retry lost coverage for ${regressed.slice(0, 6).join(', ')}${regressed.length > 6 ? ` and ${regressed.length - 6} more` : ''}. Showing the previous result.`,
      }
    : { preserve: false, reason: '' };
}
