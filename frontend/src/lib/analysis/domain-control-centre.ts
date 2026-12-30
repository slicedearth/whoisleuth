import type { BrandProfile, DesiredPostureBaseline } from './brand-profile-model.ts';
import { brandPostureObservationContext, currentDesiredPostureObservation, desiredPostureObservations } from './brand-profile-model.ts';
import { admitRetainedPostureRecords, buildDesiredPostureComparisonsFromObservation, type RetainedPostureRecordAdmission } from './owned-domain-posture-review.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { canonicalPostureRecords, domainControlRecordMode } from '../../../../packages/evidence/domain-control-runtime.mts';
import { describeNameserverDependencies, nameserverParentSummary } from '../../../../packages/analysis/nameserver-dependencies.mts';
import { DOMAIN_CONTROL_RECORD_LIST_FIELDS } from '../../../../packages/contracts/domain-control-manifest.mts';

export type DomainControlCentreRow = Readonly<{
  domain: string;
  baseline: DesiredPostureBaseline | null;
  baselineFields: number;
  latestObservationAt: string | null;
  observationLimitation: string | null;
  nameserverPreflight: 'aligned' | 'configured' | 'drift' | 'incomplete' | 'not_configured' | 'observed';
  /** What the domain's nameserver names have in common. Their addresses are not kept, so shared addresses stay unknown. */
  nameserverNames: Readonly<{ basis: 'expected' | 'retained'; summary: string }> | null;
  activeWindow: DesiredPostureBaseline['approvedChangeWindows'][number] | null;
  nextWindow: DesiredPostureBaseline['approvedChangeWindows'][number] | null;
}>;

export type DomainControlConcentration = Readonly<{
  kind: 'nameserver_set' | 'recovery_dependency';
  label: string;
  domains: readonly string[];
}>;

export type DomainControlCentre = Readonly<{
  rows: readonly DomainControlCentreRow[];
  concentrations: readonly DomainControlConcentration[];
  counts: Readonly<{
    domains: number;
    baselines: number;
    retainedObservations: number;
    plannedOrActiveChanges: number;
    retiringOrRetired: number;
  }>;
}>;

function nameserverPreflight(profile: BrandProfile, baseline: DesiredPostureBaseline | null, now: string): DomainControlCentreRow['nameserverPreflight'] {
  if (!baseline) return 'not_configured';
  if (domainControlRecordMode(baseline, 'nameservers') === 'unconfigured') return 'not_configured';
  if (!desiredPostureObservations(baseline).length) return 'configured';
  const latest = currentDesiredPostureObservation(baseline);
  const comparison = buildDesiredPostureComparisonsFromObservation(baseline, latest.observation, now, {
    context: brandPostureObservationContext(profile, baseline.domain), limitation: latest.limitation,
  }).find((item) => item.field === 'nameservers');
  return comparison?.state === 'aligned' ? 'aligned' : comparison?.state === 'drift' ? 'drift' : comparison?.state === 'observed' ? 'observed' : 'incomplete';
}

function baselineFieldCount(baseline: DesiredPostureBaseline): number {
  return [
    ...DOMAIN_CONTROL_RECORD_LIST_FIELDS.map((field) => domainControlRecordMode(baseline, field) !== 'unconfigured'),
    baseline.tlsIssuer,
    baseline.tlsSanPatterns.length,
    baseline.tlsSpkiSha256,
    baseline.registrarLock !== 'unconfigured',
    baseline.renewalReviewAt,
    baseline.zoneIntent !== 'unconfigured',
    baseline.recoveryDependency,
  ].filter(Boolean).length;
}

function concentrationGroups(profile: BrandProfile): DomainControlConcentration[] {
  const groups = new Map<string, { kind: DomainControlConcentration['kind']; label: string; domains: string[] }>();
  for (const baseline of profile.desiredPostureBaselines) {
    if (baseline.nameservers.length) {
      const label = [...baseline.nameservers].sort().join(' · ');
      const key = `nameserver_set:${label.toLowerCase()}`;
      const group = groups.get(key) ?? { kind: 'nameserver_set', label, domains: [] };
      group.domains.push(baseline.domain);
      groups.set(key, group);
    }
    if (baseline.recoveryDependency) {
      const label = baseline.recoveryDependency;
      const key = `recovery_dependency:${label.toLowerCase()}`;
      const group = groups.get(key) ?? { kind: 'recovery_dependency', label, domains: [] };
      group.domains.push(baseline.domain);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .filter((group) => group.domains.length > 1)
    .sort((left, right) => right.domains.length - left.domains.length || left.label.localeCompare(right.label));
}

export function buildDomainControlCentre(profile: BrandProfile, nowValue = new Date().toISOString()): DomainControlCentre {
  const now = Date.parse(normalizeExplicitIsoTimestamp(nowValue) ?? '');
  const rows = profile.officialDomains.map((domain) => {
    const baseline = profile.desiredPostureBaselines.find((item) => item.domain === domain) ?? null;
    const windows = [...(baseline?.approvedChangeWindows ?? [])].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    const activeWindow = windows.find((window) => Date.parse(window.startsAt) <= now && now <= Date.parse(window.endsAt)) ?? null;
    const nextWindow = windows.find((window) => Date.parse(window.startsAt) > now) ?? null;
    const latest = baseline ? currentDesiredPostureObservation(baseline) : null;
    return Object.freeze({
      domain,
      baseline,
      baselineFields: baseline ? baselineFieldCount(baseline) : 0,
      latestObservationAt: latest?.observation?.observedAt ?? null,
      observationLimitation: latest?.limitation ?? null,
      nameserverPreflight: nameserverPreflight(profile, baseline, nowValue),
      nameserverNames: nameserverNames(profile, domain, baseline, nowValue),
      activeWindow,
      nextWindow,
    });
  });
  return Object.freeze({
    rows: Object.freeze(rows),
    concentrations: Object.freeze(concentrationGroups(profile)),
    counts: Object.freeze({
      domains: rows.length,
      baselines: rows.filter((row) => row.baseline).length,
      retainedObservations: rows.filter((row) => row.baseline && desiredPostureObservations(row.baseline).length).length,
      plannedOrActiveChanges: rows.filter((row) => row.activeWindow || row.nextWindow || row.baseline?.lifecycle === 'change_planned').length,
      retiringOrRetired: rows.filter((row) => row.baseline?.lifecycle === 'retiring' || row.baseline?.lifecycle === 'retired').length,
    }),
  });
}

/** Upper bound on nameserver choices offered by the read-only dependency preview. */
export const MAX_NAMESERVER_DEPENDENCY_OPTIONS = 200;

export type NameserverDependencyDeclaration = 'includes' | 'excludes' | 'not_declared' | 'unreadable';
export type NameserverDependencyRetained = 'includes' | 'excludes' | 'unassessed';

export type NameserverDependencyRow = Readonly<{
  domain: string;
  /** Analyst-authored intent for this domain's nameservers. */
  declaration: NameserverDependencyDeclaration;
  /** The retained answer, only when the existing comparison admission accepts it. */
  retained: NameserverDependencyRetained;
  evidence: RetainedPostureRecordAdmission;
}>;

export type NameserverDependencyPreview = Readonly<{
  nameserver: string;
  rows: readonly NameserverDependencyRow[];
  counts: Readonly<{ declared: number; retainedIncludes: number; retainedExcludes: number; unassessed: number }>;
}>;

function declaredNameservers(baseline: DesiredPostureBaseline | null): Readonly<{ state: 'declared' | 'not_declared' | 'unreadable'; records: readonly string[] }> {
  if (!baseline) return { state: 'not_declared', records: [] };
  const mode = domainControlRecordMode(baseline, 'nameservers');
  if (mode === 'unconfigured' || mode === 'observe_only') return { state: 'not_declared', records: [] };
  if (mode === 'expect_none') return { state: 'declared', records: [] };
  const records = canonicalPostureRecords('nameservers', baseline.nameservers);
  return records ? { state: 'declared', records } : { state: 'unreadable', records: [] };
}

function retainedNameservers(profile: BrandProfile, domain: string, baseline: DesiredPostureBaseline | null, now: string): RetainedPostureRecordAdmission {
  const latest = baseline ? currentDesiredPostureObservation(baseline) : null;
  return admitRetainedPostureRecords('nameservers', latest?.observation ?? null, now, {
    context: brandPostureObservationContext(profile, domain), limitation: latest?.limitation ?? null,
  });
}

function nameserverNames(profile: BrandProfile, domain: string, baseline: DesiredPostureBaseline | null, now: string): DomainControlCentreRow['nameserverNames'] {
  const expected = declaredNameservers(baseline).records;
  const names = expected.length ? expected : retainedNameservers(profile, domain, baseline, now).records ?? [];
  if (!names.length) return null;
  const dependencies = describeNameserverDependencies(names.map((nameserver) => ({ nameserver, addresses: [] })));
  return Object.freeze({ basis: expected.length ? 'expected' : 'retained', summary: nameserverParentSummary(dependencies) });
}

/** Canonical nameservers named by valid declarations or admitted retained answers, bounded for display. */
export function nameserverDependencyOptions(profile: BrandProfile, nowValue = new Date().toISOString()): Readonly<{ options: readonly string[]; omitted: number }> {
  const names = new Set<string>();
  for (const domain of profile.officialDomains) {
    const baseline = profile.desiredPostureBaselines.find((item) => item.domain === domain) ?? null;
    for (const name of declaredNameservers(baseline).records) names.add(name);
    for (const name of retainedNameservers(profile, domain, baseline, nowValue).records ?? []) names.add(name);
  }
  const sorted = [...names].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  return Object.freeze({ options: Object.freeze(sorted.slice(0, MAX_NAMESERVER_DEPENDENCY_OPTIONS)), omitted: Math.max(0, sorted.length - MAX_NAMESERVER_DEPENDENCY_OPTIONS) });
}

/**
 * Which official domains name one nameserver in expected settings, and which
 * retained answers include it. Unadmitted evidence stays unassessed; nothing
 * here is a provider, outage or resilience judgement.
 */
export function buildNameserverDependencyPreview(profile: BrandProfile, nameserver: string, nowValue = new Date().toISOString()): NameserverDependencyPreview | null {
  const selected = canonicalPostureRecords('nameservers', [nameserver])?.[0];
  if (!selected) return null;
  const rows = profile.officialDomains.map((domain) => {
    const baseline = profile.desiredPostureBaselines.find((item) => item.domain === domain) ?? null;
    const declared = declaredNameservers(baseline);
    const evidence = retainedNameservers(profile, domain, baseline, nowValue);
    return Object.freeze({
      domain,
      declaration: declared.state === 'declared' ? (declared.records.includes(selected) ? 'includes' : 'excludes') : declared.state,
      retained: evidence.records ? (evidence.records.includes(selected) ? 'includes' : 'excludes') : 'unassessed',
      evidence,
    } satisfies NameserverDependencyRow);
  });
  return Object.freeze({
    nameserver: selected,
    rows: Object.freeze(rows),
    counts: Object.freeze({
      declared: rows.filter((row) => row.declaration === 'includes').length,
      retainedIncludes: rows.filter((row) => row.retained === 'includes').length,
      retainedExcludes: rows.filter((row) => row.retained === 'excludes').length,
      unassessed: rows.filter((row) => row.retained === 'unassessed').length,
    }),
  });
}
