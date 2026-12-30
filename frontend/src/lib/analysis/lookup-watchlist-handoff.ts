import { hashString, normalizeEvidenceDomain } from '../../../../packages/cases/case-record-core.mts';
import { capturedWebCollectionQuality, normalizeWebCollectionQuality } from '../../../../packages/evidence/collection-quality.mts';
import { readRegistrationProvenance } from '../../../../packages/evidence/registration-nameservers.mts';
import { watchlistActiveDomains, type WatchlistComparableRecord } from './watchlist-history.ts';
import {
  MAX_WATCHLIST_NAME_LENGTH,
  type WatchlistCollection,
} from './watchlist-store.ts';

const NAME_PREFIX = 'Monitor · ';
const DOMAIN_FIELDS = [
  'availability',
  'nameservers',
  'createdDate',
  'expiryDate',
  'privacyProtected',
  'hasMx',
  'hasNullMx',
  'hasSpf',
  'hasDmarc',
] as const;
const SITE_FIELDS = [
  'activityStatus',
  'webCollectionQuality',
  'pageTitle',
  'httpSummaryVersion',
  'httpEvidenceStatus',
  'httpFinalOrigin',
  'httpResponseStatus',
  'httpTransportSecurity',
  'httpRedirectCount',
  'httpCrossOriginRedirect',
  'httpHttpsDowngrade',
  'httpContentType',
  'httpSecurityHeaders',
  'faviconHash',
  'faviconMatch',
  'faviconNearMatch',
  'hasPasswordField',
  'hasExternalPasswordForm',
  'phishingLanguageMatch',
  'reusesOfficialAssets',
  'riskModelVersion',
  'riskScore',
] as const;

function plainRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function defaultLookupWatchlistName(target: unknown): string {
  const domain = normalizeEvidenceDomain(target);
  if (!domain) return '';
  const complete = `${NAME_PREFIX}${domain}`;
  if (complete.length <= MAX_WATCHLIST_NAME_LENGTH) return complete;
  const suffix = `…${hashString(domain)}`;
  const visibleLength = MAX_WATCHLIST_NAME_LENGTH - NAME_PREFIX.length - suffix.length;
  return `${NAME_PREFIX}${domain.slice(0, Math.max(1, visibleLength))}${suffix}`;
}

export function buildLookupWatchlistRecord(
  target: unknown,
  evidenceRaw: unknown,
  scanDepth: 'fast' | 'deep',
): WatchlistComparableRecord | null {
  const domain = normalizeEvidenceDomain(target);
  if (!domain) return null;
  const evidence = plainRecord(evidenceRaw);
  const record: WatchlistComparableRecord = {
    domain,
    scanDepth,
    registrarName: evidence.registrar,
    ...readRegistrationProvenance(evidence),
    ...(Array.isArray(evidence.sourceCoverage) ? { sourceCoverage: evidence.sourceCoverage } : {}),
    ...(Array.isArray(evidence.qualifiedRegistrationFields) ? { qualifiedRegistrationFields: evidence.qualifiedRegistrationFields } : {}),
    ...(Array.isArray(evidence.qualifiedMailFlags) ? { qualifiedMailFlags: evidence.qualifiedMailFlags } : {}),
  };
  // Watchlist checks compare the site at the host, not a selected path.
  const selectedPage = evidence.webObservationMode === 'selected_url';
  if (selectedPage) {
    record.webCollectionQuality = capturedWebCollectionQuality('not_collected', 'not_collected');
  }
  for (const field of selectedPage ? DOMAIN_FIELDS : [...DOMAIN_FIELDS, ...SITE_FIELDS]) {
    if (!Object.hasOwn(evidence, field)) continue;
    if (field === 'webCollectionQuality') {
      const quality = normalizeWebCollectionQuality(evidence[field], scanDepth);
      if (quality) record.webCollectionQuality = quality;
      continue;
    }
    if (field === 'riskModelVersion' || field === 'riskScore') {
      const value = evidence[field];
      record[field] = typeof value === 'number' && Number.isFinite(value) ? value : null;
      continue;
    }
    record[field] = evidence[field];
  }
  return record;
}

export function singleWatchlistDestination(entry: WatchlistCollection[string], domain: string): boolean {
  const members = watchlistActiveDomains(entry);
  return members.length === 1 && members[0] === domain;
}

export function lookupWatchlistsForDomain(
  watchlists: WatchlistCollection,
  target: unknown,
): string[] {
  const domain = normalizeEvidenceDomain(target);
  if (!domain) return [];
  return Object.entries(watchlists)
    .filter(([, entry]) => watchlistActiveDomains(entry).includes(domain))
    .map(([name]) => name)
    .sort((left, right) => left.localeCompare(right));
}
