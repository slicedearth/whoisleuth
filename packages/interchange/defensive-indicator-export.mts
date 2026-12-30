// Pure defensive-domain export formatting for filtered Bulk findings. These
// files are generated locally and never submitted or applied automatically.

import { caseDispositionSupportsDefensiveResponse } from '../cases/case-record-decisions.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { suppliedObservationTime } from '../evidence/observation.mts';
import { parseBoundedJson } from '../analysis/bounded-json.mts';
import { normalizeRetainedScore } from '../analysis/risk-scoring.mts';
import { array, exact, text } from '../evidence/artifact-structure.mts';
import {
  DEFENSIVE_INDICATOR_EXPORT_VERSION,
  DEFENSIVE_INDICATOR_MANIFEST_SCHEMA,
  DEFENSIVE_INDICATOR_ROLLBACK_SCHEMA,
} from '../contracts/analyst-interchange.mts';

export {
  DEFENSIVE_INDICATOR_EXPORT_VERSION,
  DEFENSIVE_INDICATOR_MANIFEST_SCHEMA,
  DEFENSIVE_INDICATOR_ROLLBACK_SCHEMA,
} from '../contracts/analyst-interchange.mts';

export const MAX_DEFENSIVE_INDICATORS = 2000;
export const MAX_DNS_RULE_PREVIEW_BYTES = 1024 * 1024;
export const MAX_DEFENSIVE_INDICATOR_INPUTS = MAX_DEFENSIVE_INDICATORS * 4;
export const DEFENSIVE_INDICATOR_FORMATS = Object.freeze(['domains', 'hosts', 'dnsmasq', 'rpz'] as const);
export type DefensiveIndicatorFormat = typeof DEFENSIVE_INDICATOR_FORMATS[number];

const REGISTERED_STATES = new Set(['registered', 'for_sale', 'expiring']);
const MINIMUM_RISK_SCORE = 70;
const CONTROL_RE = /[\x00-\x1f\x7f]/;

type DefensiveIndicatorEntry = {
  domain: string;
  source: Record<string, unknown>;
};

type DefensiveIndicatorExportOptions = {
  format?: unknown;
  generatedAt?: unknown;
  selectedDomains?: unknown;
  allowlistedDomains?: unknown;
  officialDomains?: unknown;
  approvedPartnerDomains?: unknown;
  commonInfrastructureDomains?: unknown;
  includeWildcards?: unknown;
  expiryDays?: unknown;
};

export type DefensiveIndicatorExclusionReason =
  | 'not_selected'
  | 'profile_context_unavailable'
  | 'not_eligible'
  | 'unreviewed_disposition'
  | 'conflicting_observations'
  | 'official_domain'
  | 'allowlisted_domain'
  | 'common_infrastructure';

export type DefensiveIndicatorPreflight = {
  entries: DefensiveIndicatorEntry[];
  domains: string[];
  exclusions: Array<{ domain: string; reason: DefensiveIndicatorExclusionReason }>;
  scopeOverlaps: DefensiveRuleOverlap[];
  truncated: boolean;
  explicitSelection: boolean;
};

export type DefensiveRuleOverlap = Readonly<{ domain: string; hostname: string; role: string }>;

function* ruleDomains(hostname: string, exact: ReadonlySet<string>, descendants: ReadonlySet<string>) {
  if (exact.has(hostname)) yield hostname;
  for (let dot = hostname.indexOf('.'); dot >= 0; dot = hostname.indexOf('.', dot + 1)) {
    const suffix = hostname.slice(dot + 1);
    if (descendants.has(suffix)) yield suffix;
  }
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function riskScore(record: Record<string, unknown>): number | null {
  // A null risk was withheld, so another copy of the score cannot stand in for it.
  const value = record.risk === undefined ? record.riskScore : record.risk;
  return typeof value === 'number' && normalizeRetainedScore(value) !== null ? value : null;
}

/** A row can be flat or carry its check under saved. Neither copy can override a conflicting or unusable clock. */
function indicatorTime(source: Record<string, unknown>, saved: Record<string, unknown>) {
  const hasClock = (row: Record<string, unknown>) => row.observedAt !== undefined || row.observedAtBasis !== undefined;
  if (!hasClock(source)) return suppliedObservationTime(saved);
  const observedAt = suppliedObservationTime(source);
  return hasClock(saved) && suppliedObservationTime(saved) !== observedAt ? null : observedAt;
}

/** Source metadata shared by interchange writers; neither the export time nor a response receipt is evidence time. */
export function defensiveIndicatorProvenance(value: unknown) {
  const source = plainRecord(value) ?? {};
  const saved = plainRecord(source.saved) ?? {};
  const score = riskScore(source);
  const version = source.riskModelVersion ?? saved.riskModelVersion;
  const depth = source.scanDepth ?? saved.scanDepth;
  return Object.freeze({
    riskScore: normalizeRetainedScore(score),
    riskModelVersion: typeof version === 'number' && Number.isSafeInteger(version) && version > 0 && version <= 1_000 ? version : null,
    scanDepth: depth === 'fast' || depth === 'deep' ? depth : 'unknown',
    observedAt: indicatorTime(source, saved),
  });
}

function normalizedDomainSet(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set();
  return new Set(value.slice(0, MAX_DEFENSIVE_INDICATOR_INPUTS)
    .map((item) => normalizeDomain(item))
    .filter((item): item is string => Boolean(item)));
}

function analystDisposition(record: Record<string, unknown>): string {
  return typeof record.analystDisposition === 'string'
    ? record.analystDisposition
    : typeof record.disposition === 'string'
      ? record.disposition
      : '';
}

function hasReadyProfileContext(record: Record<string, unknown>): boolean {
  const saved = plainRecord(record.saved);
  const profileContext = plainRecord(saved?.profileContext ?? record.profileContext);
  return profileContext?.sourceState === 'ready';
}

export function isDefensiveIndicatorCandidate(value: unknown): boolean {
  const record = plainRecord(value);
  if (
    !record
    || !hasReadyProfileContext(record)
    || record.trusted
    || record.status === 'error'
    || typeof record.availability !== 'string'
    || !REGISTERED_STATES.has(record.availability)
  ) return false;
  return Boolean(normalizeDomain(record.domain)) && (riskScore(record) ?? -1) >= MINIMUM_RISK_SCORE;
}

// Collapse equivalent rows only. Never choose provenance or eligibility by input order.
function indicatorRows(records: unknown[]) {
  const rows = new Map<string, Record<string, unknown> | null>();
  const identity = (source: Record<string, unknown>) => JSON.stringify([
    isDefensiveIndicatorCandidate(source), hasReadyProfileContext(source),
    typeof source.availability === 'string' ? source.availability : null,
    source.commonInfrastructure === true, analystDisposition(source), defensiveIndicatorProvenance(source),
  ]);
  for (const item of records.slice(0, MAX_DEFENSIVE_INDICATOR_INPUTS)) {
    const source = plainRecord(item);
    const domain = normalizeDomain(source?.domain);
    if (!source || !domain) continue;
    const previous = rows.get(domain);
    if (previous === undefined) rows.set(domain, source);
    else if (previous && identity(previous) !== identity(source)) rows.set(domain, null);
  }
  return rows;
}

export function collectDefensiveIndicatorCandidates(
  records: unknown,
  limit: number = MAX_DEFENSIVE_INDICATORS,
): {
  entries: DefensiveIndicatorEntry[];
  domains: string[];
  truncated: boolean;
} {
  if (!Array.isArray(records)) throw new TypeError('Defensive indicator export requires an array of Bulk results.');
  const retainedLimit = Number.isSafeInteger(limit) && limit > 0
    ? Math.min(limit, MAX_DEFENSIVE_INDICATORS)
    : MAX_DEFENSIVE_INDICATORS;
  const candidates: DefensiveIndicatorEntry[] = [];
  for (const [domain, source] of indicatorRows(records)) {
    if (source && isDefensiveIndicatorCandidate(source)) candidates.push({ domain, source });
  }
  candidates.sort((left, right) => left.domain.localeCompare(right.domain));
  const entries = candidates.slice(0, retainedLimit);
  return {
    entries,
    domains: entries.map((entry) => entry.domain),
    truncated: records.length > MAX_DEFENSIVE_INDICATOR_INPUTS || candidates.length > retainedLimit,
  };
}

export function prepareDefensiveIndicatorExport(
  records: unknown,
  options: DefensiveIndicatorExportOptions = {},
  limit: number = MAX_DEFENSIVE_INDICATORS,
): DefensiveIndicatorPreflight {
  if (!Array.isArray(records)) throw new TypeError('Defensive indicator export requires an array of Bulk results.');
  const explicitSelection = Array.isArray(options.selectedDomains);
  const selected = normalizedDomainSet(options.selectedDomains);
  const official = normalizedDomainSet(options.officialDomains);
  const allowlisted = normalizedDomainSet(options.allowlistedDomains);
  const partners = normalizedDomainSet(options.approvedPartnerDomains);
  const common = normalizedDomainSet(options.commonInfrastructureDomains);
  const retainedLimit = Number.isSafeInteger(limit) && limit > 0
    ? Math.min(limit, MAX_DEFENSIVE_INDICATORS)
    : MAX_DEFENSIVE_INDICATORS;
  const exclusions: DefensiveIndicatorPreflight['exclusions'] = [];
  const seenExclusions = new Set<string>();
  const accepted = new Map<string, Record<string, unknown>>();

  const exclude = (domain: string, reason: DefensiveIndicatorExclusionReason) => {
    const key = `${domain}\u0000${reason}`;
    if (!seenExclusions.has(key)) {
      exclusions.push({ domain, reason });
      seenExclusions.add(key);
    }
  };

  for (const [domain, source] of indicatorRows(records)) {
    if (explicitSelection && !selected.has(domain)) {
      exclude(domain, 'not_selected');
      continue;
    }
    if (!source) {
      exclude(domain, 'conflicting_observations');
      continue;
    }
    if (!hasReadyProfileContext(source)) {
      exclude(domain, 'profile_context_unavailable');
      continue;
    }
    if (official.has(domain)) {
      exclude(domain, 'official_domain');
      continue;
    }
    if (allowlisted.has(domain) || partners.has(domain)) {
      exclude(domain, 'allowlisted_domain');
      continue;
    }
    if (common.has(domain) || source.commonInfrastructure === true) {
      exclude(domain, 'common_infrastructure');
      continue;
    }
    if (!isDefensiveIndicatorCandidate(source)) {
      exclude(domain, 'not_eligible');
      continue;
    }
    const disposition = analystDisposition(source);
    if (explicitSelection && !caseDispositionSupportsDefensiveResponse(disposition)) {
      exclude(domain, 'unreviewed_disposition');
      continue;
    }
    accepted.set(domain, source);
  }

  const scopeOverlaps: DefensiveRuleOverlap[] = [];
  if (options.format === 'dnsmasq' || (options.format === 'rpz' && options.includeWildcards === true)) {
    // Omitting the most specific rule alone could leave another rule covering
    // the protected host. Report one example per omitted rule, locally only.
    const descendants = new Set(accepted.keys()), exact = new Set<string>();
    for (const [inventory, role] of [[official, 'official'], [partners, 'approved partner'], [allowlisted, 'allowlisted'], [common, 'common infrastructure']] as const) {
      for (const hostname of inventory) {
        for (const domain of ruleDomains(hostname, exact, descendants)) {
          if (accepted.delete(domain)) scopeOverlaps.push({ domain, hostname, role });
        }
      }
    }
    scopeOverlaps.sort((left, right) => left.domain.localeCompare(right.domain));
  }

  const candidates = [...accepted.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([domain, source]) => ({ domain, source }));
  const entries = candidates.slice(0, retainedLimit);
  return {
    entries,
    domains: entries.map((entry) => entry.domain),
    exclusions: exclusions.sort((left, right) => left.domain.localeCompare(right.domain) || left.reason.localeCompare(right.reason)),
    scopeOverlaps,
    truncated: records.length > MAX_DEFENSIVE_INDICATOR_INPUTS || candidates.length > retainedLimit,
    explicitSelection,
  };
}

function timestamp(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64 || CONTROL_RE.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function header(prefix: string, generatedAt: string, count: number): string[] {
  return [
    `${prefix} WHOISleuth defensive domain indicators v${DEFENSIVE_INDICATOR_EXPORT_VERSION}`,
    `${prefix} Generated ${generatedAt}`,
    `${prefix} ${count} high-risk registered domain${count === 1 ? '' : 's'}`,
    `${prefix} Review before use. Heuristic findings can include false positives.`,
  ];
}

function formatDomains(domains: readonly string[], generatedAt: string): string {
  return [...header('#', generatedAt, domains.length), ...domains].join('\n');
}

function formatHosts(domains: readonly string[], generatedAt: string): string {
  return [...header('#', generatedAt, domains.length), ...domains.map((domain) => `0.0.0.0 ${domain}`)].join('\n');
}

function formatDnsmasq(domains: readonly string[], generatedAt: string): string {
  return [...header('#', generatedAt, domains.length), ...domains.map(dnsmasqRule)].join('\n');
}

function dnsmasqRule(domain: string): string { return `address=/${domain}/0.0.0.0`; }

function readDefensiveRules(rulesText: string, allowExplicitEmpty = false) {
  if (rulesText.length > MAX_DNS_RULE_PREVIEW_BYTES || new TextEncoder().encode(rulesText).byteLength > MAX_DNS_RULE_PREVIEW_BYTES)
    throw new TypeError('The selected rules exceed the preview byte limit.');
  const exactRules = new Set<string>(), wildcardRules = new Set<string>();
  const lines = rulesText.split(/\r?\n/u);
  const rpz = lines.find(line => line.trim() && !line.startsWith(';')) === '$TTL 60';
  if (lines.length > MAX_DEFENSIVE_INDICATORS * (rpz ? 2 : 1) + 12) throw new TypeError('The selected rules exceed the line limit.');
  const content = lines.filter(line => line.trim() && !line.startsWith(rpz ? ';' : '#'));
  if (rpz) {
    const [, soa, ns] = content.splice(0, 3);
    const serial = /^@ IN SOA localhost\. root\.localhost\. \((0|[1-9][0-9]{0,9}) 60 60 60 60\)$/u.exec(soa ?? '')?.[1];
    if (serial === undefined || Number(serial) > 0xffff_ffff || ns !== '@ IN NS localhost.')
      throw new TypeError('Select an exported RPZ file with its original policy-zone header.');
  }
  for (const line of content) {
    const rule = rpz ? /^(\*\.)?([^ ]+) CNAME \.$/u.exec(line) : null;
    const hostname = rpz ? rule?.[2] : /^address=\/([^/]+)\/0\.0\.0\.0$/u.exec(line)?.[1];
    if (!hostname || normalizeDomain(hostname) !== hostname)
      throw new TypeError('Select an exported dnsmasq or RPZ file with only supported hostname rules.');
    (rule?.[1] ? wildcardRules : exactRules).add(hostname);
    if (exactRules.size > MAX_DEFENSIVE_INDICATORS || wildcardRules.size > MAX_DEFENSIVE_INDICATORS)
      throw new TypeError('The selected file contains too many rule domains.');
  }
  const prefix = rpz ? ';' : '#';
  const generatedAt = timestamp(lines[1]?.slice(`${prefix} Generated `.length));
  const explicitEmpty = allowExplicitEmpty && generatedAt && header(prefix, generatedAt, 0).every((line, index) => lines[index] === line);
  if ((!exactRules.size && !explicitEmpty) || [...wildcardRules].some(host => !exactRules.has(host)))
    throw new TypeError('No supported rule set was supplied; RPZ wildcard rules require their companion exact rules.');
  return { exactRules, wildcardRules, rpz };
}

function readDefensiveImpactInventory(inventoryText: string) {
  const inventory = array(parseBoundedJson(inventoryText, { label: 'Known-good inventory', maximumBytes: MAX_DNS_RULE_PREVIEW_BYTES }),
    'Known-good inventory', MAX_DEFENSIVE_INDICATORS, 1);
  const names = new Set<string>();
  return inventory.map(value => {
    const item = exact(value, ['hostname', 'role'], 'Inventory row');
    const hostname = normalizeDomain(text(item.hostname, 'Inventory hostname', 253));
    const role = text(item.role, 'Inventory service role', 120);
    if (!hostname || names.has(hostname)) throw new TypeError('Supply a unique valid hostname for each inventory row.');
    names.add(hostname);
    return { hostname, role };
  });
}

function checkDefensiveImpact({ exactRules, wildcardRules, rpz }: ReturnType<typeof readDefensiveRules>, inventory: ReturnType<typeof readDefensiveImpactInventory>) {
  const matches: Array<{ hostname: string; role: string; rule: string }> = [];
  for (const { hostname, role } of inventory) {
    const matched = ruleDomains(hostname, exactRules, rpz ? wildcardRules : exactRules).next().value;
    if (matched) matches.push({ hostname, role, rule: rpz ? `${hostname === matched ? '' : '*.'}${matched} CNAME .` : dnsmasqRule(matched) });
  }
  return { rules: exactRules.size + wildcardRules.size, inventory: inventory.length, matches, limitations: [
    rpz ? 'Matches show potential exact or wildcard overlap in the exported zone, not wildcard precedence or the resolver’s effective policy.'
      : 'Matches describe the most specific matching exported IPv4 sink rule, not the resolver’s complete configuration or other record types.',
    'Only the supplied inventory was checked. Nothing was applied or queried.',
  ] };
}

/** Inspect the exporter’s dnsmasq or RPZ subset, not arbitrary DNS policy. */
export function reviewDefensiveIndicatorImpact(rulesText: string, inventoryText: string) {
  return checkDefensiveImpact(readDefensiveRules(rulesText), readDefensiveImpactInventory(inventoryText));
}

/** Compare potential coverage of the same inventory, never effective DNS policy. */
export function compareDefensiveIndicatorImpact(previousText: string, proposedText: string, inventoryText: string) {
  const previousRules = readDefensiveRules(previousText, true), proposedRules = readDefensiveRules(proposedText, true);
  const inventory = readDefensiveImpactInventory(inventoryText);
  const before = checkDefensiveImpact(previousRules, inventory), after = checkDefensiveImpact(proposedRules, inventory);
  const previousNames = new Set(before.matches.map(row => row.hostname));
  const proposedNames = new Set(after.matches.map(row => row.hostname));
  const newlyCovered = after.matches.filter(row => !previousNames.has(row.hostname));
  const noLongerCovered = before.matches.filter(row => !proposedNames.has(row.hostname));
  const stillCovered = before.matches.length - noLongerCovered.length;
  return {
    previousRules: before.rules, proposedRules: after.rules, inventory: inventory.length,
    newlyCovered, noLongerCovered, stillCovered, stillUncovered: inventory.length - before.matches.length - newlyCovered.length,
    limitations: ['Coverage means a potential match in the selected exports only. Wildcard precedence, other record types and the resolver’s effective policy were not evaluated.',
      'Only the supplied inventory was checked. Nothing was applied or queried.'],
  };
}

function formatRpz(domains: readonly string[], generatedAt: string, includeWildcards: boolean): string {
  const serial = Math.floor(Date.parse(generatedAt) / 1000) >>> 0;
  return [
    ...header(';', generatedAt, domains.length),
    '$TTL 60',
    `@ IN SOA localhost. root.localhost. (${serial} 60 60 60 60)`,
    '@ IN NS localhost.',
    ...domains.flatMap((domain) => [
      `${domain} CNAME .`,
      ...(includeWildcards ? [`*.${domain} CNAME .`] : []),
    ]),
  ].join('\n');
}

function contentFor(
  format: DefensiveIndicatorFormat,
  domains: readonly string[],
  generatedAt: string,
  includeWildcards: boolean,
): string {
  if (format === 'hosts') return formatHosts(domains, generatedAt);
  if (format === 'dnsmasq') return formatDnsmasq(domains, generatedAt);
  if (format === 'rpz') return formatRpz(domains, generatedAt, includeWildcards);
  return formatDomains(domains, generatedAt);
}

export function buildDefensiveIndicatorExport(
  records: unknown,
  options: DefensiveIndicatorExportOptions = {},
) {
  const format: DefensiveIndicatorFormat = (
    typeof options.format === 'string'
    && (DEFENSIVE_INDICATOR_FORMATS as readonly string[]).includes(options.format)
  ) ? options.format as DefensiveIndicatorFormat : 'domains';
  const generatedAt = timestamp(options.generatedAt) || new Date().toISOString();
  const includeWildcards = options.includeWildcards === true;
  const expiryDays = typeof options.expiryDays === 'number' && Number.isSafeInteger(options.expiryDays)
    ? Math.max(1, Math.min(365, options.expiryDays))
    : 30;
  const collected = prepareDefensiveIndicatorExport(records, options);
  const expiresAt = new Date(Date.parse(generatedAt) + expiryDays * 86_400_000).toISOString();
  const manifest = {
    schema: DEFENSIVE_INDICATOR_MANIFEST_SCHEMA,
    version: DEFENSIVE_INDICATOR_EXPORT_VERSION,
    generatedAt,
    expiresAt,
    reviewRequired: true,
    explicitSelection: collected.explicitSelection,
    includeWildcards,
    entries: collected.entries.map(({ domain, source }) => ({
      domain,
      disposition: analystDisposition(source) || 'not_recorded',
      reason: `High-risk registered Bulk finding (risk ${riskScore(source) ?? 'unknown'}).`,
      source: 'bulk',
      generatedAt,
      expiresAt,
    })),
    exclusions: collected.exclusions,
  };
  const rollback = {
    schema: DEFENSIVE_INDICATOR_ROLLBACK_SCHEMA,
    version: DEFENSIVE_INDICATOR_EXPORT_VERSION,
    generatedAt,
    removes: collected.domains.map((domain) => ({
      domain,
      includeWildcard: includeWildcards,
      reason: 'Remove the indicator generated by the paired reviewed manifest.',
    })),
  };
  return {
    version: DEFENSIVE_INDICATOR_EXPORT_VERSION,
    format,
    generatedAt,
    expiresAt,
    domains: collected.domains,
    entries: collected.entries,
    exclusions: collected.exclusions,
    explicitSelection: collected.explicitSelection,
    scopeOverlaps: collected.scopeOverlaps,
    includeWildcards,
    truncated: collected.truncated,
    filename: `whoisleuth-defensive-domains-${generatedAt.slice(0, 10)}.${format === 'rpz' ? 'zone' : 'txt'}`,
    manifestFilename: `whoisleuth-defensive-domains-${generatedAt.slice(0, 10)}.manifest.json`,
    rollbackFilename: `whoisleuth-defensive-domains-${generatedAt.slice(0, 10)}.rollback.json`,
    mimeType: 'text/plain;charset=utf-8',
    content: `${contentFor(format, collected.domains, generatedAt, includeWildcards)}\n`,
    manifestContent: `${JSON.stringify(manifest, null, 2)}\n`,
    rollbackContent: `${JSON.stringify(rollback, null, 2)}\n`,
  };
}
