import { isValidAsciiDomainName } from '../contracts/domain-name.mts';
import { sourceEligibility } from './evidence-eligibility.mts';

export const PORTABLE_REGISTRATION_NAMESERVER_LIMIT = 200;

function canonicalPublishedName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/u, '') : null;
  return isValidAsciiDomainName(name) ? name : null;
}

export function registrationPublicationMatchesDomain(publicationName: unknown, domain: unknown): boolean {
  const published = canonicalPublishedName(publicationName);
  return published !== null && published === canonicalPublishedName(domain);
}

/** WHOIS leads only when it names the domain and RDAP does not. */
export function whoisPublicationLeads(domain: unknown, rdapName: unknown, whoisName: unknown): boolean {
  return registrationPublicationMatchesDomain(whoisName, domain) && !registrationPublicationMatchesDomain(rdapName, domain);
}

/** Content with no domain name cannot be tied to this domain. A not-found answer has no publication to name. */
export function unnamedPublication(domain: unknown, publication: Readonly<Record<string, unknown>>, name: unknown): boolean {
  return domain != null && name == null && publication.registrationStatus !== 'not_found' && Object.keys(publication).length > 0;
}

/** A source's state, with any limit recorded on its diagnostic or on its answer as a whole. */
export function registrationSource(diagnostic: Readonly<Record<string, unknown>>, answer: Readonly<Record<string, unknown>>) {
  const limited = [diagnostic, answer].some(item => item.complete === false || item.truncated === true);
  return { state: diagnostic.status, complete: limited ? false : null };
}

/** Whether an omission can affect this value. Omissions elsewhere in the publication do not count. */
export function publishedValueLimited(
  publication: Readonly<Record<string, unknown>>, field: 'registrar' | 'dnssec' | 'dsData' | 'nameservers' | 'statuses',
): boolean {
  const { fieldsTruncated: fields, truncatedEntityRoles: roles } = publication;
  return publication.serverTruncated === true || publication.truncated === true || publication[`${field}Truncated`] === true
    || Array.isArray(fields) && (fields.length > 64 || fields.includes(field))
    || field === 'registrar' && Array.isArray(roles) && (roles.length > 11 || roles.includes('registrar'));
}

/** Qualify a published set before a presentation or storage cap can shorten it. */
export function completePublishedNameservers(
  publication: Readonly<Record<string, unknown>>,
  source: Readonly<{ state: unknown; complete?: boolean | null }>,
  domain: unknown,
  name: unknown,
): string[] | null {
  const { nameservers } = publication;
  if (!registrationPublicationMatchesDomain(name, domain)
    || !sourceEligibility({ state: source.state, complete: source.complete }).eligible
    || publishedValueLimited(publication, 'nameservers') || publication.chainStatus === 'partial'
    || !Array.isArray(nameservers) || !nameservers.length
    || nameservers.length >= PORTABLE_REGISTRATION_NAMESERVER_LIMIT) return null;
  const values = new Set<string>();
  for (const item of nameservers) {
    const name = canonicalPublishedName(item);
    if (!name) return null;
    values.add(name);
  }
  return [...values].sort();
}
