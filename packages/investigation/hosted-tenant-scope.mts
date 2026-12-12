import { parse } from 'tldts';

import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { INCIDENT_PLATFORMS, incidentPlatformForUrl } from '../cases/platform-reporting-routes.mts';
import { canonicalRegistrableDomain } from '../analysis/registrable-domain.mts';
import { SERVICE_DEPENDENCY_SIGNATURES } from './service-dependency-review.mts';

// Three identities stay separate: the ICANN registrable domain carries registration evidence, the exact observed
// hostname carries service evidence, and a platform or tenant hint is a source-qualified clue for manual reporting.
// The general registrable-domain rule is unchanged; privately operated suffixes are only read here, as hints.

export type HostedTenantState = 'platform_suffix' | 'tenant_namespace' | 'custom_domain_indirect' | 'indirect_conflicting' | 'unknown';
export type HostedTenantClueSource = 'public_suffix_private_section' | 'reviewed_platform_route' | 'observed_alias_target';

export type HostedTenantScope = Readonly<{
  registrableDomain: string;
  observedHostname: string;
  state: HostedTenantState;
  /** The privately operated suffix the hint is about, such as a platform's shared hosting suffix. */
  platformSuffix: string | null;
  /** The tenant namespace directly under that suffix, when the observed host sits inside one. */
  tenantNamespace: string | null;
  /** A reviewed reporting-route platform for the observed host; a route to review, never a chosen recipient. */
  reportingPlatform: string | null;
  /** The observed alias target that supplied an indirect clue for a custom domain. */
  aliasTarget: string | null;
  /** Every shared suffix the bounded alias targets point under, sorted; more than one means the clues disagree. */
  aliasSuffixes: readonly string[];
  sources: readonly HostedTenantClueSource[];
}>;

export const MAX_HOSTED_TENANT_ALIAS_TARGETS = 16;

function host(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase().replace(/\.$/u, '');
  return normalized === value.replace(/\.$/u, '') && isValidAsciiHostname(normalized) ? normalized : null;
}

/** The privately operated suffix covering a hostname, if the bundled Public Suffix List names one. */
export function privatePlatformSuffix(hostname: string): string | null {
  const parsed = parse(hostname, { allowPrivateDomains: true });
  return parsed.isPrivate === true && parsed.publicSuffix ? parsed.publicSuffix : null;
}

// Shared suffixes the reviewed catalogue and platform routes already name, used to find suffixes nested below an entry.
const KNOWN_SHARED_SUFFIXES: readonly string[] = Object.freeze([...new Set([
  ...SERVICE_DEPENDENCY_SIGNATURES.flatMap((signature) => signature.targetSuffixes),
  ...INCIDENT_PLATFORMS.flatMap((platform) => platform.hosts),
])].filter((suffix) => privatePlatformSuffix(`tenant.${suffix}`) === suffix).sort());

export type AllowanceBreadth =
  /** The entry is the registrable domain of hosts under these shared suffixes, so an exact entry covers their tenants. */
  | Readonly<{ kind: 'covers_tenants'; entry: string; suffixes: readonly string[] }>
  /** The entry is a shared suffix below its registrable domain, so registrable-domain comparisons never match it. */
  | Readonly<{ kind: 'nested_suffix_unmatched'; entry: string; registrableDomain: string }>;

/**
 * What one exact allowance entry means under the registrable-domain matching rule. Discover, Bulk and risk scoring
 * compare a host's ICANN registrable domain, so an entry is broad only when it is that registrable domain for tenants
 * of a shared suffix. Nested suffixes are found only among those the reviewed catalogue names.
 */
export function allowanceBreadth(entry: unknown): AllowanceBreadth | null {
  const name = host(entry);
  if (!name) return null;
  const tenantRegistrable = (suffix: string) => canonicalRegistrableDomain(`tenant.${suffix}`);
  if (privatePlatformSuffix(`tenant.${name}`) === name && tenantRegistrable(name) !== name) {
    const registrableDomain = tenantRegistrable(name);
    return registrableDomain ? { kind: 'nested_suffix_unmatched', entry: name, registrableDomain } : null;
  }
  const suffixes = [name, ...KNOWN_SHARED_SUFFIXES.filter((suffix) => suffix.endsWith(`.${name}`))]
    .filter((suffix) => privatePlatformSuffix(`tenant.${suffix}`) === suffix && tenantRegistrable(suffix) === name);
  return suffixes.length ? { kind: 'covers_tenants', entry: name, suffixes: [...new Set(suffixes)].slice(0, 8) } : null;
}

/**
 * Hosted-tenant clues for one observed hostname within its already selected registrable domain. A clue never proves
 * tenancy, control, actor identity or who should receive a report.
 */
export function hostedTenantScope(input: Readonly<{
  registrableDomain: unknown;
  observedHostname: unknown;
  aliasTargets?: readonly unknown[];
}>): HostedTenantScope | null {
  const registrableDomain = host(input.registrableDomain);
  const observedHostname = host(input.observedHostname);
  if (!registrableDomain || !observedHostname
    || (observedHostname !== registrableDomain && !observedHostname.endsWith(`.${registrableDomain}`))) return null;
  const sources: HostedTenantClueSource[] = [];
  const platformSuffix = privatePlatformSuffix(observedHostname);
  if (platformSuffix) sources.push('public_suffix_private_section');
  const platform = incidentPlatformForUrl(`https://${observedHostname}/`);
  if (platform) sources.push('reviewed_platform_route');
  let tenantNamespace: string | null = null;
  if (platformSuffix && observedHostname !== platformSuffix) {
    const labels = observedHostname.slice(0, -platformSuffix.length - 1).split('.');
    tenantNamespace = `${labels.at(-1)}.${platformSuffix}`;
  }
  // Alias targets are read as a set: order never chooses a provider, and disagreeing suffixes name none.
  const aliasBySuffix = new Map<string, string[]>();
  if (!platformSuffix && !platform) {
    for (const target of (input.aliasTargets ?? []).slice(0, MAX_HOSTED_TENANT_ALIAS_TARGETS)) {
      const name = host(target);
      const suffix = name ? privatePlatformSuffix(name) : null;
      if (name && suffix) aliasBySuffix.set(suffix, [...(aliasBySuffix.get(suffix) ?? []), name]);
    }
  }
  const aliasSuffixes = [...aliasBySuffix.keys()].sort();
  if (aliasSuffixes.length) sources.push('observed_alias_target');
  const aliasTarget = aliasSuffixes.length === 1 ? [...aliasBySuffix.get(aliasSuffixes[0]!)!].sort()[0]! : null;
  const state: HostedTenantState = platformSuffix
    ? observedHostname === platformSuffix ? 'platform_suffix' : 'tenant_namespace'
    : aliasSuffixes.length > 1 ? 'indirect_conflicting' : aliasTarget ? 'custom_domain_indirect' : 'unknown';
  return Object.freeze({
    registrableDomain, observedHostname, state,
    platformSuffix: platformSuffix ?? (aliasSuffixes.length === 1 ? aliasSuffixes[0]! : null),
    tenantNamespace,
    reportingPlatform: platform?.label ?? null,
    aliasTarget,
    aliasSuffixes: Object.freeze(aliasSuffixes),
    sources: Object.freeze(sources),
  });
}
