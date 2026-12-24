// Read-only composition for a small, explicitly selected set of owned domains and
// service hostnames. It reuses the single-domain rehearsal reader and its strict
// row engine; it never queries, changes DNS or infers ownership or rollback.
import { canonicalIpAddress } from '../contracts/ip-address.mts';
import { canonicalMxRecord } from '../evidence/domain-control-runtime.mts';
import { compareMxValues, lookupMxObservation, validNullMxSet } from '../evidence/dns-query-outcome.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { MAX_REHEARSAL_RECORDS } from '../interchange/dns-change-rehearsal.mts';
import {
  dnsChangeHostname,
  readDnsChangePlanInputs,
  reviewDnsChange,
  reviewDnsChangeMx,
  type DnsChangeObservation,
  type DnsChangeRowState,
} from './dns-change-verification.mts';

export const MAX_MIGRATION_SUBJECTS = 12;
export const MAX_MIGRATION_LOOKUPS = 24;

type Fields = Record<string, unknown>;
const object = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const later = (left: string | null, right: string | null) => left !== null && right !== null && Date.parse(left) > Date.parse(right);

type AddressRow = { hostname: string; addresses: string[]; complete?: boolean };

function addressRows(value: unknown, observed = false): AddressRow[] {
  if (value === undefined) return [];
  const invalid = 'The rehearsal contains incomplete or invalid service addresses.';
  if (!Array.isArray(value) || value.length > MAX_REHEARSAL_RECORDS) throw new TypeError(invalid);
  const byHost = new Map<string, AddressRow>();
  for (const item of value) {
    const row = object(item);
    const host = dnsChangeHostname(row.hostname);
    if (!host || !Array.isArray(row.addresses) || (!observed && !row.addresses.length)
      || row.addresses.length > MAX_REHEARSAL_RECORDS) throw new TypeError(invalid);
    const values = row.addresses.map(canonicalIpAddress);
    if (!values.every((address): address is string => Boolean(address))) throw new TypeError(invalid);
    const addresses = [...new Set(values)].sort(compare);
    const prior = byHost.get(host);
    const qualified = observed && (row.aComplete !== undefined || row.aaaaComplete !== undefined);
    if (qualified && (typeof row.aComplete !== 'boolean' || typeof row.aaaaComplete !== 'boolean')) throw new TypeError(invalid);
    // An older empty array cannot establish that both queries returned no data.
    let complete: boolean | undefined;
    if (qualified) complete = row.aComplete === true && row.aaaaComplete === true;
    else if (!addresses.length) complete = false;
    if (prior && (prior.addresses.join(' ') !== addresses.join(' ') || prior.complete !== complete)) {
      throw new TypeError(`The rehearsal contains conflicting service addresses for ${host}. Supply one address set per hostname.`);
    }
    byHost.set(host, { hostname: host, addresses, ...(complete === undefined ? {} : { complete }) });
  }
  return [...byHost.values()];
}

function mxSet(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_REHEARSAL_RECORDS) return null;
  const values = value.map(item => { try { return typeof item === 'string' ? canonicalMxRecord(item) : ''; } catch { return ''; } });
  return values.every(Boolean) && validNullMxSet(values) ? [...new Set(values)].sort(compareMxValues) : null;
}

/**
 * Read one supported rehearsal export with the single-domain reader, then the
 * extra before/after values a migration review needs. Explicit rehearsal
 * blockers apply even when the later observations match the proposed values.
 */
export function readDnsMigrationPlan(raw: string) {
  const { plan, before, proposed, blocked } = readDnsChangePlanInputs(raw);
  const beforeMx = mxSet(before.mx);
  const qualification = (value: unknown) => {
    if (value === undefined) return plan.baselineComplete;
    if (typeof value !== 'boolean') throw new TypeError('The rehearsal has an invalid baseline qualification.');
    return value;
  };
  const dsComplete = qualification(before.dsComplete);
  const mxComplete = qualification(before.mxComplete);
  const nsComplete = qualification(before.nsComplete);
  function emptyAt(value: unknown, records: readonly string[] | null, complete: boolean) {
    if (value === undefined) return null;
    const at = normalizeExplicitIsoTimestamp(value);
    if (!at || later(at, plan.generatedAt) || !complete || records?.length !== 0) {
      throw new TypeError('The rehearsal has inconsistent evidence for an empty DNS answer.');
    }
    return at;
  }
  const spki = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : null;
  const certificate = {
    change: proposed.certificateKeyChange === 'rotate' ? 'rotate' as const : proposed.certificateKeyChange === 'unchanged' ? 'unchanged' as const : 'unknown' as const,
    replacementReady: proposed.certificateReplacementReady === true,
    beforeSpkiSha256: spki(before.tlsSpkiSha256),
    plannedSpkiSha256: spki(proposed.tlsSpkiSha256),
  };
  // The overall review state also includes optional, unplanned inputs. Only
  // explicit blockers and invalid intent prevent the migration checks here.
  const invalidRotation = certificate.change === 'rotate' && (!certificate.replacementReady || !certificate.plannedSpkiSha256
    || certificate.plannedSpkiSha256 === certificate.beforeSpkiSha256);
  const blocker: MigrationPrerequisite | null = plan.intendedMx === null ? 'invalid_mx'
    : certificate.change === 'unknown' || invalidRotation ? 'invalid_certificate_change'
      : blocked ? 'rehearsal_blocked' : null;
  return {
    ...plan,
    blocker,
    beforeMx,
    nsComplete,
    dsComplete,
    mxComplete,
    dsEmptyAt: emptyAt(before.dsEmptyAt, plan.registryDs, dsComplete),
    mxNoDataAt: emptyAt(before.mxNoDataAt, beforeMx, mxComplete),
    mxRequested: Boolean(plan.intendedMx?.length),
    beforeCriticalAddresses: addressRows(before.criticalAddresses, true),
    plannedCriticalAddresses: addressRows(proposed.criticalAddresses),
    certificate,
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
  rehearsal_blocked: 'Resolve the blocked checks in the rehearsal and select the updated plan.',
  invalid_mx: 'Correct the intended MX records in the rehearsal. A Null MX record (0 .) must stand alone.',
  invalid_certificate_change: 'Check the certificate change in the rehearsal. Rotation needs a different key fingerprint and a confirmed replacement.',
  rehearsal_baseline_incomplete: 'The rehearsal baseline was incomplete. Retain a complete before-change observation and rehearse again.',
  later_observation_needed: 'Select a saved Lookup of the exact subject whose source measurement is after the rehearsal and no later than the file and this review.',
  conflicting_observations: 'Selected Lookups measured at the same time disagree, so neither establishes the observed state.',
  dependency_unverified: 'A required dependency was not verified by the supplied observations.',
  dependency_differs: 'A required dependency differs from the intended state.',
  parent_rehearsal_needed: 'The parent domain needs its own selected rehearsal before this service hostname can be checked.',
  intended_addresses_not_planned: 'The parent rehearsal does not name intended addresses for this service hostname.',
  planned_host_not_selected: 'Select each planned hostname under this domain or correct the rehearsal if it belongs elsewhere.',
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
  content: (item: T) => string, floor: string, reviewAt: string): Selection<T> & { eligible: T[] } {
  const eligible = items.filter(item => {
    const at = measured(item);
    return at !== null && later(at, floor) && !later(at, reviewAt) && (item.exportedAt === null || !later(at, item.exportedAt));
  });
  if (!eligible.length) return { chosen: null, conflict: false, ineligible: items.length, eligible };
  const latest = Math.max(...eligible.map(item => Date.parse(measured(item)!)));
  const cohort = eligible.filter(item => Date.parse(measured(item)!) === latest);
  const conflict = new Set(cohort.map(content)).size > 1;
  return { chosen: conflict ? null : cohort[0]!, conflict, ineligible: items.length - eligible.length, eligible };
}

function selectDomainEvidence(plan: DnsMigrationPlan, observations: readonly DnsChangeObservation[], floor: string, reviewAt: string): Selection<DnsChangeObservation> {
  type Sample<T> = { index: number; exportedAt: string | null; value: T };
  const eligible = new Set<number>();
  let conflict = false;

  // Qualify each measurement against its own file before combining rows.
  // There is no common file timestamp. An incomplete newer answer still
  // supersedes a complete older one, but cannot establish a match.
  function latest<T extends { observedAt: string | null }>(samples: Sample<T>[]): T | null {
    const selection = selectMeasured(samples, sample => sample.value.observedAt, sample => JSON.stringify(sample.value), floor, reviewAt);
    for (const sample of selection.eligible) eligible.add(sample.index);
    conflict ||= selection.conflict;
    return selection.chosen?.value ?? null;
  }

  const absent = { values: null, observedAt: null, complete: false };
  const samplesFor = <T,>(read: (file: DnsChangeObservation) => T) =>
    observations.map((file, index) => ({ index, exportedAt: file.exportedAt, value: read(file) }));
  const registryNs = latest(samplesFor(file => file.registryNs)) ?? absent;
  const registryDs = plan.dsRequested ? latest(samplesFor(file => file.registryDs)) ?? absent : absent;
  // The MX projection carries the resolver's exact hostname, even when
  // no MX records are present. Registry data can also come from a child
  // Lookup, but that child's resolver clock does not belong to the apex.
  const exactResolver = ({ index }: { index: number }) => observations[index]!.mx.hostname === plan.domain;
  const recursiveNs = latest(samplesFor(file => file.recursiveNs).filter(exactResolver)) ?? absent;
  const mx = plan.mxRequested ? latest(samplesFor(file => file.mx).filter(exactResolver)) : null;

  // Keep different sampled addresses separate. A later answer from another
  // address must not clear a disagreement or an unreachable sample.
  type Attempt = DnsChangeObservation['authorities'][number][1][number];
  const servers = new Map<string, Map<string, Sample<Attempt>[]>>();
  for (const [index, file] of observations.entries()) for (const [server, attempts] of file.authorities) {
    const addresses = servers.get(server) ?? new Map<string, Sample<Attempt>[]>();
    for (const value of attempts) {
      const key = value.address ?? '';
      const samples = addresses.get(key) ?? [];
      samples.push({ index, exportedAt: file.exportedAt, value });
      addresses.set(key, samples);
    }
    servers.set(server, addresses);
  }
  const authorities: DnsChangeObservation['authorities'] = [];
  for (const server of [...servers.keys()].sort(compare)) {
    const addresses = servers.get(server)!;
    const attempts: Attempt[] = [];
    for (const address of [...addresses.keys()].sort(compare)) {
      const samples = addresses.get(address)!;
      const value = latest(samples);
      if (value) attempts.push(value);
      else {
        // Preserve the reason for a missing direct sample without its answer.
        const future = samples.map(sample => sample.value.observedAt).filter((at): at is string => later(at, reviewAt)).sort()[0];
        if (future) attempts.push({ ...absent, observedAt: future, address: address || null });
      }
    }
    authorities.push([server, attempts]);
  }
  const chosen = !conflict && eligible.size ? {
    domain: plan.domain, exportedAt: null, registryNs, registryDs, recursiveNs, authorities,
    mx: mx ?? lookupMxObservation(null, plan.domain),
  } : null;
  return { chosen, conflict, ineligible: observations.length - eligible.size };
}

const AFTER_REVIEW = 'Measured after this review time; not assessed.';

/**
 * Reuse the single-domain row rules, then qualify every contributing source
 * against the review time as well: a source measured after the review is not
 * evidence for it, whatever the file's own time.
 */
function domainChecks(plan: DnsMigrationPlan, observation: DnsChangeObservation, floor: string, reviewAt: string, rollback = false): MigrationCheck[] {
  const { verification } = reviewDnsChange({ ...plan, generatedAt: floor }, observation, rollback ? 'previous' : 'planned');
  const qualify = (check: MigrationCheck): MigrationCheck => check.observedAt !== null && later(check.observedAt, reviewAt) && check.state !== 'not_planned'
    ? { ...check, state: 'not_verified', observed: null, detail: AFTER_REVIEW } : check;
  const checks: MigrationCheck[] = verification.rows.map(row => qualify({
    dependency: row.record === 'DS' ? 'dnssec' : 'delegation', source: row.source, record: row.record,
    intended: row.planned, observed: row.observed, observedAt: row.observedAt, state: row.state, required: row.required,
    detail: rollback && row.required && row.record === 'DS' && !row.planned
      ? 'The previous DS set was not established by the rehearsal.' : row.detail,
  }));
  if (rollback && !plan.nsComplete) {
    for (const [index, check] of checks.entries()) {
      if (check.record !== 'NS') continue;
      checks[index] = { ...check, state: 'not_verified', intended: null, detail: 'The previous nameserver set was incomplete.' };
    }
  }
  if (plan.mxRequested) {
    const mx = reviewDnsChangeMx({ ...plan, generatedAt: floor }, observation, { rollbackToNoData: rollback && Boolean(plan.mxNoDataAt) });
    checks.push(qualify({ dependency: 'mail', source: mx.source, record: 'MX', intended: mx.intended, observed: mx.observed, observedAt: mx.observedAt,
      state: mx.state, required: true, detail: rollback && !mx.intended ? 'The previous MX set was not established by the rehearsal.' : mx.detail }));
  }
  return checks;
}

/** Compare one expected key with the exact host's complete observed TLS public-key digest. */
function certificateCheck(expected: string | null, hostname: string, observations: readonly MigrationTlsObservation[], floor: string, reviewAt: string, label: string): MigrationCheck {
  const exact = observations.filter(item => item.hostname === hostname);
  const selected = selectMeasured(exact, item => item.observedAt, item => item.spkiSha256 ?? '', floor, reviewAt);
  const observed = selected.chosen?.spkiSha256 ?? null;
  let state: MigrationCheckState = 'not_verified';
  let detail = '';
  if (!expected) {
    detail = `The rehearsal does not name ${label}.`;
  } else if (selected.conflict) {
    detail = 'Saved Lookups measured at the same time report different keys.';
  } else if (!selected.chosen) {
    state = 'observation_needed';
    detail = `Select a saved Lookup with a TLS observation of ${hostname} measured after the change.`;
  } else if (observed === null) {
    detail = 'The TLS observation was partial, failed or had no readable public-key digest.';
  } else {
    state = observed === expected ? 'matches' : 'differs';
  }
  return {
    dependency: 'certificate',
    source: selected.chosen ? `TLS public key · ${selected.chosen.sourceLabel}` : 'TLS public key',
    record: 'SPKI SHA-256',
    intended: expected ? [expected] : null,
    observed: observed ? [observed] : null,
    observedAt: selected.chosen?.observedAt ?? null,
    state,
    required: true,
    detail,
  };
}

function blocking(checks: readonly MigrationCheck[]): MigrationPrerequisite | null {
  const required = checks.filter(check => check.required);
  if (required.some(check => check.state === 'differs')) return 'dependency_differs';
  if (required.some(check => check.state !== 'matches')) return 'dependency_unverified';
  return null;
}

function serviceCheck(intended: readonly string[] | null, selected: Selection<MigrationServiceObservation>): MigrationCheck {
  const observation = selected.chosen;
  const base = {
    dependency: 'service' as const, source: observation ? `Recursive resolver · ${observation.sourceLabel}` : 'Recursive resolver',
    record: 'A and AAAA', intended, observed: null, observedAt: observation?.observedAt ?? null, required: true,
  };
  if (!intended) return { ...base, state: 'not_verified', detail: 'The previous A and AAAA answers were not both established.' };
  if (selected.conflict) return { ...base, state: 'not_verified', detail: 'Saved Lookups measured at the same time report different addresses.' };
  if (!observation) return { ...base, state: 'observation_needed', detail: 'Select a later measurement of this exact hostname.' };

  // Both families belong to the same service. A known difference still
  // matters when the other family is missing, but a match requires both.
  const { a, aaaa } = observation;
  const differs = (['a', 'aaaa'] as const).some(family => {
    const values = observation[family];
    if (values === null) return false;
    const expected = intended.filter(address => address.includes(':') === (family === 'aaaa'));
    return values.length !== expected.length || values.some(value => !expected.includes(value));
  });
  const complete = a !== null && aaaa !== null;
  return {
    ...base,
    observed: complete ? [...a, ...aaaa].sort(compare) : null,
    state: differs ? 'differs' : complete ? 'matches' : 'not_verified',
    detail: complete ? '' : 'A match requires complete A and AAAA answers, including explicit no-data results.',
  };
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
  if (input.domains.length > MAX_MIGRATION_SUBJECTS || input.services.length > MAX_MIGRATION_LOOKUPS
    || input.domains.some(item => item.later.length > MAX_MIGRATION_LOOKUPS || (item.tls?.length ?? 0) > MAX_MIGRATION_LOOKUPS)) {
    throw new TypeError(`Select up to ${MAX_MIGRATION_LOOKUPS} saved Lookups for this review.`);
  }
  const names = input.subjects.map(subject => subject.hostname);
  if (new Set(names).size !== names.length || names.some(name => !dnsChangeHostname(name))) throw new TypeError('Subjects must be unique exact hostnames.');
  for (const subject of input.subjects) {
    if (subject.role === 'domain' && subject.parent !== subject.hostname) throw new TypeError('A domain subject is its own parent.');
    if (subject.role === 'service_hostname' && (!subject.hostname.endsWith(`.${subject.parent}`) || !input.subjects.some(other => other.role === 'domain' && other.hostname === subject.parent)))
      throw new TypeError('A service hostname must belong to a selected domain.');
  }
  const evidence = new Map<string, MigrationDomainEvidence>();
  for (const item of input.domains) {
    const claim = normalizeExplicitIsoTimestamp(item.rollbackClaimedAt);
    if (item.rollbackClaimedAt !== null && (!claim || !item.plan || !later(claim, item.plan.generatedAt) || later(claim, generatedAt))) {
      throw new TypeError(`Enter a rollback time for ${item.domain} after its rehearsal and no later than this review, with an explicit timezone.`);
    }
    evidence.set(item.domain, { ...item, rollbackClaimedAt: claim });
  }
  if (evidence.size !== input.domains.length || input.domains.some(item => item.plan && item.domain !== item.plan.domain)) {
    throw new TypeError('Supply one rehearsal for each exact domain.');
  }
  // Only a validated empty answer carries its own measurement time. The rehearsal time is never used in its place.
  const retainedBefore = (plan: DnsMigrationPlan, field: string, values: readonly string[], source: string, emptyLabel = 'none retained', emptyAt: string | null = null) =>
    ({ field, values, emptyLabel, source: `Retained in the rehearsal (${source}); ${emptyAt ? `measured ${emptyAt}` : 'original capture time not carried'}`,
      retainedInRehearsalAt: plan.generatedAt });
  const subjects = [...input.subjects].sort((left, right) => compare(left.hostname, right.hostname)).map(subject => {
    const domain = evidence.get(subject.parent) ?? null;
    const plan = domain?.plan ?? null;
    const rollbackAt = domain?.rollbackClaimedAt ?? null;
    const addressPlan = plan?.plannedCriticalAddresses.find(row => row.hostname === subject.hostname);
    const previous = plan?.beforeCriticalAddresses.find(row => row.hostname === subject.hostname);
    const priorAddresses = plan && previous ? [retainedBefore(plan, 'addresses', previous.addresses, 'critical addresses',
      previous.complete ? 'A and AAAA returned no data' : 'previous answers unverified')] : [];
    const addressSamples = input.services.filter(item => item.hostname === subject.hostname);
    const selectAddresses = (floor: string) => selectMeasured(addressSamples, item => item.observedAt,
      item => JSON.stringify([item.a, item.aaaa]), floor, generatedAt);
    const addressSelection = plan ? selectAddresses(plan.generatedAt) : { chosen: null, conflict: false, ineligible: addressSamples.length };
    const check = addressPlan ? serviceCheck(addressPlan.addresses, addressSelection) : null;
    const rollbackAddress = rollbackAt && previous
      ? serviceCheck((previous.complete ?? plan?.baselineComplete) ? previous.addresses : null, selectAddresses(rollbackAt))
      : null;
    if (subject.role === 'service_hostname') {
      let prerequisite: MigrationPrerequisite | null;
      if (!plan) prerequisite = 'parent_rehearsal_needed';
      else if (plan.blocker) prerequisite = plan.blocker;
      else if (!check) prerequisite = 'intended_addresses_not_planned';
      else if (addressSelection.conflict) prerequisite = 'conflicting_observations';
      else if (!addressSelection.chosen) prerequisite = 'later_observation_needed';
      else prerequisite = blocking([check]);
      return { hostname: subject.hostname, role: subject.role, parent: subject.parent, register: subject.register, unselectedHosts: [],
        knownBefore: { rehearsalRetainedAt: plan?.generatedAt ?? null, baselineComplete: plan?.baselineComplete ?? null,
          values: priorAddresses, desired: [] as MigrationDesiredRow[], desiredConfigured: false, planConsistency: null },
        intended: check ? [check] : [],
        rollback: rollbackAt ? { claimedAt: rollbackAt,
          checks: rollbackAddress ? [rollbackAddress] : [],
          detail: previous ? '' : 'No before-change addresses were retained for this hostname; a rollback cannot be compared.' } : null,
        observationsSupplied: addressSamples.length, ineligibleObservations: addressSelection.ineligible, prerequisite,
        state: prerequisite ? 'blocked' as const : 'supplied_observations_match' as const };
    }
    const unselectedHosts = (plan?.plannedCriticalAddresses ?? [])
      .map(row => row.hostname)
      .filter(host => host !== subject.hostname && !input.subjects.some(other =>
        other.role === 'service_hostname' && other.parent === subject.hostname && other.hostname === host));
    const observations = (domain?.later ?? []).filter(item => item.domain === subject.hostname);
    const tls = domain?.tls ?? [];
    const selected = plan ? selectDomainEvidence(plan, observations, plan.generatedAt, generatedAt) : { chosen: null, conflict: false, ineligible: observations.length };
    const intended = plan && selected.chosen ? domainChecks(plan, selected.chosen, plan.generatedAt, generatedAt) : [];
    if (check) intended.push(check);
    if (plan && plan.certificate.change === 'rotate') intended.push(certificateCheck(plan.certificate.plannedSpkiSha256, subject.hostname, tls, plan.generatedAt, generatedAt, 'a replacement key fingerprint'));
    let rollback = null;
    if (rollbackAt && plan) {
      // Enumerate the servers to display, never use their union as a target.
      const beforeNs = [...new Set([...plan.registryNs, ...plan.recursiveNs])];
      const rollbackPlan = {
        ...plan,
        plannedNs: beforeNs,
        dsRequested: plan.dsRequested || plan.registryDs.length > 0,
        // An unsigned domain with no DS change has no DS check. Its later answer is not read, so it must not be called missing.
        plannedDs: plan.dsComplete && (plan.registryDs.length || plan.dsRequested && plan.dsEmptyAt) ? plan.registryDs : null,
        mxRequested: plan.mxRequested || Boolean(plan.beforeMx?.length),
        intendedMx: plan.mxComplete && (plan.beforeMx?.length || plan.mxNoDataAt) ? plan.beforeMx : null,
      };
      const rollbackSelected = beforeNs.length ? selectDomainEvidence(rollbackPlan, observations, rollbackAt, generatedAt)
        : { chosen: null, conflict: false, ineligible: observations.length };
      const checks = beforeNs.length && rollbackSelected.chosen ? domainChecks(rollbackPlan, rollbackSelected.chosen, rollbackAt, generatedAt, true) : [];
      if (check) checks.push(rollbackAddress ?? serviceCheck(null, selectAddresses(rollbackAt)));
      if (plan.certificate.change === 'rotate') checks.push(certificateCheck(plan.certificate.beforeSpkiSha256, subject.hostname, tls, rollbackAt, generatedAt, 'a retained previous key fingerprint'));
      let detail = '';
      if (!beforeNs.length) detail = 'The rehearsal retained no before-change nameservers; a rollback cannot be compared.';
      else if (rollbackSelected.conflict) detail = MIGRATION_PREREQUISITES.conflicting_observations;
      else if (!rollbackSelected.chosen) detail = 'Select a saved Lookup whose measurement is after the claimed rollback.';
      rollback = { claimedAt: rollbackAt, checks, detail };
    }
    const desiredNs = domain?.desired.nameservers ?? [];
    const planConsistency = !plan ? null : !desiredNs.length ? 'not_configured' as const
      : [...desiredNs].sort(compare).join(' ') === plan.plannedNs.join(' ') ? 'matches' as const : 'differs' as const;
    let prerequisite: MigrationPrerequisite | null;
    if (!plan) prerequisite = 'rehearsal_plan_missing';
    else if (plan.blocker) prerequisite = plan.blocker;
    else if (!plan.baselineComplete) prerequisite = 'rehearsal_baseline_incomplete';
    else if (unselectedHosts.length) prerequisite = 'planned_host_not_selected';
    else if (selected.conflict || (check && addressSelection.conflict)) prerequisite = 'conflicting_observations';
    else if (!selected.chosen) prerequisite = 'later_observation_needed';
    else prerequisite = blocking(intended);
    return { hostname: subject.hostname, role: subject.role, parent: subject.parent, register: subject.register, unselectedHosts,
      knownBefore: {
        rehearsalRetainedAt: plan?.generatedAt ?? null, baselineComplete: plan?.baselineComplete ?? null,
        values: plan ? [
          retainedBefore(plan, 'registry nameservers', plan.registryNs, 'registry RDAP'),
          retainedBefore(plan, 'recursive nameservers', plan.recursiveNs, 'recursive resolver'),
          retainedBefore(plan, 'DS', plan.registryDs, 'registry RDAP', plan.dsEmptyAt ? 'registry reported an unsigned delegation' : undefined, plan.dsEmptyAt),
          ...priorAddresses,
          ...(plan.beforeMx ? [retainedBefore(plan, 'MX', plan.beforeMx, 'resolver', plan.mxNoDataAt ? 'resolver returned no MX data' : undefined, plan.mxNoDataAt)] : []),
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
