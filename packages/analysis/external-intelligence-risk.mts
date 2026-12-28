// Converts already-returned, separately attributed external observations into
// a conservative Risk contribution. Unknown providers and lone publisher
// families never contribute. Two adapters operated by the same publisher are
// deliberately one corroboration source, even when their datasets differ.

export const EXTERNAL_INTELLIGENCE_CALIBRATION_VERSION = 1;
export const EXTERNAL_INTELLIGENCE_RECENT_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = DAY_MS;
const MAX_PROVIDERS = 10;
const MAX_FINDINGS_PER_PROVIDER = 100;
const POSITIVE_STATES = new Set(['success', 'partial']);
const QUALIFYING_CATEGORIES = new Set(['phishing', 'malware']);

// Only built-in provider IDs can affect the built-in score. The two community
// malware datasets share one publisher family and therefore cannot corroborate
// one another by themselves.

import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { canonicalRegistrableDomain } from './registrable-domain.mts';
import {
  THREAT_INTELLIGENCE_CONTRACT_VERSION,
  THREAT_INTELLIGENCE_ENVELOPE_VERSION,
  THREAT_INTELLIGENCE_SCHEMA,
} from './threat-intelligence-types.mts';
const PUBLISHER_FAMILIES: Readonly<Record<string, string>> = Object.freeze({
  urlscan_search: 'archived-scan-publisher',
  urlhaus_host: 'community-malware-publisher',
  threatfox_domain_ioc: 'community-malware-publisher',
});

type UnknownRecord = Record<string, unknown>;
type ProviderRiskEvidence = {
  providerId: string;
  publisherFamily: string;
  qualifyingFindings: number;
  lastObservedAt: string | null;
  ageDays: number | null;
  recent: boolean;
};
type ExternalIntelligenceCalibration = {
  version: number;
  contribution: number;
  factor: { label: string; delta: number } | null;
  eligibleProviderCount: number;
  independentPublisherCount: number;
  recentPublisherCount: number;
  freshestAgeDays: number | null;
  unknownAgeProviderCount: number;
  sources: ProviderRiskEvidence[];
};

function record(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : null;
}

function timestamp(value: unknown): number | null {
  const normalized = normalizeExplicitIsoTimestamp(value);
  return normalized ? Date.parse(normalized) : null;
}

function providerEvidence(value: unknown, expectedDomain: string): ProviderRiskEvidence | null {
  const provider = record(value);
  const identity = record(provider?.provider);
  const observation = record(provider?.observation);
  const target = record(provider?.target);
  const providerId = typeof identity?.id === 'string' ? identity.id : '';
  const publisherFamily = Object.hasOwn(PUBLISHER_FAMILIES, providerId)
    ? PUBLISHER_FAMILIES[providerId]
    : null;
  if (provider?.schema !== THREAT_INTELLIGENCE_SCHEMA
    || provider.version !== THREAT_INTELLIGENCE_CONTRACT_VERSION
    || target?.type !== 'domain'
    || target.exposure !== 'registrable_domain'
    || target.value !== expectedDomain
    || !publisherFamily
    || typeof provider?.state !== 'string'
    || !POSITIVE_STATES.has(provider.state)
    || !Array.isArray(provider.findings)) return null;

  const observedAt = timestamp(observation?.observedAt);
  let latestFindingAt: number | null = null;
  let qualifyingFindings = 0;
  for (const item of provider.findings.slice(0, MAX_FINDINGS_PER_PROVIDER)) {
    const finding = record(item);
    if (!finding || typeof finding.category !== 'string' || !QUALIFYING_CATEGORIES.has(finding.category)) continue;
    const firstObservedAt = timestamp(finding.firstObservedAt);
    const lastObservedAt = timestamp(finding.lastObservedAt);
    if (firstObservedAt !== null && lastObservedAt !== null && firstObservedAt > lastObservedAt) continue;
    qualifyingFindings += 1;
    const candidate = lastObservedAt ?? firstObservedAt;
    if (candidate !== null && (latestFindingAt === null || candidate > latestFindingAt)) latestFindingAt = candidate;
  }
  if (!qualifyingFindings) return null;

  let ageDays: number | null = null;
  if (observedAt !== null && latestFindingAt !== null && latestFindingAt <= observedAt + MAX_CLOCK_SKEW_MS) {
    ageDays = Math.max(0, Math.floor((observedAt - latestFindingAt) / DAY_MS));
  }
  return {
    providerId,
    publisherFamily,
    qualifyingFindings,
    lastObservedAt: latestFindingAt === null ? null : new Date(latestFindingAt).toISOString(),
    ageDays,
    recent: ageDays !== null && ageDays <= EXTERNAL_INTELLIGENCE_RECENT_DAYS,
  };
}

export function calibrateExternalIntelligenceRisk(
  value: unknown,
  expectedDomainValue: unknown,
): ExternalIntelligenceCalibration {
  const envelope = record(value);
  const expectedDomain = canonicalRegistrableDomain(expectedDomainValue);
  const providers = expectedDomain
    && envelope?.version === THREAT_INTELLIGENCE_ENVELOPE_VERSION
    && Array.isArray(envelope.providers)
    ? envelope.providers.slice(0, MAX_PROVIDERS)
    : [];
  // A provider counts at most once. Conflicting copies do not supply a
  // positive observation, regardless of which copy arrived first.
  const byProvider = new Map<string, ProviderRiskEvidence | null>();
  for (const item of providers) {
    const providerId = record(record(item)?.provider)?.id;
    if (typeof providerId !== 'string' || !Object.hasOwn(PUBLISHER_FAMILIES, providerId)) continue;
    const evidence = providerEvidence(item, expectedDomain ?? '');
    const previous = byProvider.get(providerId);
    if (previous === undefined) byProvider.set(providerId, evidence);
    else if (previous && (!evidence || previous.lastObservedAt !== evidence.lastObservedAt
      || previous.ageDays !== evidence.ageDays || previous.qualifyingFindings !== evidence.qualifyingFindings)) {
      byProvider.set(providerId, null);
    }
  }

  const sources = [...byProvider.values()].filter(item => item !== null).sort((a, b) => a.providerId.localeCompare(b.providerId));
  const publisherFamilies = new Set(sources.map((source) => source.publisherFamily));
  const recentPublisherFamilies = new Set(sources.filter((source) => source.recent).map((source) => source.publisherFamily));
  const knownAges = sources.map((source) => source.ageDays).filter((age): age is number => age !== null);
  const independentPublisherCount = publisherFamilies.size;
  const recentPublisherCount = recentPublisherFamilies.size;

  let contribution = 0;
  let factor: { label: string; delta: number } | null = null;
  if (independentPublisherCount >= 2) {
    contribution = recentPublisherCount >= 2 ? 18 : 10;
    factor = {
      label: recentPublisherCount >= 2
        ? 'Corroborated recent external phishing/malware records'
        : 'Corroborated external phishing/malware records',
      delta: contribution,
    };
  }

  return {
    version: EXTERNAL_INTELLIGENCE_CALIBRATION_VERSION,
    contribution,
    factor,
    eligibleProviderCount: sources.length,
    independentPublisherCount,
    recentPublisherCount,
    freshestAgeDays: knownAges.length ? Math.min(...knownAges) : null,
    unknownAgeProviderCount: sources.filter((source) => source.ageDays === null).length,
    sources,
  };
}

export type { ExternalIntelligenceCalibration };
