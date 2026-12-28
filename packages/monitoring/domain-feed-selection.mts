import { normalizeDomain } from '../evidence/domain-name.mts';
import { assertWorkspaceInputGraph } from '../workspace/hostile-input.mts';
import { normalizeBrandKeywordTerms } from '../workspace/brand-keyword-campaign.mts';

export const DOMAIN_FEED_LIMITS = Object.freeze({ bytes: 256 * 1024 * 1024, rows: 10_000_000,
  lineBytes: 1024, durationMs: 10 * 60 * 1000, matches: 200, hosts: 200, terms: 20, batch: 256 });
export type DomainFeedDefinition = Readonly<{ id: string; label: string;
  kind: 'threat-intelligence' | 'recent-domain' | 'entropy-subset'; url: string; licence: 'GPL-3.0'; licenceUrl: string }>;
const catalogue = [
  ['tif-full', 'Threat Intelligence Feeds — full', 'threat-intelligence', 'dns-blocklists', 'wildcard/tif-onlydomains.txt'],
  ['tif-medium', 'Threat Intelligence Feeds — medium', 'threat-intelligence', 'dns-blocklists', 'wildcard/tif.medium-onlydomains.txt'],
  ['tif-mini', 'Threat Intelligence Feeds — mini', 'threat-intelligence', 'dns-blocklists', 'wildcard/tif.mini-onlydomains.txt'],
  ['nrd7', 'Newly registered domains — seven-day cohort excluding today', 'recent-domain', 'nrd', 'domains/nrd7.txt'],
  ['nrd14-8', 'Newly registered domains — days 8–14', 'recent-domain', 'nrd', 'domains/nrd14-8.txt'],
  ['nrd21-15', 'Newly registered domains — days 15–21', 'recent-domain', 'nrd', 'domains/nrd21-15.txt'],
  ['nrd28-22', 'Newly registered domains — days 22–28', 'recent-domain', 'nrd', 'domains/nrd28-22.txt'],
  ['nrd35-29', 'Newly registered domains — days 29–35', 'recent-domain', 'nrd', 'domains/nrd35-29.txt'],
  ['entropy7', 'High-entropy subset — 7 days', 'entropy-subset', 'nrd', 'domains/dga7.txt'],
  ['entropy14', 'High-entropy subset — 14 days', 'entropy-subset', 'nrd', 'domains/dga14.txt'],
  ['entropy30', 'High-entropy subset — 30 days', 'entropy-subset', 'nrd', 'domains/dga30.txt'],
] as const;
export const DOMAIN_FEED_CATALOGUE: readonly DomainFeedDefinition[] = Object.freeze(catalogue.map(([id, label, kind, repository, path]) => Object.freeze({
  id, label, kind, url: `https://raw.githubusercontent.com/hagezi/${repository}/main/${path}`,
  licence: 'GPL-3.0' as const, licenceUrl: `https://github.com/hagezi/${repository}/blob/main/LICENSE`,
})));
export function domainFeedDefinition(id: string): DomainFeedDefinition {
  const definition = DOMAIN_FEED_CATALOGUE.find(entry => entry.id === id);
  if (!definition) throw new TypeError('Choose a supported plain-domain feed identifier.');
  return definition;
}
export const DOMAIN_FEED_LIMITATIONS = Object.freeze([
  'Feed inclusion is third-party candidate evidence, not a finding of maliciousness, activity, ownership or domain existence.',
  'Recent-registration cohorts and high-entropy subsets do not verify a registration event or a domain-generation algorithm for an individual hostname.',
  'The raw-file SHA-256 identifies the scanned bytes; it does not authenticate the publisher or establish freshness.',
  'File publication comments are declarations, not per-host observation clocks. Source first and last observation times remain unknown.',
  'Exact hosts and literal terms only; no parent-domain equivalence, regular expressions, lookup, score change or collection authority.',
  'Literal terms are compared with lowercased canonical ASCII/punycode hostname text; Unicode terms are not expanded into IDN variants.',
]);
export const DOMAIN_FEED_CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

/** Gate plain host syntax before the compatibility normaliser can strip URL parts. */
export function strictDomainFeedHostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 253 || value !== value.trim() || DOMAIN_FEED_CONTROL.test(value)
    || !/^[\p{L}\p{N}\p{M}.-]+$/u.test(value) || value.endsWith('.') || !value.includes('.')) return '';
  return normalizeDomain(value);
}
const HOST_PROBLEM = 'Feed hosts must be literal plain domain names.';
/** Why one exact host is refused, in fixed words that never repeat it. */
export function domainFeedHostProblem(value: unknown): string | null {
  return strictDomainFeedHostname(value) ? null : HOST_PROBLEM;
}
export type DomainFeedSelection = Readonly<{ hosts: readonly string[]; terms: readonly string[]; negativeTerms?: readonly string[]; brandProfileId: string | null }>;
export function normalizeDomainFeedSelection(value: { hosts?: readonly string[]; terms?: readonly string[]; negativeTerms?: readonly string[]; brandProfileId?: string | null }): DomainFeedSelection {
  assertWorkspaceInputGraph(value, 'Domain feed selection');
  if (!value || typeof value !== 'object' || Object.keys(value).some(key => !['hosts', 'terms', 'negativeTerms', 'brandProfileId'].includes(key)))
    throw new TypeError('Use only exact hosts, literal terms and optional Brand context.');
  const hosts = value.hosts ?? [], terms = value.terms ?? [];
  if (!Array.isArray(hosts) || hosts.length > DOMAIN_FEED_LIMITS.hosts || !Array.isArray(terms) || terms.length > DOMAIN_FEED_LIMITS.terms)
    throw new RangeError('Feed selection is limited to 200 exact hosts and 20 literal terms.');
  const canonicalHosts = hosts.map(strictDomainFeedHostname);
  if (canonicalHosts.some(host => !host)) throw new TypeError(HOST_PROBLEM);
  const canonicalTerms = normalizeBrandKeywordTerms(terms);
  const negativeTerms = Object.hasOwn(value, 'negativeTerms') ? normalizeBrandKeywordTerms(value.negativeTerms) : undefined;
  const brandProfileId = value.brandProfileId ?? null;
  if (brandProfileId !== null && (typeof brandProfileId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(brandProfileId)))
    throw new TypeError('The selected Brand context identifier is invalid.');
  return Object.freeze({ hosts: Object.freeze([...new Set(canonicalHosts)]), terms: Object.freeze([...canonicalTerms]),
    ...(negativeTerms ? { negativeTerms: Object.freeze([...negativeTerms]) } : {}), brandProfileId });
}
