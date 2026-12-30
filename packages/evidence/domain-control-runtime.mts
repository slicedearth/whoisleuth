import { analystReviewAgeAt, ANALYST_REVIEW_STALE_AFTER_DAYS } from './review-age.mts';
import {
  canonicalArtifactJsonFor,
  resolveArtifactCanonicalization,
  type ArtifactCanonicalization,
} from './artifact-integrity.mts';
import { normalizeEvidenceHostname } from './domain-name.mts';
import { normalizeExplicitIsoTimestamp, normalizeLegacyIsoTimestamp } from './observation.mts';
import { MAX_POSTURE_CHECK_RECORDS } from './domain-posture-context.mts';
import {
  DOMAIN_CONTROL_CAA_RECORD_KEYS,
  DOMAIN_CONTROL_DIGEST_SHA256_HEX_LENGTH,
  DOMAIN_CONTROL_DS_RECORD_KEYS,
  DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS,
  DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA as DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA,
  DOMAIN_CONTROL_MANIFEST_INPUT_KEYS,
  DOMAIN_CONTROL_MANIFEST_INPUT_VERSION,
  DOMAIN_CONTROL_MANIFEST_CANONICALIZATION_ROUTES,
  DOMAIN_CONTROL_MANIFEST_INTEGRITY_KEYS,
  DOMAIN_CONTROL_MANIFEST_LIMITATIONS,
  DOMAIN_CONTROL_MANIFEST_ROOT_KEYS,
  DOMAIN_CONTROL_MANIFEST_SCHEMA as DOMAIN_CONTROL_PASSPORT_SCHEMA,
  DOMAIN_CONTROL_MANIFEST_VERSION,
  DOMAIN_CONTROL_MX_RECORD_KEYS,
  DOMAIN_CONTROL_RECORD_LIST_FIELDS,
  DOMAIN_CONTROL_RECORD_MODE_OPTIONS,
  DOMAIN_CONTROL_SPKI_SHA256_HEX_LENGTH,
  DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR,
  MAX_CANONICAL_DOMAIN_CONTROL_RECORDS,
  MAX_CURRENT_DOMAIN_CONTROL_RECORDS,
  MAX_DOMAIN_CONTROL_CAA_FLAGS,
  MAX_DOMAIN_CONTROL_CAA_PRESENTATION_LENGTH,
  MAX_DOMAIN_CONTROL_CAA_TAG_LENGTH,
  MAX_DOMAIN_CONTROL_CAA_VALUE_LENGTH,
  MAX_DOMAIN_CONTROL_DS_ALGORITHM,
  MAX_DOMAIN_CONTROL_DS_DIGEST_LENGTH,
  MAX_DOMAIN_CONTROL_DS_DIGEST_TYPE,
  MAX_DOMAIN_CONTROL_DS_KEY_TAG,
  MAX_DOMAIN_CONTROL_DS_PRESENTATION_LENGTH,
  MAX_DOMAIN_CONTROL_INPUT_RECORDS,
  MAX_DOMAIN_CONTROL_JSON_DEPTH,
  MAX_DOMAIN_CONTROL_JSON_VALUES,
  MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
  MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES,
  MAX_DOMAIN_CONTROL_MX_PRIORITY,
  MAX_DOMAIN_CONTROL_MX_TEXT_LENGTH,
  MAX_DOMAIN_CONTROL_NAME_INPUT_LENGTH,
  MAX_DOMAIN_CONTROL_NOTE_LENGTH,
  MAX_DOMAIN_CONTROL_RECORD_INTEGER_TEXT_LENGTH,
  MAX_DOMAIN_CONTROL_TEXT_LENGTH,
  MAX_DOMAIN_CONTROL_TIMESTAMP_LENGTH,
  MIN_DOMAIN_CONTROL_DS_DIGEST_LENGTH,
  MIN_DOMAIN_CONTROL_MANIFEST_ENTRIES,
  MIN_DOMAIN_CONTROL_RECORDS,
  PUBLIC_DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS,
  PUBLIC_DOMAIN_CONTROL_MANIFEST_INPUT_VERSION,
  PUBLIC_DOMAIN_CONTROL_MANIFEST_LIMITATIONS,
  PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION,
  SUPPORTED_DOMAIN_CONTROL_MANIFEST_INPUT_VERSIONS,
  type DomainControlRecordField,
  type DomainControlRecordMode,
  type DomainControlRecordModes,
} from '../contracts/domain-control-manifest.mts';

const DOMAIN_CONTROL_PASSPORT_VERSION = DOMAIN_CONTROL_MANIFEST_INPUT_VERSION;

export {
  DOMAIN_CONTROL_MANIFEST_VERSION,
  DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA,
  DOMAIN_CONTROL_PASSPORT_SCHEMA,
  DOMAIN_CONTROL_PASSPORT_VERSION,
  MAX_CANONICAL_DOMAIN_CONTROL_RECORDS,
  MAX_DOMAIN_CONTROL_MANIFEST_BYTES,
};
export const MAX_DOMAIN_CONTROL_PASSPORT_BYTES = MAX_DOMAIN_CONTROL_MANIFEST_BYTES;
export const MAX_DOMAIN_CONTROL_PASSPORT_ENTRIES = MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES;
export const DOMAIN_CONTROL_PASSPORT_LIMITATIONS = DOMAIN_CONTROL_MANIFEST_LIMITATIONS;

const INPUT_KEYS = new Set<string>(DOMAIN_CONTROL_MANIFEST_INPUT_KEYS);
const MANIFEST_KEYS = new Set<string>(DOMAIN_CONTROL_MANIFEST_ROOT_KEYS);
const ENTRY_KEYS = new Set<string>(DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS);
const PUBLIC_ENTRY_KEYS = new Set<string>(PUBLIC_DOMAIN_CONTROL_MANIFEST_ENTRY_KEYS);
const RECORD_MODE_KEYS = new Set<string>(DOMAIN_CONTROL_RECORD_LIST_FIELDS);
const INTEGRITY_KEYS = new Set<string>(DOMAIN_CONTROL_MANIFEST_INTEGRITY_KEYS);
const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const RECORD_LIST_FIELDS = DOMAIN_CONTROL_RECORD_LIST_FIELDS;

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export type DomainControlPassportEntry = Readonly<{
  domain: string;
  nameservers: readonly string[];
  ds: readonly string[];
  mx: readonly string[];
  caa: readonly string[];
  recordModes?: DomainControlRecordModes;
  tlsIssuer: string | null;
  tlsSpkiSha256: string | null;
  registrarLock: 'required' | 'not_required' | null;
  renewalReviewAt: string | null;
  note: string | null;
}>;

export type UnsignedDomainControlPassport = Readonly<{
  schema: typeof DOMAIN_CONTROL_PASSPORT_SCHEMA;
  version: typeof DOMAIN_CONTROL_MANIFEST_VERSION | typeof PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION;
  generatedAt: string;
  expiresAt: string;
  entries: readonly DomainControlPassportEntry[];
  limitations: readonly string[];
}>;

export type DomainControlPassport = UnsignedDomainControlPassport & Readonly<{
  integrity: Readonly<{
    algorithm: 'SHA-256';
    canonicalization: ArtifactCanonicalization;
    digestSha256: string;
  }>;
}>;

function boundedDataRecord(
  value: unknown,
  allowed: ReadonlySet<string>,
  label: string,
): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  const serialiser = Object.getOwnPropertyDescriptor(value, 'toJSON');
  if (serialiser) throw new TypeError(`${label} contains an unknown field: toJSON.`);
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of allowed) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) continue;
    if (!descriptor.enumerable || !('value' in descriptor)) {
      throw new TypeError(`${label} must use ordinary data fields.`);
    }
    result[key] = descriptor.value;
  }
  let visibleKeys = 0;
  for (const key in value as Record<string, unknown>) {
    if (!Object.hasOwn(value, key) || !allowed.has(key)) {
      const detail = key.length <= 80 ? `: ${key}` : '';
      throw new TypeError(`${label} contains an unknown field${detail}.`);
    }
    visibleKeys += 1;
    if (visibleKeys > allowed.size) throw new TypeError(`${label} contains too many fields.`);
  }
  return result;
}

function boundedDataArray(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
  maximumMessage?: string,
): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must contain between ${minimum} and ${maximum} entries.`);
  }
  if (Object.getOwnPropertyDescriptor(value, Symbol.iterator)
    || Object.getOwnPropertyDescriptor(value, 'toJSON')) {
    throw new TypeError(`${label} must contain ordinary indexed data entries without custom behaviour.`);
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = lengthDescriptor && 'value' in lengthDescriptor
    ? lengthDescriptor.value
    : null;
  if (Number.isSafeInteger(length) && Number(length) > maximum && maximumMessage) {
    throw new TypeError(maximumMessage);
  }
  if (!lengthDescriptor
    || lengthDescriptor.enumerable
    || !Number.isSafeInteger(length)
    || Number(length) < minimum
    || Number(length) > maximum) {
    throw new TypeError(`${label} must contain between ${minimum} and ${maximum} entries.`);
  }
  const boundedLength = Number(length);
  const result: unknown[] = [];
  for (let index = 0; index < boundedLength; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new TypeError(`${label} must contain ordinary indexed data entries.`);
    }
    result.push(descriptor.value);
  }
  return result;
}

type DomainControlRecordKind = 'caa' | 'ds' | 'mx';

const MX_RECORD_KEYS = new Set<string>(DOMAIN_CONTROL_MX_RECORD_KEYS);
const RESOLVER_MX_RECORD_KEYS = new Set([...MX_RECORD_KEYS, 'type']);
const CAA_RECORD_KEYS = new Set<string>(DOMAIN_CONTROL_CAA_RECORD_KEYS);
const DS_RECORD_KEYS = new Set<string>(DOMAIN_CONTROL_DS_RECORD_KEYS);
const DS_DIGEST_PATTERN = new RegExp(`^[a-f0-9]{${MIN_DOMAIN_CONTROL_DS_DIGEST_LENGTH},${MAX_DOMAIN_CONTROL_DS_DIGEST_LENGTH}}$`, 'u');
const SPKI_DIGEST_PATTERN = new RegExp(`^[a-f0-9]{${DOMAIN_CONTROL_SPKI_SHA256_HEX_LENGTH}}$`, 'u');
const MANIFEST_DIGEST_PATTERN = new RegExp(`^sha256:[a-f0-9]{${DOMAIN_CONTROL_DIGEST_SHA256_HEX_LENGTH}}$`, 'u');

function structuredRecord(
  value: unknown,
  keys: ReadonlySet<string>,
  label: string,
): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return boundedDataRecord(value, keys, label);
}

function recordText(value: unknown, maximum = MAX_DOMAIN_CONTROL_MX_TEXT_LENGTH): string {
  if (typeof value !== 'string'
    || value.length > maximum * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR
    || /[\u0000-\u001f\u007f]/u.test(value)) return '';
  const text = value.replace(/\s+/gu, ' ').trim();
  return text.length <= maximum ? text : '';
}

function recordInteger(value: unknown, maximum: number): number | null {
  const candidate = typeof value === 'number'
    ? value
    : typeof value === 'string'
      && value.length <= MAX_DOMAIN_CONTROL_RECORD_INTEGER_TEXT_LENGTH
      && /^\d+$/u.test(value.trim())
      ? Number(value)
      : NaN;
  return Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= maximum
    ? candidate
    : null;
}

function domainControlName(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_DOMAIN_CONTROL_NAME_INPUT_LENGTH
    ? normalizeEvidenceHostname(value.trim(), true)
    : '';
}

function exchange(value: unknown): string {
  const candidate = recordText(value, MAX_DOMAIN_CONTROL_NAME_INPUT_LENGTH).toLowerCase();
  if (candidate === '.') return '.';
  return domainControlName(candidate);
}

function suppliedAliasValues(
  source: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): readonly unknown[] {
  const values: unknown[] = [];
  for (const key of keys) {
    if (!Object.hasOwn(source, key)) continue;
    const value = source[key];
    if (value !== null && value !== undefined) values.push(value);
  }
  return values;
}

function canonicalStringAlias(
  source: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  normalise: (value: unknown) => string,
  label: string,
): string {
  const values = suppliedAliasValues(source, keys);
  if (!values.length) return '';
  const normalised = values.map(normalise);
  if (normalised.length > 1
    && (normalised.some((value) => !value) || normalised.some((value) => value !== normalised[0]))) {
    throw new TypeError(`${label} aliases must resolve to one valid canonical value.`);
  }
  return normalised[0] ?? '';
}

function canonicalIntegerAlias(
  source: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  maximum: number,
  label: string,
  fallback: number | null = null,
): number | null {
  const values = suppliedAliasValues(source, keys);
  if (!values.length) return fallback;
  const normalised = values.map((value) => recordInteger(value, maximum));
  if (normalised.length > 1
    && (normalised.some((value) => value === null) || normalised.some((value) => value !== normalised[0]))) {
    throw new TypeError(`${label} aliases must resolve to one valid canonical value.`);
  }
  return normalised[0] ?? null;
}

type CanonicalMxParts = Readonly<{ priority: number | null; exchange: string }>;

function mxRecordParts(value: unknown, resolverRecord = false): CanonicalMxParts | null {
  const item = structuredRecord(value, resolverRecord ? RESOLVER_MX_RECORD_KEYS : MX_RECORD_KEYS, 'Domain control MX record');
  if (item) {
    if (resolverRecord && Object.hasOwn(item, 'type') && item.type !== 'MX') return null;
    const host = canonicalStringAlias(item, ['exchange', 'host', 'value'], (value) => value === '' ? '.' : exchange(value), 'Domain control MX host');
    const priority = canonicalIntegerAlias(item, ['priority', 'preference'], MAX_DOMAIN_CONTROL_MX_PRIORITY, 'Domain control MX priority');
    return host && priority !== null ? { priority, exchange: host } : null;
  }
  const candidate = recordText(value, MAX_DOMAIN_CONTROL_MX_TEXT_LENGTH).toLowerCase();
  const match = /^(\d{1,5})\s+(.+)$/u.exec(candidate);
  if (match) {
    const priority = recordInteger(match[1], MAX_DOMAIN_CONTROL_MX_PRIORITY);
    const host = exchange(match[2]);
    return priority !== null && host ? { priority, exchange: host } : null;
  }
  const host = exchange(candidate);
  return host ? { priority: null, exchange: host } : null;
}

export function canonicalMxRecord(value: unknown): string {
  const parts = mxRecordParts(value);
  return !parts ? '' : parts.priority === null ? parts.exchange : `${parts.priority} ${parts.exchange}`;
}

function completeMxRecord(value: unknown, resolverRecord: boolean): Readonly<{ priority: number; exchange: string }> | null {
  try {
    const parts = mxRecordParts(value, resolverRecord);
    return parts && parts.priority !== null
      ? { priority: parts.priority, exchange: parts.exchange } : null;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return null;
  }
}

/** Complete canonical records require a preference and retain the root exchange as '.'. */
export function normalizeMxRecord(value: unknown): Readonly<{ priority: number; exchange: string }> | null {
  return completeMxRecord(value, false);
}

/** Accept the native resolver's optional record type without broadening import shapes. */
export function normalizeResolverMxRecord(value: unknown): Readonly<{ priority: number; exchange: string }> | null {
  return completeMxRecord(value, true);
}

const CAA_PROPERTIES = /^(?:issue|issuewild|iodef|issuevmc|issuemail|contactemail|contactphone)$/u;

/** Native resolver records use the property tag as a key; retained records use tag and value. */
export function normalizeResolverCaaRecord(input: unknown, maximum = MAX_DOMAIN_CONTROL_CAA_VALUE_LENGTH) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const critical = recordInteger(record.critical, MAX_DOMAIN_CONTROL_CAA_FLAGS);
  if (critical === null || (record.type !== undefined && record.type !== 'CAA')) return null;
  const keys = Object.keys(record).filter(key => key !== 'critical' && key !== 'type');
  const pair = keys.length === 2 && keys.includes('tag') && keys.includes('value');
  const key = pair ? record.tag : keys.length === 1 ? keys[0] : null;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9]{1,15}$/u.test(key)) return null;
  if (!pair && !CAA_PROPERTIES.test(key.toLowerCase())) return null;
  const raw = pair ? record.value : record[key];
  if (typeof raw !== 'string' || raw.length > maximum || !raw.trim() || /[\u0000-\u001f\u007f]/u.test(raw)) return null;
  return { critical, tag: key.toLowerCase(), value: raw.trim() };
}

function caaValue(value: unknown, tag: string): string {
  if (typeof value !== 'string' || value.length > MAX_DOMAIN_CONTROL_CAA_VALUE_LENGTH) return '';
  const normalised = normaliseCaaValue(value, tag);
  // Escaping and parameter spacing can expand an otherwise bounded value.
  return normalised.length <= MAX_DOMAIN_CONTROL_CAA_VALUE_LENGTH
    && normaliseCaaValue(normalised, tag) === normalised ? normalised : '';
}

function normaliseCaaValue(value: string, tag: string): string {
  const candidate = recordText(value, MAX_DOMAIN_CONTROL_CAA_VALUE_LENGTH)
    .replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/u, '$1$2').trim();
  if (!candidate) return '';
  if (tag === 'issue' || tag === 'issuewild') {
    const [issuer = '', ...parameters] = candidate.split(';');
    const normalizedIssuer = issuer.trim().toLowerCase().replace(/\.$/u, '');
    return [normalizedIssuer, ...parameters.map((parameter) => parameter.trim())].join('; ');
  }
  if (tag !== 'iodef') return candidate;
  const scheme = /^([a-z][a-z0-9+.-]*):(.*)$/isu.exec(candidate);
  if (!scheme) return candidate;
  const normalizedScheme = scheme[1]!.toLowerCase();
  if (normalizedScheme === 'http' || normalizedScheme === 'https') {
    try {
      const url = new URL(candidate);
      url.protocol = normalizedScheme;
      url.hostname = url.hostname.toLowerCase();
      return url.toString();
    } catch {
      return candidate;
    }
  }
  if (normalizedScheme === 'mailto') {
    const [address = '', ...query] = scheme[2]!.split('?');
    const at = address.lastIndexOf('@');
    const normalizedAddress = at > 0
      ? `${address.slice(0, at)}@${address.slice(at + 1).toLowerCase()}`
      : address;
    return `${normalizedScheme}:${normalizedAddress}${query.length ? `?${query.join('?')}` : ''}`;
  }
  return `${normalizedScheme}:${scheme[2]}`;
}

export function canonicalCaaRecord(value: unknown): string {
  const item = structuredRecord(value, CAA_RECORD_KEYS, 'Domain control CAA record');
  if (item) {
    const flags = canonicalIntegerAlias(item, ['critical', 'flags'], MAX_DOMAIN_CONTROL_CAA_FLAGS, 'Domain control CAA flags', 0);
    const tag = recordText(item.tag, MAX_DOMAIN_CONTROL_CAA_TAG_LENGTH).toLowerCase();
    const payload = caaValue(item.value, tag);
    return flags !== null && CAA_PROPERTIES.test(tag) && payload
      ? `${flags} ${tag} ${payload}`
      : '';
  }
  const candidate = recordText(value, MAX_DOMAIN_CONTROL_CAA_PRESENTATION_LENGTH);
  const match = /^(\d{1,3})\s+([a-zA-Z0-9]{1,15})\s+(.+)$/u.exec(candidate);
  if (!match) return '';
  const flags = recordInteger(match[1], MAX_DOMAIN_CONTROL_CAA_FLAGS);
  const tag = match[2]?.toLowerCase() ?? '';
  if (!CAA_PROPERTIES.test(tag)) return '';
  const payload = caaValue(match[3], tag);
  return flags !== null && payload ? `${flags} ${tag} ${payload}` : '';
}

export function canonicalDsRecord(value: unknown): string {
  const item = structuredRecord(value, DS_RECORD_KEYS, 'Domain control DS record');
  if (item) {
    const keyTag = canonicalIntegerAlias(item, ['keyTag', 'key_tag'], MAX_DOMAIN_CONTROL_DS_KEY_TAG, 'Domain control DS key tag');
    const algorithm = recordInteger(item.algorithm, MAX_DOMAIN_CONTROL_DS_ALGORITHM);
    const digestType = canonicalIntegerAlias(item, ['digestType', 'digest_type'], MAX_DOMAIN_CONTROL_DS_DIGEST_TYPE, 'Domain control DS digest type');
    const digest = recordText(item.digest, MAX_DOMAIN_CONTROL_DS_DIGEST_LENGTH).replace(/\s+/gu, '').toLowerCase();
    return keyTag !== null && algorithm !== null && digestType !== null && DS_DIGEST_PATTERN.test(digest)
      ? `${keyTag} ${algorithm} ${digestType} ${digest}`
      : '';
  }
  const candidate = recordText(value, MAX_DOMAIN_CONTROL_DS_PRESENTATION_LENGTH);
  const match = /^(\d{1,5})\s+(\d{1,3})\s+(\d{1,3})\s+([a-f0-9\s]+)$/iu.exec(candidate);
  if (!match) return '';
  return canonicalDsRecord({ keyTag: match[1], algorithm: match[2], digestType: match[3], digest: match[4] });
}

export function canonicalDomainControlRecordList(value: unknown, kind: DomainControlRecordKind): string[] {
  let normalise: (item: unknown) => string;
  if (kind === 'mx') normalise = canonicalMxRecord;
  else if (kind === 'caa') normalise = canonicalCaaRecord;
  else if (kind === 'ds') normalise = canonicalDsRecord;
  else throw new TypeError('Domain control record kind is unsupported.');
  if (!Array.isArray(value)) return [];
  const source = boundedDataArray(
    value,
    `Domain control ${kind.toUpperCase()} records`,
    MIN_DOMAIN_CONTROL_RECORDS,
    MAX_DOMAIN_CONTROL_INPUT_RECORDS,
  );
  const retained: string[] = [];
  for (const item of source) {
    const canonical = normalise(item);
    if (canonical) retained.push(canonical);
  }
  return [...new Set(retained)]
    .sort(compareCodeUnits)
    .slice(0, MAX_CANONICAL_DOMAIN_CONTROL_RECORDS);
}

/** Complete field values for posture review; an invalid value never becomes an absent record. */
export function canonicalPostureRecords(checkId: string, values: readonly unknown[]): string[] | null {
  if (values.length > MAX_POSTURE_CHECK_RECORDS) return null;
  const normalise = checkId === 'nameservers' ? domainControlName
    : checkId === 'mx' ? canonicalMxRecord : checkId === 'caa' ? canonicalCaaRecord
      : checkId === 'registration_lock'
        ? (value: unknown) => typeof value === 'string' && value.length <= 120 && !/[\u0000-\u001f\u007f]/u.test(value)
          ? value.trim().toLowerCase().replace(/[\s_-]+/gu, '') : ''
        : null;
  if (!normalise) return null;
  try {
    const records = values.map(normalise);
    if (records.some((value) => !value)) return null;
    return [...new Set(records)].sort(compareCodeUnits);
  } catch { return null; }
}

/** Complete current record inputs are rejected, not shortened, when invalid or over capacity. */
export function canonicalDomainControlRecords(value: unknown, field: DomainControlRecordField): string[] {
  if (value === undefined) return [];
  const rows = boundedDataArray(value, `Domain control ${field}`, 0, MAX_DOMAIN_CONTROL_INPUT_RECORDS);
  const normalise = field === 'nameservers' ? domainControlName : field === 'ds' ? canonicalDsRecord
    : field === 'mx' ? canonicalMxRecord : canonicalCaaRecord;
  const values = rows.map(normalise);
  if (values.some((item) => !item)) throw new TypeError(`Domain control ${field} contains an invalid record.`);
  const records = [...new Set(values)].sort(compareCodeUnits);
  if (records.length > MAX_CURRENT_DOMAIN_CONTROL_RECORDS) throw new TypeError(`Domain control ${field} exceeds ${MAX_CURRENT_DOMAIN_CONTROL_RECORDS} records.`);
  return records;
}

export function domainControlRecordMode(
  entry: Pick<DomainControlPassportEntry, DomainControlRecordField> & { recordModes?: Readonly<Partial<DomainControlRecordModes>> },
  field: DomainControlRecordField,
): DomainControlRecordMode {
  return entry.recordModes?.[field] ?? (entry[field].length ? 'expect_records' : 'unconfigured');
}

export function normalizeDomainControlRecordModes(
  value: unknown,
  records: Readonly<Record<DomainControlRecordField, readonly string[]>>,
): DomainControlRecordModes {
  const source = normalizeDeclaredDomainControlRecordModes(value);
  return Object.freeze(Object.fromEntries(DOMAIN_CONTROL_RECORD_LIST_FIELDS.map((field) => {
    const mode = Object.hasOwn(source, field) ? source[field] : (records[field].length ? 'expect_records' : 'unconfigured');
    if ((mode === 'expect_records') !== (records[field].length > 0)) {
      throw new TypeError(`Domain control ${field} requires records only in the specified-records mode.`);
    }
    return [field, mode];
  }))) as DomainControlRecordModes;
}

export function normalizeDeclaredDomainControlRecordModes(value: unknown): Readonly<Partial<DomainControlRecordModes>> {
  const source = value === undefined ? {} : boundedDataRecord(value, RECORD_MODE_KEYS, 'Domain control record modes');
  if (!source) throw new TypeError('Domain control record modes must be an ordinary object.');
  const modes: Partial<Record<DomainControlRecordField, DomainControlRecordMode>> = {};
  for (const field of DOMAIN_CONTROL_RECORD_LIST_FIELDS) {
    if (!Object.hasOwn(source, field)) continue;
    const mode = source[field];
    if (!DOMAIN_CONTROL_RECORD_MODE_OPTIONS.some((option) => option.value === mode)) throw new TypeError(`Domain control ${field} has an unsupported record mode.`);
    modes[field] = mode as DomainControlRecordMode;
  }
  return Object.freeze(modes);
}

export function normalizeDomainControlRecordSettings(
  value: Readonly<Partial<Record<DomainControlRecordField, unknown>> & { recordModes?: unknown }>,
): Record<DomainControlRecordField, string[]> & { recordModes: DomainControlRecordModes } {
  const records = {
    nameservers: canonicalDomainControlRecords(value.nameservers, 'nameservers'),
    ds: canonicalDomainControlRecords(value.ds, 'ds'),
    mx: canonicalDomainControlRecords(value.mx, 'mx'),
    caa: canonicalDomainControlRecords(value.caa, 'caa'),
  };
  return { ...records, recordModes: normalizeDomainControlRecordModes(value.recordModes, records) };
}

export function domainControlEvidenceAdmission(observedAt: unknown, now: unknown): string | null {
  const age = analystReviewAgeAt(observedAt, now);
  if (age === 'unknown') return 'A valid source observation time at or before the review is required.';
  if (age === 'stale') return `The source observation is more than ${ANALYST_REVIEW_STALE_AFTER_DAYS} days old; collect a current observation before comparing expected settings.`;
  return null;
}

class DomainControlJsonBudgetError extends Error {}
class DomainControlJsonStructureError extends Error {}

function addJsonBytes(current: number, addition: number): number {
  const total = current + addition;
  if (!Number.isSafeInteger(total) || total > MAX_DOMAIN_CONTROL_PASSPORT_BYTES) {
    throw new DomainControlJsonBudgetError();
  }
  return total;
}

function jsonStringBytes(value: string): number {
  let bytes = 2;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    let addition = 0;
    if (code === 0x22 || code === 0x5c) addition = 2;
    else if (code <= 0x1f) addition = code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d ? 2 : 6;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        addition = 4;
        index += 1;
      } else addition = 6;
    } else if (code >= 0xdc00 && code <= 0xdfff) addition = 6;
    else if (code <= 0x7f) addition = 1;
    else if (code <= 0x7ff) addition = 2;
    else addition = 3;
    bytes = addJsonBytes(bytes, addition);
  }
  return bytes;
}

function boundedPrettyJsonBytes(value: unknown): number {
  const active = new Set<object>();
  let values = 0;

  const measure = (input: unknown, depth: number, arrayElement: boolean): number | null => {
    values += 1;
    if (values > MAX_DOMAIN_CONTROL_JSON_VALUES || depth > MAX_DOMAIN_CONTROL_JSON_DEPTH) {
      throw new DomainControlJsonStructureError();
    }
    if (input === null) return 4;
    if (typeof input === 'string') return jsonStringBytes(input);
    if (typeof input === 'boolean') return input ? 4 : 5;
    if (typeof input === 'number') return Number.isFinite(input) ? (JSON.stringify(input)?.length ?? 4) : 4;
    if (typeof input === 'undefined' || typeof input === 'function' || typeof input === 'symbol') {
      return arrayElement ? 4 : null;
    }
    if (typeof input === 'bigint' || typeof input !== 'object') throw new DomainControlJsonStructureError();
    if (active.has(input)) throw new DomainControlJsonStructureError();
    active.add(input);
    try {
      const childIndent = (depth + 1) * 2;
      const closingIndent = depth * 2;
      if (Array.isArray(input)) {
        const items = boundedDataArray(
          input,
          'Domain control JSON array',
          0,
          MAX_DOMAIN_CONTROL_JSON_VALUES,
        );
        if (!items.length) return 2;
        let bytes = 1;
        for (let index = 0; index < items.length; index += 1) {
          if (index > 0) bytes = addJsonBytes(bytes, 1);
          bytes = addJsonBytes(bytes, 1 + childIndent);
          bytes = addJsonBytes(bytes, measure(items[index], depth + 1, true) ?? 4);
        }
        return addJsonBytes(bytes, 1 + closingIndent + 1);
      }
      const prototype = Object.getPrototypeOf(input);
      if (prototype !== Object.prototype && prototype !== null) throw new DomainControlJsonStructureError();
      if (Object.prototype.hasOwnProperty.call(input, 'toJSON')) throw new DomainControlJsonStructureError();
      let bytes = 1;
      let properties = 0;
      for (const key in input as Record<string, unknown>) {
        if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
        const descriptor = Object.getOwnPropertyDescriptor(input, key);
        if (!descriptor || !descriptor.enumerable) continue;
        if (!('value' in descriptor)) throw new DomainControlJsonStructureError();
        const measured = measure(descriptor.value, depth + 1, false);
        if (measured === null) continue;
        if (properties > 0) bytes = addJsonBytes(bytes, 1);
        bytes = addJsonBytes(bytes, 1 + childIndent);
        bytes = addJsonBytes(bytes, jsonStringBytes(key));
        bytes = addJsonBytes(bytes, 2);
        bytes = addJsonBytes(bytes, measured);
        properties += 1;
      }
      return properties ? addJsonBytes(bytes, 1 + closingIndent + 1) : 2;
    } finally {
      active.delete(input);
    }
  };

  const bytes = measure(value, 0, false);
  if (bytes === null) throw new DomainControlJsonStructureError();
  return addJsonBytes(bytes, 1);
}

export function domainControlPassportSerialisedBytes(value: unknown, label = 'Domain control manifest'): number {
  try {
    return boundedPrettyJsonBytes(value);
  } catch (cause) {
    if (cause instanceof DomainControlJsonBudgetError) {
      throw new TypeError(`${label} exceeds ${MAX_DOMAIN_CONTROL_PASSPORT_BYTES} serialised bytes.`);
    }
    throw new TypeError(`${label} must be serialisable as bounded JSON.`);
  }
}

export function assertDomainControlPassportByteBudget(value: unknown, label = 'Domain control manifest'): void {
  domainControlPassportSerialisedBytes(value, label);
}

function boundedDomainControlPassportEntries(value: unknown, label: string, legacy = false): unknown[] {
  const entries = boundedDataArray(
    value,
    label,
    MIN_DOMAIN_CONTROL_MANIFEST_ENTRIES,
    MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES,
  );
  return entries.map((entry) => {
    const source = boundedDataRecord(entry, legacy ? PUBLIC_ENTRY_KEYS : ENTRY_KEYS, `${label} entry`);
    if (!source) return entry;
    for (const field of RECORD_LIST_FIELDS) {
      if (!Object.hasOwn(source, field)) continue;
      source[field] = boundedDataArray(
      source[field],
      `${label} entry ${field}`,
      MIN_DOMAIN_CONTROL_RECORDS,
      MAX_DOMAIN_CONTROL_INPUT_RECORDS,
      `${label} entry ${field} exceeds ${MAX_DOMAIN_CONTROL_INPUT_RECORDS} input records.`,
    );
    }
    if (Object.hasOwn(source, 'recordModes')) {
      source.recordModes = boundedDataRecord(source.recordModes, RECORD_MODE_KEYS, `${label} entry record modes`);
      if (!source.recordModes) throw new TypeError(`${label} entry record modes must be an ordinary object.`);
    }
    return source;
  });
}

function text(value: unknown, maximum = MAX_DOMAIN_CONTROL_TEXT_LENGTH): string | null {
  if (typeof value !== 'string'
    || value.length > maximum * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR
    || CONTROL_RE.test(value)) return null;
  return value.replace(/\s+/gu, ' ').trim().slice(0, maximum) || null;
}

function timestamp(value: unknown, legacy = false): string | null {
  const candidate = recordText(value, MAX_DOMAIN_CONTROL_TIMESTAMP_LENGTH);
  return candidate
    ? normalizeExplicitIsoTimestamp(candidate) ?? (legacy ? normalizeLegacyIsoTimestamp(candidate) : null)
    : null;
}

function hostnames(value: unknown): string[] {
  if (value === undefined) return [];
  const source = boundedDataArray(
    value,
    'Domain control nameservers',
    MIN_DOMAIN_CONTROL_RECORDS,
    MAX_DOMAIN_CONTROL_INPUT_RECORDS,
  );
  const names: string[] = [];
  for (const item of source) {
    const normalized = domainControlName(item);
    if (normalized) names.push(normalized);
  }
  return [...new Set(names)].sort(compareCodeUnits).slice(0, MAX_CANONICAL_DOMAIN_CONTROL_RECORDS);
}

function digest(value: unknown): string | null {
  if (typeof value !== 'string' || CONTROL_RE.test(value)) return null;
  const candidate = value.trim().toLowerCase();
  return SPKI_DIGEST_PATTERN.test(candidate) ? candidate : null;
}

export function domainControlIssuer(value: unknown, maximum = MAX_DOMAIN_CONTROL_TEXT_LENGTH): string | null {
  const issuer = recordText(value, maximum).toLowerCase();
  return issuer && issuer.length <= maximum ? issuer : null;
}

function normalizeEntry(value: unknown, legacyRecords: boolean, includeModes: boolean): DomainControlPassportEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const domain = domainControlName(source.domain);
  if (!domain) return null;
  const tlsIssuer = domainControlIssuer(source.tlsIssuer);
  if (source.tlsIssuer != null && !tlsIssuer && (typeof source.tlsIssuer !== 'string'
    || source.tlsIssuer.length > MAX_DOMAIN_CONTROL_TEXT_LENGTH * DOMAIN_CONTROL_TEXT_INPUT_BOUND_FACTOR || source.tlsIssuer.trim())) {
    throw new TypeError('Domain control TLS issuer is invalid or too long.');
  }
  const tlsSpkiSha256 = digest(source.tlsSpkiSha256);
  if (source.tlsSpkiSha256 !== undefined && source.tlsSpkiSha256 !== null
    && (typeof source.tlsSpkiSha256 !== 'string' || source.tlsSpkiSha256.trim())
    && !tlsSpkiSha256) {
    throw new TypeError('Domain control TLS public-key fingerprint must be exactly 64 hexadecimal characters.');
  }
  const records = {
    nameservers: Object.freeze(legacyRecords ? hostnames(source.nameservers) : canonicalDomainControlRecords(source.nameservers, 'nameservers')),
    ds: Object.freeze(legacyRecords ? canonicalDomainControlRecordList(source.ds, 'ds') : canonicalDomainControlRecords(source.ds, 'ds')),
    mx: Object.freeze(legacyRecords ? canonicalDomainControlRecordList(source.mx, 'mx') : canonicalDomainControlRecords(source.mx, 'mx')),
    caa: Object.freeze(legacyRecords ? canonicalDomainControlRecordList(source.caa, 'caa') : canonicalDomainControlRecords(source.caa, 'caa')),
  };
  return Object.freeze({
    domain,
    ...records,
    ...(includeModes ? { recordModes: normalizeDomainControlRecordModes(source.recordModes, records) } : {}),
    tlsIssuer,
    tlsSpkiSha256,
    registrarLock: source.registrarLock === 'required' || source.registrarLock === 'not_required'
      ? source.registrarLock
      : null,
    renewalReviewAt: timestamp(source.renewalReviewAt, legacyRecords),
    note: text(source.note, MAX_DOMAIN_CONTROL_NOTE_LENGTH),
  });
}

function buildUnsignedDomainControlPassportInternal(
  input: unknown,
  generatedAtValue: unknown,
  options: Readonly<{ legacyGeneratedAt?: boolean; preserveEntryOrder?: boolean; manifestVersion?: typeof DOMAIN_CONTROL_MANIFEST_VERSION | typeof PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION }> = {},
): UnsignedDomainControlPassport {
  const source = boundedDataRecord(input, INPUT_KEYS, 'Domain control manifest input');
  if (!source || source.schema !== DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA || !SUPPORTED_DOMAIN_CONTROL_MANIFEST_INPUT_VERSIONS.some((version) => version === source.version)) {
    throw new TypeError(`Domain control manifest input must use ${DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA} version ${SUPPORTED_DOMAIN_CONTROL_MANIFEST_INPUT_VERSIONS.join(' or ')}.`);
  }
  const legacy = source.version === PUBLIC_DOMAIN_CONTROL_MANIFEST_INPUT_VERSION;
  const version = options.manifestVersion ?? DOMAIN_CONTROL_MANIFEST_VERSION;
  const inputEntries = boundedDomainControlPassportEntries(source.entries, 'Domain control manifest input', legacy);
  source.entries = inputEntries;
  assertDomainControlPassportByteBudget(source, 'Domain control manifest input');
  const generatedAt = timestamp(generatedAtValue, options.legacyGeneratedAt === true);
  const expiresAt = timestamp(source.expiresAt, legacy);
  if (!generatedAt) {
    throw new TypeError('Domain control manifest generation time must be valid and include an explicit timezone.');
  }
  if (!expiresAt || Date.parse(expiresAt) <= Date.parse(generatedAt)) {
    throw new TypeError('Domain control manifest expiry must be a valid time after generation.');
  }
  const entries = inputEntries.map((entry) => normalizeEntry(entry, legacy, version === DOMAIN_CONTROL_MANIFEST_VERSION));
  if (entries.some((entry) => entry === null)) throw new TypeError('Domain control manifest contains an invalid entry.');
  const normalizedEntries = entries as DomainControlPassportEntry[];
  if (new Set(normalizedEntries.map((entry) => entry.domain)).size !== normalizedEntries.length) {
    throw new TypeError('Domain control manifest entries must use unique domains.');
  }
  const orderedEntries = options.preserveEntryOrder === true
    ? [...normalizedEntries]
    : [...normalizedEntries].sort((left, right) => compareCodeUnits(left.domain, right.domain));
  return Object.freeze({
    schema: DOMAIN_CONTROL_PASSPORT_SCHEMA,
    version,
    generatedAt,
    expiresAt,
    entries: Object.freeze(orderedEntries),
    limitations: version === PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION ? PUBLIC_DOMAIN_CONTROL_MANIFEST_LIMITATIONS : DOMAIN_CONTROL_PASSPORT_LIMITATIONS,
  });
}

export function buildUnsignedDomainControlPassport(
  input: unknown,
  generatedAtValue: unknown,
  options: Readonly<{ legacyGeneratedAt?: boolean }> = {},
): UnsignedDomainControlPassport & Readonly<{ version: typeof DOMAIN_CONTROL_MANIFEST_VERSION }> {
  return buildUnsignedDomainControlPassportInternal(input, generatedAtValue, options) as UnsignedDomainControlPassport & Readonly<{ version: typeof DOMAIN_CONTROL_MANIFEST_VERSION }>;
}

type NormalizedDomainControlPassportDocument = Readonly<{
  manifest: DomainControlPassport;
  unsigned: UnsignedDomainControlPassport;
  canonicalUnsigned: string;
  canonicalization: ArtifactCanonicalization;
}>;

function normalizeDomainControlPassportDocumentInternal(value: unknown): NormalizedDomainControlPassportDocument & Readonly<{
  serialisableManifest: DomainControlPassport;
}> {
  const source = boundedDataRecord(value, MANIFEST_KEYS, 'Domain control manifest');
  const integrity = boundedDataRecord(source?.integrity, INTEGRITY_KEYS, 'Domain control manifest integrity');
  if (!source
    || source.schema !== DOMAIN_CONTROL_PASSPORT_SCHEMA
    || !integrity
    || integrity.algorithm !== 'SHA-256'
    || typeof integrity.digestSha256 !== 'string'
    || !MANIFEST_DIGEST_PATTERN.test(integrity.digestSha256)) {
    throw new TypeError('Domain control manifest has an unsupported or malformed structure.');
  }
  const canonicalization = resolveArtifactCanonicalization(source.version, integrity.canonicalization,
    DOMAIN_CONTROL_MANIFEST_CANONICALIZATION_ROUTES, 'Domain control manifest');
  const legacy = source.version === PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION;
  const expectedLimitations = legacy ? PUBLIC_DOMAIN_CONTROL_MANIFEST_LIMITATIONS : DOMAIN_CONTROL_PASSPORT_LIMITATIONS;
  let limitations: unknown[];
  try {
    limitations = boundedDataArray(
      source.limitations,
      'Domain control manifest limitations',
      expectedLimitations.length,
      expectedLimitations.length,
    );
  } catch {
    throw new TypeError('Domain control manifest has an unsupported or malformed structure.');
  }
  if (limitations.some((item, index) => item !== expectedLimitations[index])) {
    throw new TypeError('Domain control manifest has an unsupported or malformed structure.');
  }
  source.limitations = limitations;
  const manifestEntries = boundedDomainControlPassportEntries(source.entries, 'Domain control manifest', legacy);
  source.entries = manifestEntries;
  source.integrity = integrity;
  assertDomainControlPassportByteBudget(source);
  const baseUnsigned = buildUnsignedDomainControlPassportInternal({
    schema: DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA,
    version: legacy ? PUBLIC_DOMAIN_CONTROL_MANIFEST_INPUT_VERSION : DOMAIN_CONTROL_MANIFEST_INPUT_VERSION,
    expiresAt: source.expiresAt,
    entries: manifestEntries,
  }, source.generatedAt, {
    preserveEntryOrder: true,
    manifestVersion: legacy ? PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION : DOMAIN_CONTROL_MANIFEST_VERSION,
  });
  const unsigned = baseUnsigned;
  const { integrity: _integrity, ...suppliedUnsigned } = source;
  const canonicalUnsigned = canonicalArtifactJsonFor(unsigned, canonicalization);
  if (canonicalArtifactJsonFor(suppliedUnsigned, canonicalization) !== canonicalUnsigned) {
    throw new TypeError('Domain control manifest must use its canonical normalised content.');
  }
  const serialisableManifest = Object.freeze({
    ...unsigned,
    integrity: Object.freeze({
      algorithm: 'SHA-256' as const,
      canonicalization,
      digestSha256: integrity.digestSha256,
    }),
  });
  return {
    manifest: serialisableManifest,
    unsigned,
    canonicalUnsigned,
    canonicalization,
    serialisableManifest,
  };
}

export function normalizeDomainControlPassportDocument(value: unknown): NormalizedDomainControlPassportDocument {
  const normalized = normalizeDomainControlPassportDocumentInternal(value);
  return Object.freeze({
    manifest: normalized.manifest,
    unsigned: normalized.unsigned,
    canonicalUnsigned: normalized.canonicalUnsigned,
    canonicalization: normalized.canonicalization,
  });
}

/**
 * Produces the portable two-space JSON representation of a structurally valid
 * manifest. This does not authenticate the retained digest; callers that need
 * integrity assurance must use the Node or browser verifier separately.
 */
export function serializeDomainControlManifest(value: unknown): string {
  const normalized = normalizeDomainControlPassportDocumentInternal(value);
  assertDomainControlPassportByteBudget(normalized.serialisableManifest);
  return `${JSON.stringify(normalized.serialisableManifest, null, 2)}\n`;
}

export {
  DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA as DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
  DOMAIN_CONTROL_PASSPORT_SCHEMA as DOMAIN_CONTROL_MANIFEST_SCHEMA,
  DOMAIN_CONTROL_PASSPORT_LIMITATIONS as DOMAIN_CONTROL_MANIFEST_LIMITATIONS,
  MAX_DOMAIN_CONTROL_PASSPORT_ENTRIES as MAX_DOMAIN_CONTROL_MANIFEST_ENTRIES,
  assertDomainControlPassportByteBudget as assertDomainControlManifestByteBudget,
  buildUnsignedDomainControlPassport as buildUnsignedDomainControlManifest,
  domainControlPassportSerialisedBytes as domainControlManifestSerialisedBytes,
  normalizeDomainControlPassportDocument as normalizeDomainControlManifestDocument,
};

export type DomainControlManifestEntry = DomainControlPassportEntry;
export type UnsignedDomainControlManifest = UnsignedDomainControlPassport;
export type DomainControlManifestDocument = DomainControlPassport;
