// Stable normalized WHOIS contracts. Parsing and transport remain separate so
// consumers can depend on the record shape without importing network code.

import { isValidAsciiHostname, MAX_DOMAIN_NAME_LENGTH } from '../packages/contracts/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';

export const MAX_WHOIS_STATUSES = 100;
export const MAX_WHOIS_QUERY_HOPS = 6;
// A stopped referral remains evidence even when no further request is issued.
export const MAX_WHOIS_CHAIN_HOPS = MAX_WHOIS_QUERY_HOPS + 1;

export type WhoisScalarFields = Record<string, string | undefined>;

export type WhoisContact = {
  handle: string | null;
  roles: string[];
  name: string | null;
  names: string[];
  org: string | null;
  organizations: string[];
  email: string | null;
  emails: string[];
  phone: string | null;
  phones: string[];
  address: string | null;
  addresses: string[];
  publicIds: Array<{ type: string; identifier: string }>;
  links: never[];
};

export type WhoisLifecycle = {
  createdDate: string | null;
  expiryDate: string | null;
  updatedDate: string | null;
  createdDateIso: string | null;
  expiryDateIso: string | null;
  updatedDateIso: string | null;
};

/**
 * The chain position of the answer that published each registrar abuse value. 0 is the IANA answer, which describes the
 * top-level domain, and null is an answer that does not establish this domain or a usable time. Absent means not recorded.
 */
export type WhoisAbuseContactHops = { email?: number | null; phone?: number | null };

export type WhoisAuthority = {
  registrationStatus: 'registered' | 'not_found' | 'inconclusive';
  notFound: boolean;
  notFoundSource: string | null;
  authoritativeHop: string | null;
  failedHop: string | null;
  conflictingHop: string | null;
  chainStatus: 'complete' | 'partial';
};

function whoisServerName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_DOMAIN_NAME_LENGTH + 1) return null;
  const name = value.endsWith('.') ? value.slice(0, -1) : value;
  return isValidAsciiHostname(name) ? name.toLowerCase() : null;
}

/** Only the registry identified by the discovery referral can date its
 * publication. Never use the time of a subsequent registrar query. */
export function whoisPublicationTime(
  chain: unknown, authoritativeHop: unknown, mode: 'retained' | 'live',
): string | null {
  if (!Array.isArray(chain)) return null;
  const first = chain[0]?.queriedAt;
  const discovery = normalizeExplicitIsoTimestamp(first);
  // A non-null invalid clock keeps registrationDate from treating a broken
  // sequence as a missing (and therefore unrestricted) observation time.
  if (first != null && !discovery) return '';
  const registry = chain[1];
  if (!whoisServerName(authoritativeHop) || registry?.server !== authoritativeHop
    || registry.error != null || registry.queriedAt == null) {
    // A discovery timestamp can constrain older retained records, but cannot
    // stand in for a missing registry timestamp during collection.
    return mode === 'live' && authoritativeHop != null ? null : discovery;
  }
  const publication = normalizeExplicitIsoTimestamp(registry.queriedAt);
  if (!publication || (discovery && publication < discovery)) return '';
  return publication;
}

/** The registration decision and its compact diagnostics must agree about
 * which server answered and which distinct referral failed. */
export function hasFailedWhoisReferral(source: Readonly<Record<string, unknown>>): boolean {
  const registry = whoisServerName(source.authoritativeHop);
  const failed = whoisServerName(source.failedHop);
  return source.conflictingHop === null && registry !== null && failed !== null && registry !== failed;
}

export type ParsedWhoisRecord = Record<string, unknown> & Partial<{
  domainName: string;
  registryDomainId: string;
  registrar: string;
  registrarUrl: string;
  registrarWhoisServer: string;
  registrarIanaId: string;
  reseller: string;
  createdDate: string;
  expiryDate: string;
  updatedDate: string;
  abuseEmail: string;
  abusePhone: string;
  dnssec: string;
  eligibilityType: string;
  eligibilityId: string;
  registrantId: string;
  registrantName: string;
  registrantOrg: string;
  registrantEmail: string;
  registrantPhone: string;
  registrantAddress: string;
  registrantStreet: string;
  registrantCity: string;
  registrantState: string;
  registrantPostalCode: string;
  registrantCountry: string;
  adminId: string;
  adminName: string;
  adminOrg: string;
  adminEmail: string;
  adminPhone: string;
  adminAddress: string;
  adminStreet: string;
  adminCity: string;
  adminState: string;
  adminPostalCode: string;
  adminCountry: string;
  techId: string;
  techName: string;
  techOrg: string;
  techEmail: string;
  techPhone: string;
  techAddress: string;
  techStreet: string;
  techCity: string;
  techState: string;
  techPostalCode: string;
  techCountry: string;
  billingId: string;
  billingName: string;
  billingOrg: string;
  billingEmail: string;
  billingPhone: string;
  billingAddress: string;
  billingStreet: string;
  billingCity: string;
  billingState: string;
  billingPostalCode: string;
  billingCountry: string;
}> & {
  nameservers: string[];
  statuses: string[];
  createdDateIso: string | null;
  expiryDateIso: string | null;
  updatedDateIso: string | null;
  lifecycle: WhoisLifecycle;
  contactsByRole: Record<string, WhoisContact[]>;
  abuseContactHops?: WhoisAbuseContactHops;
  fieldsTruncated: string[];
} & WhoisAuthority;
