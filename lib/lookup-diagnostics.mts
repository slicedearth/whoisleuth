// Lookup diagnostics, bounded source errors and optional deep-lookup timing.

import { OPERATION_BUDGET_ERROR_CODE } from './operation-budget-error.mts';
import { FEATURE_DISABLED_ERROR_CODE } from './feature-policy.mts';
import { LOOKUP_SOURCE_STATES, lookupDiagnosticStates, lookupSourceTruncated } from './lookup-progress.mts';
import { LOOKUP_SOURCE_IDS } from '../packages/evidence/lookup-collection-receipt.mts';
import { registrationTime } from '../packages/evidence/registry-dates.mts';

const LOOKUP_DIAGNOSTICS_VERSION = 8;
const LOOKUP_LEGACY_DIAGNOSTICS_VERSION = 7;
type LookupSourceState = typeof LOOKUP_SOURCE_STATES[number];

const LOOKUP_TIMING_VERSION = 1;
const MAX_LOOKUP_TIMING_MS = 120_000;
const LOOKUP_TIMING_SOURCE_ORDER = LOOKUP_SOURCE_IDS;
type LookupTimingSource = typeof LOOKUP_TIMING_SOURCE_ORDER[number];
type LookupTimingOutcome = 'fulfilled' | 'rejected';
type LookupTimingEntry = {
  source: LookupTimingSource;
  outcome: LookupTimingOutcome;
  durationMs: number;
  completedAfterMs: number;
};
const LOOKUP_ERROR_CODES = Object.freeze({
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  RATE_LIMITED: 'RATE_LIMITED',
  CONCURRENCY_LIMITED: OPERATION_BUDGET_ERROR_CODE,
  FEATURE_DISABLED: FEATURE_DISABLED_ERROR_CODE,
  MISSING_QUERY: 'MISSING_QUERY',
  INVALID_QUERY: 'INVALID_QUERY',
  LOOKUP_FAILED: 'LOOKUP_FAILED',
  RDAP_UPSTREAM_FAILED: 'RDAP_UPSTREAM_FAILED',
  RDAP_UNSUPPORTED: 'RDAP_UNSUPPORTED',
  WHOIS_UPSTREAM_FAILED: 'WHOIS_UPSTREAM_FAILED',
  AVAILABILITY_CHECK_FAILED: 'AVAILABILITY_CHECK_FAILED',
});

function errorMessage(err: unknown, fallback: string): string {
  const message = err && typeof err === 'object' && 'message' in err
    ? (err as { message?: unknown }).message
    : null;
  return String(message || fallback);
}

function boundedSourceDetail(err: unknown, fallback: string): string {
  return errorMessage(err, fallback)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240) || fallback;
}

function rdapCollectionDiagnostic(
  rdap: Record<string, unknown>, collectedAt = new Date().toISOString(), truncated = lookupSourceTruncated(rdap),
) {
  const { timeStatus, observedAt: fetchedAt } = registrationTime(rdap.fetchedAt, collectedAt);
  const status = truncated || rdap.complete === false || rdap.status === 'partial' || !fetchedAt
    ? 'partial' : rdap.upstreamStatus === 404 || rdap.status === 'not_found' ? 'not_found' : 'success';
  return { status, fetchedAt, timeStatus } as const;
}

function boundedTimingMs(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_LOOKUP_TIMING_MS, Math.max(0, Math.round(value)));
}

function createLookupTimingTracker(
  enabled: boolean,
  now: () => number,
) {
  const lookupStartedAt = now();
  const entries = new Map<LookupTimingSource, LookupTimingEntry>();

  function measure<T>(source: LookupTimingSource, operation: () => Promise<T> | T): Promise<T> {
    const sourceStartedAt = now();
    return Promise.resolve()
      .then(operation)
      .then(
        (value) => {
          const finishedAt = now();
          entries.set(source, {
            source,
            outcome: 'fulfilled',
            durationMs: boundedTimingMs(finishedAt - sourceStartedAt),
            completedAfterMs: boundedTimingMs(finishedAt - lookupStartedAt),
          });
          return value;
        },
        (error) => {
          const finishedAt = now();
          entries.set(source, {
            source,
            outcome: 'rejected',
            durationMs: boundedTimingMs(finishedAt - sourceStartedAt),
            completedAfterMs: boundedTimingMs(finishedAt - lookupStartedAt),
          });
          throw error;
        },
      );
  }

  return {
    measure<T>(source: LookupTimingSource, operation: () => Promise<T> | T): Promise<T> {
      return enabled ? measure(source, operation) : Promise.resolve().then(operation);
    },
    snapshot() {
      if (!enabled) return null;
      const totalMs = boundedTimingMs(now() - lookupStartedAt);
      return {
        version: LOOKUP_TIMING_VERSION,
        totalMs,
        sources: LOOKUP_TIMING_SOURCE_ORDER
          .map((source) => entries.get(source))
          .filter((entry): entry is LookupTimingEntry => Boolean(entry)),
      };
    },
  };
}

export {
  LOOKUP_DIAGNOSTICS_VERSION,
  LOOKUP_LEGACY_DIAGNOSTICS_VERSION,
  LOOKUP_SOURCE_STATES,
  LOOKUP_TIMING_VERSION,
  MAX_LOOKUP_TIMING_MS,
  LOOKUP_ERROR_CODES,
  boundedSourceDetail,
  createLookupTimingTracker,
  errorMessage,
  lookupDiagnosticStates,
  rdapCollectionDiagnostic,
};
export type { LookupSourceState, LookupTimingSource };
