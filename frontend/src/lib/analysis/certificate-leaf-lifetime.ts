// One retained leaf's lifetime and recheck time, shared by the certificate review inbox and the Case calendar so both
// schedule the same certificate on the same date. A validity start counts only when it was saved with that leaf's
// expiry and SHA-256 from the same complete checkpoint observation of the same host; nothing else stands in for it.

import type { AnalystReviewCompleteness } from './analyst-review-state.ts';
import type { CaseRecord } from './case-model.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION, LOOKUP_EVIDENCE_SCHEMA } from '../../../../packages/contracts/lookup-evidence.mts';
import {
  canonicalLeafCertificateSha256,
  certificateRecheckBasis,
  type CertificateRecheckBasis,
} from '../../../../packages/evidence/tls-leaf-observation.mts';

/** The expiry review window used only when no validity start was retained with the expiry. */
export const CERTIFICATE_EXPIRY_FALLBACK_DAYS = 30;

export const CERTIFICATE_RECHECK_RULE_TEXT = Object.freeze({
  third_remaining: 'with a third of its lifetime left',
  half_lifetime: 'halfway through a validity under ten days',
} as const);

const INCOMPLETE_SOURCE_STATES = new Set([
  'blocked', 'conflict', 'conflicting', 'error', 'failed', 'inconclusive', 'partial', 'rate_limited', 'skipped', 'stale',
  'timeout', 'truncated', 'unavailable', 'unsupported',
]);

type Pin = CaseRecord['evidencePins'][number];

/** The completeness of one retained pin, from its own flags and source state. */
export function retainedPinCompleteness(pin: Pick<Pin, 'truncated' | 'completeness' | 'sourceState'>): AnalystReviewCompleteness {
  const sourceState = pin.sourceState?.toLowerCase().replace(/[\s-]+/gu, '_') ?? '';
  return pin.truncated === true || pin.completeness === 'partial' || sourceState === 'partial'
    ? 'partial'
    : pin.completeness === 'complete' && !INCOMPLETE_SOURCE_STATES.has(sourceState) ? 'complete' : 'inconclusive';
}

export type LeafLifetimeFact = Readonly<{
  caseId: string;
  checkpointId: string | null;
  field: string;
  /** The recorded collection hostname; a fact without one never binds a lifetime. */
  hostname: string | null;
  value: string;
  observedAt: string | null;
  completeness: AnalystReviewCompleteness;
  /** The producer contract and category recorded with the pin; display strings never stand in for it. */
  provenance: Readonly<{ collection: string; schema: string; version: number; category: string | null }> | null;
}>;

export type BoundLeafLifetime = Readonly<{ basis: CertificateRecheckBasis; digest: string }>;

export type LeafLifetimeBinding =
  | Readonly<{ state: 'bound'; lifetime: BoundLeafLifetime }>
  /** No validity start was retained for this expiry's observation: the labelled fixed window applies. */
  | Readonly<{ state: 'no_start' }>
  /** A validity start exists but cannot be bound to this expiry as one Lookup TLS observation: the fixed window applies. */
  | Readonly<{ state: 'ineligible'; reason: string }>;

/** Only a hostname-scoped Lookup evidence checkpoint records one collected TLS observation for all three facts. */
function lookupTlsProvenance(fact: LeafLifetimeFact): number | null {
  const provenance = fact.provenance;
  return provenance && provenance.collection === 'lookup_result' && provenance.schema === LOOKUP_EVIDENCE_SCHEMA
    && Number.isSafeInteger(provenance.version) && provenance.version >= HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION
    && provenance.category === 'tls' ? provenance.version : null;
}

/**
 * How one retained expiry binds to a lifetime: exactly one complete validity start and one complete canonical leaf
 * SHA-256 from the same Case, checkpoint, host and observation time, all three recorded by the same Lookup evidence
 * producer as TLS facts. Anything less is ineligible and keeps the fixed window; it is never treated as one leaf.
 */
export function leafLifetimeBinding(expiry: LeafLifetimeFact, candidates: readonly LeafLifetimeFact[]): LeafLifetimeBinding {
  const sameObservation = (candidate: LeafLifetimeFact) => candidate.caseId === expiry.caseId
    && candidate.checkpointId === expiry.checkpointId && candidate.hostname === expiry.hostname
    && normalizeExplicitIsoTimestamp(candidate.observedAt) === normalizeExplicitIsoTimestamp(expiry.observedAt);
  const starts = candidates.filter((candidate) => candidate.field === 'tls.valid_from' && sameObservation(candidate));
  if (!starts.length) return { state: 'no_start' };
  const ineligible = (reason: string) => ({ state: 'ineligible' as const, reason });
  const observedAt = normalizeExplicitIsoTimestamp(expiry.observedAt);
  if (!expiry.hostname || !expiry.checkpointId || !observedAt) return ineligible('The expiry has no recorded host, checkpoint or observation time.');
  const leaves = candidates.filter((candidate) => candidate.field === 'tls.certificate_sha256' && sameObservation(candidate));
  if (starts.length !== 1 || leaves.length !== 1) return ineligible('The observation does not hold exactly one validity start and one leaf SHA-256.');
  const tuple = [expiry, starts[0]!, leaves[0]!];
  if (tuple.some((fact) => fact.completeness !== 'complete')) return ineligible('A fact in the observation is partial or inconclusive.');
  const versions = tuple.map(lookupTlsProvenance);
  if (versions.some((version) => version === null) || new Set(versions).size !== 1) {
    return ineligible('The facts were not all recorded by the same Lookup TLS evidence checkpoint.');
  }
  const digest = canonicalLeafCertificateSha256(leaves[0]!.value);
  const basis = certificateRecheckBasis(starts[0]!.value, expiry.value);
  if (!digest || !basis) return ineligible('The leaf SHA-256 or the validity dates are not usable.');
  return { state: 'bound', lifetime: Object.freeze({ basis, digest }) };
}

/** The bound lifetime, or null when the fixed window applies. */
export function bindLeafLifetime(expiry: LeafLifetimeFact, candidates: readonly LeafLifetimeFact[]): BoundLeafLifetime | null {
  const binding = leafLifetimeBinding(expiry, candidates);
  return binding.state === 'bound' ? binding.lifetime : null;
}

/** A Case pin in the shared fact shape; only a recorded collection hostname scopes it. */
export function pinLeafLifetimeFact(caseId: string, pin: Pin): LeafLifetimeFact {
  return {
    caseId, checkpointId: pin.checkpointId, field: (pin.field ?? '').toLowerCase(), hostname: pin.observationHostname ?? null,
    value: pin.value, observedAt: pin.observedAt, completeness: retainedPinCompleteness(pin),
    provenance: pin.sourceSchema ? { ...pin.sourceSchema, category: pin.category ?? null } : null,
  };
}
