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
    || publication.nameserversTruncated === true || publication.serverTruncated === true
    || publication.truncated === true || publication.chainStatus === 'partial'
    || (Array.isArray(publication.fieldsTruncated) && publication.fieldsTruncated.includes('nameservers'))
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
