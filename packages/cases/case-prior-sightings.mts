import { normalizeDomain } from '../evidence/domain-name.mts';
import type { CaseRecord } from './case-record-contracts.mts';
import { caseSnapshotObservedHost } from './case-evidence-model.mts';
import { CERTIFICATE_OBSERVATION_ROWS_SCHEMA } from '../contracts/external-observation-interchange.mts';

// Exact earlier sightings of one hostname or one file in saved Cases, shown
// before an analyst creates another Case. Only identical retained values match:
// a shared address, registrar, certificate or similar name is not a sighting.
// A match says where the value was retained before; it does not link the Cases,
// merge them, or establish common control.

export const MAX_CASE_PRIOR_SIGHTING_CASES = 20;

export type CasePriorSightingSource =
  | 'case_domain' | 'lookup_snapshot' | 'lookup_submitted' | 'evidence_pin' | 'incident_link' | 'external_claim' | 'certificate_pin' | 'attachment';

export const CASE_PRIOR_SIGHTING_SOURCE_LABELS: Readonly<Record<CasePriorSightingSource, string>> = Object.freeze({
  case_domain: 'Case domain',
  lookup_snapshot: 'Lookup observation',
  lookup_submitted: 'Lookup input (another host observed)',
  evidence_pin: 'evidence pin',
  incident_link: 'incident link',
  external_claim: 'imported claim',
  certificate_pin: 'retained certificate observation',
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
const SOURCE_ORDER = Object.keys(CASE_PRIOR_SIGHTING_SOURCE_LABELS) as CasePriorSightingSource[];

function latest(values: readonly (string | null)[]): string | null {
  return values.reduce<string | null>((current, value) => {
    if (!value || !Number.isFinite(Date.parse(value))) return current;
    return !current || Date.parse(value) > Date.parse(current) ? value : current;
  }, null);
}

function summariseCase(record: CaseRecord, matches: readonly Match[]): CasePriorSighting {
  return Object.freeze({
    caseId: record.id,
    caseDomain: record.domain,
    caseTitle: record.title?.trim() || null,
    sources: Object.freeze(SOURCE_ORDER.filter((source) => matches.some((match) => match.source === source))),
    latestObservedAt: latest(matches.map((match) => match.observedAt)),
    matches: matches.length,
  });
}

function rankedSightings(found: CasePriorSighting[]): CasePriorSightings {
  found.sort((left, right) => (right.latestObservedAt ? Date.parse(right.latestObservedAt) : -Infinity)
    - (left.latestObservedAt ? Date.parse(left.latestObservedAt) : -Infinity) || left.caseId.localeCompare(right.caseId));
  return Object.freeze({
    cases: Object.freeze(found.slice(0, MAX_CASE_PRIOR_SIGHTING_CASES)),
    omittedCases: Math.max(0, found.length - MAX_CASE_PRIOR_SIGHTING_CASES),
  });
}

function summarise(records: readonly CaseRecord[], matchesFor: (record: CaseRecord) => readonly Match[]): CasePriorSightings {
  return rankedSightings(records.flatMap(record => {
    const matches = matchesFor(record);
    return matches.length ? [summariseCase(record, matches)] : [];
  }));
}

/** Visit exact values once, keeping a submitted hostname separate from a capture. */
function visitCaseHostnameSightings(record: CaseRecord, visit: (hostname: string, match: Match) => void) {
  const caseDomain = normalizeDomain(record.domain);
  if (caseDomain) visit(caseDomain, { source: 'case_domain', observedAt: null });
  for (const snapshot of record.evidenceHistory) {
    const observed = snapshot.observationHostname == null ? caseDomain : caseSnapshotObservedHost(record.domain, snapshot);
    if (observed) visit(observed, { source: 'lookup_snapshot', observedAt: snapshot.capturedAt });
    const submitted = snapshot.inputHostname === observed ? observed : normalizeDomain(snapshot.inputHostname);
    if (submitted && submitted !== observed) visit(submitted, { source: 'lookup_submitted', observedAt: null });
  }
  for (const pin of record.evidencePins) {
    const hostname = normalizeDomain(pin.observationHostname);
    if (hostname) visit(hostname, { source: 'evidence_pin', observedAt: pin.observedAt });
  }
  for (const target of record.workflowMetadata?.incidentTargets ?? []) {
    const hostname = normalizeDomain(target.url);
    if (hostname) visit(hostname, { source: 'incident_link', observedAt: null });
  }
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
  return summarise(records, (record) => {
    if (!options.includeCaseDomain && record.domain === hostname) return [];
    const matches: Match[] = [];
    visitCaseHostnameSightings(record, (retained, match) => { if (retained === hostname) matches.push(match); });
    for (const { provenance } of record.assertions) {
      if (provenance && ['domain', 'hostname', 'url'].includes(provenance.entityType)
        && normalizeDomain(provenance.entityValue) === hostname) matches.push({ source: 'external_claim', observedAt: provenance.observedAt });
    }
    return matches;
  });
}

/** Saved Cases that retained a file with exactly this SHA-256 digest. */
export function casePriorFileSightings(records: readonly CaseRecord[], digestSha256: unknown): CasePriorSightings {
  const digest = typeof digestSha256 === 'string' ? digestSha256.toLowerCase().replace(/^sha256:/u, '') : '';
  if (!/^[a-f0-9]{64}$/u.test(digest)) return Object.freeze({ cases: Object.freeze([]), omittedCases: 0 });
  return summarise(records, (record) => (record.attachments ?? [])
    .filter((attachment) => attachment.digestSha256.toLowerCase().replace(/^sha256:/u, '') === digest)
    .map((attachment) => ({ source: 'attachment' as const, observedAt: attachment.observedAt })));
}

type SelectedClaim = Readonly<{ entityType: string; entityValue: string; externalId: string | null }>;
const MAX_SIGHTING_SUBJECTS = 100;

function certificateKey(value: string) {
  const lower = value.toLowerCase().replace(/^sha256:/u, '');
  return /^[a-f0-9]{64}$/u.test(lower) ? lower : '';
}

/** Compare admitted claims with retained records only. A match is not corroboration. */
export function reviewCaseIndicatorSightings(
  records: readonly CaseRecord[],
  selected: Readonly<{ format: 'stix' | 'misp'; sourceDigestSha256: string; items: readonly SelectedClaim[] }>,
) {
  const subjects = new Map<string, { type: 'hostname' | 'certificate'; value: string; ids: Set<string>; found: CasePriorSighting[] }>();
  let unsupported = 0;
  for (const claim of selected.items.slice(0, MAX_SIGHTING_SUBJECTS)) {
    const type = claim.entityType === 'certificate' ? 'certificate' : 'hostname';
    const value = type === 'certificate' ? certificateKey(claim.entityValue)
      : ['domain', 'hostname'].includes(claim.entityType) ? normalizeDomain(claim.entityValue) : '';
    if (!value) { unsupported++; continue; }
    const key = `${type}:${value}`;
    const subject = subjects.get(key) ?? { type, value, ids: new Set<string>(), found: [] };
    if (claim.externalId) subject.ids.add(claim.externalId);
    subjects.set(key, subject);
  }

  for (const record of subjects.size ? records : []) {
    const matches = new Map<string, Match[]>();
    const add = (key: string, entry: Match) => {
      if (!subjects.has(key)) return;
      const retained = matches.get(key);
      if (retained) retained.push(entry); else matches.set(key, [entry]);
    };
    visitCaseHostnameSightings(record, (host, match) => add(`hostname:${host}`, match));
    for (const pin of record.evidencePins) {
      const fingerprint = pin.certificateObservation?.certificateSha256
        ?? (pin.sourceSchema?.schema === CERTIFICATE_OBSERVATION_ROWS_SCHEMA && pin.sourceSchema.collection === 'external_observations'
          && pin.field === 'fingerprintSha256' ? pin.value : '');
      if (fingerprint) add(`certificate:${certificateKey(fingerprint)}`, { source: 'certificate_pin', observedAt: pin.observedAt });
    }
    for (const { provenance } of record.assertions) {
      if (!provenance || provenance.sourceDigestSha256 === selected.sourceDigestSha256) continue;
      const key = provenance.entityType === 'certificate' ? `certificate:${certificateKey(provenance.entityValue)}`
        : ['domain', 'hostname'].includes(provenance.entityType) ? `hostname:${normalizeDomain(provenance.entityValue)}` : '';
      if (provenance.format === selected.format && provenance.externalId && subjects.get(key)?.ids.has(provenance.externalId)) continue;
      add(key, { source: 'external_claim', observedAt: provenance.observedAt });
    }
    for (const [key, found] of matches) subjects.get(key)!.found.push(summariseCase(record, found));
  }

  return {
    indicators: [...subjects.values()].map(({ type, value, found }) => ({ type, value, ...rankedSightings(found) })),
    unsupported, omitted: Math.max(0, selected.items.length - MAX_SIGHTING_SUBJECTS),
  };
}
