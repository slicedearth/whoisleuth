// The exact observed hostname's TLS public-key digest from an already admitted
// Lookup. Field selection follows the saved-Lookup domain-control projection:
// the public-key fingerprint, never the leaf-certificate fingerprint.
import { normalizeExplicitIsoTimestamp } from './observation.mts';
import { lookupObservationHostname } from './lookup-target.mts';

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};

function spki(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  const text = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/u.test(text) ? text : null;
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
  const publicKey = record(record(tls.certificate).publicKey);
  const status = typeof tls.status === 'string' ? tls.status.toLowerCase() : '';
  const complete = (status === 'success' || status === 'complete') && tls.complete !== false && tls.truncated !== true;
  const value = complete ? spki(publicKey.fingerprintSha256 ?? tls.spkiSha256) : null;
  return {
    hostname: lookupObservationHostname({ domain, ...availability }),
    observedAt: sourceClock(tls.observedAt, tls.checkedAt),
    complete: value !== null,
    spkiSha256: value,
  };
}

export type LookupTlsPublicKeyObservation = ReturnType<typeof lookupTlsPublicKeyObservation>;
