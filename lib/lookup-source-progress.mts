// Minimal presentation-only source settlement summaries for incremental Deep
// Lookup. These deliberately exclude raw RDAP/WHOIS bodies, contacts, URLs,
// provider payloads, and request errors. The ordinary final Lookup response
// remains the only authoritative and persistable result.

import type { ClassifiedQuery } from './classify.mts';
import { whoisCollectionStatus } from './whois-authority.mts';
import { rdapCollectionDiagnostic } from './lookup-diagnostics.mts';
import {
  THREAT_INTELLIGENCE_CONTRACT_VERSION,
  THREAT_INTELLIGENCE_RESULT_STATES,
  THREAT_INTELLIGENCE_SCHEMA,
  type ThreatIntelligenceResultState,
} from '../packages/analysis/threat-intelligence-types.mts';
import type {
  LookupProgressSource,
  LookupProgressState,
} from './lookup-progress.mts';
import { domainEvidenceComplete, lookupSourceTruncated, plannedLookupSources } from './lookup-progress.mts';

type LookupSourceSettlement = Readonly<{
  source: LookupProgressSource;
  state: LookupProgressState;
  complete: boolean;
  truncated: boolean;
  fragment: Readonly<{
    status: LookupProgressState;
    resultState?: string;
    limitation?: string;
  }>;
}>;

type PlannedLookupProgressOptions = Readonly<{
  externalIntelligence?: boolean;
  malwareHostIntelligence?: boolean;
  malwareIocIntelligence?: boolean;
  securityTxt?: boolean;
}>;

type UnknownRecord = Record<string, unknown>;

const RESULT_STATES = new Set([
  'available',
  'expiring',
  'for_sale',
  'registered',
  'unknown',
]);
const DIRECT_STATES = new Set<LookupProgressState>([
  'success',
  'partial',
  'not_found',
  'skipped',
  'error',
  'unsupported',
  'unavailable',
  'rate_limited',
]);
const THREAT_INTELLIGENCE_SOURCES = new Set<LookupProgressSource>([
  'external_intelligence',
  'malware_host_intelligence',
  'malware_ioc_intelligence',
]);
const THREAT_INTELLIGENCE_STATES = new Set<ThreatIntelligenceResultState>(THREAT_INTELLIGENCE_RESULT_STATES);

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function plannedLookupProgressSources(
  classified: ClassifiedQuery,
  options: PlannedLookupProgressOptions = {},
): readonly LookupProgressSource[] {
  return plannedLookupSources(classified.type, 'deep', options);
}

function normalizedState(
  source: LookupProgressSource,
  outcome: 'fulfilled' | 'rejected',
  value: unknown,
  truncated: boolean,
  requestedDomain?: string,
  requested = true,
  collectedAt?: string,
): LookupProgressState {
  if (outcome === 'rejected') return 'error';
  if (value === null || value === undefined) return source === 'rdap' && requested ? 'unsupported' : 'skipped';

  if (source === 'rdap') {
    const rdap = record(value);
    if (rdap.upstreamStatus !== 404 && (rdap.upstreamStatus !== 200 || !Object.keys(record(rdap.parsed)).length)) return 'error';
    return rdapCollectionDiagnostic(rdap, collectedAt, truncated).status;
  }
  if (source === 'whois') {
    const status = whoisCollectionStatus(value, requestedDomain, collectedAt);
    return status === 'complete' ? 'success' : status;
  }
  if (source === 'domain_evidence') {
    return domainEvidenceComplete(record(value), truncated) ? 'success' : 'partial';
  }
  if (THREAT_INTELLIGENCE_SOURCES.has(source)) {
    const intelligence = record(value);
    return intelligence.schema === THREAT_INTELLIGENCE_SCHEMA
      && intelligence.version === THREAT_INTELLIGENCE_CONTRACT_VERSION
      && typeof intelligence.state === 'string'
      && THREAT_INTELLIGENCE_STATES.has(intelligence.state as ThreatIntelligenceResultState)
      ? intelligence.state as LookupProgressState
      : 'error';
  }

  const status = record(value).status;
  if (source === 'registrar_rdap' && (status === 'success' || status === 'not_found')) {
    return rdapCollectionDiagnostic(record(value), collectedAt, truncated).status;
  }
  if (typeof status === 'string' && DIRECT_STATES.has(status as LookupProgressState)) {
    if (status === 'success' && (truncated || record(value).complete === false)) return 'partial';
    return status as LookupProgressState;
  }
  if (status === 'not_applicable' || status === 'disabled') return 'skipped';
  return 'error';
}

function normalizeLookupSourceSettlement(
  source: LookupProgressSource,
  outcome: 'fulfilled' | 'rejected',
  value: unknown,
  requestedDomain?: string,
  requested = true,
  collectedAt?: string,
): LookupSourceSettlement {
  const sourceRecord = record(value);
  const threatObservation = THREAT_INTELLIGENCE_SOURCES.has(source)
    ? record(sourceRecord.observation)
    : null;
  const truncated = threatObservation ? threatObservation.truncated === true : lookupSourceTruncated(value, source === 'domain_evidence');
  const state = normalizedState(source, outcome, value, truncated, requestedDomain, requested, collectedAt);
  const resultState = source === 'domain_evidence'
    && typeof sourceRecord.state === 'string'
    && RESULT_STATES.has(sourceRecord.state)
    ? sourceRecord.state
    : null;
  const complete = threatObservation
    ? state !== 'error' && threatObservation.complete === true
    : ['success', 'not_found'].includes(state) && sourceRecord.complete !== false;
  const limitation = outcome === 'rejected'
    ? 'This source did not complete. No absence or safety conclusion was inferred.'
    : state === 'skipped'
      ? 'This source was not queried: it was not requested, did not apply to the target, or was excluded by an access policy.'
      : state === 'unsupported'
        ? source === 'rdap' || source === 'whois'
          ? 'No service is published through the applicable registry discovery source for this target; this is not a failed lookup or an absence finding.'
          : 'This source could not provide authoritative evidence for this target.'
        : state === 'partial'
          ? 'This source returned incomplete evidence; missing fields remain unknown.'
          : null;
  return Object.freeze({
    source,
    state,
    complete,
    truncated,
    fragment: Object.freeze({
      status: state,
      ...(resultState ? { resultState } : {}),
      ...(limitation ? { limitation } : {}),
    }),
  });
}

export {
  normalizeLookupSourceSettlement,
  plannedLookupProgressSources,
};
export type {
  LookupSourceSettlement,
  PlannedLookupProgressOptions,
};
