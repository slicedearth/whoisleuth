import { buildBrandCertificateEventReplay, prepareCertificateEventPins } from './brand-certificate-event-replay.ts';
import type { BrandProfile, DesiredPostureBaseline } from './brand-profile-model.ts';
import type { CaseRecord } from './case-model.ts';
import { certificateSanPatternMatches } from './certificate-policy-review.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { latestObservationCohort } from '../../../../packages/evidence/latest-observations.mts';
import { canonicalPostureRecords } from '../../../../packages/evidence/domain-control-runtime.mts';
import { HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION, LOOKUP_EVIDENCE_SCHEMA } from '../../../../packages/contracts/lookup-evidence.mts';
import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import type { CertificateRecheckBasis } from '../../../../packages/evidence/tls-leaf-observation.mts';
import { CERTIFICATE_RECHECK_RULE_TEXT, leafLifetimeBinding, retainedPinCompleteness, type LeafLifetimeFact } from './certificate-leaf-lifetime.ts';
import {
  MAX_ANALYST_REVIEW_ITEMS,
  analystReviewLifecycle,
  prepareAnalystReviewLifecycle,
  analystReviewMaterialFingerprint,
  analystReviewSubjectKey,
  analystReviewAgeAt,
  type AnalystReviewCompleteness,
  type AnalystReviewEvidenceFamily,
  type AnalystReviewItem,
  type AnalystReviewLifecycle,
  type AnalystReviewStateStore,
} from './analyst-review-state.ts';
import {
  retainTopAnalystReviewItems,
  type AnalystReviewProjectionAdmission,
} from './analyst-review-inbox.ts';
import { analystReviewNeedsAttention } from './analyst-review-attention.ts';

// Version 2: a certificate publication never becomes a renewal reminder, and its expiry never hides an issuer,
// name or wildcard difference.
export const CERTIFICATE_REVIEW_INBOX_VERSION = 2;
export const MAX_CERTIFICATE_REVIEW_FINDINGS = MAX_ANALYST_REVIEW_ITEMS;
export const CERTIFICATE_EXPIRY_REVIEW_DAYS = 30;

export type CertificateEvidenceClass = 'certificate_transparency' | 'live_tls' | 'caa' | 'certificate_digest' | 'spki';
export type CertificateReviewFindingKind =
  | 'expected_observation'
  | 'expected_renewal'
  | 'ambiguous_observation'
  | 'incomplete_observation'
  | 'renewal'
  | 'retained_certificate_digest'
  | 'unexpected_issuer'
  | 'unexpected_key'
  | 'unexpected_san'
  | 'unexpected_wildcard'
  | 'unexpected_caa'
  | 'expiry'
  | 'expired_acknowledgement'
  | 'live_unavailable'
  | 'historical_ct_no_deployment';
export type CertificateReviewFindingState = 'expected' | 'review' | 'partial' | 'unavailable' | 'expired';

/**
 * Where a retained live TLS or exact-owner CAA fact applies. A recorded hostname is the host the evidence was
 * collected for. A Lookup fact from before hostname-scoped evidence was collected at its registrable domain. Any
 * other fact without a recorded hostname has no established scope and is never compared.
 */
export type CertificateRetainedFactScope = 'recorded_hostname' | 'historical_registrable_domain';

/** The one retained fact a finding compared, for display only; it is not part of the Review Item's material. */
export type CertificateRetainedFactContext = Readonly<{
  pinId: string;
  field: string;
  hostname: string;
  scope: CertificateRetainedFactScope;
  source: string;
  observedAt: string;
  completeness: AnalystReviewCompleteness;
  caseId: string;
  observed: readonly string[];
  configured: readonly string[];
  basis: 'configured' | 'review_clock' | 'not_compared';
  /** For an expiry reminder: the bound leaf's own validity window and recheck point, or null for the fixed window. */
  lifetime?: CertificateRecheckBasis | null;
}>;

export type CertificateReviewFinding = Readonly<{
  id: string;
  profileId: string;
  profileName: string;
  domain: string;
  kind: CertificateReviewFindingKind;
  state: CertificateReviewFindingState;
  evidenceClass: CertificateEvidenceClass;
  label: string;
  detail: string;
  observedAt: string;
  notAfter: string | null;
  certificateSha256: string | null;
  spkiSha256: string | null;
  sources: readonly string[];
  limitations: readonly string[];
  retainedFact: CertificateRetainedFactContext | null;
  item: AnalystReviewItem;
}>;

export type CertificateReviewInbox = Readonly<{
  version: typeof CERTIFICATE_REVIEW_INBOX_VERSION;
  findings: readonly CertificateReviewFinding[];
  /** Subjects whose earlier expiry reminder retired without reopening, counted for disclosure only. */
  retiredExpirySubjects: number;
  reviewItems: readonly AnalystReviewItem[];
  reviewAdmission: AnalystReviewProjectionAdmission;
  profileCount: number;
  domainCount: number;
  truncated: boolean;
  limitations: readonly string[];
}>;

type RetainedFact = Readonly<{
  pinId: string;
  checkpointId: string | null;
  field: string;
  hostname: string;
  scope: CertificateRetainedFactScope;
  value: string;
  observedAt: string | null;
  source: string;
  completeness: AnalystReviewCompleteness;
  caseId: string;
  limitations: readonly string[];
  provenance: LeafLifetimeFact['provenance'];
}>;
type RetainedFactIndex = Readonly<{
  scoped: ReadonlyMap<string, readonly RetainedFact[]>;
  // Facts whose collection host cannot be established, counted by Case domain and field for disclosure only.
  unscoped: ReadonlyMap<string, number>;
}>;

const SHA256_RE = /^[a-f0-9]{64}$/iu;
function baseline(profile: BrandProfile, domain: string): DesiredPostureBaseline | null {
  return profile.desiredPostureBaselines.find((candidate) => candidate.domain === domain) ?? null;
}

function retainedFactKey(domain: string, field: string): string {
  return `${domain}\u0000${field.toLowerCase()}`;
}

function fieldValueIsUsable(field: string, value: string): boolean {
  if (['tls.certificate_sha256', 'tls.spki_sha256', 'tls.spkisha256', 'tls.public_key_sha256'].includes(field)) {
    return SHA256_RE.test(value);
  }
  if (field === 'tls.valid_to') return normalizeExplicitIsoTimestamp(value) !== null;
  if (field === 'dns.caa') return canonicalPostureRecords('caa', value.split(' · ')) !== null;
  return value.trim().length > 0;
}

/**
 * The first Lookup evidence version each pre-hostname checkpoint producer stamped on a certificate fact. From the
 * repository history before hostname-scoped evidence (schema 29): the live checkpoint emitted the TLS issuer and
 * certificate digest from v21, the not-after time from v23, and CAA, certificate names and SPKI from v27; the replay
 * checkpoint added only the certificate digest, for replayed v26 to v28 exports. No other field or version came from
 * those producers.
 */
const PRE_HOSTNAME_CHECKPOINT_FIRST_VERSION: ReadonlyMap<string, number> = new Map([
  ['tls.issuer', 21], ['tls.certificate_sha256', 21], ['tls.valid_to', 23],
  ['dns.caa', 27], ['tls.san_dns_names', 27], ['tls.spki_sha256', 27],
]);

/**
 * Those producers collected Deep DNS and TLS at the registrable domain and recorded no hostname (see
 * lookupObservationHostname). Only their exact field and version provenance, on a Case whose domain is itself
 * registrable, establishes the scope of a fact without a recorded hostname. The provenance is self-declared.
 */
function historicalRegistrableDomain(pin: CaseRecord['evidencePins'][number], field: string, record: CaseRecord): string | null {
  const schema = pin.sourceSchema;
  const first = PRE_HOSTNAME_CHECKPOINT_FIRST_VERSION.get(field);
  if (!schema || first === undefined || schema.collection !== 'lookup_result' || schema.schema !== LOOKUP_EVIDENCE_SCHEMA
    || schema.version < first || schema.version >= HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION) return null;
  return canonicalRegistrableDomain(record.domain) === record.domain ? record.domain : null;
}

function buildRetainedFactIndex(records: readonly CaseRecord[]): RetainedFactIndex {
  const fields = new Set([
    'dns.caa',
    'tls.certificate_sha256',
    'tls.issuer',
    'tls.public_key_sha256',
    'tls.san_dns_names',
    'tls.spki_sha256',
    'tls.spkisha256',
    'tls.valid_to',
    'tls.valid_from',
  ]);
  const output = new Map<string, RetainedFact[]>();
  const unscoped = new Map<string, number>();
  for (const record of records) {
    for (const pin of record.evidencePins) {
      const field = pin.field?.toLowerCase() ?? '';
      if (!fields.has(field)) continue;
      const completeness = retainedPinCompleteness(pin);
      // Scope comes only from the recorded collection hostname or the historical producer contract, before any
      // recency choice. A query, SAN, wildcard, source label or parent registration never supplies it.
      const hostname = pin.observationHostname ?? historicalRegistrableDomain(pin, field, record);
      if (!hostname) {
        const key = retainedFactKey(record.domain, field);
        unscoped.set(key, (unscoped.get(key) ?? 0) + 1);
        continue;
      }
      const candidate: RetainedFact = {
        pinId: pin.id,
        checkpointId: pin.checkpointId,
        field,
        hostname,
        scope: pin.observationHostname ? 'recorded_hostname' : 'historical_registrable_domain',
        value: pin.value,
        observedAt: pin.observedAt,
        source: pin.source,
        completeness,
        caseId: record.id,
        limitations: pin.limitations,
        provenance: pin.sourceSchema ? { ...pin.sourceSchema, category: pin.category ?? null } : null,
      };
      const key = retainedFactKey(hostname, field);
      const existing = output.get(key) ?? [];
      existing.push(candidate);
      output.set(key, existing);
    }
  }
  return { scoped: output, unscoped };
}

function currentRetainedFact(
  index: RetainedFactIndex,
  domain: string,
  fields: readonly string[],
  now: string,
) {
  const cohort = latestObservationCohort(fields.flatMap((field) => index.scoped.get(retainedFactKey(domain, field)) ?? []), (candidate) => candidate.observedAt);
  const unscoped = fields.reduce((total, field) => total + (index.unscoped.get(retainedFactKey(domain, field)) ?? 0), 0);
  const candidates = [...cohort.latest, ...cohort.undated];
  const sameExpiry = fields.length === 1 && fields[0] === 'tls.valid_to' && cohort.observedAt && cohort.latest.length > 1
    ? repeatedBoundExpiry(index, cohort.latest, cohort.observedAt) : null;
  const fact = cohort.undated.length === 0 ? (cohort.latest.length === 1 ? cohort.latest[0]! : sameExpiry) : null;
  const limitation = cohort.undated.length
    ? 'Retained facts include an unknown observation time. No single latest fact is selected.'
    : cohort.latest.length > 1 && !sameExpiry
      ? 'Distinct retained facts share the latest observation time. No single latest fact is selected.'
      : fact && !fieldValueIsUsable(fact.field, fact.value)
        ? 'The latest retained fact has an unusable value. An older observation is not substituted.'
        : fact && analystReviewAgeAt(fact.observedAt, now) === 'unknown'
          ? 'The source observation is later than the review clock, or that clock is unavailable. No current comparison is made.'
        : null;
  return {
    fact: !limitation && fact && cohort.observedAt ? { ...fact, observedAt: cohort.observedAt } : null,
    candidates,
    observedAt: cohort.undated.length ? '' : cohort.observedAt ?? '',
    limitation,
    unscopedLimitations: unscoped
      ? [`${unscoped} retained fact${unscoped === 1 ? '' : 's'} of this kind in Cases for this domain do${unscoped === 1 ? 'es' : ''} not record where ${unscoped === 1 ? 'it was' : 'they were'} observed, so ${unscoped === 1 ? 'it is' : 'they are'} not compared.`]
      : [],
  };
}

function retainedValues(value: string): string[] {
  return [...new Set(value
    .split(' · ')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean))]
    .sort();
}

const HISTORICAL_SCOPE_LIMITATION = 'This retained Lookup fact predates recorded hostnames. Lookups of that version collected DNS and TLS at the registrable domain, so it is compared for that domain.';

function factContext(
  fact: RetainedFact & Readonly<{ observedAt: string }>,
  observed: readonly string[],
  configured: readonly string[] | null,
  clock = false,
): CertificateRetainedFactContext {
  return {
    pinId: fact.pinId,
    field: fact.field,
    hostname: fact.hostname,
    scope: fact.scope,
    source: fact.source,
    observedAt: fact.observedAt,
    completeness: fact.completeness,
    caseId: fact.caseId,
    observed,
    configured: configured ?? [],
    basis: fact.completeness !== 'complete' ? 'not_compared' : clock ? 'review_clock' : configured ? 'configured' : 'not_compared',
  };
}

/**
 * One leaf's lifetime from facts saved together: the selected expiry with exactly one validity start and one leaf
 * SHA-256 from the same Case checkpoint, recorded host and source time, all complete. Nothing is joined across
 * checkpoints, hosts, times or Cases, and no SPKI, SAN, issuer or other date stands in for a missing part.
 */
function leafCandidates(index: RetainedFactIndex, hostname: string): RetainedFact[] {
  return ['tls.valid_from', 'tls.certificate_sha256'].flatMap(field => index.scoped.get(retainedFactKey(hostname, field)) ?? []);
}

function boundLeafLifetime(index: RetainedFactIndex, expiry: RetainedFact & Readonly<{ observedAt: string }>) {
  if (expiry.scope !== 'recorded_hostname') return { state: 'no_start' as const };
  return leafLifetimeBinding(expiry, leafCandidates(index, expiry.hostname));
}

/** Repeated saves of exactly the same bound leaf and source time are one observation, not a contradictory cohort. */
function repeatedBoundExpiry(index: RetainedFactIndex, cohort: readonly RetainedFact[], observedAt: string): RetainedFact | null {
  const hostname = cohort[0]?.hostname;
  if (!hostname) return null;
  const checkpointKey = (fact: RetainedFact) => JSON.stringify([fact.caseId, fact.checkpointId]);
  const checkpoints = new Map<string, RetainedFact[]>();
  for (const fact of leafCandidates(index, hostname)) {
    if (fact.observedAt !== observedAt) continue;
    const key = checkpointKey(fact);
    const group = checkpoints.get(key);
    if (group) group.push(fact); else checkpoints.set(key, [fact]);
  }
  let signature: string | null = null;
  let selected: RetainedFact | null = null;
  for (const expiry of cohort) {
    if (expiry.scope !== 'recorded_hostname') return null;
    const binding = leafLifetimeBinding(expiry, checkpoints.get(checkpointKey(expiry)) ?? []);
    if (binding.state !== 'bound') return null;
    const candidate = JSON.stringify([expiry.hostname, expiry.source, binding.lifetime]);
    if (signature !== null && candidate !== signature) return null;
    signature = candidate;
    if (!selected || expiry.caseId < selected.caseId || (expiry.caseId === selected.caseId && expiry.pinId < selected.pinId)) selected = expiry;
  }
  return selected;
}

const RECHECK_RULE_TEXT = CERTIFICATE_RECHECK_RULE_TEXT;

function scopeLimitations(fact: RetainedFact | null): string[] {
  return fact?.scope === 'historical_registrable_domain' ? [HISTORICAL_SCOPE_LIMITATION] : [];
}

/** The ambiguity material uses the evidence projection retained before scope was displayed, so unchanged ties keep their decisions. */
function ambiguityMaterial(candidate: RetainedFact): string {
  const { pinId, field, value, observedAt, source, completeness, caseId, limitations } = candidate;
  return analystReviewMaterialFingerprint([{ pinId, field, value, observedAt, source, completeness, caseId, limitations }]);
}

function changeWindowAt(desired: DesiredPostureBaseline, observedAt: string | null) {
  const observed = Date.parse(normalizeExplicitIsoTimestamp(observedAt) ?? '');
  if (!Number.isFinite(observed)) return null;
  return desired.approvedChangeWindows.find((window) => (
    Date.parse(normalizeExplicitIsoTimestamp(window.startsAt) ?? '') <= observed
      && observed <= Date.parse(normalizeExplicitIsoTimestamp(window.endsAt) ?? '')
  )) ?? null;
}

function finding(
  input: Omit<CertificateReviewFinding, 'id' | 'item' | 'retainedFact'> & Readonly<{
    retainedFact?: CertificateRetainedFactContext | null;
    stableIdentity: readonly unknown[];
    materialIdentity: readonly unknown[];
    completeness: AnalystReviewCompleteness;
    caseId?: string | null | undefined;
    now: string;
  }>,
): CertificateReviewFinding {
  const evidenceFamily = input.evidenceClass === 'spki' || input.evidenceClass === 'certificate_digest'
    ? 'certificate_identity' as const
    : input.evidenceClass;
  const subjectKey = analystReviewSubjectKey(evidenceFamily, input.stableIdentity);
  const materialFingerprint = analystReviewMaterialFingerprint(input.materialIdentity);
  const id = `certificate:${subjectKey.slice(-64)}`;
  const priority = input.state === 'expired' || input.state === 'review'
    ? 'high' as const
    : input.state === 'partial' || input.state === 'unavailable' ? 'normal' as const : 'normal' as const;
  const item: AnalystReviewItem = {
    id,
    kind: 'certificate',
    evidenceFamily,
    subjectKey,
    materialFingerprint,
    requiresExpiry: true,
    priority,
    title: input.label,
    detail: input.detail,
    source: input.sources.join(', ') || 'Retained certificate context',
    sourceIds: [input.evidenceClass],
    caseDomain: input.domain,
    observedAt: input.observedAt,
    dueAt: input.kind === 'expiry' || input.kind === 'expired_acknowledgement' ? input.notAfter : null,
    age: analystReviewAgeAt(input.observedAt, input.now),
    completeness: input.completeness,
    nextAction: input.state === 'unavailable' || input.state === 'partial' ? 'refresh' : 'review',
    rankingReason: input.kind === 'retained_certificate_digest'
      ? 'A separately retained live certificate identity is available for explicit analyst review.'
      : input.state === 'expired'
      ? 'An explicitly retained expiry time has passed.'
      : input.state === 'review'
        ? 'Retained evidence differs from the reviewed desired posture.'
        : 'Retained certificate context is ordered by observation time and stable identity.',
    href: `/monitor?view=certificates&profile=${encodeURIComponent(input.profileId)}&certificate=${encodeURIComponent(id)}`,
    retryHref: input.state === 'unavailable' || input.state === 'partial'
      ? `/lookup?q=${encodeURIComponent(input.domain)}&depth=deep`
      : null,
    caseId: input.caseId ?? null,
    campaignIds: [],
    dismissalTarget: null,
  };
  return { ...input, retainedFact: input.retainedFact ?? null, id, item };
}

type PriorDecision = (subjectKey: string) => string | null;

function availabilityFinding(
  profile: BrandProfile,
  domain: string,
  desired: DesiredPostureBaseline,
  retainedFacts: RetainedFactIndex,
  now: string,
  priorDecision: PriorDecision = () => null,
): CertificateReviewFinding[] {
  const output: CertificateReviewFinding[] = [];
  function select(fields: readonly string[], label: string, evidenceClass: CertificateEvidenceClass, identity: string) {
    const selected = currentRetainedFact(retainedFacts, domain, fields, now);
    if (selected.limitation) {
      // Each Case contributes one digest, keeping the identity input bounded by
      // the admitted Case count without omitting any retained field candidate.
      const byCase = new Map<string, string[]>();
      for (const candidate of selected.candidates) {
        const values = byCase.get(candidate.caseId) ?? [];
        values.push(ambiguityMaterial(candidate));
        byCase.set(candidate.caseId, values);
      }
      const material = [...byCase].map(([id, values]) => analystReviewMaterialFingerprint([id, values.sort()])).sort();
      output.push(finding({
        profileId: profile.id, profileName: profile.name, domain,
        kind: 'ambiguous_observation', state: 'partial', evidenceClass,
        label: `Review retained ${label} context for ${domain}`,
        detail: `${selected.limitation} ${selected.candidates.length} retained fact${selected.candidates.length === 1 ? '' : 's'} in ${byCase.size} Case${byCase.size === 1 ? '' : 's'} require source review.`,
        observedAt: selected.observedAt, notAfter: null, certificateSha256: null, spkiSha256: null,
        sources: ['Retained Case evidence'], limitations: [selected.limitation, ...selected.unscopedLimitations],
        stableIdentity: [profile.id, domain, identity], materialIdentity: [fields, material],
        completeness: 'inconclusive', caseId: byCase.size === 1 ? [...byCase.keys()][0]! : null, now,
      }));
    }
    return selected;
  }
  const issuerSelection = select(['tls.issuer'], 'TLS issuer', 'live_tls', 'live-tls-issuer');
  const liveIssuer = issuerSelection.fact;
  if (desired.tlsIssuer && !issuerSelection.limitation) {
    const matches = liveIssuer?.value.toLowerCase() === desired.tlsIssuer.toLowerCase();
    output.push(finding({
      profileId: profile.id,
      profileName: profile.name,
      domain,
      kind: !liveIssuer ? 'live_unavailable' : liveIssuer.completeness !== 'complete' ? 'incomplete_observation' : matches ? 'expected_observation' : 'unexpected_issuer',
      state: !liveIssuer ? 'unavailable' : liveIssuer.completeness !== 'complete' ? 'partial' : matches ? 'expected' : 'review',
      evidenceClass: 'live_tls',
      label: !liveIssuer ? `Live TLS issuer unavailable for ${domain}` : liveIssuer.completeness !== 'complete' ? `Review incomplete live TLS issuer for ${domain}` : matches ? `Expected live TLS issuer retained for ${domain}` : `Unexpected live TLS issuer retained for ${domain}`,
      detail: !liveIssuer
        ? 'An issuer expectation is configured, but no separately typed retained live TLS issuer fact is available.'
        : liveIssuer.completeness !== 'complete'
          ? 'The retained live TLS issuer fact is partial, truncated, or source-inconclusive, so it cannot support a complete expectation comparison.'
          : matches
            ? 'The retained live TLS issuer at its observation time matches the reviewed baseline.'
            : 'The retained live TLS issuer at its observation time differs from the reviewed baseline. This is a review lead, not proof of unauthorised use.',
      observedAt: liveIssuer?.observedAt ?? '',
      notAfter: null,
      certificateSha256: null,
      spkiSha256: null,
      sources: liveIssuer ? [liveIssuer.source] : ['Brand Profile baseline'],
      limitations: [
        ...(liveIssuer?.limitations ?? []),
        ...scopeLimitations(liveIssuer),
        ...issuerSelection.unscopedLimitations,
        'A retained live TLS observation describes what was served at its observation time; it does not establish current deployment, ownership, control, legitimacy, or safety.',
      ],
      retainedFact: liveIssuer ? factContext(liveIssuer, [liveIssuer.value], [desired.tlsIssuer]) : null,
      stableIdentity: [profile.id, domain, 'live-tls-issuer'],
      materialIdentity: [desired.tlsIssuer, liveIssuer?.value, liveIssuer?.observedAt, liveIssuer?.completeness, liveIssuer?.source, liveIssuer?.limitations],
      completeness: liveIssuer?.completeness ?? 'inconclusive',
      caseId: liveIssuer?.caseId,
      now,
    }));
  }

  const namesSelection = select(['tls.san_dns_names'], 'TLS certificate names', 'live_tls', 'live-tls-san');
  const liveNames = namesSelection.fact;
  if (desired.tlsSanPatterns.length && !namesSelection.limitation) {
    const observedNames = liveNames ? retainedValues(liveNames.value) : [];
    const matches = desired.tlsSanPatterns.every((pattern) => (
      observedNames.some((name) => certificateSanPatternMatches(pattern, name))
    )) && observedNames.every((name) => (
      desired.tlsSanPatterns.some((pattern) => certificateSanPatternMatches(pattern, name))
    ));
    const wildcard = observedNames.some((name) => name.startsWith('*.'));
    output.push(finding({
      profileId: profile.id,
      profileName: profile.name,
      domain,
      kind: !liveNames ? 'live_unavailable' : liveNames.completeness !== 'complete' ? 'incomplete_observation' : matches ? 'expected_observation' : wildcard ? 'unexpected_wildcard' : 'unexpected_san',
      state: !liveNames ? 'unavailable' : liveNames.completeness !== 'complete' ? 'partial' : matches ? 'expected' : 'review',
      evidenceClass: 'live_tls',
      label: !liveNames ? `Live TLS certificate names unavailable for ${domain}` : liveNames.completeness !== 'complete' ? `Review incomplete live TLS certificate names for ${domain}` : matches ? `Expected live TLS certificate names retained for ${domain}` : `Unexpected live TLS certificate names retained for ${domain}`,
      detail: !liveNames
        ? 'Certificate-name expectations are configured, but no separately typed retained live TLS SAN fact is available.'
        : liveNames.completeness !== 'complete'
          ? 'The retained live TLS certificate names are partial, truncated, or source-inconclusive, so missing or wildcard coverage remains indeterminate.'
          : matches
            ? 'The complete retained live TLS certificate names at their observation time cover the reviewed SAN patterns.'
            : 'The complete retained live TLS certificate names at their observation time do not cover every reviewed SAN pattern. This needs analyst review.',
      observedAt: liveNames?.observedAt ?? '',
      notAfter: null,
      certificateSha256: null,
      spkiSha256: null,
      sources: liveNames ? [liveNames.source] : ['Brand Profile baseline'],
      limitations: [
        ...(liveNames?.limitations ?? []),
        ...scopeLimitations(liveNames),
        ...namesSelection.unscopedLimitations,
        'Certificate names are compared only when the retained source is complete and untruncated; matching names do not establish ownership, control, legitimacy, or safety.',
      ],
      retainedFact: liveNames ? factContext(liveNames, observedNames, desired.tlsSanPatterns) : null,
      stableIdentity: [profile.id, domain, 'live-tls-san'],
      materialIdentity: [desired.tlsSanPatterns, observedNames, liveNames?.observedAt, liveNames?.completeness, liveNames?.source, liveNames?.limitations],
      completeness: liveNames?.completeness ?? 'inconclusive',
      caseId: liveNames?.caseId,
      now,
    }));
  }

  const digestSelection = select(['tls.certificate_sha256'], 'certificate digest', 'certificate_digest', 'live-certificate-digest');
  const liveDigest = digestSelection.fact;
  if (liveDigest) {
    output.push(finding({
      profileId: profile.id,
      profileName: profile.name,
      domain,
      kind: 'retained_certificate_digest',
      state: liveDigest.completeness === 'complete' ? 'review' : 'partial',
      evidenceClass: 'certificate_digest',
      label: `Review retained live certificate digest for ${domain}`,
      detail: liveDigest.completeness === 'complete'
        ? 'This separately retained live TLS certificate SHA-256 identifies certificate bytes observed at one time. No certificate-digest baseline or public-key equivalence is inferred.'
        : 'The separately retained certificate digest came from partial, truncated, or source-inconclusive live TLS evidence and remains indeterminate.',
      observedAt: liveDigest.observedAt,
      notAfter: null,
      certificateSha256: liveDigest.value.toLowerCase(),
      spkiSha256: null,
      sources: [liveDigest.source],
      limitations: [
        ...liveDigest.limitations,
        ...scopeLimitations(liveDigest),
        ...digestSelection.unscopedLimitations,
        'A certificate SHA-256 digest is not an SPKI digest and does not by itself establish current deployment, ownership, control, legitimacy, or safety.',
      ],
      retainedFact: factContext(liveDigest, [liveDigest.value.toLowerCase()], null),
      stableIdentity: [profile.id, domain, 'live-certificate-digest'],
      materialIdentity: [liveDigest.value.toLowerCase(), liveDigest.observedAt, liveDigest.completeness, liveDigest.source, liveDigest.limitations],
      completeness: liveDigest.completeness,
      caseId: liveDigest.caseId,
      now,
    }));
  }

  const expirySelection = select(['tls.valid_to'], 'certificate expiry', 'live_tls', 'live-certificate-expiry');
  const liveExpiry = expirySelection.fact;
  if (liveExpiry) {
    const notAfter = new Date(liveExpiry.value).toISOString();
    const expiryDays = (Date.parse(notAfter) - Date.parse(now)) / 86_400_000;
    const expiryStable = [profile.id, domain, 'live-certificate-expiry'];
    const expirySubject = analystReviewSubjectKey('live_tls', expiryStable);
    const legacyMaterial = [notAfter, liveExpiry.observedAt, liveExpiry.completeness, liveExpiry.source, liveExpiry.limitations];
    const binding = boundLeafLifetime(retainedFacts, liveExpiry);
    const lifetime = binding.state === 'bound' ? binding.lifetime : null;
    const boundMaterial = lifetime
      ? ['leaf-lifetime-v1', lifetime.digest, lifetime.basis.validFrom, notAfter, liveExpiry.hostname, liveExpiry.completeness, liveExpiry.source]
      : null;
    // A bound leaf is rechecked from its own lifetime; an expiry without its validity start keeps the fixed window.
    const due = lifetime ? Date.parse(now) >= Date.parse(lifetime.basis.recheckAt) : expiryDays <= CERTIFICATE_EXPIRY_REVIEW_DAYS;
    const prior = priorDecision(expirySubject);
    if (due || prior !== null) {
      const expired = expiryDays <= 0;
      const reconfirm = due && boundMaterial !== null && prior !== null && prior !== analystReviewMaterialFingerprint(boundMaterial);
      const current = finding({
        profileId: profile.id,
        profileName: profile.name,
        domain,
        kind: !due ? 'expected_observation' : expired ? 'expired_acknowledgement' : 'expiry',
        state: !due ? 'expected' : liveExpiry.completeness !== 'complete' ? 'partial' : expired ? 'expired' : 'review',
        evidenceClass: 'live_tls',
        label: !due ? `Earlier expiry review for ${domain}` : expired ? `Acknowledge retained live certificate expiry for ${domain}`
          : lifetime ? `Recheck the retained live certificate for ${domain}` : `Retained live certificate expiry is approaching for ${domain}`,
        detail: !due
          ? 'The current retained expiry does not trigger a reminder yet. This context keeps the earlier review and any explicitly scheduled follow-up; it does not carry that decision to a different leaf.'
          : lifetime
          ? `The retained leaf ${lifetime.digest.slice(0, 16)}… was valid from ${lifetime.basis.validFrom} to ${notAfter}, ${lifetime.basis.lifetimeDays} days. Rechecking ${RECHECK_RULE_TEXT[lifetime.basis.rule]} suggests ${lifetime.basis.recheckAt}. A later certificate not being retained here does not show that renewal failed. Acknowledgement changes only the Review Item lifecycle.`
          : `The separately retained live TLS not-after time is ${notAfter}. Acknowledgement changes only the Review Item lifecycle.`,
        observedAt: liveExpiry.observedAt,
        notAfter,
        certificateSha256: lifetime?.digest ?? null,
        spkiSha256: null,
        sources: [liveExpiry.source],
        limitations: [
          ...liveExpiry.limitations,
          ...scopeLimitations(liveExpiry),
          ...expirySelection.unscopedLimitations,
          'This point-in-time live TLS fact does not establish whether the same certificate remains deployed.',
          ...(lifetime
            ? ['The recheck point follows Let\'s Encrypt\'s published fallback renewal guidance as a heuristic; it is not an issuer deadline.']
            : binding.state === 'ineligible'
              ? [`A validity start is retained but not used: ${binding.reason} The fixed 30-day window before expiry is used.`]
              : ['No validity start from the same certificate is retained, so the fixed 30-day window before expiry is used.']),
          ...(reconfirm ? ['An earlier decision on this reminder was made on a different leaf or on the fixed 30-day window, so it needs one reconfirmation.'] : []),
        ],
        retainedFact: { ...factContext(liveExpiry, [notAfter], null, true), lifetime: lifetime?.basis ?? null },
        stableIdentity: expiryStable,
        // A bound reminder is identified by its leaf, so saving the same leaf again does not reopen it.
        materialIdentity: boundMaterial ?? legacyMaterial,
        completeness: liveExpiry.completeness,
        caseId: liveExpiry.caseId,
        now,
      });
      // Evaluate the earlier decision's own clock without assigning it to the successor's evidence.
      output.push(!due && prior ? { ...current, item: { ...current.item, materialFingerprint: prior } } : current);
    }
  }

  const keySelection = select(['tls.spki_sha256', 'tls.spkisha256', 'tls.public_key_sha256'], 'public key', 'spki', 'spki');
  const spki = keySelection.fact;
  if (desired.tlsSpkiSha256 && !keySelection.limitation) {
    const matches = spki?.value.toLowerCase() === desired.tlsSpkiSha256.toLowerCase();
    output.push(finding({
      profileId: profile.id,
      profileName: profile.name,
      domain,
      kind: !spki ? 'live_unavailable' : spki.completeness !== 'complete' ? 'incomplete_observation' : matches ? 'expected_observation' : 'unexpected_key',
      state: !spki ? 'unavailable' : spki.completeness !== 'complete' ? 'partial' : matches ? 'expected' : 'review',
      evidenceClass: 'spki',
      label: !spki ? `Live public-key evidence unavailable for ${domain}` : spki.completeness !== 'complete' ? `Review incomplete public-key evidence for ${domain}` : matches ? `Expected public key retained for ${domain}` : `Unexpected public key retained for ${domain}`,
      detail: !spki
        ? 'An expected SPKI SHA-256 value is configured, but no separately typed retained live public-key observation is available. Certificate digests are not substituted.'
        : spki.completeness !== 'complete'
          ? 'The retained public-key evidence is incomplete, so it cannot establish an expectation match or difference.'
          : matches
          ? 'The retained SPKI SHA-256 value matches the reviewed baseline.'
          : 'The retained SPKI SHA-256 value differs from the reviewed baseline. This is a review lead, not proof of unauthorised use.',
      observedAt: spki?.observedAt ?? '',
      notAfter: null,
      certificateSha256: null,
      spkiSha256: spki?.value ?? null,
      sources: spki ? [spki.source] : ['Brand Profile baseline'],
      limitations: [
        ...(spki?.limitations ?? []),
        ...scopeLimitations(spki),
        ...keySelection.unscopedLimitations,
        'A certificate digest and an SPKI digest identify different material and are never treated as interchangeable.',
      ],
      retainedFact: spki ? factContext(spki, [spki.value], [desired.tlsSpkiSha256]) : null,
      stableIdentity: [profile.id, domain, 'spki'],
      materialIdentity: [desired.tlsSpkiSha256, spki?.value, spki?.observedAt, spki?.completeness, spki?.source, spki?.limitations],
      completeness: spki?.completeness ?? 'inconclusive',
      caseId: spki?.caseId,
      now,
    }));
  }
  const caaSelection = select(['dns.caa'], 'CAA', 'caa', 'caa');
  const caa = caaSelection.fact;
  if (desired.caa.length && !caaSelection.limitation) {
    const observed = caa ? canonicalPostureRecords('caa', caa.value.split(' · ')) : null;
    const expected = canonicalPostureRecords('caa', desired.caa);
    const matches = observed !== null && expected !== null && observed.length === expected.length
      && observed.every((value, index) => value === expected[index]);
    output.push(finding({
      profileId: profile.id,
      profileName: profile.name,
      domain,
      kind: !caa ? 'live_unavailable' : caa.completeness !== 'complete' ? 'incomplete_observation' : matches ? 'expected_observation' : 'unexpected_caa',
      state: !caa ? 'unavailable' : caa.completeness !== 'complete' ? 'partial' : matches ? 'expected' : 'review',
      evidenceClass: 'caa',
      label: !caa ? `Current CAA evidence unavailable for ${domain}` : caa.completeness !== 'complete' ? `Review incomplete CAA evidence for ${domain}` : matches ? `Expected CAA evidence retained for ${domain}` : `CAA differs from reviewed posture for ${domain}`,
      detail: !caa
        ? 'CAA expectations are configured, but no retained current CAA fact is available. Historical certificate publication cannot establish current DNS policy.'
        : caa.completeness !== 'complete'
          ? 'The retained CAA evidence is incomplete, so it cannot establish an expectation match or difference.'
          : matches
          ? 'The latest separately retained CAA fact exactly matches the reviewed posture.'
          : 'The latest separately retained CAA fact does not exactly match the reviewed posture. Recheck current evidence before deciding what changed.',
      observedAt: caa?.observedAt ?? '',
      notAfter: null,
      certificateSha256: null,
      spkiSha256: null,
      sources: caa ? [caa.source] : ['Brand Profile baseline'],
      limitations: [
        ...(caa?.limitations ?? []),
        ...scopeLimitations(caa),
        ...caaSelection.unscopedLimitations,
        'CAA is a point-in-time DNS policy observation and is not historical proof of certificate issuance or deployment.',
      ],
      retainedFact: caa ? factContext(caa, caa.value.split(' · '), desired.caa) : null,
      stableIdentity: [profile.id, domain, 'caa'],
      materialIdentity: [desired.caa, caa?.value, caa?.observedAt, caa?.completeness, caa?.source, caa?.limitations],
      completeness: caa?.completeness ?? 'inconclusive',
      caseId: caa?.caseId,
      now,
    }));
  }
  return output;
}

function compareFindings(left: CertificateReviewFinding, right: CertificateReviewFinding): number {
  const rank = { expired: 0, review: 1, partial: 2, unavailable: 3, expected: 4 } as const;
  return rank[left.state] - rank[right.state]
    || right.observedAt.localeCompare(left.observedAt)
    || left.id.localeCompare(right.id);
}

function findingNeedsReview(finding: CertificateReviewFinding, evaluate?: (item: AnalystReviewItem) => AnalystReviewLifecycle): boolean {
  if (finding.state !== 'expected') return true;
  const lifecycle = evaluate?.(finding.item);
  return !!lifecycle?.decision && analystReviewNeedsAttention(lifecycle);
}

export function buildCertificateReviewInbox(
  profilesValue: readonly BrandProfile[],
  recordsValue: readonly CaseRecord[],
  options: Readonly<{ now?: string; profileId?: string; reviewState?: AnalystReviewStateStore }> = {},
): CertificateReviewInbox {
  const now = normalizeExplicitIsoTimestamp(options.now ?? new Date().toISOString()) ?? '';
  const profiles = profilesValue.slice(0, 100).filter((profile) => !options.profileId || profile.id === options.profileId);
  const records = recordsValue.slice(0, 500);
  const retainedFacts = buildRetainedFactIndex(records);
  const certificateEvents = prepareCertificateEventPins(records);
  const findings: CertificateReviewFinding[] = [];
  const reviewCandidates: AnalystReviewItem[] = [];
  const reviewCandidateCounts: Partial<Record<AnalystReviewEvidenceFamily, number>> = {};
  const review = options.reviewState ? prepareAnalystReviewLifecycle(options.reviewState, now) : null;
  const reviewStateSubjects = new Set(review?.records.map((record) => record.subjectKey) ?? []);
  const reviewedFingerprints = new Map(review?.records.map((record) => [record.subjectKey, record.reviewedFingerprint] as const) ?? []);
  const informationalSubjectKeys = new Set<string>();
  const domains = new Set<string>();
  let inputCount = 0;
  let retiredExpirySubjects = 0;
  /**
   * A publication that version 1 showed as an expiry reminder and now shows as expected keeps a decision made on
   * that same evidence: the decision is evaluated against its own fingerprint, so only an explicit follow-up time
   * or decision expiry returns it. A changed question, such as an issuer difference, is not retired.
   */
  /** Rebuilds the version 1 expiry fingerprint this exact evidence had at a given decision time, or null. */
  type LegacyFingerprintAt = (decidedAt: string) => string | null;
  const retiredDecision = (candidate: CertificateReviewFinding, legacyFingerprintAt: LegacyFingerprintAt | null) => {
    if (candidate.state !== 'expected' || !review || !legacyFingerprintAt) return null;
    const lifecycle = review.evaluate(candidate.item);
    const reviewed = lifecycle.decision?.reviewedFingerprint;
    // Version 1's expiry kind depended on its clock, so the fingerprint is rebuilt as it stood when the decision was saved.
    if (!lifecycle.invalidated || !reviewed || !lifecycle.decision || legacyFingerprintAt(lifecycle.decision.reviewedAt) !== reviewed) return null;
    const settled = { ...candidate.item, materialFingerprint: reviewed };
    return { item: settled, needsReview: analystReviewNeedsAttention(review.evaluate(settled)) };
  };
  const addFindings = (candidates: readonly CertificateReviewFinding[], legacyFingerprintAt: LegacyFingerprintAt | null = null) => {
    inputCount += candidates.length;
    for (const candidate of candidates) {
      const retired = retiredDecision(candidate, legacyFingerprintAt);
      findings.push(retired ? { ...candidate, item: retired.item } : candidate);
      if (retired ? retired.needsReview : findingNeedsReview(candidate, review?.evaluate)) {
        reviewCandidates.push(retired?.item ?? candidate.item);
        reviewCandidateCounts[candidate.item.evidenceFamily] = (reviewCandidateCounts[candidate.item.evidenceFamily] ?? 0) + 1;
      } else if (candidate.state === 'expected' && reviewStateSubjects.has(candidate.item.subjectKey)) {
        informationalSubjectKeys.add(candidate.item.subjectKey);
      }
      if (retired && !retired.needsReview) retiredExpirySubjects += 1;
    }
    if (findings.length > MAX_CERTIFICATE_REVIEW_FINDINGS * 2) {
      findings.sort(compareFindings).splice(MAX_CERTIFICATE_REVIEW_FINDINGS);
    }
    if (reviewCandidates.length > MAX_CERTIFICATE_REVIEW_FINDINGS * 2) {
      const retained = retainTopAnalystReviewItems(reviewCandidates, {
        now,
        ...(options.reviewState ? { reviewState: options.reviewState } : {}),
      });
      reviewCandidates.splice(0, reviewCandidates.length, ...retained.items);
    }
  };
  for (const profile of profiles) {
    const replay = buildBrandCertificateEventReplay(profile, records, certificateEvents);
    for (const domainReview of replay.domains) {
      domains.add(domainReview.domain);
      const desired = baseline(profile, domainReview.domain);
      if (desired) {
        addFindings(availabilityFinding(profile, domainReview.domain, desired, retainedFacts, now,
          (subjectKey) => reviewedFingerprints.get(subjectKey) ?? null));
      }
      const events = domainReview.events.map((event) => ({ event, time: normalizeExplicitIsoTimestamp(event.observedAt) }))
        .sort((left, right) => (left.time === right.time ? 0 : left.time === null ? 1 : right.time === null ? -1 : left.time.localeCompare(right.time))
          || left.event.eventId.localeCompare(right.event.eventId));
      const timeCounts = new Map<string, number>();
      for (const { time } of events) if (time) timeCounts.set(time, (timeCounts.get(time) ?? 0) + 1);
      const hasUndated = events.some(({ time }) => time === null);
      for (const [index, { event, time }] of events.entries()) {
        const previous = events[index - 1];
        const orderKnown = !hasUndated && time !== null && timeCounts.get(time) === 1
          && (!previous || (previous.time !== null && timeCounts.get(previous.time) === 1));
        const orderingLimitation = !orderKnown
          ? 'Equal or unknown observation times do not establish a certificate renewal sequence.' : null;
        const issuer = event.clauses.find((clause) => clause.id === 'issuer');
        const san = event.clauses.find((clause) => clause.id === 'san_patterns');
        const wildcard = event.names.some((name) => name.startsWith('*.'));
        const clauseReview = !domainReview.baselineConfigured ? 'historical_ct_no_deployment'
          : issuer?.state === 'review' ? 'unexpected_issuer'
          : san?.state === 'review' ? wildcard ? 'unexpected_wildcard' : 'unexpected_san'
            : 'expected_observation';
        const incomplete = event.completeness !== 'complete' || !event.namesComplete || event.state === 'indeterminate'
          || analystReviewAgeAt(event.observedAt, now) === 'unknown';
        const caseId = event.caseReferences[0]?.id ?? null;
        const notAfter = event.notAfter;
        const expiryDays = notAfter ? (Date.parse(notAfter) - Date.parse(now)) / 86_400_000 : Number.POSITIVE_INFINITY;
        // Version 1 let a publication's not-after time decide its kind; it now stays context only.
        const legacyExpiryKind = expiryDays <= 0 ? 'expired_acknowledgement' : expiryDays <= CERTIFICATE_EXPIRY_REVIEW_DAYS ? 'expiry' : null;
        const reviewedWindow = desired ? changeWindowAt(desired, event.observedAt) : null;
        const changedDigest = Boolean(orderKnown && previous && previous.event.certificateSha256 !== event.certificateSha256);
        const postureDifference = clauseReview === 'unexpected_issuer'
          || clauseReview === 'unexpected_san'
          || clauseReview === 'unexpected_wildcard';
        const kind = incomplete ? 'incomplete_observation'
          : postureDifference
            ? clauseReview
            : changedDigest
              ? reviewedWindow ? 'expected_renewal' : 'renewal'
              : clauseReview;
        const state: CertificateReviewFindingState = incomplete ? 'partial'
          : kind === 'expected_observation' || kind === 'expected_renewal' ? 'expected'
            : 'review';
        const expiryContext = !legacyExpiryKind ? []
          : [
            `The retained not-after time is ${notAfter}. A publication record does not show what is deployed, whether this certificate was replaced, or whether a renewal failed, so it is not a renewal reminder.`,
            ...(!incomplete && kind !== 'expected_observation' && kind !== 'expected_renewal'
              ? ['The review rule now shows this publication\'s current question instead of an expiry reminder.'] : []),
          ];
        const materialEvidence = [event.eventId, event.certificateSha256, event.issuer, event.names, event.namesComplete, event.notAfter, event.observedAt, event.completeness, event.sources, event.limitations, event.caseReferences.map((reference) => reference.id), issuer?.expected, san?.expected, reviewedWindow];
        const label = kind === 'incomplete_observation' ? `Review incomplete certificate publication for ${domainReview.domain}`
            : kind === 'renewal' ? `Review retained certificate renewal for ${domainReview.domain}`
              : kind === 'expected_renewal' ? `Expected certificate renewal retained for ${domainReview.domain}`
              : kind === 'unexpected_issuer' ? `Unexpected retained issuer for ${domainReview.domain}`
                : kind === 'unexpected_san' || kind === 'unexpected_wildcard' ? `Unexpected retained certificate name for ${domainReview.domain}`
                  : kind === 'historical_ct_no_deployment' ? `Review historical certificate publication for ${domainReview.domain}`
                    : `Expected certificate observation for ${domainReview.domain}`;
        addFindings([finding({
          profileId: profile.id,
          profileName: profile.name,
          domain: domainReview.domain,
          kind,
          state,
          evidenceClass: 'certificate_transparency',
          label,
          detail: incomplete
            ? 'The retained event is incomplete or its observation time cannot be placed at or before this review. Issuer and certificate-name differences remain indeterminate.'
            : kind === 'expected_observation'
              ? 'The retained publication event matches the reviewed issuer and certificate-name posture.'
              : kind === 'renewal'
                ? 'A different retained certificate digest was observed after an earlier event. Review the bounded evidence before treating it as an expected renewal.'
                : kind === 'expected_renewal'
                  ? `A different retained certificate digest was observed during the reviewed change window: ${reviewedWindow?.summary ?? 'Reviewed change'}. This records analyst intent, not live deployment or operator control.`
                  : kind === 'historical_ct_no_deployment'
                    ? 'This retained Certificate Transparency or imported publication event has no configured issuer or SAN expectation. It remains historical review context without live deployment confirmation.'
                  : 'The retained publication event differs from the reviewed posture and needs analyst review.',
          observedAt: event.observedAt ?? '',
          notAfter,
          certificateSha256: event.certificateSha256,
          spkiSha256: null,
          sources: event.sources,
          limitations: [
            ...event.limitations,
            ...(orderingLimitation ? [orderingLimitation] : []),
            'This is historical Certificate Transparency or imported publication evidence; it is not proof of live deployment.',
            ...(reviewedWindow ? ['An approved change window records reviewed analyst intent only and does not prove that a certificate change was authorised or completed.'] : []),
            ...expiryContext,
          ],
          stableIdentity: [profile.id, domainReview.domain, 'retained-certificate-event', event.eventId],
          materialIdentity: [kind, state, ...materialEvidence],
          completeness: incomplete ? 'partial' : 'complete',
          caseId,
          now,
        })], incomplete || !notAfter ? null : (decidedAt) => {
          // The fingerprint version 1 gave this same evidence at the decision time, so a decision made on it can retire.
          const days = (Date.parse(notAfter) - Date.parse(decidedAt)) / 86_400_000;
          if (!Number.isFinite(days)) return null;
          const kindAt = days <= 0 ? 'expired_acknowledgement' : days <= CERTIFICATE_EXPIRY_REVIEW_DAYS ? 'expiry' : null;
          return kindAt ? analystReviewMaterialFingerprint([kindAt, kindAt === 'expired_acknowledgement' ? 'expired' : 'review', ...materialEvidence]) : null;
        });
      }
    }
  }
  const sorted = findings.sort(compareFindings);
  const retainedReview = retainTopAnalystReviewItems(reviewCandidates, {
    now,
    ...(options.reviewState ? { reviewState: options.reviewState } : {}),
  });
  const omittedAtLeast: Partial<Record<AnalystReviewEvidenceFamily, number>> = {};
  for (const family of Object.keys(reviewCandidateCounts) as AnalystReviewEvidenceFamily[]) {
    const omitted = (reviewCandidateCounts[family] ?? 0) - retainedReview.retainedCounts[family];
    if (omitted > 0) omittedAtLeast[family] = omitted;
  }
  const lowerBoundFamilies: AnalystReviewEvidenceFamily[] = [];
  if (profilesValue.length > 100 || recordsValue.length > 500) {
    lowerBoundFamilies.push('certificate_transparency', 'live_tls', 'caa', 'certificate_identity');
  }
  return {
    version: CERTIFICATE_REVIEW_INBOX_VERSION,
    findings: sorted.slice(0, MAX_CERTIFICATE_REVIEW_FINDINGS),
    retiredExpirySubjects,
    reviewItems: retainedReview.items,
    reviewAdmission: {
      omittedAtLeast,
      lowerBoundFamilies,
      currentSubjectKeys: [...informationalSubjectKeys],
    },
    profileCount: profiles.length,
    domainCount: domains.size,
    truncated: profilesValue.length > 100 || recordsValue.length > 500 || inputCount > MAX_CERTIFICATE_REVIEW_FINDINGS || sorted.length > MAX_CERTIFICATE_REVIEW_FINDINGS,
    limitations: [
      'This inbox uses retained or imported browser-local evidence only and starts no Certificate Transparency, DNS, TLS, provider, monitoring, or Lookup request.',
      'Certificate Transparency publication, live TLS, CAA, certificate digest, and SPKI evidence remain separately labelled and are never substituted for one another.',
      'Expected, unexpected, renewed, expiring, and expired are review states against analyst-authored posture. They do not prove ownership, control, legitimacy, compromise, safety, or maliciousness.',
      'Missing or partial evidence remains unavailable or partial and cannot resolve a Review Item.',
      'A certificate publication\'s not-after time is shown as context; it is never a renewal reminder.',
      ...(retiredExpirySubjects ? [`${retiredExpirySubjects} earlier publication expiry reminder${retiredExpirySubjects === 1 ? ' was' : 's were'} retired without reopening; ${retiredExpirySubjects === 1 ? 'its decision and history are' : 'their decisions and history are'} kept.`] : []),
    ],
  };
}
