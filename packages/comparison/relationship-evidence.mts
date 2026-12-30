// Bounded, scan-local relationship evidence for Bulk. Shared
// observations can help an analyst pivot between domains, but they are not
// proof of common ownership, coordination, intent, or maliciousness. This
// module deliberately produces no aggregate score and is never a persistence
// boundary.

import { normalizeDomain } from '../evidence/domain-name.mts';
import { canonicalPublicIpAddress } from '../evidence/public-address-policy.mts';
import { groupBySimilarFavicon } from './favicon-similarity.mts';
import {
  FAVICON_RELATIONSHIP_DESCRIPTION, MAX_RELATIONSHIP_SOURCES_PER_DOMAIN, type RelationshipContribution, type RelationshipType,
  normalizeRelationshipSourceProjection, qualifyRelationshipSources, unknownRelationshipSource,
} from './relationship-provenance.mts';
import {
  RELATIONSHIP_EVIDENCE_SCHEMA,
  RELATIONSHIP_EVIDENCE_VERSION,
  SUPPORTED_RELATIONSHIP_EVIDENCE_VERSIONS,
  RELATIONSHIP_SOURCE_PROVENANCE_VERSION,
  SUPPORTED_TLS_RELATIONSHIP_PROFILE_VERSIONS,
  TLS_RELATIONSHIP_PROFILE_VERSION,
} from '../contracts/offline-comparison.mts';
import {
  CERTIFICATE_SHA_RE, FAVICON_PHASH_RE, FAVICON_SHA_RE, MAX_IPS_PER_ROW, MAX_NAMESERVERS_PER_ROW,
  MAX_OFFICIAL_ASSET_HOSTS_PER_ROW, MAX_TRACKING_IDS_PER_ROW, hostname, ipAddress, record,
} from './relationship-observation.mts';
export {
  MAX_IPS_PER_ROW, MAX_NAMESERVERS_PER_ROW, MAX_OFFICIAL_ASSET_HOSTS_PER_ROW, MAX_OFFICIAL_DOMAINS, MAX_TRACKING_IDS_PER_ROW,
  type RelationshipObservation, relationshipObservation,
} from './relationship-observation.mts';

export {
  RELATIONSHIP_EVIDENCE_SCHEMA,
  RELATIONSHIP_EVIDENCE_VERSION,
  SUPPORTED_RELATIONSHIP_EVIDENCE_VERSIONS,
  SUPPORTED_TLS_RELATIONSHIP_PROFILE_VERSIONS,
  TLS_RELATIONSHIP_PROFILE_VERSION,
};
export const MAX_RELATIONSHIP_ROWS = 2000;
export const MAX_RELATIONSHIP_GROUPS = 100;
export const MAX_RELATIONSHIP_DOMAINS = 50;
export const MAX_FAVICON_ROWS = 250;

const ARRAY_RELATIONSHIP_FIELDS: Readonly<Partial<Record<RelationshipType, Readonly<{ field: string; maximum: number }>>>> = {
  nameserver_set: { field: 'nameservers', maximum: MAX_NAMESERVERS_PER_ROW },
  ip_address: { field: 'ipAddresses', maximum: MAX_IPS_PER_ROW },
  tracking_identifier: { field: 'trackingIdentifiers', maximum: MAX_TRACKING_IDS_PER_ROW },
  official_asset: { field: 'officialAssetHosts', maximum: MAX_OFFICIAL_ASSET_HOSTS_PER_ROW },
};

export interface ScanRelationshipGroup {
  type: string;
  label: string;
  method: string;
  value: string;
  normalizedValue: string;
  domains: string[];
  description: string;
  sourceEvidence: RelationshipContribution[];
  observedAt: string | null;
  complete: boolean;
  truncated: boolean;
}

export interface ScanRelationshipSummary {
  version: typeof RELATIONSHIP_EVIDENCE_VERSION;
  groups: ScanRelationshipGroup[];
  excludedNonPublicAddresses: number;
  truncated: boolean;
  limitations: string[];
}

interface RelationshipRow {
  domain?: unknown;
  trusted?: unknown;
  relationship?: unknown;
}

interface NormalizedRelationshipRow {
  domain: string;
  observation: Record<string, unknown>;
}

function addBucket(buckets: Map<string, Set<string>>, value: string, domain: string): void {
  if (!value) return;
  if (!buckets.has(value)) buckets.set(value, new Set());
  buckets.get(value)?.add(domain);
}

function group(
  type: string,
  label: string,
  method: string,
  value: string,
  domains: string[],
  description: string,
  normalizedValue = value,
): ScanRelationshipGroup {
  return { type, label, method, value, normalizedValue, domains, description, ...qualifyRelationshipSources([], domains) };
}

function contributesToGroup(observation: Record<string, unknown>, item: ScanRelationshipGroup, domain: string): boolean {
  if (item.type === 'certificate') return typeof observation.certificateFingerprint === 'string'
    && observation.certificateFingerprint.toLowerCase() === item.normalizedValue;
  if (item.type === 'nameserver_set') return Array.isArray(observation.nameservers)
    && [...new Set(observation.nameservers.slice(0, MAX_NAMESERVERS_PER_ROW).map(hostname).filter(Boolean))].sort().join(' · ') === item.normalizedValue;
  const field = ARRAY_RELATIONSHIP_FIELDS[item.type as RelationshipType];
  if (field) return Array.isArray(observation[field.field]) && (observation[field.field] as unknown[]).slice(0, field.maximum).some((value) =>
    (item.type === 'ip_address' ? ipAddress(value) : item.type === 'official_asset' ? hostname(value) : value) === item.normalizedValue);
  return item.type === 'favicon' && item.normalizedValue.split('|').includes(`${domain}=${[
    typeof observation.faviconHash === 'string' && FAVICON_SHA_RE.test(observation.faviconHash) ? `sha256:${observation.faviconHash.toLowerCase()}` : '',
    typeof observation.faviconPHash === 'string' && FAVICON_PHASH_RE.test(observation.faviconPHash) ? `dhash:${observation.faviconPHash.toLowerCase()}` : '',
  ].filter(Boolean).join(',')}`);
}

/**
 * @param {Array<{domain?:unknown,trusted?:unknown,relationship?:unknown}>} rawRows
 */
export function buildScanRelationships(rawRows: RelationshipRow[]): ScanRelationshipSummary {
  const input = Array.isArray(rawRows) ? rawRows : [];
  let truncated = input.length > MAX_RELATIONSHIP_ROWS;
  const rows: NormalizedRelationshipRow[] = [];
  for (const raw of input.slice(0, MAX_RELATIONSHIP_ROWS)) {
    const domain = normalizeDomain(raw?.domain);
    const observation = record(raw?.relationship);
    if (!domain || raw?.trusted || !observation || !SUPPORTED_RELATIONSHIP_EVIDENCE_VERSIONS.some((version) => version === observation.version)) continue;
    rows.push({ domain, observation });
    if (observation.truncated === true) truncated = true;
  }

  const nameserverSets = new Map<string, Set<string>>();
  const addresses = new Map<string, Set<string>>();
  const identifiers = new Map<string, Set<string>>();
  const certificates = new Map<string, Set<string>>();
  const officialAssets = new Map<string, Set<string>>();
  let excludedNonPublicAddresses = 0;
  for (const { domain, observation } of rows) {
    const nameserverSource = Array.isArray(observation.nameservers) ? observation.nameservers : [];
    const addressSource = Array.isArray(observation.ipAddresses) ? observation.ipAddresses : [];
    const identifierSource = Array.isArray(observation.trackingIdentifiers) ? observation.trackingIdentifiers : [];
    const assetSource = Array.isArray(observation.officialAssetHosts) ? observation.officialAssetHosts : [];
    if (nameserverSource.length > MAX_NAMESERVERS_PER_ROW || addressSource.length > MAX_IPS_PER_ROW
      || identifierSource.length > MAX_TRACKING_IDS_PER_ROW || assetSource.length > MAX_OFFICIAL_ASSET_HOSTS_PER_ROW) truncated = true;
    const nameservers = nameserverSource.slice(0, MAX_NAMESERVERS_PER_ROW).map(hostname).filter(Boolean);
    if (nameservers.length) addBucket(nameserverSets, [...new Set(nameservers)].sort().join(' · '), domain);
    for (const value of addressSource.slice(0, MAX_IPS_PER_ROW)) {
      const address = ipAddress(value);
      if (!address) continue;
      const publicAddress = canonicalPublicIpAddress(address);
      if (publicAddress) addBucket(addresses, publicAddress, domain);
      else excludedNonPublicAddresses += 1;
    }
    for (const value of identifierSource.slice(0, MAX_TRACKING_IDS_PER_ROW)) {
      if (typeof value === 'string' && /^[a-z-]{1,40}:[A-Z0-9-]{1,64}$/.test(value)) {
        addBucket(identifiers, value, domain);
      }
    }
    const certificateFingerprint = typeof observation.certificateFingerprint === 'string'
      && observation.certificateFingerprint.length === 64
      && CERTIFICATE_SHA_RE.test(observation.certificateFingerprint)
      ? observation.certificateFingerprint.toLowerCase()
      : '';
    addBucket(certificates, certificateFingerprint, domain);
    for (const value of assetSource.slice(0, MAX_OFFICIAL_ASSET_HOSTS_PER_ROW)) addBucket(officialAssets, hostname(value), domain);
  }

  const output: ScanRelationshipGroup[] = [];
  for (const [value, domains] of nameserverSets) if (domains.size >= 2) output.push(group('nameserver_set', 'Shared nameserver set', 'Exact normalised set', value, [...domains].sort(), 'These domains reported the same normalised nameserver set retained by this scan.'));
  for (const [value, domains] of addresses) if (domains.size >= 2) output.push(group('ip_address', 'Shared IP address', 'Exact normalised address', value, [...domains].sort(), 'These domains resolved to the same IP address in this scan. Shared hosting and CDNs are common.'));
  for (const [value, domains] of certificates) if (domains.size >= 2) output.push(group('certificate', 'Shared TLS certificate', 'Exact leaf-certificate SHA-256', value, [...domains].sort(), 'These domains presented the same leaf certificate in this scan. Multi-domain certificates, shared hosting, CDNs, and managed platforms are common.'));
  for (const [value, domains] of identifiers) if (domains.size >= 2) output.push(group('tracking_identifier', 'Shared tracking identifier', 'Exact public identifier', value, [...domains].sort(), 'These pages exposed the same recognised public tracking identifier in bounded static HTML.'));

  const faviconRows = rows.slice(0, MAX_FAVICON_ROWS).map(({ domain, observation }) => ({
    domain,
    faviconHash: typeof observation.faviconHash === 'string' && FAVICON_SHA_RE.test(observation.faviconHash)
      ? observation.faviconHash.toLowerCase() : null,
    faviconPHash: typeof observation.faviconPHash === 'string' && FAVICON_PHASH_RE.test(observation.faviconPHash)
      ? observation.faviconPHash.toLowerCase() : null,
  }));
  if (rows.length > MAX_FAVICON_ROWS) truncated = true;
  for (const domains of groupBySimilarFavicon(faviconRows, 6)) {
    const distinctDomains = [...new Set(domains)].sort();
    if (distinctDomains.length >= 2) {
      const evidenceByDomain = new Map(faviconRows.map((row) => [row.domain, row]));
      const normalizedValue = distinctDomains.map((domain) => {
        const evidence = evidenceByDomain.get(domain);
        return `${domain}=${[
          evidence?.faviconHash ? `sha256:${evidence.faviconHash}` : '',
          evidence?.faviconPHash ? `dhash:${evidence.faviconPHash}` : '',
        ].filter(Boolean).join(',')}`;
      }).join('|');
      output.push(group(
        'favicon',
        'Connected favicon matches',
        'Exact SHA-256 or perceptual dHash distance ≤ 6',
        '',
        distinctDomains,
        FAVICON_RELATIONSHIP_DESCRIPTION,
        normalizedValue,
      ));
    }
  }
  for (const [value, domains] of officialAssets) output.push(group('official_asset', 'Official asset host match', 'Configured-domain host match', value, [...domains].sort(), 'One or more pages loaded an asset from this configured official domain or its subdomain.'));

  const order = new Map<string, number>(
    ['nameserver_set', 'ip_address', 'certificate', 'tracking_identifier', 'favicon', 'official_asset']
      .map((value, index) => [value, index]),
  );
  output.sort((left, right) => (Number(order.get(left.type)) - Number(order.get(right.type))) || left.value.localeCompare(right.value) || left.domains.join('|').localeCompare(right.domains.join('|')));
  if (output.length > MAX_RELATIONSHIP_GROUPS) truncated = true;
  const rowsByDomain = new Map<string, NormalizedRelationshipRow[]>();
  for (const row of rows) {
    const members = rowsByDomain.get(row.domain) ?? [];
    members.push(row);
    rowsByDomain.set(row.domain, members);
  }
  const groups = output.slice(0, MAX_RELATIONSHIP_GROUPS).map((item) => {
    const domains = item.domains.slice(0, MAX_RELATIONSHIP_DOMAINS);
    let groupTruncated = item.domains.length > domains.length || input.length > MAX_RELATIONSHIP_ROWS;
    if (groupTruncated) truncated = true;
    const contributors: RelationshipContribution[] = [];
    for (const domain of domains) for (const { observation } of rowsByDomain.get(domain) ?? []) {
      if (!contributesToGroup(observation, item, domain)) continue;
      const field = ARRAY_RELATIONSHIP_FIELDS[item.type as RelationshipType];
      if (field && Array.isArray(observation[field.field]) && (observation[field.field] as unknown[]).length > field.maximum) groupTruncated = true;
      const projection = Number(observation.version) >= RELATIONSHIP_SOURCE_PROVENANCE_VERSION
        ? normalizeRelationshipSourceProjection(observation.sourceEvidence) : {};
      for (const source of projection[item.type as RelationshipType] ?? [unknownRelationshipSource()]) {
        if (contributors.length >= MAX_RELATIONSHIP_DOMAINS * MAX_RELATIONSHIP_SOURCES_PER_DOMAIN) groupTruncated = true;
        else contributors.push({ domain, ...source });
      }
    }
    return { ...item, domains, ...qualifyRelationshipSources(contributors, domains, { truncated: groupTruncated, type: item.type as RelationshipType }) };
  });
  return {
    version: RELATIONSHIP_EVIDENCE_VERSION,
    groups,
    excludedNonPublicAddresses,
    truncated,
    limitations: [
      ...(excludedNonPublicAddresses ? [`${excludedNonPublicAddresses} non-public address observations were excluded from public-infrastructure grouping; their DNS answers remain in the scan evidence.`] : []),
      'Shared observations are investigation pivots, not proof of common ownership, coordination, intent, or maliciousness.',
      'Certificate relationships use exact native TLS leaf-certificate SHA-256 values only. Certificate Transparency counts and hostnames are never treated as certificate reuse.',
      'A shared certificate can reflect a multi-domain certificate, shared hosting, CDN, or managed platform and does not establish common control.',
    ],
  };
}
