// Bounded, one-connection TLS and certificate evidence for deep scans.
//
// The collector resolves the submitted hostname once through the same public-
// address guard used by safe-fetch, validates every returned address again at
// this boundary, and connects directly to exactly one validated address. The
// original hostname remains the SNI and certificate-identity target. It does
// not enumerate protocol versions or cipher suites and retains no certificate
// bytes, session material, or application data.

import * as crypto from 'node:crypto';
import * as net from 'node:net';
import * as tls from 'node:tls';
import { domainToASCII } from 'node:url';

import { createObservation } from '../packages/evidence/observation.mts';
import {
  MAX_LOOKUP_TLS_ALT_NAMES,
  MAX_LOOKUP_TLS_CHAIN_CERTIFICATES,
  MAX_LOOKUP_TLS_FINDINGS,
  MAX_LOOKUP_TLS_NAME_VALUES,
  LOOKUP_TLS_OFFERED_ALPN,
  LOOKUP_TLS_PORT,
  TLS_PROFILE_VERSION,
} from './lookup-network-evidence-bounds.mts';
import { isPrivateAddress, resolvePublicAddresses } from './safe-fetch.mts';
import {
  parseCertificateExtensionProfile,
  type CertificateExtensionProfile,
} from './certificate-extension-profile.mts';

type Tracker = { truncated: boolean; discarded: number };
type UnknownRecord = Record<string, unknown>;
type PublicAddressRecord = { address: string; family: number };
type SanClassCounts = {
  dns: number;
  ip: number;
  email: number;
  uri: number;
  directoryName: number;
  registeredId: number;
  otherName: number;
  unclassified: number;
};
type AltNames = {
  dnsNames: string[];
  ipAddresses: string[];
  classes: SanClassCounts;
  truncated: boolean;
};
type CertificatePurpose = { oid: string; name: string };
type CertificatePurposes = { values: CertificatePurpose[]; truncated: boolean };
type AiaLocationSummary = { total: number; http: number; https: number; other: number };
type AuthorityInformationAccess = {
  ocsp: AiaLocationSummary;
  caIssuers: AiaLocationSummary;
  unknownMethods: number;
  truncated: boolean;
};
type NormalizedCertificate = {
  subject: Record<string, string[]>;
  issuer: Record<string, string[]>;
  serialNumber: string | null;
  validFrom: string | null;
  validTo: string | null;
  fingerprintSha1: string | null;
  fingerprintSha256: string | null;
  isCertificateAuthority: boolean | null;
  subjectAltNames?: AltNames;
  publicKey?: { type: string | null; bits: number | null; curve: string | null; fingerprintSha256: string | null };
  signature?: { algorithm: string | null; oid: string | null };
  extendedKeyUsage?: CertificatePurposes;
  authorityInformationAccess?: AuthorityInformationAccess;
  extensionProfile?: CertificateExtensionProfile;
};
type TlsFinding = { id: string; tone: string; label: string; detail: string };
type TlsProfile = {
  validity: { status: string };
  authorization: { authorized: boolean | null; error: string | null };
  hostname: { matches: boolean | null; error: string | null };
  certificate: NormalizedCertificate | null;
};
type TlsHandshake = {
  peerCertificate?: unknown;
  connectedAddress?: unknown;
  protocol?: unknown;
  cipher?: unknown;
  sniHost?: unknown;
  authorized?: unknown;
  hostnameMatches?: unknown;
  authorizationError?: unknown;
  hostnameError?: unknown;
  alpnProtocol?: unknown;
  ephemeralKey?: unknown;
};
type TlsBuildOptions = { observedAt?: string; durationMs?: number; resolvedAddressCount?: number; now?: Date | number };
type TlsFailureOptions = {
  observedAt?: string;
  durationMs?: number;
  connectionAttempts?: number;
  connectedAddress?: unknown;
  sniHost?: unknown;
};
type TlsSocket = {
  remoteAddress?: string | undefined;
  alpnProtocol?: string | false | null | undefined;
  authorized?: boolean | undefined;
  authorizationError?: Error | string | null | undefined;
  getPeerCertificate(detailed: boolean): unknown;
  getProtocol(): string | null;
  getCipher(): unknown;
  getEphemeralKeyInfo(): unknown;
  once(event: string, listener: (error: unknown) => void): unknown;
  destroy(): unknown;
};
type TlsConnect = (options: tls.ConnectionOptions, callback: () => void) => TlsSocket;
type TimerHandle = unknown;
type SetTimer = (callback: () => void, milliseconds: number) => TimerHandle;
type ClearTimer = (handle: TimerHandle) => void;
type TlsCollectOptions = {
  signal?: AbortSignal;
  resolveAddresses?: (hostname: string) => Promise<unknown> | unknown;
  connect?: TlsConnect;
  checkServerIdentity?: (hostname: string, certificate: unknown) => Error | undefined;
  timeoutMs?: number;
  now?: () => number;
  observedAt?: () => string;
  setTimer?: SetTimer;
  clearTimer?: ClearTimer;
};

const TLS_PORT = LOOKUP_TLS_PORT;
const TLS_TIMEOUT_MS = 5000;
const MAX_RESOLVED_ADDRESSES = 64;
const MAX_CHAIN_CERTIFICATES = MAX_LOOKUP_TLS_CHAIN_CERTIFICATES;
const MAX_ALT_NAMES = MAX_LOOKUP_TLS_ALT_NAMES;
const MAX_SAN_ENTRIES = 100;
const MAX_EXTENDED_KEY_USAGES = 16;
const MAX_AIA_LOCATIONS = 32;
const MAX_NAME_VALUES = MAX_LOOKUP_TLS_NAME_VALUES;
const MAX_TEXT_LENGTH = 256;
const MAX_ERROR_LENGTH = 240;
const MAX_SERIAL_LENGTH = 128;
const MAX_SAN_SOURCE_LENGTH = 32 * 1024;
const MAX_AIA_SOURCE_LENGTH = 16 * 1024;
const MAX_CERTIFICATE_BYTES = 256 * 1024;

const EXTENDED_KEY_USAGE_NAMES = Object.freeze<Record<string, string>>({
  '2.5.29.37.0': 'Any purpose',
  '1.3.6.1.5.5.7.3.1': 'TLS web server authentication',
  '1.3.6.1.5.5.7.3.2': 'TLS web client authentication',
  '1.3.6.1.5.5.7.3.3': 'Code signing',
  '1.3.6.1.5.5.7.3.4': 'Email protection',
  '1.3.6.1.5.5.7.3.8': 'Timestamping',
  '1.3.6.1.5.5.7.3.9': 'OCSP signing',
});

function defaultTlsConnect(options: tls.ConnectionOptions, callback: () => void): TlsSocket {
  return tls.connect(options, callback);
}

function tracker(): Tracker {
  return { truncated: false, discarded: 0 };
}

function boundedString(value: unknown, maxLength: number, state: Tracker): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/[\u0000-\u001f\u007f]/g, ' ');
  if (normalized !== trimmed) state.discarded += 1;
  if (normalized.length > maxLength) state.truncated = true;
  return normalized.slice(0, maxLength);
}

function normalizeTlsHostname(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u0020\u007f]/.test(value)) return null;
  const ascii = domainToASCII(value.trim().replace(/\.+$/, '')).toLowerCase();
  if (!ascii || ascii.length > 253 || net.isIP(ascii)) return null;
  const labels = ascii.split('.');
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return ascii;
}

function normalizeIp(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64 || /[\u0000-\u0020\u007f%]/.test(value)) return null;
  return net.isIP(value) ? value.toLowerCase() : null;
}

function normalizePublicIp(value: unknown): string | null {
  const address = normalizeIp(value);
  return address && !isPrivateAddress(address) ? address : null;
}

function normalizePublicAddressRecords(records: unknown): PublicAddressRecord[] {
  if (!Array.isArray(records) || records.length === 0) throw new Error('TLS target has no resolved addresses');
  if (records.length > MAX_RESOLVED_ADDRESSES) throw new Error('TLS target returned too many resolved addresses');
  return records.map((record) => {
    const value = record && typeof record === 'object' ? record as UnknownRecord : {};
    const address = normalizeIp(value.address);
    const family = Number(value.family);
    if (!address || ![4, 6].includes(family) || net.isIP(address) !== family || isPrivateAddress(address)) {
      throw new Error('TLS target resolved to an invalid or private/reserved address');
    }
    return { address, family };
  });
}

function normalizeDate(value: unknown, state: Tracker): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > 64 || /[\u0000-\u001f\u007f]/.test(value)) {
    if (value) state.discarded += 1;
    if (value.length > 64) state.truncated = true;
    return null;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    if (value.trim()) state.discarded += 1;
    return null;
  }
  return new Date(parsed).toISOString();
}

function normalizeFingerprint(value: unknown, state: Tracker): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > 128) {
    state.truncated = true;
    state.discarded += 1;
    return null;
  }
  const compact = value.replace(/:/g, '').toLowerCase();
  if (/^[0-9a-f]{64}$/.test(compact)) return compact;
  if (value.trim()) state.discarded += 1;
  return null;
}

function normalizeSha1Fingerprint(value: unknown, state: Tracker): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > 96) {
    state.truncated = true;
    state.discarded += 1;
    return null;
  }
  const compact = value.replace(/:/g, '').toLowerCase();
  if (/^[0-9a-f]{40}$/.test(compact)) return compact;
  if (value.trim()) state.discarded += 1;
  return null;
}

function normalizeSerial(value: unknown, state: Tracker): string | null {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const compact = value.trim().replace(/:/g, '').toLowerCase();
  if (!compact || compact.length > MAX_SERIAL_LENGTH || !/^[0-9a-f]+$/.test(compact)) {
    if (compact) state.discarded += 1;
    if (compact.length > MAX_SERIAL_LENGTH) state.truncated = true;
    return null;
  }
  return compact.replace(/^0+(?=[0-9a-f])/, '');
}

const NAME_FIELDS = Object.freeze({
  CN: 'commonNames',
  O: 'organizations',
  OU: 'organizationalUnits',
  C: 'countries',
  L: 'localities',
  ST: 'states',
});

function normalizeNameValues(value: unknown, state: Tracker): string[] {
  const source = Array.isArray(value) ? value : [value];
  const values: string[] = [];
  for (const item of source) {
    const normalized = boundedString(item, MAX_TEXT_LENGTH, state);
    if (!normalized || values.includes(normalized)) continue;
    if (values.length >= MAX_NAME_VALUES) state.truncated = true;
    else values.push(normalized);
  }
  return values;
}

function normalizeDistinguishedName(value: unknown, state: Tracker): Record<string, string[]> {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
  return Object.fromEntries(Object.entries(NAME_FIELDS).map(([sourceKey, outputKey]) => [
    outputKey,
    normalizeNameValues(source[sourceKey], state),
  ]));
}

function parseQuotedAltName(value: string): string | null {
  if (!value.startsWith('"')) return null;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function splitAltNames(source: string, limit = MAX_SAN_ENTRIES + 1): string[] {
  const output: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (escaped) { escaped = false; continue; }
    if (quoted && char === '\\') { escaped = true; continue; }
    if (char === '"') { quoted = !quoted; continue; }
    if (!quoted && char === ',') {
      output.push(source.slice(start, index).trim());
      if (output.length >= limit) return output;
      start = index + 1;
    }
  }
  if (output.length < limit) output.push(source.slice(start).trim());
  return output;
}

function normalizeSanDns(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 255 || /[\u0000-\u0020\u007f]/.test(value)) return null;
  if (value.startsWith('*.')) {
    const suffix = normalizeTlsHostname(value.slice(2));
    return suffix ? `*.${suffix}` : null;
  }
  return normalizeTlsHostname(value);
}

function normalizeAltNames(value: unknown, state: Tracker): AltNames {
  const result: AltNames = {
    dnsNames: [],
    ipAddresses: [],
    classes: {
      dns: 0,
      ip: 0,
      email: 0,
      uri: 0,
      directoryName: 0,
      registeredId: 0,
      otherName: 0,
      unclassified: 0,
    },
    truncated: false,
  };
  if (typeof value !== 'string' || !value) return result;
  let source = value;
  if (source.length > MAX_SAN_SOURCE_LENGTH) {
    source = source.slice(0, MAX_SAN_SOURCE_LENGTH);
    state.truncated = true;
    result.truncated = true;
  }
  const entries = splitAltNames(source);
  if (entries.length > MAX_SAN_ENTRIES) {
    state.truncated = true;
    result.truncated = true;
  }
  for (const entry of entries.slice(0, MAX_SAN_ENTRIES)) {
    const separator = entry.indexOf(':');
    if (separator <= 0) {
      result.classes.unclassified += 1;
      continue;
    }
    const type = entry.slice(0, separator).trim().toLowerCase();
    const raw = entry.slice(separator + 1).trim();
    const decoded = raw.startsWith('"') ? parseQuotedAltName(raw) : raw;
    if (decoded === null) { state.discarded += 1; continue; }
    if (type === 'dns') result.classes.dns += 1;
    else if (type === 'ip address') result.classes.ip += 1;
    else if (type === 'email') result.classes.email += 1;
    else if (type === 'uri') result.classes.uri += 1;
    else if (type === 'dirname' || type === 'directory name') result.classes.directoryName += 1;
    else if (type === 'registered id' || type === 'registeredid') result.classes.registeredId += 1;
    else if (type === 'othername' || type === 'other name') result.classes.otherName += 1;
    else result.classes.unclassified += 1;
    const list = type === 'dns' ? result.dnsNames : type === 'ip address' ? result.ipAddresses : null;
    const normalized = type === 'dns' ? normalizeSanDns(decoded) : type === 'ip address' ? normalizeIp(decoded) : null;
    if (!list || !normalized) {
      if (list) state.discarded += 1;
      continue;
    }
    if (list.includes(normalized)) continue;
    if (result.dnsNames.length + result.ipAddresses.length >= MAX_ALT_NAMES) {
      state.truncated = true;
      result.truncated = true;
    } else list.push(normalized);
  }
  result.dnsNames.sort();
  result.ipAddresses.sort();
  return result;
}

function normalizeOid(value: unknown, state: Tracker): string | null {
  if (typeof value !== 'string') return null;
  const oid = value.trim();
  if (!/^\d{1,10}(?:\.\d{1,10}){1,31}$/.test(oid) || oid.length > 128) {
    if (oid) state.discarded += 1;
    if (oid.length > 128) state.truncated = true;
    return null;
  }
  return oid;
}

function certificatePurposes(value: unknown, state: Tracker): CertificatePurposes {
  const source = Array.isArray(value) ? value : [];
  const values: CertificatePurpose[] = [];
  const truncated = source.length > MAX_EXTENDED_KEY_USAGES;
  for (const entry of source.slice(0, MAX_EXTENDED_KEY_USAGES)) {
    const oid = normalizeOid(entry, state);
    if (!oid || values.some((purpose) => purpose.oid === oid)) continue;
    values.push({ oid, name: EXTENDED_KEY_USAGE_NAMES[oid] || 'Unrecognised purpose' });
  }
  values.sort((left, right) => left.oid.localeCompare(right.oid));
  if (truncated) state.truncated = true;
  return { values, truncated };
}

function emptyAiaLocationSummary(): AiaLocationSummary {
  return { total: 0, http: 0, https: 0, other: 0 };
}

function classifyAiaLocation(summary: AiaLocationSummary, value: unknown): void {
  if (typeof value !== 'string') return;
  const location = value.trim();
  if (!location || location.length > 4096 || /[\u0000-\u001f\u007f]/.test(location)) return;
  const scheme = /^([a-z][a-z0-9+.-]{0,31}):/i.exec(location)?.[1]?.toLowerCase();
  summary.total += 1;
  if (scheme === 'https') summary.https += 1;
  else if (scheme === 'http') summary.http += 1;
  else summary.other += 1;
}

function authorityInformationAccess(value: unknown, state: Tracker): AuthorityInformationAccess {
  const result: AuthorityInformationAccess = {
    ocsp: emptyAiaLocationSummary(),
    caIssuers: emptyAiaLocationSummary(),
    unknownMethods: 0,
    truncated: false,
  };
  const entries: Array<{ method: string; location: unknown }> = [];
  if (typeof value === 'string') {
    let source = value;
    if (source.length > MAX_AIA_SOURCE_LENGTH) {
      source = source.slice(0, MAX_AIA_SOURCE_LENGTH);
      result.truncated = true;
    }
    for (const line of source.split(/\r?\n/, MAX_AIA_LOCATIONS + 1)) {
      const match = /^\s*(.+?)\s+-\s+[A-Z][A-Z0-9 ]{0,31}:(.+)\s*$/i.exec(line);
      if (match?.[1] && match[2]) entries.push({ method: match[1], location: match[2] });
      else if (line.trim()) result.unknownMethods += 1;
    }
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    const sourceRecord = value as UnknownRecord;
    outer: for (const key in sourceRecord) {
      if (!Object.hasOwn(sourceRecord, key)) continue;
      const method = key.replace(/\s+-\s+.*$/, '').trim();
      const locations = sourceRecord[key];
      const source = Array.isArray(locations) ? locations : [locations];
      for (const location of source) {
        entries.push({ method, location });
        if (entries.length >= MAX_AIA_LOCATIONS + 1) break outer;
      }
    }
  }
  if (entries.length > MAX_AIA_LOCATIONS) result.truncated = true;
  for (const entry of entries.slice(0, MAX_AIA_LOCATIONS)) {
    const normalizedMethod = entry.method.trim().toLowerCase();
    if (normalizedMethod === 'ocsp') classifyAiaLocation(result.ocsp, entry.location);
    else if (normalizedMethod === 'ca issuers') classifyAiaLocation(result.caIssuers, entry.location);
    else result.unknownMethods += 1;
  }
  if (result.truncated) state.truncated = true;
  return result;
}

function x509Certificate(raw: unknown, state: Tracker): crypto.X509Certificate | null {
  if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > MAX_CERTIFICATE_BYTES) return null;
  try {
    return new crypto.X509Certificate(raw);
  } catch {
    state.discarded += 1;
    return null;
  }
}

function hashRawCertificate(raw: unknown, state: Tracker): string | null {
  if (!Buffer.isBuffer(raw)) return null;
  if (raw.length === 0 || raw.length > MAX_CERTIFICATE_BYTES) {
    state.discarded += 1;
    if (raw.length > MAX_CERTIFICATE_BYTES) state.truncated = true;
    return null;
  }
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function publicKeyMetadata(certificate: crypto.X509Certificate | null, fallback: UnknownRecord, state: Tracker) {
  if (certificate) {
    try {
      const key = certificate.publicKey;
      const exported = key.export({ format: 'der', type: 'spki' });
      const details = key.asymmetricKeyDetails || {};
      const modulusLength = details.modulusLength;
      return {
        type: boundedString(key.asymmetricKeyType, 32, state),
        bits: typeof modulusLength === 'number' && Number.isSafeInteger(modulusLength) && modulusLength > 0 ? modulusLength : null,
        curve: boundedString(details.namedCurve, 64, state),
        fingerprintSha256: crypto.createHash('sha256').update(exported).digest('hex'),
      };
    } catch {
      state.discarded += 1;
    }
  }
  const bits = Number(fallback && fallback.bits);
  return {
    type: null,
    bits: Number.isSafeInteger(bits) && bits > 0 && bits <= 32768 ? bits : null,
    curve: boundedString(fallback && (fallback.nistCurve || fallback.asn1Curve), 64, state),
    fingerprintSha256: null,
  };
}

function normalizeCertificate(value: unknown, state: Tracker, options: { includeAltNames?: boolean; includePublicKey?: boolean } = {}): NormalizedCertificate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) return null;
  const record = value as UnknownRecord;
  const parsedCertificate = options.includePublicKey === true ? x509Certificate(record.raw, state) : null;
  const fingerprintSha256 = hashRawCertificate(record.raw, state) || normalizeFingerprint(record.fingerprint256, state);
  // Node's peer-certificate fingerprint is retained only as the provider
  // identifier needed for exact SSLBL comparison. WHOISleuth does not compute
  // or use SHA-1 for trust, signatures, uniqueness, or security decisions.
  const fingerprintSha1 = normalizeSha1Fingerprint(record.fingerprint, state);
  const certificate: NormalizedCertificate = {
    subject: normalizeDistinguishedName(record.subject, state),
    issuer: normalizeDistinguishedName(record.issuer, state),
    serialNumber: normalizeSerial(record.serialNumber, state),
    validFrom: normalizeDate(record.valid_from, state),
    validTo: normalizeDate(record.valid_to, state),
    fingerprintSha1,
    fingerprintSha256,
    isCertificateAuthority: typeof record.ca === 'boolean' ? record.ca : null,
  };
  if (options.includeAltNames === true) {
    certificate.subjectAltNames = normalizeAltNames(parsedCertificate?.subjectAltName || record.subjectaltname, state);
  }
  if (options.includePublicKey === true) {
    certificate.publicKey = publicKeyMetadata(parsedCertificate, record, state);
    certificate.signature = {
      algorithm: boundedString(parsedCertificate?.signatureAlgorithm, 128, state),
      oid: normalizeOid(parsedCertificate?.signatureAlgorithmOid, state),
    };
    certificate.extendedKeyUsage = certificatePurposes(parsedCertificate?.keyUsage || record.ext_key_usage, state);
    certificate.authorityInformationAccess = authorityInformationAccess(
      parsedCertificate?.infoAccess || record.infoAccess,
      state,
    );
    const extensionProfile = parseCertificateExtensionProfile(record.raw);
    if (extensionProfile.parsed || extensionProfile.partial) {
      certificate.extensionProfile = extensionProfile;
      if (extensionProfile.partial) state.discarded += 1;
      if (extensionProfile.certificatePolicies.truncated || extensionProfile.crlDistributionPoints.truncated) {
        state.truncated = true;
      }
    }
  }
  return certificate;
}

function certificateIdentity(value: unknown, state: Tracker): string | null {
  const record = value && typeof value === 'object' ? value as UnknownRecord : {};
  return hashRawCertificate(record.raw, state)
    || normalizeFingerprint(record.fingerprint256, state)
    || normalizeSerial(record.serialNumber, state);
}

function certificateChain(peer: unknown, state: Tracker): { certificates: NormalizedCertificate[]; truncated: boolean } {
  const chain: NormalizedCertificate[] = [];
  const seenObjects = new Set<object>();
  const seenIdentities = new Set<string>();
  let current: unknown = peer;
  let truncated = false;
  while (current && typeof current === 'object' && Object.keys(current).length > 0) {
    if (seenObjects.has(current as object)) break;
    seenObjects.add(current as object);
    const identity = certificateIdentity(current, state);
    if (identity && seenIdentities.has(identity)) break;
    if (identity) seenIdentities.add(identity);
    if (chain.length >= MAX_CHAIN_CERTIFICATES) {
      state.truncated = true;
      truncated = true;
      break;
    }
    const normalized = normalizeCertificate(current, state);
    if (!normalized) break;
    chain.push(normalized);
    const next = (current as UnknownRecord).issuerCertificate;
    if (!next || next === current) break;
    current = next;
  }
  return { certificates: chain, truncated };
}

function boundedCipher(value: unknown, state: Tracker) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as UnknownRecord;
  const name = boundedString(record.name, 128, state);
  const standardName = boundedString(record.standardName, 128, state);
  const version = boundedString(record.version, 32, state);
  return name || standardName || version ? { name, standardName, version } : null;
}

function boundedEphemeralKey(value: unknown, state: Tracker) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as UnknownRecord;
  const type = boundedString(record.type, 32, state);
  const name = boundedString(record.name, 64, state);
  const size = Number(record.size);
  const normalizedSize = Number.isSafeInteger(size) && size > 0 && size <= 32768 ? size : null;
  return type || name || normalizedSize ? { type, name, size: normalizedSize } : null;
}

function validityStatus(certificate: NormalizedCertificate | null, now: Date): string {
  if (!certificate || !certificate.validFrom || !certificate.validTo) return 'unknown';
  const time = now.getTime();
  if (time < Date.parse(certificate.validFrom)) return 'not_yet_valid';
  if (time > Date.parse(certificate.validTo)) return 'expired';
  return 'valid';
}

function tlsFindings(profile: TlsProfile): TlsFinding[] {
  const findings: TlsFinding[] = [];
  if (profile.validity.status === 'expired') findings.push({ id: 'certificate_expired', tone: 'warning', label: 'Certificate expired', detail: 'The leaf certificate was outside its validity period at observation time.' });
  if (profile.validity.status === 'not_yet_valid') findings.push({ id: 'certificate_not_yet_valid', tone: 'warning', label: 'Certificate not yet valid', detail: 'The leaf certificate validity period had not started at observation time.' });
  if (profile.authorization.authorized === false) findings.push({ id: 'certificate_unauthorized', tone: 'warning', label: 'Certificate not authorised', detail: 'The runtime trust store did not authorise the observed certificate chain. This can reflect an incomplete chain, private CA, self-signed certificate, expiry, or another validation failure.' });
  if (profile.hostname.matches === false) findings.push({ id: 'hostname_mismatch', tone: 'warning', label: 'Hostname mismatch', detail: 'The observed leaf certificate did not match the SNI hostname.' });
  if (profile.certificate?.subjectAltNames?.dnsNames.some((name) => name.startsWith('*.'))) findings.push({ id: 'wildcard_certificate', tone: 'neutral', label: 'Wildcard certificate', detail: 'The leaf certificate includes at least one wildcard DNS name. Wildcard use is common and is not inherently suspicious.' });
  return findings.slice(0, MAX_LOOKUP_TLS_FINDINGS);
}

function buildTlsObservation(handshake: TlsHandshake = {}, options: TlsBuildOptions = {}) {
  const state = tracker();
  const certificate = normalizeCertificate(handshake.peerCertificate, state, { includeAltNames: true, includePublicKey: true });
  const chain = certificateChain(handshake.peerCertificate, state);
  const connectedAddress = normalizePublicIp(handshake.connectedAddress);
  const protocol = boundedString(handshake.protocol, 32, state);
  const cipher = boundedCipher(handshake.cipher, state);
  const sniHost = normalizeTlsHostname(handshake.sniHost);
  const authorized = typeof handshake.authorized === 'boolean' ? handshake.authorized : null;
  const hostnameMatches = typeof handshake.hostnameMatches === 'boolean' ? handshake.hostnameMatches : null;
  const authorizationError = authorized === false
    ? boundedString(
        handshake.authorizationError instanceof Error
          ? handshake.authorizationError.message
          : handshake.authorizationError,
        MAX_ERROR_LENGTH,
        state,
      )
    : null;
  const hostnameError = hostnameMatches === false
    ? boundedString(handshake.hostnameError, MAX_ERROR_LENGTH, state)
    : null;
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const profile = {
    profileVersion: TLS_PROFILE_VERSION,
    connectedAddress,
    connectedFamily: connectedAddress ? net.isIP(connectedAddress) : null,
    port: TLS_PORT,
    sniHost,
    protocol,
    alpnProtocol: boundedString(handshake.alpnProtocol, 32, state),
    cipher,
    ephemeralKey: boundedEphemeralKey(handshake.ephemeralKey, state),
    authorization: {
      authorized,
      error: authorizationError,
    },
    hostname: {
      matches: hostnameMatches,
      error: hostnameError,
    },
    validity: { status: validityStatus(certificate, now) },
    certificate,
    chain: chain.certificates,
    chainTruncated: chain.truncated,
    findings: [] as TlsFinding[],
  };
  profile.findings = tlsFindings(profile);
  const complete = Boolean(
    connectedAddress
    && sniHost
    && protocol
    && cipher
    && certificate?.fingerprintSha256
    && typeof authorized === 'boolean'
    && typeof hostnameMatches === 'boolean'
  )
    && !state.truncated
    && state.discarded === 0;
  return {
    ...createObservation({
      status: complete ? 'success' : 'partial',
      observedAt: options.observedAt,
      scanMode: 'deep',
      source: 'tls',
      durationMs: options.durationMs,
      complete,
      truncated: state.truncated,
      limitations: [
        'This is a point-in-time TLS handshake to one validated public address; other addresses or edge locations may present different results.',
        'Authorisation reflects the certificate authorities and verification behaviour available to this runtime.',
        'The profile records the negotiated connection only and does not enumerate supported TLS versions or cipher suites.',
        ...(state.truncated ? ['One or more certificate fields or chain entries reached a retention limit.'] : []),
      ],
      diagnostics: {
        connectionAttempts: 1,
        resolvedAddressCount: typeof options.resolvedAddressCount === 'number' && Number.isSafeInteger(options.resolvedAddressCount)
          ? Math.max(0, Math.min(MAX_RESOLVED_ADDRESSES, options.resolvedAddressCount))
          : null,
        discardedFields: state.discarded,
      },
    }),
    ...profile,
  };
}

function failedTlsObservation(error: unknown, options: TlsFailureOptions = {}) {
  const state = tracker();
  const detail = boundedString(error instanceof Error ? error.message : String(error || 'TLS connection failed'), MAX_ERROR_LENGTH, state);
  const connectedAddress = normalizePublicIp(options.connectedAddress);
  return {
    ...createObservation({
      status: 'error',
      observedAt: options.observedAt,
      scanMode: 'deep',
      source: 'tls',
      durationMs: options.durationMs,
      complete: false,
      limitations: ['TLS evidence collection was inconclusive; DNS, connection, timeout, policy, or handshake failure is not proof that no TLS service exists.'],
      diagnostics: { connectionAttempts: options.connectionAttempts || 0, error: detail },
    }),
    profileVersion: TLS_PROFILE_VERSION,
    connectedAddress,
    connectedFamily: connectedAddress ? net.isIP(connectedAddress) : null,
    port: TLS_PORT,
    sniHost: normalizeTlsHostname(options.sniHost),
    protocol: null,
    alpnProtocol: null,
    cipher: null,
    ephemeralKey: null,
    authorization: { authorized: null, error: null },
    hostname: { matches: null, error: null },
    validity: { status: 'unknown' },
    certificate: null,
    chain: [],
    chainTruncated: false,
    findings: [],
  };
}

function skippedTlsObservation(detail = 'TLS evidence collection is disabled by deployment policy.') {
  return {
    ...failedTlsObservation(detail, { connectionAttempts: 0 }),
    ...createObservation({
      status: 'skipped',
      scanMode: 'deep',
      source: 'tls',
      complete: false,
      limitations: [detail],
      diagnostics: { connectionAttempts: 0 },
    }),
  };
}

async function collectTlsIntelligence(hostname: string, options: TlsCollectOptions = {}) {
  options.signal?.throwIfAborted();
  const normalizedHostname = normalizeTlsHostname(hostname);
  const now = options.now || Date.now;
  const observedAt = options.observedAt || (() => new Date().toISOString());
  const started = now();
  if (!normalizedHostname) return failedTlsObservation('TLS target hostname is invalid', { observedAt: observedAt(), durationMs: now() - started });

  const requestedTimeout = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(requestedTimeout) ? Math.max(100, Math.min(15_000, requestedTimeout)) : TLS_TIMEOUT_MS;
  const setTimer: SetTimer = options.setTimer || ((callback, milliseconds) => setTimeout(callback, milliseconds));
  const clearTimer: ClearTimer = options.clearTimer || ((handle) => clearTimeout(handle as NodeJS.Timeout));
  const resolveAddresses = options.resolveAddresses || resolvePublicAddresses;
  let records: PublicAddressRecord[];
  let resolutionDeadline: TimerHandle;
  try {
    const resolved = await Promise.race([
      Promise.resolve().then(() => resolveAddresses(normalizedHostname)),
      new Promise<never>((_, reject) => {
        resolutionDeadline = setTimer(() => reject(new Error('TLS resolution timed out')), timeoutMs);
      }),
    ]);
    options.signal?.throwIfAborted();
    records = normalizePublicAddressRecords(resolved);
  } catch (error) {
    options.signal?.throwIfAborted();
    return failedTlsObservation(error, { sniHost: normalizedHostname, observedAt: observedAt(), durationMs: now() - started });
  } finally {
    if (resolutionDeadline !== undefined) clearTimer(resolutionDeadline);
  }
  const selected = records[0];
  if (!selected) {
    return failedTlsObservation('TLS target has no resolved addresses', {
      sniHost: normalizedHostname,
      connectionAttempts: 0,
      observedAt: observedAt(),
      durationMs: now() - started,
    });
  }
  const connect = options.connect || defaultTlsConnect;
  const checkServerIdentity = options.checkServerIdentity || ((host: string, certificate: unknown) => tls.checkServerIdentity(host, certificate as tls.PeerCertificate));
  const remainingMs = Math.max(0, timeoutMs - Math.max(0, now() - started));
  if (remainingMs === 0) {
    return failedTlsObservation('TLS handshake timed out', {
      sniHost: normalizedHostname,
      connectedAddress: selected.address,
      connectionAttempts: 0,
      observedAt: observedAt(),
      durationMs: now() - started,
    });
  }

  return new Promise((resolve, reject) => {
    let socket: TlsSocket;
    let deadline: TimerHandle;
    let settled = false;
    const cleanup = () => {
      if (deadline !== undefined) clearTimer(deadline);
      options.signal?.removeEventListener('abort', cancelled);
      if (socket && typeof socket.destroy === 'function') socket.destroy();
    };
    const cancelled = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(options.signal!.reason);
    };
    const finish = (result: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const fail = (error: unknown) => finish(failedTlsObservation(error, {
      sniHost: normalizedHostname,
      connectedAddress: selected.address,
      connectionAttempts: 1,
      observedAt: observedAt(),
      durationMs: now() - started,
    }));
    options.signal?.addEventListener('abort', cancelled, { once: true });
    if (options.signal?.aborted) { cancelled(); return; }
    try {
      socket = connect({
        host: selected.address,
        port: TLS_PORT,
        servername: normalizedHostname,
        rejectUnauthorized: false,
        // Keep runtime CA-path authorization independent from the separately
        // recorded endpoint-identity comparison below.
        checkServerIdentity: () => undefined,
        ALPNProtocols: [...LOOKUP_TLS_OFFERED_ALPN],
      }, () => {
        if (settled) return;
        try {
          const peerCertificate = socket.getPeerCertificate(true);
          let hostnameError: Error | null = null;
          if (peerCertificate && Object.keys(peerCertificate).length > 0) {
            hostnameError = checkServerIdentity(normalizedHostname, peerCertificate) || null;
          }
          finish(buildTlsObservation({
            connectedAddress: socket.remoteAddress || selected.address,
            sniHost: normalizedHostname,
            protocol: socket.getProtocol(),
            alpnProtocol: socket.alpnProtocol || null,
            cipher: socket.getCipher(),
            ephemeralKey: socket.getEphemeralKeyInfo(),
            authorized: socket.authorized,
            authorizationError: socket.authorizationError || null,
            hostnameMatches: peerCertificate && Object.keys(peerCertificate).length > 0 ? hostnameError === null : null,
            hostnameError: hostnameError && (hostnameError.message || (hostnameError as NodeJS.ErrnoException).code || String(hostnameError)),
            peerCertificate,
          }, {
            observedAt: observedAt(),
            durationMs: now() - started,
            resolvedAddressCount: records.length,
            now: new Date(now()),
          }));
        } catch (error) {
          fail(error);
        }
      });
      if (settled) { socket.destroy(); return; }
      socket.once('error', fail);
      deadline = setTimer(() => fail(new Error('TLS handshake timed out')), remainingMs);
      if (settled && deadline !== undefined) clearTimer(deadline);
    } catch (error) {
      fail(error);
    }
  });
}

export {
  TLS_PROFILE_VERSION,
  TLS_TIMEOUT_MS,
  MAX_RESOLVED_ADDRESSES,
  MAX_CHAIN_CERTIFICATES,
  MAX_ALT_NAMES,
  MAX_SAN_ENTRIES,
  MAX_EXTENDED_KEY_USAGES,
  MAX_AIA_LOCATIONS,
  normalizeTlsHostname,
  normalizePublicAddressRecords,
  normalizeAltNames,
  buildTlsObservation,
  failedTlsObservation,
  skippedTlsObservation,
  collectTlsIntelligence,
};
