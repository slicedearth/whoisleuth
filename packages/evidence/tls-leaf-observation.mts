import { lookupObservationHostname } from './lookup-target.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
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
 * chain. The Lookup envelope decides the observation scope: the collector's `sniHost` can only agree with that scope,
 * never supply or restore one the envelope does not establish. A value is present only for a successful observation
 * that states it is complete and untruncated; an omitted quality flag is not treated as a favourable one.
 */
export function lookupTlsLeafObservation(availabilityValue: unknown, domain: string) {
  const availability = record(availabilityValue);
  const tls = record(availability.tls);
  const scoped = (availability.domain === undefined || availability.domain === domain)
    ? lookupObservationHostname({ domain: availability.domain ?? domain, observationHostname: availability.observationHostname }) : null;
  const sniHost = typeof tls.sniHost === 'string' && isValidAsciiHostname(tls.sniHost) && tls.sniHost === tls.sniHost.toLowerCase() ? tls.sniHost : null;
  const present = Object.keys(tls).length > 0;
  const quality = present && tls.status === 'success' && tls.complete === true && tls.truncated === false;
  const fingerprint = canonicalLeafCertificateSha256(record(tls.certificate).fingerprintSha256);
  // A rejected envelope leaves no hostname at all; otherwise a different handshake host is reported as that host.
  const hostname = scoped === null ? null : sniHost ?? scoped;
  const complete = quality && sniHost !== null && sniHost === scoped && fingerprint !== null;
  return {
    source: present ? 'tls' as const : null,
    hostname,
    observedAt: normalizeExplicitIsoTimestamp(tls.observedAt),
    complete,
    fingerprintSha256: complete ? fingerprint : null,
  };
}

export type LookupTlsLeafObservation = ReturnType<typeof lookupTlsLeafObservation>;
