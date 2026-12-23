// The exact observed hostname's TLS public-key digest from an already admitted
// Lookup. Field selection follows the saved-Lookup domain-control projection:
// the public-key fingerprint, never the leaf-certificate fingerprint.
import { normalizeExplicitIsoTimestamp } from './observation.mts';
import { lookupObservationHostname } from './lookup-target.mts';

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};

/** The envelope supplies the target. A legacy capture may omit SNI, but an explicit SNI cannot override it. */
export function lookupTlsScope(availability: Fields, domain: string) {
  const tls = record(availability.tls);
  const hostname = availability.domain === undefined || availability.domain === domain
    ? lookupObservationHostname({ domain, observationHostname: availability.observationHostname }) : null;
  const sni = lookupObservationHostname({ domain: tls.sniHost });
  return { hostname, sni, matches: hostname !== null && (tls.sniHost === undefined || sni === hostname) };
}

function spki(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  const text = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/u.test(text) ? text : null;
}

export function tlsPublicKeyDigest(tls: Fields) {
  const key = record(record(tls.certificate).publicKey).fingerprintSha256;
  const legacy = tls.spkiSha256;
  if (key != null && legacy != null && spki(key) !== spki(legacy)) return null;
  return spki(key ?? legacy);
}

/** Retain the source and its timing, but never attach a different host's handshake to the requested host. */
export function scopedLookupTls(availability: Fields, domain: string): Fields {
  const tls = record(availability.tls);
  if (tls.sniHost !== undefined && !lookupTlsScope(availability, domain).matches) {
    return { source: tls.source, status: 'partial', complete: false, observedAt: tls.observedAt, sniHost: tls.sniHost,
      limitations: ['The TLS server name does not match the observed hostname.'] };
  }
  const certificate = record(tls.certificate);
  if (tls.spkiSha256 != null && record(certificate.publicKey).fingerprintSha256 != null && !tlsPublicKeyDigest(tls)) {
    return { ...tls, complete: false, spkiSha256: null, certificate: { ...certificate, publicKey: null } };
  }
  return tls;
}

/** One declared source clock; conflicting or invalid clocks give no time. */
function sourceClock(...values: unknown[]): string | null {
  const declared = values.filter(value => value !== undefined && value !== null);
  const times = declared.map(normalizeExplicitIsoTimestamp);
  return times.length && times.every(time => time !== null && time === times[0]) ? times[0]! : null;
}

/**
 * A value is present only for a complete, successful TLS observation with a
 * readable public-key digest. Partial, failed, missing or malformed evidence
 * carries no value and can never stand for a match or an absence.
 */
export function lookupTlsPublicKeyObservation(availabilityValue: unknown, domain: string) {
  const availability = record(availabilityValue);
  const tls = record(availability.tls);
  const scope = lookupTlsScope(availability, domain);
  const status = typeof tls.status === 'string' ? tls.status.toLowerCase() : '';
  const complete = (status === 'success' || status === 'complete') && tls.complete !== false && tls.truncated !== true;
  const value = complete && scope.matches ? tlsPublicKeyDigest(tls) : null;
  return {
    hostname: scope.matches ? scope.hostname : null,
    observedAt: sourceClock(tls.observedAt, tls.checkedAt),
    complete: value !== null,
    spkiSha256: value,
  };
}

export type LookupTlsPublicKeyObservation = ReturnType<typeof lookupTlsPublicKeyObservation>;
