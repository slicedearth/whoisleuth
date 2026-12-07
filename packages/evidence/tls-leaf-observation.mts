import { lookupObservationHostname } from './lookup-target.mts';
import { normalizeExplicitIsoTimestamp } from './observation.mts';

type JsonRecord = Record<string, unknown>;
const record = (value: unknown): JsonRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
const SHA256_HEX = /^[a-f0-9]{64}$/u;

/** A leaf certificate SHA-256 as 64 lowercase hex digits; any other digest, length or encoding is not this value. */
export function canonicalLeafCertificateSha256(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 95) return null;
  const hex = value.trim().toLowerCase().replaceAll(':', '');
  return SHA256_HEX.test(hex) ? hex : null;
}

/**
 * The leaf certificate SHA-256 from one Lookup's TLS observation, with the hostname it was observed for and its source
 * time. Only the leaf certificate digest is read: never the public-key (SPKI) digest, a SHA-1 digest, the issuer or the
 * chain. The hostname is withheld when the availability scope names another registration domain, and the value is
 * present only for a successful, complete, untruncated observation.
 */
export function lookupTlsLeafObservation(availabilityValue: unknown, domain: string) {
  const availability = record(availabilityValue);
  const tls = record(availability.tls);
  const scoped = (availability.domain === undefined || availability.domain === domain)
    ? lookupObservationHostname({ domain: availability.domain ?? domain, observationHostname: availability.observationHostname }) : null;
  const observedHost = typeof tls.hostname === 'string' ? tls.hostname.trim().toLowerCase().replace(/\.$/u, '') : null;
  const present = Object.keys(tls).length > 0;
  const complete = present && tls.status === 'success' && tls.complete !== false && tls.truncated !== true;
  const fingerprint = canonicalLeafCertificateSha256(record(tls.certificate).fingerprintSha256);
  return {
    source: present ? 'tls' as const : null,
    hostname: observedHost && observedHost !== scoped ? observedHost : scoped,
    observedAt: normalizeExplicitIsoTimestamp(tls.observedAt),
    complete: complete && fingerprint !== null,
    fingerprintSha256: complete ? fingerprint : null,
  };
}

export type LookupTlsLeafObservation = ReturnType<typeof lookupTlsLeafObservation>;
