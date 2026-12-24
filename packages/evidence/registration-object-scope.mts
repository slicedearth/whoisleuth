import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { parseCredentialFreeHttpUrl } from './lookup-target.mts';

/** A company suffix alone must not identify a registrar whose name uses another script. */
export function registrarComparisonKey(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

/** Partition an observed hostname from the registration identity already selected by the caller. */
export function registrationObjectScope(registrableDomain: unknown, observedHostname: unknown) {
  if (typeof registrableDomain !== 'string' || registrableDomain !== registrableDomain.toLowerCase()
    || !isValidAsciiHostname(registrableDomain)) return null;
  const candidate = typeof observedHostname === 'string' && observedHostname === observedHostname.toLowerCase()
    && isValidAsciiHostname(observedHostname) ? observedHostname : '';
  const host = candidate === registrableDomain || candidate.endsWith(`.${registrableDomain}`) ? candidate : null;
  return {
    registrableDomain,
    tld: registrableDomain.split('.').at(-1)!,
    observedHostname: host,
    relation: host === null ? 'unknown' : host === registrableDomain ? 'apex' : 'child',
  } as const;
}

/** A retained origin supplies a destination host, not another retained incident URL. */
export function observedDestinationHostname(value: unknown): string | null {
  const url = parseCredentialFreeHttpUrl(value, 2_048);
  return url && isValidAsciiHostname(url.hostname) ? url.hostname : null;
}
