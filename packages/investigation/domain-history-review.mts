import type { CaseRecord } from '../cases/case-record-contracts.mts';
import { MAX_BOUNDED_JSON_CONTAINER_ITEMS, parseBoundedJson } from '../analysis/bounded-json.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { caseEvidenceFieldScope, caseEvidenceTimeline, casePublicationDifferences } from '../cases/case-evidence-model.mts';
import { domainTransitionReview } from './domain-transition-review.mts';
import { MAX_CASE_EVIDENCE_PINS, MAX_EVIDENCE_SNAPSHOTS_PER_CASE } from '../contracts/case-portability.mts';
import { array, domain, enumeration, exact, iso, text } from '../evidence/artifact-structure.mts';
import { CONTEXT_REVIEW_SCHEMA, CONTEXT_REVIEW_VERSION, DOMAIN_HISTORY_REVIEW_TITLE, MAX_CONTEXT_INPUT_BYTES, MAX_CONTEXT_RECORDS, type ContextObservation, type ContextReview } from '../contracts/context-review.mts';

export { DOMAIN_HISTORY_INPUT_SCHEMA, DOMAIN_HISTORY_INPUT_VERSION } from '../contracts/context-review.mts';
export const DOMAIN_CHANGE_FAMILIES = ['registration', 'dns', 'mail', 'certificate', 'web'] as const;
export type DomainChangeFamily = typeof DOMAIN_CHANGE_FAMILIES[number];
export type ExpectedDomainChange = Readonly<{ family: DomainChangeFamily; start: string; end: string; reason: string }>;
export type RetiredDependency = Readonly<{ asset: string; dependency: string; family: DomainChangeFamily; retiredAt: string; source: string }>;
export const RETIRED_DEPENDENCY_REVIEW_STEPS: readonly string[] = Object.freeze([
  'DNS aliases: review owned CNAME records and delegated nameservers for references to the retired hostname. Record the configuration source and a deliberate cleanup plan; a remaining reference alone does not establish takeover availability.',
  'Recovery email: review account-recovery and administrator-contact dependencies on the retired mail domain. Confirm a replacement through the account owner before removing access; record a source label, not email addresses or recovery secrets.',
  'Integration references: review retained application, sign-in, webhook and third-party service configuration for the retired hostname. Record the responsible service and change reference without credentials or complete URLs; retained configuration does not prove a reference is still active.',
]);
export const REGISTRATION_BOUNDARY_KINDS = ['registration_reported', 'deletion_reported', 'reregistration_reported', 'transfer_reported', 'review_boundary'] as const;
export const MAX_REGISTRATION_BOUNDARIES = 40;
export type RegistrationBoundary = Readonly<{ kind: typeof REGISTRATION_BOUNDARY_KINDS[number]; occurredAt: string; source: string; rationale: string; snapshotIds: readonly string[]; evidencePinIds: readonly string[] }>;
const boundaryLabel = (kind: RegistrationBoundary['kind']) => `Declared registration boundary · ${kind.replaceAll('_', ' ')}`;

/** Project only the declared dates in a selected saved report, not their asserted history or ownership. */
export function compareSavedRegistrationBoundaries(input: string, caseDomain: string, observedAt: string | null) {
  const report = exact(parseBoundedJson(input, { label: 'Saved domain history review', maximumBytes: MAX_CONTEXT_INPUT_BYTES }),
    ['schema', 'version', 'kind', 'reviewedAt', 'title', 'state', 'summary', 'observations', 'nextSteps', 'limitations'], 'Saved domain history review');
  if (report.schema !== CONTEXT_REVIEW_SCHEMA || report.version !== CONTEXT_REVIEW_VERSION || report.kind !== 'domain_history'
    || report.title !== DOMAIN_HISTORY_REVIEW_TITLE) throw new TypeError('Select a supported saved domain history review.');
  iso(report.reviewedAt, 'Saved review time');
  domain(caseDomain, 'Case domain');
  const date = observedAt === null ? null : normalizeExplicitIsoTimestamp(observedAt);
  const declared: Array<Readonly<{ kind: RegistrationBoundary['kind']; occurredAt: string }>> = [];
  for (const value of array(report.observations, 'Saved review observations', MAX_BOUNDED_JSON_CONTAINER_ITEMS)) {
    const row = exact(value, ['label', 'state', 'detail', 'source', 'observedAt', 'hostname'], 'Saved review observation');
    const kind = REGISTRATION_BOUNDARY_KINDS.find(candidate => boundaryLabel(candidate) === row.label);
    if (!kind) continue;
    if (declared.length >= MAX_REGISTRATION_BOUNDARIES || row.hostname !== caseDomain || row.state !== 'reported') {
      throw new TypeError('The saved registration declarations do not match this Case domain and report limits.');
    }
    iso(row.observedAt, 'Declared registration boundary');
    const occurredAt = row.observedAt as string;
    declared.push({ kind, occurredAt });
  }
  return {
    reviewedAt: report.reviewedAt as string,
    boundaryCount: declared.length,
    dateKnown: date !== null,
    laterBoundaries: date ? declared.filter(row => Date.parse(row.occurredAt) > Date.parse(date))
      .sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt) || left.kind.localeCompare(right.kind)) : [],
  };
}

export function readDomainHistoryDeclarations(raw: unknown, version = 1) {
  if (version !== 1 && version !== 2) throw new TypeError('Unsupported domain-history declaration version.');
  const input = exact(raw, ['expectedChanges', 'retiredDependencies', ...(version === 2 ? ['registrationBoundaries'] : [])], 'Domain history declarations');
  const expectedChanges = array(input.expectedChanges, 'Expected changes', MAX_CONTEXT_RECORDS).map(value => {
    const item = exact(value, ['family', 'start', 'end', 'reason'], 'Expected change');
    iso(item.start, 'Expected window start'); iso(item.end, 'Expected window end');
    if (Date.parse(item.start as string) > Date.parse(item.end as string)) throw new TypeError('Expected change window ends before it starts.');
    return { family: enumeration(item.family, DOMAIN_CHANGE_FAMILIES, 'Change family'), start: item.start as string, end: item.end as string, reason: text(item.reason, 'Change reason', 500) };
  });
  const retiredDependencies = array(input.retiredDependencies, 'Retired dependencies', MAX_CONTEXT_RECORDS).map(value => {
    const item = exact(value, ['asset', 'dependency', 'family', 'retiredAt', 'source'], 'Retired dependency');
    domain(item.asset, 'Owned asset'); domain(item.dependency, 'Dependency hostname'); iso(item.retiredAt, 'Retirement time');
    return { asset: item.asset as string, dependency: item.dependency as string, family: enumeration(item.family, DOMAIN_CHANGE_FAMILIES, 'Dependency family'), retiredAt: item.retiredAt as string, source: text(item.source, 'Retirement source', 500) };
  });
  const registrationBoundaries: RegistrationBoundary[] = version === 1 ? [] : array(input.registrationBoundaries, 'Registration boundaries', MAX_REGISTRATION_BOUNDARIES).map(value => {
    const item = exact(value, ['kind', 'occurredAt', 'source', 'rationale', 'snapshotIds', 'evidencePinIds'], 'Registration boundary');
    iso(item.occurredAt, 'Declared boundary time');
    const references = (raw: unknown, label: string) => {
      const values = array(raw, label, 20).map(id => text(id, label, 240));
      if (new Set(values).size !== values.length) throw new TypeError('Registration boundary references must be unique.');
      return values;
    };
    const snapshotIds = references(item.snapshotIds, 'Snapshot references'), evidencePinIds = references(item.evidencePinIds, 'Evidence pin references');
    if (!snapshotIds.length && !evidencePinIds.length) throw new TypeError('Link a retained snapshot or evidence pin to the declared boundary.');
    return { kind: enumeration(item.kind, REGISTRATION_BOUNDARY_KINDS, 'Registration boundary kind'), occurredAt: item.occurredAt as string,
      source: text(item.source, 'Boundary source', 160), rationale: text(item.rationale, 'Boundary rationale', 500), snapshotIds, evidencePinIds };
  });
  return { expectedChanges, retiredDependencies, registrationBoundaries };
}

function family(field: string): DomainChangeFamily | null {
  if (['registrar', 'createdDate', 'expiryDate', 'availability'].includes(field)) return 'registration';
  if (field === 'nameservers') return 'dns';
  if (['hasMx', 'hasSpf', 'hasDmarc'].includes(field)) return 'mail';
  if (field.startsWith('http') || ['activityStatus', 'pageTitle', 'websiteProbeDetail', 'faviconMatch', 'faviconNearMatch',
    'reusesOfficialAssets', 'hasPasswordField', 'hasExternalFormAction', 'hasExternalPasswordForm', 'pageBaselineMatch'].includes(field)) return 'web';
  return null;
}

/** Input is a canonical Case from storage or the existing exact Case-export reader. */
export function reviewDomainHistory(record: CaseRecord, declarations: unknown, reviewedAt: string, declarationVersion = 1): ContextReview {
  iso(reviewedAt, 'Review time');
  const declared = readDomainHistoryDeclarations(declarations, declarationVersion);
  const related = (hostname: string) => hostname === record.domain || hostname.endsWith(`.${record.domain}`);
  if (declared.retiredDependencies.some(row => !related(row.asset) && !related(row.dependency))) throw new TypeError('A retired dependency must involve this Case domain or one of its hostnames.');
  array(record.evidenceHistory, 'Case evidence history', MAX_EVIDENCE_SNAPSHOTS_PER_CASE);
  array(record.evidencePins, 'Case evidence pins', MAX_CASE_EVIDENCE_PINS);
  if (declared.registrationBoundaries.some(row => row.snapshotIds.some(id => record.evidenceHistory.filter(item => item.id === id).length !== 1) || row.evidencePinIds.some(id => record.evidencePins.filter(item => item.id === id).length !== 1))) throw new TypeError('A declared registration boundary refers to evidence not uniquely retained in this Case.');
  const snapshots = record.evidenceHistory;
  const timeline = caseEvidenceTimeline(snapshots);
  const observations: ContextObservation[] = [];
  let orderedPairs = 0;
  let limitedPairs = 0;
  const prompts = new Set<string>();
  for (let index = 0; index < timeline.length; index++) {
    const { snapshot: after, orderingLimitation, changes, incomparableReasons: reasons, earlierEndpoint } = timeline[index]!;
    const before = earlierEndpoint?.snapshot ?? timeline[index - 1]?.snapshot;
    if (!before) continue;
    if (orderingLimitation) {
      limitedPairs++;
      observations.push({ label: 'Snapshot order', state: 'unknown', detail: orderingLimitation,
        source: `${before.id} / ${after.id}`, observedAt: normalizeExplicitIsoTimestamp(after.capturedAt), hostname: record.domain });
      continue;
    }
    orderedPairs++;
    if (reasons.length) {
      limitedPairs++;
      observations.push({ label: 'Comparison coverage', state: 'partial',
        detail: `Some fields are not comparable: ${reasons.map(reason => ({
          'observation-context': 'different hostname or selected-page context',
          'scan-depth': 'different collection depth',
          'collection-quality': 'missing registration values or publisher attribution, or incomplete page/favicon collection',
          'risk-model': 'different or unknown risk model',
          'opportunity-model': 'different or unknown opportunity model',
          other: 'other differences outside the compared fields',
        })[reason]).join('; ')}. These gaps do not establish activation, disappearance or resolution.`,
        source: `${before.source} ${before.id} → ${after.source} ${after.id}`, observedAt: after.capturedAt,
        hostname: reasons.length === 1 && reasons[0] === 'collection-quality' && casePublicationDifferences(before, after).length
          ? record.domain : after.observationHostname ?? record.domain });
    }
    const publications = casePublicationDifferences(before, after).map(({ field, label }) => ({
      field, label, before: before[field], after: after[field],
    }));
    for (const change of [...(changes ?? []), ...publications]) {
      const category = family(change.field); if (!category) continue;
      const contextual = !('tone' in change);
      const prompt = contextual ? null : domainTransitionReview(change.field, change.before, change.after);
      if (prompt) prompts.add(prompt);
      const windows = declared.expectedChanges.filter(row => row.family === category && Date.parse(row.start) <= Date.parse(after.capturedAt)
        && Date.parse(row.end) >= Date.parse(earlierEndpoint?.at ?? before.capturedAt));
      observations.push({ label: `${category} · ${change.label}`, state: contextual ? 'partial' : 'changed',
        detail: `${contextual ? 'Reported values only; publisher identity is unavailable. ' : ''}${JSON.stringify(change.before)} → ${JSON.stringify(change.after)}${windows.length ? ` · Overlaps ${windows.length} analyst-declared expected-change window(s); not automatically approved.` : ''}`,
        source: `${before.source} ${before.id} → ${after.source} ${after.id}`, observedAt: after.capturedAt,
        hostname: caseEvidenceFieldScope(change.field) === 'registration' ? record.domain : after.observationHostname ?? null });
    }
  }
  for (const pin of record.evidencePins.filter(pin => pin.certificateObservation)) {
    observations.push({ label: `Retained certificate · ${pin.label}`, state: pin.completeness === 'complete' && pin.truncated !== true ? 'observed' : 'partial', detail: pin.value,
      source: `${pin.source} · pin ${pin.id}`, observedAt: pin.observedAt, hostname: pin.observationHostname ?? null });
  }
  for (const row of declared.expectedChanges) observations.push({ label: `Expected ${row.family} change`, state: 'reported', detail: `${row.start} – ${row.end} · ${row.reason}`, source: 'Analyst declaration', observedAt: null, hostname: record.domain });
  for (const row of declared.retiredDependencies) observations.push({ label: `Declared retired ${row.family} dependency`, state: 'reported', detail: `${row.asset} depended on ${row.dependency}. Check whether owned configuration still references it.`, source: row.source, observedAt: row.retiredAt, hostname: row.dependency });
  for (const row of declared.registrationBoundaries) {
    const earlier = snapshots.filter(snapshot => Date.parse(snapshot.capturedAt) < Date.parse(row.occurredAt)).length;
    const later = snapshots.filter(snapshot => Date.parse(snapshot.capturedAt) >= Date.parse(row.occurredAt)).length;
    observations.push({ label: boundaryLabel(row.kind), state: 'reported',
      detail: `${row.rationale} Retained snapshots before this declared boundary: ${earlier}; at or after: ${later}. This partitions observation times for review, not verified ownership or registration epochs.`,
      source: `${row.source} · snapshots: ${row.snapshotIds.join(', ') || 'none'} · evidence pins: ${row.evidencePinIds.join(', ') || 'none'}`, observedAt: row.occurredAt, hostname: record.domain });
  }
  if (declared.registrationBoundaries.length) prompts.add('Review earlier assertions, exceptions and response baselines against each declared registration boundary. Earlier evidence and open follow-ups remain unchanged; only a deliberate analyst update can revise a decision.');
  const certificateCount = observations.filter(row => row.label.startsWith('Retained certificate')).length;
  return { schema: CONTEXT_REVIEW_SCHEMA, version: CONTEXT_REVIEW_VERSION, kind: 'domain_history', reviewedAt, title: DOMAIN_HISTORY_REVIEW_TITLE, state: orderedPairs < 1 || limitedPairs > 0 ? 'partial' : 'reviewed',
    summary: `Retained snapshots: ${snapshots.length}; time-ordered pairs: ${orderedPairs}; limited pairs: ${limitedPairs}; certificate pins: ${certificateCount}; declared retired dependencies: ${declared.retiredDependencies.length}.${declarationVersion === 2 ? ` Analyst-declared registration boundaries: ${declared.registrationBoundaries.length}.` : ''}`, observations,
    nextSteps: [...prompts, 'Review changed registration, DNS, mail and web evidence against declared maintenance windows.', 'Recheck owned references to retired dependencies before changing configuration; preserve evidence of legitimate transfers or rebrands.',
      ...(declared.retiredDependencies.length ? RETIRED_DEPENDENCY_REVIEW_STEPS : [])],
    limitations: ['This review uses retained Case evidence, not fresh collection. Missing or incompatible fields are not compared.', 'Certificate pins retain their own source and completeness; they are not equivalent to live TLS observations.', 'Changes and retired dependencies do not establish ownership transfer, malicious repurposing or takeover availability.',
      ...(declarationVersion === 2 ? ['Registration boundaries are analyst declarations linked to retained records, not independently verified deletion, re-registration or ownership events. Expiry and registrar changes do not establish those events.'] : [])] };
}
