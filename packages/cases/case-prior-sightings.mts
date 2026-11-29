import { normalizeDomain } from '../evidence/domain-name.mts';
import type { CaseRecord } from './case-record-contracts.mts';
import { caseSnapshotObservedHost } from './case-evidence-model.mts';

// Exact earlier sightings of one hostname or one file in saved Cases, shown
// before an analyst creates another Case. Only identical retained values match:
// a shared address, registrar, certificate or similar name is not a sighting.
// A match says where the value was retained before; it does not link the Cases,
// merge them, or establish common control.

export const MAX_CASE_PRIOR_SIGHTING_CASES = 20;

export type CasePriorSightingSource =
  | 'case_domain' | 'lookup_snapshot' | 'lookup_submitted' | 'evidence_pin' | 'incident_link' | 'external_claim' | 'attachment';

export const CASE_PRIOR_SIGHTING_SOURCE_LABELS: Readonly<Record<CasePriorSightingSource, string>> = Object.freeze({
  case_domain: 'Case domain',
  lookup_snapshot: 'Lookup observation',
  lookup_submitted: 'Lookup input (another host observed)',
  evidence_pin: 'evidence pin',
  incident_link: 'incident link',
  external_claim: 'imported claim',
  attachment: 'retained file',
});

export type CasePriorSighting = Readonly<{
  caseId: string;
  caseDomain: string;
  caseTitle: string | null;
  sources: readonly CasePriorSightingSource[];
  /** The latest explicit observation time among the matches, if any was recorded. */
  latestObservedAt: string | null;
  matches: number;
}>;

export type CasePriorSightings = Readonly<{ cases: readonly CasePriorSighting[]; omittedCases: number }>;

type Match = Readonly<{ source: CasePriorSightingSource; observedAt: string | null }>;

function latest(values: readonly (string | null)[]): string | null {
  return values.reduce<string | null>((current, value) => {
    if (!value || !Number.isFinite(Date.parse(value))) return current;
    return !current || Date.parse(value) > Date.parse(current) ? value : current;
  }, null);
}

function summarise(records: readonly CaseRecord[], matchesFor: (record: CaseRecord) => readonly Match[]): CasePriorSightings {
  const found = records.flatMap((record) => {
    const matches = matchesFor(record);
    if (!matches.length) return [];
    const order = Object.keys(CASE_PRIOR_SIGHTING_SOURCE_LABELS) as CasePriorSightingSource[];
    return [Object.freeze({
      caseId: record.id,
      caseDomain: record.domain,
      caseTitle: record.title?.trim() || null,
      sources: Object.freeze(order.filter((source) => matches.some((match) => match.source === source))),
      latestObservedAt: latest(matches.map((match) => match.observedAt)),
      matches: matches.length,
    })];
  }).sort((left, right) => (right.latestObservedAt ? Date.parse(right.latestObservedAt) : -Infinity)
    - (left.latestObservedAt ? Date.parse(left.latestObservedAt) : -Infinity) || left.caseId.localeCompare(right.caseId));
  return Object.freeze({
    cases: Object.freeze(found.slice(0, MAX_CASE_PRIOR_SIGHTING_CASES)),
    omittedCases: Math.max(0, found.length - MAX_CASE_PRIOR_SIGHTING_CASES),
  });
}

/**
 * Saved Cases that retained exactly this hostname. Cases whose own domain is the
 * hostname can be left out where the surface already offers them.
 */
export function casePriorHostnameSightings(
  records: readonly CaseRecord[],
  value: unknown,
  options: Readonly<{ includeCaseDomain?: boolean }> = {},
): CasePriorSightings {
  const hostname = normalizeDomain(value);
  if (!hostname) return Object.freeze({ cases: Object.freeze([]), omittedCases: 0 });
  const same = (candidate: unknown) => typeof candidate === 'string' && normalizeDomain(candidate) === hostname;
  return summarise(records.filter((record) => options.includeCaseDomain || record.domain !== hostname), (record) => [
    ...(record.domain === hostname ? [{ source: 'case_domain' as const, observedAt: null }] : []),
    // A snapshot observed its observation hostname, or the Case domain in formats
    // that predate it. A matching submitted hostname alone is recorded as input,
    // without borrowing the snapshot's observation time.
    ...record.evidenceHistory.filter((snapshot) => same(caseSnapshotObservedHost(record.domain, snapshot)))
      .map((snapshot) => ({ source: 'lookup_snapshot' as const, observedAt: snapshot.capturedAt })),
    ...record.evidenceHistory.filter((snapshot) => same(snapshot.inputHostname) && !same(caseSnapshotObservedHost(record.domain, snapshot)))
      .map(() => ({ source: 'lookup_submitted' as const, observedAt: null })),
    ...record.evidencePins.filter((pin) => same(pin.observationHostname))
      .map((pin) => ({ source: 'evidence_pin' as const, observedAt: pin.observedAt })),
    ...(record.workflowMetadata?.incidentTargets ?? []).filter((target) => same(target.url))
      .map(() => ({ source: 'incident_link' as const, observedAt: null })),
    ...record.assertions.filter((assertion) => assertion.provenance
      && ['domain', 'hostname', 'url'].includes(assertion.provenance.entityType) && same(assertion.provenance.entityValue))
      .map((assertion) => ({ source: 'external_claim' as const, observedAt: assertion.provenance!.observedAt })),
  ]);
}

/** Saved Cases that retained a file with exactly this SHA-256 digest. */
export function casePriorFileSightings(records: readonly CaseRecord[], digestSha256: unknown): CasePriorSightings {
  const digest = typeof digestSha256 === 'string' ? digestSha256.toLowerCase().replace(/^sha256:/u, '') : '';
  if (!/^[a-f0-9]{64}$/u.test(digest)) return Object.freeze({ cases: Object.freeze([]), omittedCases: 0 });
  return summarise(records, (record) => (record.attachments ?? [])
    .filter((attachment) => attachment.digestSha256.toLowerCase().replace(/^sha256:/u, '') === digest)
    .map((attachment) => ({ source: 'attachment' as const, observedAt: attachment.observedAt })));
}
