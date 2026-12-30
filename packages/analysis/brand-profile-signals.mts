import { hammingDistanceHex, isInformativePerceptualHash } from './perceptual-hash-comparison.mts';
import { isWebCollectionQuality } from '../evidence/collection-quality.mts';

export type BrandProfileSignalProfile = Readonly<{
  officialDomains: readonly string[];
  approvedPartnerDomains: readonly string[];
  allowlistedDomains: readonly string[];
  officialFaviconHash: string;
  officialFaviconPHash: string;
}>;

function normalizedDomain(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/u, '');
}

export type BrandDomainMatch = Readonly<{
  kind: 'official' | 'partner' | 'allowlisted';
  matchedDomain: string;
  reason: string;
}>;
type DomainLists = Pick<BrandProfileSignalProfile, 'officialDomains' | 'approvedPartnerDomains' | 'allowlistedDomains'>;

const DECLARATIONS = [
  ['official', 'officialDomains', 'Exact official-domain declaration'],
  ['partner', 'approvedPartnerDomains', 'Exact approved-partner declaration'],
  ['allowlisted', 'allowlistedDomains', 'Exact domain allowlist entry'],
] as const;

/** Build once per selected profile, never across revisions or workspaces. */
export function prepareDomainMatch(profile: DomainLists | null) {
  const declarations = new Map<string, BrandDomainMatch>();
  if (profile) {
    for (const [kind, field, reason] of DECLARATIONS) {
      for (const value of profile[field]) {
        const matchedDomain = normalizedDomain(value);
        if (!declarations.has(matchedDomain)) {
          declarations.set(matchedDomain, Object.freeze({ kind, matchedDomain, reason }));
        }
      }
    }
  }
  return (domain: string): BrandDomainMatch | null => domain ? declarations.get(normalizedDomain(domain)) ?? null : null;
}

export function profileDomainMatch(domain: string, profile: DomainLists | null = null): BrandDomainMatch | null {
  if (!profile || !domain) return null;
  const matchedDomain = normalizedDomain(domain);
  for (const [kind, field, reason] of DECLARATIONS) {
    if (profile[field].some(value => normalizedDomain(value) === matchedDomain)) {
      return { kind, matchedDomain, reason };
    }
  }
  return null;
}

export function profileDomainKind(
  domain: string,
  profile: BrandProfileSignalProfile | null = null,
): 'official' | 'partner' | 'allowlisted' | null {
  return profileDomainMatch(domain, profile)?.kind ?? null;
}

export function prepareProfileSignals(profile: BrandProfileSignalProfile | null) {
  const match = prepareDomainMatch(profile);
  return (domain: string, evidence: Record<string, unknown>) => evaluateSignals(domain, evidence, profile, match);
}

export function profileSignals(
  domain: string,
  evidence: Record<string, unknown>,
  profile: BrandProfileSignalProfile | null = null,
) {
  const match = Array.isArray(evidence.externalAssetHosts) && evidence.externalAssetHosts.length
    ? prepareDomainMatch(profile)
    : (value: string) => profileDomainMatch(value, profile);
  return evaluateSignals(domain, evidence, profile, match);
}

function evaluateSignals(
  domain: string,
  evidence: Record<string, unknown>,
  profile: BrandProfileSignalProfile | null,
  match: ReturnType<typeof prepareDomainMatch>,
): Readonly<{
  trusted: 'official' | 'partner' | 'allowlisted' | null;
  faviconMatch: boolean | null;
  faviconNearMatch: boolean | null;
  reusesOfficialAssets: boolean | null;
}> {
  const trusted = match(domain)?.kind ?? null;
  if (!profile || trusted) return { trusted, faviconMatch: null, faviconNearMatch: null, reusesOfficialAssets: null };
  const exact = typeof evidence.faviconHash === 'string' && evidence.faviconHash && profile.officialFaviconHash
    ? evidence.faviconHash === profile.officialFaviconHash : null;
  const distance = !exact && isInformativePerceptualHash(evidence.faviconPHash) && isInformativePerceptualHash(profile.officialFaviconPHash)
    ? hammingDistanceHex(evidence.faviconPHash, profile.officialFaviconPHash)
    : null;
  const assets = evidence.externalAssetHosts;
  const reused = Array.isArray(assets) && assets.some(host => typeof host === 'string' && match(host)?.kind === 'official');
  const assetsChecked = profile.officialDomains.length > 0 && Array.isArray(assets)
    && isWebCollectionQuality(evidence.webCollectionQuality) && evidence.webCollectionQuality.page === 'complete'
    && assets.every(host => typeof host === 'string' && host.length > 0);
  return {
    trusted: null,
    faviconMatch: exact,
    faviconNearMatch: distance === null ? null : distance <= 8,
    reusesOfficialAssets: reused || assetsChecked ? reused : null,
  };
}
