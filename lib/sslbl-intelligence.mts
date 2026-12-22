// Exact local matching against the generated SSLBL certificate snapshot.
// Lookup never contacts SSLBL. A stale snapshot can preserve a historical
// positive match, but a stale miss remains inconclusive.

import { SSLBL_CERTIFICATE_SNAPSHOT } from './sslbl-certificates.generated.mts';
import { createHash } from 'node:crypto';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import {
  SSLBL_SNAPSHOT_SCHEMA,
  SSLBL_SNAPSHOT_VERSION,
  SSLBL_SOURCE_URL,
  MAX_SSLBL_SNAPSHOT_ENTRIES,
  MAX_SSLBL_FINGERPRINT_CHUNKS,
} from '../packages/contracts/sslbl-snapshot.mts';

export const SSLBL_INTELLIGENCE_VERSION = 1;
export const SSLBL_SNAPSHOT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
export const SSLBL_SNAPSHOT_EXPIRED_AGE_MS = 45 * 24 * 60 * 60 * 1000;
// https://abuse.ch/blog/sslbl-is-being-retired/ — no additions from 3 December.
const RETIRED_AT = Date.parse('2026-12-03T07:00:00.000Z');
export const SSLBL_ARCHIVE = Object.freeze({
  sourceUpdatedAt: '2026-12-02T10:33:06.000Z',
  generatedAt: '2026-12-05T20:02:15.000Z',
  sourceDigestSha256: '232f09b16ecff6bc9745fe1d237e6bdf1ac083dc17f8d4f6c941d8b01f8fb8b0',
  entriesDigestSha256: 'b9957b11b55bd7343220b772d7c62b6e4930a9d72e4f374c006096a78835c0c4',
  entryCount: 11_413,
});
export { MAX_SSLBL_SNAPSHOT_ENTRIES, MAX_SSLBL_FINGERPRINT_CHUNKS };

type UnknownRecord = Record<string, unknown>;
export type SslblSnapshot = Readonly<{
  schema: string;
  version: number;
  source: string;
  sourceUpdatedAt: string;
  generatedAt: string;
  sourceDigestSha256: string;
  entriesDigestSha256: string;
  entryCount: number;
  fingerprintChunks: readonly string[];
}>;
type SslblIntelligenceStatus = 'success' | 'stale' | 'unavailable';
type SslblIntelligenceVerdict = 'listed' | 'not_listed' | 'inconclusive';
type ValidatedSslblSnapshot = Readonly<{
  snapshot: SslblSnapshot;
  fingerprints: Set<string>;
}>;
export type SslblSnapshotHealth = Readonly<{
  state: 'current' | 'stale' | 'expired' | 'invalid';
  sourceUpdatedAt: string | null;
  generatedAt: string | null;
  ageSeconds: number | null;
  entryCount: number | null;
  digestSha256: string | null;
  detail: string;
}>;
export type SslblCertificateIntelligence = Readonly<{
  sslblVersion: typeof SSLBL_INTELLIGENCE_VERSION;
  source: 'sslbl';
  status: SslblIntelligenceStatus;
  verdict: SslblIntelligenceVerdict;
  complete: boolean;
  observedAt: string;
  fingerprintSha1: string | null;
  referenceUrl: string | null;
  snapshot: Readonly<{
    sourceUpdatedAt: string | null;
    generatedAt: string | null;
    ageSeconds: number | null;
    entryCount: number | null;
    digestSha256: string | null;
  }>;
  detail: string;
  limitations: readonly string[];
}>;

const SHA1_RE = /^[a-f0-9]{40}$/u;
const SHA256_RE = /^[a-f0-9]{64}$/u;

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function timestamp(value: unknown): string | null {
  return normalizeExplicitIsoTimestamp(value);
}

function normalizedFingerprint(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replaceAll(':', '').trim().toLowerCase();
  return SHA1_RE.test(normalized) ? normalized : null;
}

function fingerprintDigest(fingerprints: Set<string>): string {
  return createHash('sha256')
    .update([...fingerprints].sort().join('\n'), 'utf8')
    .digest('hex');
}

function validateSnapshot(value: unknown): ValidatedSslblSnapshot | null {
  const candidate = record(value);
  const sourceUpdatedAt = timestamp(candidate.sourceUpdatedAt);
  const generatedAt = timestamp(candidate.generatedAt);
  if (candidate.schema !== SSLBL_SNAPSHOT_SCHEMA
    || candidate.version !== SSLBL_SNAPSHOT_VERSION
    || candidate.source !== SSLBL_SOURCE_URL
    || !sourceUpdatedAt
    || !generatedAt
    || Date.parse(sourceUpdatedAt) > Date.parse(generatedAt)
    || typeof candidate.sourceDigestSha256 !== 'string'
    || !SHA256_RE.test(candidate.sourceDigestSha256)
    || typeof candidate.entriesDigestSha256 !== 'string'
    || !SHA256_RE.test(candidate.entriesDigestSha256)
    || !Number.isSafeInteger(candidate.entryCount)
    || Number(candidate.entryCount) < 1
    || Number(candidate.entryCount) > MAX_SSLBL_SNAPSHOT_ENTRIES
    || !Array.isArray(candidate.fingerprintChunks)
    || candidate.fingerprintChunks.length < 1
    || candidate.fingerprintChunks.length > MAX_SSLBL_FINGERPRINT_CHUNKS) {
    return null;
  }
  const fingerprints = new Set<string>();
  for (const chunk of candidate.fingerprintChunks) {
    if (typeof chunk !== 'string' || chunk.length > 4_000 || !chunk.endsWith('\n')) return null;
    for (const line of chunk.split('\n')) {
      if (!line) continue;
      if (!SHA1_RE.test(line) || fingerprints.has(line)) return null;
      fingerprints.add(line);
      if (fingerprints.size > MAX_SSLBL_SNAPSHOT_ENTRIES) return null;
    }
  }
  if (fingerprints.size !== candidate.entryCount
    || fingerprintDigest(fingerprints) !== candidate.entriesDigestSha256) {
    return null;
  }
  return {
    snapshot: candidate as unknown as SslblSnapshot,
    fingerprints,
  };
}

let builtInSnapshotValidation: ValidatedSslblSnapshot | null | undefined;
const admittedSnapshots = new WeakMap<object, ValidatedSslblSnapshot>();

/** Admit once, then reuse the exact immutable projection in a bounded cache. */
export function admitSslblSnapshot(value: unknown): SslblSnapshot {
  const admitted = validateSnapshot(value);
  if (!admitted) throw new TypeError('Invalid certificate fingerprint snapshot.');
  const { schema, version, source, sourceUpdatedAt, generatedAt, sourceDigestSha256, entriesDigestSha256, entryCount, fingerprintChunks } = admitted.snapshot;
  const snapshot = Object.freeze({
    schema, version, source, sourceUpdatedAt, generatedAt, sourceDigestSha256, entriesDigestSha256, entryCount,
    fingerprintChunks: Object.freeze([...fingerprintChunks]),
  });
  admittedSnapshots.set(snapshot, { snapshot, fingerprints: admitted.fingerprints });
  return snapshot;
}

function validatedSnapshot(value: unknown | undefined): ValidatedSslblSnapshot | null {
  if (value !== undefined) return (value && typeof value === 'object' ? admittedSnapshots.get(value) : undefined) ?? validateSnapshot(value);
  if (builtInSnapshotValidation === undefined) {
    builtInSnapshotValidation = validateArchive(SSLBL_CERTIFICATE_SNAPSHOT);
  }
  return builtInSnapshotValidation;
}

// Pin the publication and the recomputed membership digest independently of
// the generated asset. An old cache cannot inherit the archive's exception.
function validateArchive(value: unknown): ValidatedSslblSnapshot | null {
  const validated = validateSnapshot(value);
  return validated && isSslblArchive(validated.snapshot) ? validated : null;
}

export function isSslblArchive(snapshot: SslblSnapshot): boolean {
  return snapshot.sourceUpdatedAt === SSLBL_ARCHIVE.sourceUpdatedAt
    && snapshot.generatedAt === SSLBL_ARCHIVE.generatedAt
    && snapshot.sourceDigestSha256 === SSLBL_ARCHIVE.sourceDigestSha256
    && snapshot.entriesDigestSha256 === SSLBL_ARCHIVE.entriesDigestSha256
    && snapshot.entryCount === SSLBL_ARCHIVE.entryCount;
}

function snapshotState(snapshot: SslblSnapshot, now: number, ageMs: number) {
  if (now >= RETIRED_AT && isSslblArchive(snapshot)) return 'historical';
  if (ageMs > SSLBL_SNAPSHOT_EXPIRED_AGE_MS) return 'expired';
  return now >= RETIRED_AT || ageMs > SSLBL_SNAPSHOT_MAX_AGE_MS ? 'stale' : 'current';
}

function effectiveNow(value: string | number | Date | undefined): number {
  const candidate = value instanceof Date
    ? value.getTime()
    : typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Date.parse(normalizeExplicitIsoTimestamp(value) ?? '')
        : Date.now();
  return Number.isFinite(candidate) ? candidate : Date.now();
}

export function sslblSnapshotHealth(
  options: Readonly<{
    snapshot?: unknown;
    now?: string | number | Date;
  }> = {},
): SslblSnapshotHealth {
  const validated = validatedSnapshot(options.snapshot);
  if (!validated) {
    return Object.freeze({
      state: 'invalid',
      sourceUpdatedAt: null,
      generatedAt: null,
      ageSeconds: null,
      entryCount: null,
      digestSha256: null,
      detail: 'The local SSLBL certificate snapshot is missing or failed validation.',
    });
  }
  const now = effectiveNow(options.now);
  const sourceUpdatedAt = timestamp(validated.snapshot.sourceUpdatedAt);
  const generatedAt = timestamp(validated.snapshot.generatedAt);
  if (!sourceUpdatedAt || !generatedAt || Date.parse(sourceUpdatedAt) > now) {
    return Object.freeze({
      state: 'invalid',
      sourceUpdatedAt,
      generatedAt,
      ageSeconds: null,
      entryCount: validated.snapshot.entryCount,
      digestSha256: validated.snapshot.entriesDigestSha256,
      detail: 'The local SSLBL certificate snapshot has invalid or future-dated timestamps.',
    });
  }
  const ageMs = now - Date.parse(sourceUpdatedAt);
  const state = snapshotState(validated.snapshot, now, ageMs);
  const detail = {
    historical: 'Verified historical SSLBL archive. The publisher stopped adding certificates on 3 December 2026.',
    current: 'The local SSLBL certificate snapshot is current.',
    stale: 'The local SSLBL certificate snapshot is stale; positive matches remain review leads and misses are inconclusive.',
    expired: 'The local SSLBL certificate snapshot is too old to support a current comparison.',
  }[state];
  return Object.freeze({
    state: state === 'historical' ? 'stale' : state,
    sourceUpdatedAt,
    generatedAt,
    ageSeconds: Math.floor(ageMs / 1000),
    entryCount: validated.snapshot.entryCount,
    digestSha256: validated.snapshot.entriesDigestSha256,
    detail,
  });
}

function tlsFingerprint(value: unknown): string | null {
  const tls = record(value);
  const certificate = record(tls.certificate);
  return normalizedFingerprint(certificate.fingerprintSha1);
}

function unavailable(
  observedAt: string,
  fingerprintSha1: string | null,
  detail: string,
): SslblCertificateIntelligence {
  return Object.freeze({
    sslblVersion: SSLBL_INTELLIGENCE_VERSION,
    source: 'sslbl',
    status: 'unavailable',
    verdict: 'inconclusive',
    complete: false,
    observedAt,
    fingerprintSha1,
    referenceUrl: null,
    snapshot: Object.freeze({
      sourceUpdatedAt: null,
      generatedAt: null,
      ageSeconds: null,
      entryCount: null,
      digestSha256: null,
    }),
    detail,
    limitations: Object.freeze([
      'Unavailable certificate warning data is not evidence that the observed certificate is absent from SSLBL or safe.',
      'SSLBL associates listed certificate fingerprints with observed botnet command-and-control activity; a match does not establish current domain ownership, intent, or activity.',
    ]),
  });
}

export function inspectSslblCertificate(
  tls: unknown,
  options: Readonly<{
    snapshot?: unknown;
    now?: string | number | Date;
  }> = {},
): SslblCertificateIntelligence {
  const nowValue = effectiveNow(options.now);
  const observedAt = new Date(nowValue).toISOString();
  const fingerprintSha1 = tlsFingerprint(tls);
  if (!fingerprintSha1) {
    return unavailable(observedAt, null, 'The deep TLS observation did not retain a usable leaf-certificate SHA-1 fingerprint.');
  }
  const validated = validatedSnapshot(options.snapshot);
  if (!validated) {
    return unavailable(observedAt, fingerprintSha1, 'The local SSLBL certificate snapshot is missing or failed validation.');
  }
  const sourceUpdatedAt = timestamp(validated.snapshot.sourceUpdatedAt);
  const generatedAt = timestamp(validated.snapshot.generatedAt);
  if (!sourceUpdatedAt || !generatedAt) {
    return unavailable(observedAt, fingerprintSha1, 'The local SSLBL certificate snapshot has invalid timestamps.');
  }
  if (Date.parse(sourceUpdatedAt) > nowValue) {
    return unavailable(observedAt, fingerprintSha1, 'The local SSLBL certificate snapshot is future-dated and cannot support a current comparison.');
  }
  const ageMs = nowValue - Date.parse(sourceUpdatedAt);
  const retired = nowValue >= RETIRED_AT;
  const state = snapshotState(validated.snapshot, nowValue, ageMs);
  if (state === 'expired') {
    return unavailable(observedAt, fingerprintSha1, 'The local SSLBL certificate snapshot is too old to support a current comparison.');
  }
  const listed = validated.fingerprints.has(fingerprintSha1);
  const stale = state !== 'current';
  const verdict: SslblIntelligenceVerdict = listed
    ? 'listed'
    : stale
      ? 'inconclusive'
      : 'not_listed';
  const referenceUrl = listed && !retired
    ? `https://sslbl.abuse.ch/ssl-certificates/sha1/${fingerprintSha1}/`
    : null;
  return Object.freeze({
    sslblVersion: SSLBL_INTELLIGENCE_VERSION,
    source: 'sslbl',
    status: stale ? 'stale' : 'success',
    verdict,
    complete: !stale,
    observedAt,
    fingerprintSha1,
    referenceUrl,
    snapshot: Object.freeze({
      sourceUpdatedAt,
      generatedAt,
      ageSeconds: Math.floor(ageMs / 1000),
      entryCount: validated.snapshot.entryCount,
      digestSha256: validated.snapshot.entriesDigestSha256,
    }),
    detail: retired
      ? listed
        ? 'The leaf certificate matches a historical SSLBL entry. This does not establish current activity.'
        : 'No exact match in the historical SSLBL snapshot. The result is inconclusive.'
      : listed
      ? stale
        ? 'The observed leaf certificate appears in the stale local SSLBL snapshot. Verify the current provider record before acting.'
        : 'The observed leaf certificate appears in the local SSLBL certificate snapshot.'
      : stale
        ? 'The stale local snapshot contains no exact match, so the result is inconclusive.'
        : 'No exact fingerprint match was found in the current local SSLBL certificate snapshot.',
    limitations: Object.freeze([
      'SSLBL matching uses the exact observed leaf-certificate SHA-1 fingerprint and makes no network request.',
      'No match is not evidence that the domain, certificate, or service is safe.',
      'Certificates can be reused across unrelated domains or infrastructure; a match does not prove ownership, intent, or current activity.',
      ...(retired ? ['SSLBL stopped adding certificates on 3 December 2026.']
        : stale ? ['The snapshot is older than the current-evidence threshold and should be refreshed.'] : []),
    ]),
  });
}
