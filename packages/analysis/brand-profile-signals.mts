import { hammingDistanceHex, isInformativePerceptualHash } from './perceptual-hash-comparison.mts';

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

/** Build once per selected profile, never across revisions or workspaces. */
export function prepareDomainMatch(profile: DomainLists | null) {
  const declarations = new Map<string, BrandDomainMatch>();
  if (profile) {
    for (const [kind, values, reason] of [
      ['official', profile.officialDomains, 'Exact official-domain declaration'],
      ['partner', profile.approvedPartnerDomains, 'Exact approved-partner declaration'],
      ['allowlisted', profile.allowlistedDomains, 'Exact domain allowlist entry'],
    ] as const) {
      for (const value of values) {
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
  return profile && domain ? prepareDomainMatch(profile)(domain) : null;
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
  return prepareProfileSignals(profile)(domain, evidence);
}

function evaluateSignals(
  domain: string,
  evidence: Record<string, unknown>,
  profile: BrandProfileSignalProfile | null,
  match: ReturnType<typeof prepareDomainMatch>,
): Readonly<{
  trusted: 'official' | 'partner' | 'allowlisted' | null;
  faviconMatch: boolean;
  faviconNearMatch: boolean;
  reusesOfficialAssets: boolean;
}> {
  const trusted = match(domain)?.kind ?? null;
  if (!profile || trusted) return { trusted, faviconMatch: false, faviconNearMatch: false, reusesOfficialAssets: false };
  const exact = Boolean(evidence.faviconHash && profile.officialFaviconHash && evidence.faviconHash === profile.officialFaviconHash);
  const distance = !exact && isInformativePerceptualHash(evidence.faviconPHash) && isInformativePerceptualHash(profile.officialFaviconPHash)
    ? hammingDistanceHex(evidence.faviconPHash, profile.officialFaviconPHash)
    : null;
  const reused = Array.isArray(evidence.externalAssetHosts)
    && evidence.externalAssetHosts.some((host: unknown) => typeof host === 'string' && match(host)?.kind === 'official');
  return {
    trusted: null,
    faviconMatch: exact,
    faviconNearMatch: !exact && distance !== null && distance <= 8,
    reusesOfficialAssets: reused,
  };
}
