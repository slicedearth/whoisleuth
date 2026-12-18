// Read-only composition for a small, explicitly selected set of owned domains and
// service hostnames. It reuses the single-domain rehearsal reader and its strict
// row engine; it never queries, changes DNS or infers ownership or rollback.
import { parseBoundedJsonObject } from '../analysis/bounded-json.mts';
import { canonicalIpAddress } from '../contracts/ip-address.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { canonicalMxRecord } from '../evidence/domain-control-runtime.mts';
import { compareMxValues, validNullMxSet } from '../evidence/dns-query-outcome.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import {
  MAX_DNS_CHANGE_PLAN_BYTES,
  readDnsChangePlan,
  reviewDnsChange,
  reviewDnsChangeMx,
  type DnsChangeObservation,
  type DnsChangeRowState,
} from './dns-change-verification.mts';

export const MAX_MIGRATION_SUBJECTS = 12;
export const MAX_MIGRATION_OBSERVATIONS_PER_SUBJECT = 6;
const MAX_PLAN_ADDRESSES = 32;

type Fields = Record<string, unknown>;
const object = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const later = (left: string | null, right: string | null) => left !== null && right !== null && Date.parse(left) > Date.parse(right);

function hostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) return '';
  const name = value.toLowerCase().replace(/\.$/u, '');
  return isValidAsciiHostname(name) && name.includes('.') ? name : '';
}

function addressRows(value: unknown) {
  if (!Array.isArray(value) || value.length > MAX_PLAN_ADDRESSES) return [];
  return value.map(object).flatMap(row => {
    const host = hostname(row.hostname);
    const addresses = Array.isArray(row.addresses) && row.addresses.length <= MAX_PLAN_ADDRESSES ? row.addresses.map(canonicalIpAddress) : null;
    return host && addresses && addresses.every(Boolean) ? [{ hostname: host, addresses: [...new Set(addresses as string[])].sort(compare) }] : [];
  });
}

function mxSet(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 32) return null;
  const values = value.map(item => { try { return typeof item === 'string' ? canonicalMxRecord(item) : ''; } catch { return ''; } });
  return values.every(Boolean) && validNullMxSet(values) ? [...new Set(values)].sort(compareMxValues) : null;
}

/**
 * Read one supported rehearsal export with the single-domain reader, then the
 * extra before/after values a migration review needs. Unreadable extras stay
 * unknown; they never become empty sets.
 */
export function readDnsMigrationPlan(raw: string) {
  const plan = readDnsChangePlan(raw);
  const document = parseBoundedJsonObject(raw, { label: 'DNS change rehearsal', maximumBytes: MAX_DNS_CHANGE_PLAN_BYTES,
    limits: { maximumDepth: 10, maximumContainerItems: 256 } });
  const before = object(document.observed), proposed = object(document.analystProposed);
  const spki = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : null;
  return {
    ...plan,
    beforeMx: mxSet(before.mx),
    beforeCriticalAddresses: addressRows(before.criticalAddresses),
    plannedCriticalAddresses: addressRows(proposed.criticalAddresses),
    certificate: {
      change: proposed.certificateKeyChange === 'rotate' ? 'rotate' as const : proposed.certificateKeyChange === 'unchanged' ? 'unchanged' as const : 'unknown' as const,
      replacementReady: proposed.certificateReplacementReady === true,
      beforeSpkiSha256: spki(before.tlsSpkiSha256),
      plannedSpkiSha256: spki(proposed.tlsSpkiSha256),
    },
  };
}

export type DnsMigrationPlan = ReturnType<typeof readDnsMigrationPlan>;
export type MigrationDesiredRow = Readonly<{ field: string; state: string; desired: readonly string[]; observed: readonly string[];
  source: string | null; observedAt: string | null }>;
export type MigrationSubject = Readonly<{ hostname: string; role: 'domain' | 'service_hostname'; parent: string;
  register: Readonly<{ classification: string | null; provenance: readonly string[] }> }>;
export type MigrationServiceObservation = Readonly<{ hostname: string; exportedAt: string | null; observedAt: string | null;
  a: readonly string[] | null; aaaa: readonly string[] | null; sourceLabel: string }>;
export type MigrationTlsObservation = Readonly<{ hostname: string | null; exportedAt: string | null; observedAt: string | null;
  spkiSha256: string | null; sourceLabel: string }>;
export type MigrationDomainEvidence = Readonly<{
  domain: string;
  plan: DnsMigrationPlan | null;
  desired: Readonly<{ configured: boolean; nameservers: readonly string[]; tlsSpkiSha256: string | null; updatedAt: string | null; rows: readonly MigrationDesiredRow[] }>;
  later: readonly (DnsChangeObservation & { sourceLabel: string })[];
  tls?: readonly MigrationTlsObservation[];
  rollbackClaimedAt: string | null;
}>;

export const MIGRATION_PREREQUISITES = Object.freeze({
  rehearsal_plan_missing: 'Select a supported DNS change rehearsal for this domain.',
  rehearsal_baseline_incomplete: 'The rehearsal baseline was incomplete. Retain a complete before-change observation and rehearse again.',
  later_observation_needed: 'Select a saved Lookup of the exact subject whose source measurement is after the rehearsal and no later than the file and this review.',
  conflicting_observations: 'Selected Lookups measured at the same time disagree, so neither establishes the observed state.',
  dependency_unverified: 'A required dependency was not verified by the supplied observations.',
  dependency_differs: 'A required dependency differs from the intended state.',
  parent_rehearsal_needed: 'The parent domain needs its own selected rehearsal before this service hostname can be checked.',
  intended_addresses_not_planned: 'The parent rehearsal does not name intended addresses for this service hostname.',
});
export type MigrationPrerequisite = keyof typeof MIGRATION_PREREQUISITES;
export type MigrationCheckState = DnsChangeRowState | 'observation_needed';
type MigrationCheck = Readonly<{ dependency: 'delegation' | 'dnssec' | 'mail' | 'certificate' | 'service'; source: string; record: string;
  intended: readonly string[] | null; observed: readonly string[] | null; observedAt: string | null; state: MigrationCheckState; required: boolean; detail: string }>;

type Selection<T> = Readonly<{ chosen: T | null; conflict: boolean; ineligible: number }>;

/**
 * Choose by the source measurement, not the file time: eligible evidence was
 * measured after the floor, no later than its own saved file and the review.
 * A re-export, an undated or future measurement is ineligible, and tied
 * measurements that disagree establish nothing.
 */
function selectMeasured<T extends { exportedAt: string | null }>(items: readonly T[], measured: (item: T) => string | null,
  content: (item: T) => string, floor: string, reviewAt: string): Selection<T> {
  const eligible = items.filter(item => {
    const at = measured(item);
    return at !== null && later(at, floor) && !later(at, reviewAt) && (item.exportedAt === null || !later(at, item.exportedAt));
  });
  if (!eligible.length) return { chosen: null, conflict: false, ineligible: items.length };
  const latest = Math.max(...eligible.map(item => Date.parse(measured(item)!)));
  const cohort = eligible.filter(item => Date.parse(measured(item)!) === latest);
  const conflict = new Set(cohort.map(content)).size > 1;
  return { chosen: conflict ? null : cohort[0]!, conflict, ineligible: items.length - eligible.length };
}

function domainMeasuredAt(observation: DnsChangeObservation): string | null {
  const times = [observation.registryNs.observedAt, observation.recursiveNs.observedAt].filter((value): value is string => value !== null);
  return times.length ? times.reduce((left, right) => Date.parse(left) >= Date.parse(right) ? left : right) : null;
}

/**
 * Tied observations agree only when they give the same gate result: every row's
 * state, values, measured time and qualification, including MX conflict and
 * completeness. File labels and file times outside the rows do not matter.
 */
const domainContent = (plan: DnsMigrationPlan, floor: string, reviewAt: string) => (observation: DnsChangeObservation) =>
  JSON.stringify(domainChecks(plan, observation, floor, reviewAt));

const AFTER_REVIEW = 'Measured after this review time; not assessed.';

/**
 * Reuse the single-domain row rules, then qualify every contributing source
 * against the review time as well: a source measured after the review is not
 * evidence for it, whatever the file's own time. The file time is unchanged.
 */
function domainChecks(plan: DnsMigrationPlan, observation: DnsChangeObservation, floor: string, reviewAt: string): MigrationCheck[] {
  const { verification } = reviewDnsChange({ ...plan, generatedAt: floor }, observation);
  const qualify = (check: MigrationCheck): MigrationCheck => check.observedAt !== null && later(check.observedAt, reviewAt) && check.state !== 'not_planned'
    ? { ...check, state: 'not_verified', observed: null, detail: AFTER_REVIEW } : check;
  const checks: MigrationCheck[] = verification.rows.map(row => qualify({
    dependency: row.record === 'DS' ? 'dnssec' : 'delegation', source: row.source, record: row.record,
    intended: row.planned, observed: row.observed, observedAt: row.observedAt, state: row.state, required: row.required, detail: row.detail,
  }));
  if (plan.intendedMx?.length) {
    const mx = reviewDnsChangeMx({ ...plan, generatedAt: floor }, observation);
    checks.push(qualify({ dependency: 'mail', source: mx.source, record: 'MX', intended: mx.intended, observed: mx.observed, observedAt: mx.observedAt,
      state: mx.state, required: true, detail: mx.detail }));
  }
  return checks;
}

/** Compare one expected key with the exact host's complete observed TLS public-key digest. */
function certificateCheck(expected: string | null, hostname: string, observations: readonly MigrationTlsObservation[], floor: string, reviewAt: string, label: string): MigrationCheck {
  const exact = observations.filter(item => item.hostname === hostname);
  const selected = selectMeasured(exact, item => item.observedAt, item => item.spkiSha256 ?? '', floor, reviewAt);
  const observed = selected.chosen?.spkiSha256 ?? null;
  const state: MigrationCheckState = !expected ? 'not_verified' : selected.conflict ? 'not_verified' : !selected.chosen ? 'observation_needed'
    : observed === null ? 'not_verified' : observed === expected ? 'matches' : 'differs';
  return { dependency: 'certificate', source: selected.chosen ? `TLS public key · ${selected.chosen.sourceLabel}` : 'TLS public key', record: 'SPKI SHA-256',
    intended: expected ? [expected] : null, observed: observed ? [observed] : null, observedAt: selected.chosen?.observedAt ?? null, state, required: true,
    detail: !expected ? `The rehearsal does not name ${label}.` : selected.conflict ? 'Saved Lookups measured at the same time report different keys.'
      : !selected.chosen ? `Select a saved Lookup with a TLS observation of ${hostname} measured after the change.`
        : observed === null ? 'The TLS observation was partial, failed or had no readable public-key digest.' : '' };
}

function blocking(checks: readonly MigrationCheck[]): MigrationPrerequisite | null {
  const required = checks.filter(check => check.required);
  if (required.some(check => check.state === 'differs')) return 'dependency_differs';
  if (required.some(check => check.state !== 'matches')) return 'dependency_unverified';
  return null;
}

const ADDRESS_FAMILIES = (values: readonly string[]) => ({ a: values.filter(value => !value.includes(':')), aaaa: values.filter(value => value.includes(':')) });

function serviceCheck(intended: readonly string[], selected: Selection<MigrationServiceObservation>): MigrationCheck {
  const observation = selected.chosen;
  const families = ADDRESS_FAMILIES(intended);
  const needed = (['a', 'aaaa'] as const).filter(family => families[family].length);
  const comparable = Boolean(observation && needed.length && needed.every(family => observation[family] !== null));
  const observed = comparable ? [...needed.flatMap(family => observation![family]!)].sort(compare) : null;
  // An empty intended set is never compared: an empty answer cannot establish equality.
  const state: MigrationCheckState = !intended.length || selected.conflict ? 'not_verified' : !observation ? 'observation_needed' : !comparable ? 'not_verified'
    : observed!.length === intended.length && observed!.every((value, index) => value === intended[index]) ? 'matches' : 'differs';
  return { dependency: 'service', source: observation ? `Recursive resolver · ${observation.sourceLabel}` : 'Recursive resolver', record: needed.map(family => family.toUpperCase()).join(' and ') || 'Addresses',
    intended, observed, observedAt: observation?.observedAt ?? null, state, required: true,
    detail: !intended.length ? 'No addresses are named for this hostname, so nothing is compared.'
      : selected.conflict ? 'Saved Lookups measured at the same time report different addresses.'
        : !observation ? 'Select a saved Lookup of this exact hostname whose measurement is after the rehearsal.'
          : !comparable ? 'A complete answer for every intended address family was not retained.' : '' };
}

export const DNS_MIGRATION_LIMITATIONS = Object.freeze([
  'This review composes saved and selected observations only. It makes no request, changes no DNS, registry or certificate setting and is not a change approval.',
  'Brand roles are analyst-authored classifications. Authority, registry publication or a matching record does not establish ownership or control.',
  'Evidence is chosen by its source measurement time, not the saved file time. A re-export, an undated or future measurement, or disagreeing samples measured together establish nothing.',
  'A match concerns the supplied observation, its source and measurement time. Omitted, partial, stale or unsampled sources remain unverified rather than equal.',
  'Before-change values are those retained in the rehearsal; the rehearsal time is when they were retained, not when they were measured.',
  'A rollback is checked only against retained before-change values, with observations measured after the claimed rollback. An earlier cutover or a partial match is not rollback proof.',
  'Parent referrals and direct parent publication are not queried by an ordinary Lookup; they remain unverified unless separately evidenced.',
] as const);

/** Group by exact subject and keep intended-state and rollback checks apart. */
export function assessDnsMigration(input: Readonly<{ generatedAt: string; subjects: readonly MigrationSubject[];
  domains: readonly MigrationDomainEvidence[]; services: readonly MigrationServiceObservation[] }>) {
  const generatedAt = normalizeExplicitIsoTimestamp(input.generatedAt);
  if (!generatedAt) throw new TypeError('A review time with an explicit timezone is required.');
  if (!input.subjects.length || input.subjects.length > MAX_MIGRATION_SUBJECTS) throw new TypeError(`Select 1 to ${MAX_MIGRATION_SUBJECTS} subjects.`);
  const names = input.subjects.map(subject => subject.hostname);
  if (new Set(names).size !== names.length || names.some(name => !hostname(name))) throw new TypeError('Subjects must be unique exact hostnames.');
  for (const subject of input.subjects) {
    if (subject.role === 'domain' && subject.parent !== subject.hostname) throw new TypeError('A domain subject is its own parent.');
    if (subject.role === 'service_hostname' && (!subject.hostname.endsWith(`.${subject.parent}`) || !input.subjects.some(other => other.role === 'domain' && other.hostname === subject.parent)))
      throw new TypeError('A service hostname must belong to a selected domain.');
  }
  const evidence = new Map(input.domains.map(item => [item.domain, item]));
  const retainedBefore = (plan: DnsMigrationPlan, field: string, values: readonly string[], source: string) =>
    ({ field, values, source: `Retained in the rehearsal (${source}); original capture time not carried`, retainedInRehearsalAt: plan.generatedAt });
  const subjects = [...input.subjects].sort((left, right) => compare(left.hostname, right.hostname)).map(subject => {
    const domain = evidence.get(subject.parent) ?? null;
    const plan = domain?.plan ?? null;
    const rollbackAt = domain?.rollbackClaimedAt ?? null;
    if (subject.role === 'service_hostname') {
      const intended = plan ? plan.plannedCriticalAddresses.find(row => row.hostname === subject.hostname)?.addresses ?? null : null;
      const before = plan ? plan.beforeCriticalAddresses.find(row => row.hostname === subject.hostname)?.addresses ?? null : null;
      const observations = input.services.filter(item => item.hostname === subject.hostname).slice(0, MAX_MIGRATION_OBSERVATIONS_PER_SUBJECT);
      const content = (item: MigrationServiceObservation) => JSON.stringify([item.a, item.aaaa]);
      const selected = plan ? selectMeasured(observations, item => item.observedAt, content, plan.generatedAt, generatedAt) : { chosen: null, conflict: false, ineligible: observations.length };
      const check = intended ? serviceCheck(intended, selected) : null;
      const prerequisite: MigrationPrerequisite | null = !plan ? 'parent_rehearsal_needed' : !intended ? 'intended_addresses_not_planned'
        : selected.conflict ? 'conflicting_observations' : !selected.chosen ? 'later_observation_needed'
          : check!.state === 'differs' ? 'dependency_differs' : check!.state === 'matches' ? null : 'dependency_unverified';
      return { hostname: subject.hostname, role: subject.role, parent: subject.parent, register: subject.register,
        knownBefore: { rehearsalRetainedAt: plan?.generatedAt ?? null, baselineComplete: plan?.baselineComplete ?? null,
          values: before && plan ? [retainedBefore(plan, 'addresses', before, 'critical addresses')] : [], desired: [] as MigrationDesiredRow[], desiredConfigured: false, planConsistency: null },
        intended: check ? [check] : [],
        rollback: rollbackAt ? { claimedAt: rollbackAt,
          checks: before ? [serviceCheck(before, selectMeasured(observations, item => item.observedAt, content, rollbackAt, generatedAt))] : [],
          detail: before ? '' : 'No before-change addresses were retained for this hostname; a rollback cannot be compared.' } : null,
        observationsSupplied: observations.length, ineligibleObservations: selected.ineligible, prerequisite,
        state: prerequisite ? 'blocked' as const : 'supplied_observations_match' as const };
    }
    const observations = (domain?.later ?? []).filter(item => item.domain === subject.hostname).slice(0, MAX_MIGRATION_OBSERVATIONS_PER_SUBJECT);
    const tls = (domain?.tls ?? []).filter(item => item.hostname === subject.hostname).slice(0, MAX_MIGRATION_OBSERVATIONS_PER_SUBJECT);
    const selected = plan ? selectMeasured(observations, domainMeasuredAt, domainContent(plan, plan.generatedAt, generatedAt), plan.generatedAt, generatedAt) : { chosen: null, conflict: false, ineligible: observations.length };
    const intended = plan && selected.chosen ? domainChecks(plan, selected.chosen, plan.generatedAt, generatedAt) : [];
    if (plan && plan.certificate.change === 'rotate') intended.push(certificateCheck(plan.certificate.plannedSpkiSha256, subject.hostname, tls, plan.generatedAt, generatedAt, 'a replacement key fingerprint'));
    let rollback = null;
    if (rollbackAt && plan) {
      const beforeNs = plan.registryNs.length ? plan.registryNs : plan.recursiveNs;
      const rollbackPlan = { ...plan, plannedNs: beforeNs, plannedDs: plan.registryDs.length ? plan.registryDs : null, dsRequested: plan.registryDs.length > 0,
        intendedMx: plan.beforeMx?.length ? plan.beforeMx : null };
      const rollbackSelected = beforeNs.length ? selectMeasured(observations, domainMeasuredAt, domainContent(rollbackPlan, rollbackAt, generatedAt), rollbackAt, generatedAt)
        : { chosen: null, conflict: false, ineligible: observations.length };
      const checks = beforeNs.length && rollbackSelected.chosen ? domainChecks(rollbackPlan, rollbackSelected.chosen, rollbackAt, generatedAt) : [];
      if (plan.certificate.change === 'rotate') checks.push(certificateCheck(plan.certificate.beforeSpkiSha256, subject.hostname, tls, rollbackAt, generatedAt, 'a retained previous key fingerprint'));
      rollback = { claimedAt: rollbackAt, checks,
        detail: !beforeNs.length ? 'The rehearsal retained no before-change nameservers; a rollback cannot be compared.'
          : rollbackSelected.conflict ? MIGRATION_PREREQUISITES.conflicting_observations
            : !rollbackSelected.chosen ? 'Select a saved Lookup whose measurement is after the claimed rollback.' : '' };
    }
    const desiredNs = domain?.desired.nameservers ?? [];
    const planConsistency = !plan ? null : !desiredNs.length ? 'not_configured' as const
      : [...desiredNs].sort(compare).join(' ') === plan.plannedNs.join(' ') ? 'matches' as const : 'differs' as const;
    const prerequisite: MigrationPrerequisite | null = !plan ? 'rehearsal_plan_missing' : !plan.baselineComplete ? 'rehearsal_baseline_incomplete'
      : selected.conflict ? 'conflicting_observations' : !selected.chosen ? 'later_observation_needed' : blocking(intended);
    return { hostname: subject.hostname, role: subject.role, parent: subject.parent, register: subject.register,
      knownBefore: {
        rehearsalRetainedAt: plan?.generatedAt ?? null, baselineComplete: plan?.baselineComplete ?? null,
        values: plan ? [
          retainedBefore(plan, 'registry nameservers', plan.registryNs, 'registry RDAP'),
          retainedBefore(plan, 'recursive nameservers', plan.recursiveNs, 'recursive resolver'),
          retainedBefore(plan, 'DS', plan.registryDs, 'registry RDAP'),
          ...(plan.beforeMx ? [retainedBefore(plan, 'MX', plan.beforeMx, 'resolver')] : []),
          ...(plan.certificate.beforeSpkiSha256 ? [retainedBefore(plan, 'TLS public key', [plan.certificate.beforeSpkiSha256], 'TLS')] : []),
        ] : [],
        desired: domain?.desired.rows ?? [],
        desiredConfigured: domain?.desired.configured ?? false,
        planConsistency,
      },
      intended, rollback, observationsSupplied: observations.length, ineligibleObservations: selected.ineligible, prerequisite,
      state: prerequisite ? 'blocked' as const : 'supplied_observations_match' as const };
  });
  const blocked = subjects.filter(subject => subject.state === 'blocked');
  return {
    generatedAt,
    subjects,
    counts: { subjects: subjects.length, blocked: blocked.length, matching: subjects.length - blocked.length },
    progress: blocked.length ? { state: 'blocked' as const, subject: blocked[0]!.hostname, prerequisite: blocked[0]!.prerequisite! }
      : { state: 'supplied_observations_match' as const, subject: null, prerequisite: null },
    limitations: [...DNS_MIGRATION_LIMITATIONS],
  };
}

export type DnsMigrationAssurance = ReturnType<typeof assessDnsMigration>;
