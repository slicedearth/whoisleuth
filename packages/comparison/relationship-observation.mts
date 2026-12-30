// Reduces one saved result to the fields that can relate it to another. Finding
// the relationships stays in relationship-evidence.

import { normalizeDomain } from '../evidence/domain-name.mts';
import { type RelationshipSourceProjection, relationshipSourceEvidence, unknownRelationshipSource } from './relationship-provenance.mts';
import { dnsQueryLimited } from '../evidence/dns-query-outcome.mts';
import { RELATIONSHIP_EVIDENCE_VERSION, SUPPORTED_TLS_RELATIONSHIP_PROFILE_VERSIONS } from '../contracts/offline-comparison.mts';

export const MAX_NAMESERVERS_PER_ROW = 20;
export const MAX_IPS_PER_ROW = 50;
export const MAX_TRACKING_IDS_PER_ROW = 30;
export const MAX_OFFICIAL_ASSET_HOSTS_PER_ROW = 30;
export const MAX_OFFICIAL_DOMAINS = 200;
const CONTROL_RE = /[\x00-\x1f\x7f]/;
export const FAVICON_SHA_RE = /^[a-f0-9]{64}$/i;
export const FAVICON_PHASH_RE = /^[a-f0-9]{16}$/i;
export const CERTIFICATE_SHA_RE = /^[a-f0-9]{64}$/i;

export interface RelationshipObservation {
  version: typeof RELATIONSHIP_EVIDENCE_VERSION;
  nameservers: string[];
  ipAddresses: string[];
  trackingIdentifiers: string[];
  officialAssetHosts: string[];
  faviconHash: string | null;
  faviconPHash: string | null;
  certificateFingerprint: string | null;
  sourceEvidence: RelationshipSourceProjection;
  truncated: boolean;
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function hostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 253 || CONTROL_RE.test(value)) return '';
  return normalizeDomain(value.replace(/\.$/, ''));
}

function ipv4(value: unknown): string {
  if (typeof value !== 'string' || value.length > 15 || CONTROL_RE.test(value)) return '';
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return '';
  return parts.map((part) => String(Number(part))).join('.');
}

function ipv6(value: unknown): string {
  if (typeof value !== 'string' || value.length > 45 || CONTROL_RE.test(value)
    || !value.includes(':') || !/^[0-9a-f:.]+$/i.test(value)) return '';
  try {
    const normalized = new URL(`http://[${value}]/`).hostname.toLowerCase();
    return normalized.startsWith('[') && normalized.endsWith(']') ? normalized.slice(1, -1) : '';
  } catch {
    return '';
  }
}

export function ipAddress(value: unknown): string {
  return ipv4(value) || ipv6(value);
}

function boundedSet(
  values: unknown[],
  normalize: (value: unknown) => string,
  limit: number,
): { values: string[]; truncated: boolean } {
  const output = new Set<string>();
  let truncated = values.length > limit * 4;
  for (const candidate of values.slice(0, limit * 4)) {
    const normalized = normalize(candidate);
    if (!normalized || output.has(normalized)) continue;
    if (output.size >= limit) truncated = true;
    else output.add(normalized);
  }
  return { values: [...output].sort(), truncated };
}

function identifier(value: unknown): string {
  const item = record(value);
  if (!item || typeof item.type !== 'string' || typeof item.value !== 'string') return '';
  if (!/^[a-z-]{1,40}$/.test(item.type) || !/^[A-Z0-9-]{1,64}$/.test(item.value)) return '';
  return `${item.type}:${item.value}`;
}

function trackingCandidates(availability: Record<string, unknown>): unknown[] {
  const identity = record(availability.pageIdentity);
  const fingerprints = record(identity?.fingerprints);
  const identifiers = record(fingerprints?.identifiers);
  if (Array.isArray(identifiers?.values)) return identifiers.values;
  return Array.isArray(identity?.trackingIdentifiers) ? identity.trackingIdentifiers : [];
}

function dnsRecords(availability: Record<string, unknown>): Record<string, unknown> {
  const dns = record(availability.dns);
  return record(dns?.records) || {};
}

function tlsCertificateFingerprint(availability: Record<string, unknown>): string | null {
  const tls = record(availability.tls);
  const certificate = record(tls?.certificate);
  const fingerprint = certificate?.fingerprintSha256;
  const status = tls?.status;
  if (tls?.source !== 'tls' || !SUPPORTED_TLS_RELATIONSHIP_PROFILE_VERSIONS.some((version) => version === tls?.profileVersion)
    || typeof status !== 'string' || !['success', 'partial'].includes(status) || typeof fingerprint !== 'string'
    || fingerprint.length !== 64 || !CERTIFICATE_SHA_RE.test(fingerprint)) return null;
  return fingerprint.toLowerCase();
}

/**
 * Normalizes only the observations used by the current Bulk result set. The
 * returned object is transient and contains no raw HTML, response bodies,
 * complete DNS payload, URLs, certificate bodies, or Certificate Transparency
 * rows. The TLS field is an exact normalized leaf-certificate digest only.
 * @param {unknown} rawAvailability
 * @param {unknown} rawOfficialDomains
 */
export function relationshipObservation(
  rawAvailability: unknown,
  rawOfficialDomains: unknown = [],
): RelationshipObservation {
  const availability = record(rawAvailability) || {};
  const records = dnsRecords(availability);
  const nameserverSource = [
    ...(Array.isArray(availability.nameservers) ? availability.nameservers : []),
    ...(Array.isArray(records.ns) ? records.ns : []),
  ];
  const addressSource = [
    ...(Array.isArray(records.a) ? records.a : []),
    ...(Array.isArray(records.aaaa) ? records.aaaa : []),
  ];
  const nameservers = boundedSet(nameserverSource, hostname, MAX_NAMESERVERS_PER_ROW);
  const ipAddresses = boundedSet(addressSource, ipAddress, MAX_IPS_PER_ROW);
  const trackingIdentifiers = boundedSet(trackingCandidates(availability), identifier, MAX_TRACKING_IDS_PER_ROW);
  const officialDomainSource = Array.isArray(rawOfficialDomains) ? rawOfficialDomains : [];
  const officialDomains = new Set(
    officialDomainSource
      .slice(0, MAX_OFFICIAL_DOMAINS)
      .map(normalizeDomain)
      .filter((domain): domain is string => Boolean(domain)),
  );
  const assets = boundedSet(
    Array.isArray(availability.externalAssetHosts) ? availability.externalAssetHosts : [],
    hostname,
    MAX_OFFICIAL_ASSET_HOSTS_PER_ROW,
  );
  const officialAssetHosts = assets.values.filter(
    (host) => [...officialDomains].some((domain) => host === domain || host.endsWith(`.${domain}`)),
  );
  const faviconHash = typeof availability.faviconHash === 'string' && FAVICON_SHA_RE.test(availability.faviconHash)
    ? availability.faviconHash.toLowerCase() : null;
  const faviconPHash = typeof availability.faviconPHash === 'string' && FAVICON_PHASH_RE.test(availability.faviconPHash)
    ? availability.faviconPHash.toLowerCase() : null;
  const certificateFingerprint = tlsCertificateFingerprint(availability);
  const dnsSource = relationshipSourceEvidence('dns', availability.dns);
  const httpSource = relationshipSourceEvidence('http', availability.http);
  const projectedSource = (source: typeof dnsSource, truncated: boolean, ...families: string[]) => truncated
    ? { ...source, complete: false, truncated: true }
    : families.some(family => dnsQueryLimited(availability.dns, family)) ? { ...source, complete: false } : source;
  const sourceEvidence: RelationshipSourceProjection = {};
  if (nameservers.values.length) sourceEvidence.nameserver_set = [
    // The compact availability nameserver list can be registration data or a
    // DNS fallback. Its source is not distinguishable from this projection.
    ...(Array.isArray(availability.nameservers) && availability.nameservers.length
      ? [availability.source === 'dns' ? projectedSource(dnsSource, nameservers.truncated, 'ns')
        : unknownRelationshipSource('registration_or_dns')] : []),
    ...(Array.isArray(records.ns) && records.ns.length ? [projectedSource(dnsSource, nameservers.truncated, 'ns')] : []),
  ];
  if (ipAddresses.values.length) sourceEvidence.ip_address = [projectedSource(dnsSource, ipAddresses.truncated, 'a', 'aaaa')];
  if (certificateFingerprint) sourceEvidence.certificate = [relationshipSourceEvidence('tls', availability.tls)];
  if (trackingIdentifiers.values.length) sourceEvidence.tracking_identifier = [
    projectedSource(httpSource, trackingIdentifiers.truncated),
    relationshipSourceEvidence('page_identity', availability.pageIdentity),
  ];
  if (officialAssetHosts.length) sourceEvidence.official_asset = [projectedSource(httpSource, assets.truncated
    || officialDomainSource.length > MAX_OFFICIAL_DOMAINS)];
  // A homepage timestamp does not date the independently fetched favicon.
  if (faviconHash || faviconPHash) sourceEvidence.favicon = [unknownRelationshipSource('favicon')];
  return {
    version: RELATIONSHIP_EVIDENCE_VERSION,
    nameservers: nameservers.values,
    ipAddresses: ipAddresses.values,
    trackingIdentifiers: trackingIdentifiers.values,
    officialAssetHosts,
    faviconHash,
    faviconPHash,
    certificateFingerprint,
    sourceEvidence,
    truncated: nameservers.truncated || ipAddresses.truncated || trackingIdentifiers.truncated || assets.truncated
      || officialDomainSource.length > MAX_OFFICIAL_DOMAINS,
  };
}
