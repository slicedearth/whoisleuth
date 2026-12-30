import type { CaseEvidencePin } from '../../../../packages/cases/case-response-records.mts';
import { casePinHasCompleteObservation } from '../../../../packages/cases/case-evidence-quality.mts';
import { MAX_RESPONSE_VALUE_LENGTH } from '../../../../packages/contracts/case-portability.mts';
import { addressValue } from '../../../../packages/contracts/ip-address.mts';
import { LOOKUP_EVIDENCE_SCHEMA, QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION,
  SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS } from '../../../../packages/contracts/lookup-evidence.mts';
import { DNS_QUERY_OUTCOMES } from '../../../../packages/evidence/dns-query-outcome.mts';
import { normalizeDomain } from '../../../../packages/evidence/domain-name.mts';
import { latestObservationCohort } from '../../../../packages/evidence/latest-observations.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { canonicalLeafCertificateSha256 } from '../../../../packages/evidence/tls-leaf-observation.mts';
import { dateCoverage, type CoverageRow } from './watchlist-registration-coverage.ts';

export const checkpointLabels = {
  dns: 'DNS · A and AAAA',
  certificate: 'Certificate · TLS leaf',
  mail: 'Mail · MX hosts',
  website: 'Website · page title',
} as const;
export type CheckpointFamily = keyof typeof checkpointLabels;
export const checkpointFamilies = Object.keys(checkpointLabels) as CheckpointFamily[];
export type PinnedCase = Readonly<{ id: string; evidencePins: readonly CaseEvidencePin[] }>;
export type CaseCoverageSource = Readonly<{
  load: () => Promise<void>; state: 'loading' | 'ready' | 'unavailable'; records: readonly PinnedCase[];
}>;
type Candidate = Readonly<{ caseId: string; pin: CaseEvidencePin }>;
type Coverage = Pick<CoverageRow, 'observedAt' | 'state'> & { reason?: string };

function familyFor(pin: CaseEvidencePin): CheckpointFamily | null {
  switch (pin.field) {
    case 'dns.a': case 'dns.aaaa': return 'dns';
    case 'tls.certificate_sha256': return 'certificate';
    case 'dns.mx': return 'mail';
    case 'page.title': return 'website';
    default: return null;
  }
}

function matchesField(pin: CaseEvidencePin): boolean {
  if (!pin.value.trim() || pin.value.length >= MAX_RESPONSE_VALUE_LENGTH) return false;
  const affirmative = pin.sourceState === 'success' || pin.sourceState === 'complete';
  if (pin.field === 'tls.certificate_sha256') {
    return affirmative && pin.category === 'tls' && pin.source === 'TLS' && canonicalLeafCertificateSha256(pin.value) !== null;
  }
  if (pin.field === 'page.title') {
    return affirmative && pin.category === 'page_identity' && ['static homepage observation', 'Page identity'].includes(pin.source);
  }
  if (pin.category !== 'dns' || pin.source !== 'DNS') return false;
  if (pin.field === 'dns.mx') return affirmative && pin.value.split(' · ').every(host => !!host && normalizeDomain(host) === host);
  if (pin.sourceState === 'not_found') {
    return Object.values(DNS_QUERY_OUTCOMES).some(outcome => outcome.status === 'not_found' && outcome.label === pin.value);
  }
  return affirmative && pin.value.split(' · ').every(value => addressValue(value)?.family === (pin.field === 'dns.a' ? 4 : 6));
}

function limitation(pin: CaseEvidencePin, observedAt: string): string | null {
  const schema = pin.sourceSchema;
  if (!pin.checkpointId || !schema || schema.collection !== 'lookup_result' || schema.schema !== LOOKUP_EVIDENCE_SCHEMA
    || schema.version < QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION || !SUPPORTED_LOOKUP_EVIDENCE_SCHEMA_VERSIONS.includes(schema.version)) {
    return 'No supported Lookup checkpoint with qualified source times.';
  }
  const created = normalizeExplicitIsoTimestamp(pin.createdAt);
  if (!created || observedAt > created) return 'The saved time does not confirm this source date.';
  if (pin.webObservationMode || pin.responseObject) return 'A selected URL or other specific object cannot cover the whole host.';
  if (pin.collectionDepth === 'fast') return 'Fast does not collect this evidence.';
  if (!casePinHasCompleteObservation(pin)) return 'The source was limited or the value was cut short.';
  return matchesField(pin) ? null : 'The saved source or value does not match the field.';
}

/** Keep the latest exact-host checkpoint, including its limitations. A and AAAA must come from the same check. */
function classify(family: CheckpointFamily, candidates: Candidate[], start: string, end: string): Coverage {
  const { latest, observedAt, undated } = latestObservationCohort(candidates, row => row.pin.observedAt);
  if (!observedAt || undated.length) return { state: 'undated', observedAt: null };
  if (observedAt > end) return { state: 'future', observedAt };
  const checkpoints = new Set(latest.map(({ caseId, pin }) => JSON.stringify([caseId, pin.checkpointId])));
  const fields = new Set(latest.map(({ pin }) => pin.field));
  if (checkpoints.size > 1 || fields.size !== latest.length) return { state: 'ambiguous', observedAt };
  if (family === 'dns' && fields.size !== 2) {
    return { state: 'incomplete', observedAt, reason: 'A and AAAA need to be saved together from the same check.' };
  }
  for (const { pin } of latest) {
    const reason = limitation(pin, observedAt);
    if (reason) return { state: 'incomplete', observedAt, reason };
  }
  return { state: dateCoverage(observedAt, start, end), observedAt };
}

/** Source times, never Case creation, list check or registration times. The projection exposes no pin values. */
export function checkpointCoverage(cases: readonly PinnedCase[], start: string, end: string) {
  const candidates = new Map<string, Partial<Record<CheckpointFamily, Candidate[]>>>();
  for (const record of cases) {
    for (const pin of record.evidencePins) {
      const family = familyFor(pin), host = pin.observationHostname;
      if (!host || !family) continue;
      let group = candidates.get(host);
      if (!group) { group = {}; candidates.set(host, group); }
      (group[family] ??= []).push({ caseId: record.id, pin });
    }
  }
  const index = new Map<string, Partial<Record<CheckpointFamily, Coverage>>>();
  for (const [host, group] of candidates) {
    const results: Partial<Record<CheckpointFamily, Coverage>> = {};
    for (const family of checkpointFamilies) {
      const pins = group[family];
      if (pins) results[family] = classify(family, pins, start, end);
    }
    index.set(host, results);
  }
  return (domain: string, family: CheckpointFamily): Coverage =>
    index.get(domain)?.[family] ?? { state: 'unrecorded', observedAt: null };
}
