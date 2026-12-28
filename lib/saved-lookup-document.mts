// Runtime-neutral admission of one serialized saved CLI Lookup. The CLI reader
// and the browser's local DNS recheck picker share this validator, so both
// apply the same byte, structure, version, envelope and observation-scope
// rules. Reading a file or stream, and guarding arbitrary in-memory objects,
// stay with each runtime's own adapter; this module only reads plain data.

import {
  boundedJsonLimitsForBytes,
  isSafeJsonObjectKey,
  parseBoundedJsonObject,
  scanBoundedJson,
} from '../packages/analysis/bounded-json.mts';
import { utf8ByteLength } from '../packages/analysis/bounded-text.mts';
import { validLookupRegistrationTimes } from './lookup-registration-times.mts';
import { boundLookupClocks } from './lookup-collection-times.mts';
import { classifyDomainQuery } from '../packages/analysis/domain-query.mts';
import {
  CLI_LOOKUP_SCHEMA as SAVED_LOOKUP_SCHEMA,
  PUBLIC_CLI_LOOKUP_VERSION as PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION,
  HOMEPAGE_CLI_LOOKUP_VERSION,
  COLLECTION_RECEIPT_CLI_LOOKUP_VERSION,
  MAX_CLI_LOOKUP_BYTES as MAX_SAVED_LOOKUP_INPUT_BYTES,
  MAX_CLI_LOOKUP_JSON_CONTAINER_ITEMS as MAX_BOUNDED_JSON_CONTAINER_ITEMS,
  MAX_CLI_LOOKUP_JSON_DEPTH as MAX_BOUNDED_JSON_DEPTH,
  MAX_CLI_LOOKUP_JSON_KEYS as MAX_BOUNDED_JSON_KEYS,
  MAX_CLI_LOOKUP_JSON_VALUES as MAX_BOUNDED_JSON_VALUES,
  MAX_CLI_LOOKUP_STRING_LENGTH as MAX_SAVED_LOOKUP_STRING_LENGTH,
  SUPPORTED_CLI_LOOKUP_VERSIONS as SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS,
} from '../packages/contracts/cli-lookup.mts';
import { LOOKUP_EVIDENCE_SCHEMA, lookupEvidenceJsonText } from '../packages/contracts/lookup-evidence.mts';
import { parseLookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { validLookupObservationScope } from '../packages/evidence/lookup-target.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { validHttpDeliveryMetadata, validPagePublicationMetadata } from './homepage-metadata-contract.mts';
import {
  registrarStandingObservedBy,
  resolveRegistrarIanaId,
  retainedRegistrarIanaId,
  scopedRegistrarIanaId,
  validRegistrarStanding,
} from './registrar-standing-contract.mts';

const RDAP_STATUSES = new Set([
  'success', 'complete', 'partial', 'error', 'unsupported', 'not_found', 'skipped', 'disabled',
  'unavailable', 'rate_limited', 'not_applicable', 'stale',
]);
const WHOIS_STATUSES = new Set([
  'success', 'complete', 'partial', 'error', 'unsupported', 'not_found', 'skipped', 'disabled',
  'unavailable', 'rate_limited', 'not_applicable', 'stale',
]);
const QUERY_TYPES = new Set(['domain', 'ipv4', 'ipv6', 'asn']);
const DEFAULT_LABEL = 'Saved lookup input';

type UnknownRecord = Record<string, unknown>;
type CliLookupQueryType = 'domain' | 'ipv4' | 'ipv6' | 'asn';
type CliLookupDocument = UnknownRecord & {
  schema: typeof SAVED_LOOKUP_SCHEMA;
  version: typeof SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS[number];
  type: CliLookupQueryType;
  mode: 'fast' | 'deep';
  query: string;
  generatedAt: string;
  diagnostics: UnknownRecord & {
    rdap: UnknownRecord & { status: string };
    whois: UnknownRecord & { status: string };
  };
  rdap?: UnknownRecord & { parsed?: unknown };
  whois?: UnknownRecord & { parsed?: unknown };
};
type SavedLookupDocument = CliLookupDocument & {
  type: 'domain';
  registrableDomain: string;
};

/** One classified query; a classifier throws when the query is not a supported target. */
type SavedLookupClassification = Readonly<{
  type: string;
  inputHostname?: string;
  registrableDomain?: string;
  isSubdomain?: boolean;
}>;

/**
 * Reads one container for the bounded copy. The reader checks its item count
 * before any entry is read; `entry` returns one ordinary data value.
 */
type SavedLookupContainer =
  | Readonly<{ array: true; length: number; entry: (index: number) => unknown }>
  | Readonly<{ array: false; keys: readonly PropertyKey[]; entry: (key: string) => unknown }>;
type SavedLookupContainerReader = (value: object, label: string) => SavedLookupContainer;

/**
 * How a runtime admits saved Lookups. A domain-only reader rejects every other
 * declared target before classification, because it has no IP or ASN parser.
 */
type SavedLookupAdmission = Readonly<{
  classify: (query: string) => SavedLookupClassification;
  domainOnly?: boolean;
  readContainer?: SavedLookupContainerReader;
}>;

type JsonCopyBudget = {
  keys: number;
  values: number;
  compactBytes: number;
  prettyBytes: number;
};

/** Browser readers admit domain Lookups only, with the shared domain rules. */
const DOMAIN_SAVED_LOOKUP_ADMISSION: SavedLookupAdmission = Object.freeze({
  classify: classifyDomainQuery,
  domainOnly: true,
});

function objectOrNull(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : null;
}

function containerLimitError(label: string): TypeError {
  return new TypeError(`${label} contains a container with more than ${MAX_BOUNDED_JSON_CONTAINER_ITEMS} items.`);
}

/** Containers produced by a bounded, duplicate-checked JSON parse. */
function readParsedJsonContainer(value: object, label: string): SavedLookupContainer {
  if (Array.isArray(value)) {
    if (value.length > MAX_BOUNDED_JSON_CONTAINER_ITEMS) throw containerLimitError(label);
    return { array: true, length: value.length, entry: (index) => value[index] };
  }
  const keys = Object.keys(value);
  if (keys.length > MAX_BOUNDED_JSON_CONTAINER_ITEMS) throw containerLimitError(label);
  return { array: false, keys, entry: (key) => (value as UnknownRecord)[key] };
}

function addJsonBytes(
  budget: JsonCopyBudget,
  compactBytes: number,
  prettyBytes: number,
  label: string,
): void {
  budget.compactBytes += compactBytes;
  budget.prettyBytes += prettyBytes;
  if (budget.compactBytes > MAX_SAVED_LOOKUP_INPUT_BYTES
    || budget.prettyBytes > MAX_SAVED_LOOKUP_INPUT_BYTES) {
    throw new TypeError(`${label} is limited to ${MAX_SAVED_LOOKUP_INPUT_BYTES} bytes.`);
  }
}

function jsonStringCodePointBytes(value: string, index: number): Readonly<{
  bytes: number;
  advance: number;
}> {
  const code = value.charCodeAt(index);
  if (code === 0x22 || code === 0x5c
    || code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) {
    return { bytes: 2, advance: 1 };
  }
  if (code <= 0x1f) return { bytes: 6, advance: 1 };
  if (code <= 0x7f) return { bytes: 1, advance: 1 };
  if (code <= 0x7ff) return { bytes: 2, advance: 1 };
  if (code >= 0xd800 && code <= 0xdbff) {
    const next = value.charCodeAt(index + 1);
    return next >= 0xdc00 && next <= 0xdfff
      ? { bytes: 4, advance: 2 }
      : { bytes: 6, advance: 1 };
  }
  if (code >= 0xdc00 && code <= 0xdfff) return { bytes: 6, advance: 1 };
  return { bytes: 3, advance: 1 };
}

function addJsonStringBytes(budget: JsonCopyBudget, value: string, label: string): void {
  addJsonBytes(budget, 2, 2, label);
  for (let index = 0; index < value.length;) {
    const item = jsonStringCodePointBytes(value, index);
    addJsonBytes(budget, item.bytes, item.bytes, label);
    index += item.advance;
  }
}

function jsonStringBytes(value: string): number {
  let bytes = 2;
  for (let index = 0; index < value.length;) {
    const item = jsonStringCodePointBytes(value, index);
    bytes += item.bytes;
    index += item.advance;
  }
  return bytes;
}

function jsonNonStringScalarBytes(value: number | boolean | null): number {
  if (value === null) return 4;
  if (typeof value === 'boolean') return value ? 4 : 5;
  // A finite number serialises to ASCII only.
  return String(value).length;
}

/**
 * Copy and freeze bounded JSON data while measuring the compact and pretty
 * serialised sizes. Value, depth, key and container limits are enforced before
 * the next value is read.
 */
function copyBoundedSavedLookupJson(
  value: unknown,
  label: string,
  readContainer: SavedLookupContainerReader = readParsedJsonContainer,
): Readonly<{ value: unknown; compactBytes: number; prettyBytes: number }> {
  // Reserve the one terminal LF used by the portable pretty-JSON document.
  const budget: JsonCopyBudget = { keys: 0, values: 0, compactBytes: 0, prettyBytes: 1 };
  const ancestors = new Set<object>();

  const copy = (current: unknown, depth: number): unknown => {
    budget.values += 1;
    if (budget.values > MAX_BOUNDED_JSON_VALUES) {
      throw new TypeError(`${label} exceeds the ${MAX_BOUNDED_JSON_VALUES}-value limit.`);
    }
    if (depth > MAX_BOUNDED_JSON_DEPTH) {
      throw new TypeError(`${label} exceeds the ${MAX_BOUNDED_JSON_DEPTH}-level nesting limit.`);
    }
    if (typeof current === 'string') {
      addJsonStringBytes(budget, current, label);
      return current;
    }
    if (current === null || typeof current === 'boolean') {
      const bytes = jsonNonStringScalarBytes(current);
      addJsonBytes(budget, bytes, bytes, label);
      return current;
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError(`${label} contains a non-finite number.`);
      const bytes = jsonNonStringScalarBytes(current);
      addJsonBytes(budget, bytes, bytes, label);
      return current;
    }
    if (!current || typeof current !== 'object') {
      throw new TypeError(`${label} contains a non-JSON value.`);
    }
    if (ancestors.has(current)) throw new TypeError(`${label} contains a cyclic object reference.`);
    const container = readContainer(current, label);
    ancestors.add(current);
    try {
      if (container.array) {
        if (container.length === 0) addJsonBytes(budget, 2, 2, label);
        else addJsonBytes(budget, 1, 2, label);
        const result: unknown[] = [];
        for (let index = 0; index < container.length; index += 1) {
          if (index > 0) addJsonBytes(budget, 1, 2, label);
          addJsonBytes(budget, 0, (depth + 1) * 2, label);
          result.push(copy(container.entry(index), depth + 1));
        }
        if (container.length > 0) addJsonBytes(budget, 1, 2 + (depth * 2), label);
        return Object.freeze(result);
      }

      const { keys } = container;
      budget.keys += keys.length;
      if (budget.keys > MAX_BOUNDED_JSON_KEYS) {
        throw new TypeError(`${label} exceeds the ${MAX_BOUNDED_JSON_KEYS}-key limit.`);
      }
      if (keys.length === 0) addJsonBytes(budget, 2, 2, label);
      else addJsonBytes(budget, 1, 2, label);
      const result: UnknownRecord = {};
      for (const [index, key] of keys.entries()) {
        if (typeof key !== 'string' || !isSafeJsonObjectKey(key)) {
          throw new TypeError(`${label} contains an unsafe object key.`);
        }
        if (index > 0) addJsonBytes(budget, 1, 2, label);
        addJsonBytes(budget, 1, ((depth + 1) * 2) + 2, label);
        addJsonStringBytes(budget, key, label);
        result[key] = copy(container.entry(key), depth + 1);
      }
      if (keys.length > 0) addJsonBytes(budget, 1, 2 + (depth * 2), label);
      return Object.freeze(result);
    } finally {
      ancestors.delete(current);
    }
  };

  const copied = copy(value, 0);
  return Object.freeze({
    value: copied,
    compactBytes: budget.compactBytes,
    prettyBytes: budget.prettyBytes,
  });
}

function requiredBoundedString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${field} is missing.`);
  if (value.length > MAX_SAVED_LOOKUP_STRING_LENGTH) {
    throw new TypeError(`${field} exceeds the saved-document value limit.`);
  }
  return value;
}

function requiredStatus(value: unknown, allowed: Set<string>, field: string): string {
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new TypeError(`${field} is missing or unsupported.`);
  }
  return value;
}

/** Admission accepts a retained domain in any letter case and with a root dot. */
function canonicalSavedDomain(value: string): string {
  return value.toLowerCase().replace(/\.$/u, '');
}

/**
 * One admitted Lookup under the domain that admission matched, for comparison with
 * other copies. The document that a reader opens or saves keeps its own spelling.
 */
function canonicalSavedLookup(document: SavedLookupDocument): SavedLookupDocument {
  const availability = objectOrNull(document.availability);
  const registrableDomain = canonicalSavedDomain(document.registrableDomain);
  return {
    ...document,
    registrableDomain,
    ...(typeof availability?.domain === 'string'
      ? { availability: { ...availability, domain: canonicalSavedDomain(availability.domain) } } : {}),
  };
}

function assertLookupQueryIdentity(
  document: UnknownRecord,
  query: string,
  type: CliLookupQueryType,
  classify: SavedLookupAdmission['classify'],
): void {
  let classified: SavedLookupClassification;
  try {
    classified = classify(query);
  } catch {
    throw new TypeError('query must identify the declared lookup type.');
  }
  if (classified.type !== type) throw new TypeError('query must identify the declared lookup type.');
  if (type !== 'domain' || classified.type !== 'domain') {
    if (document.inputHostname !== undefined
      || document.registrableDomain !== undefined
      || document.isSubdomain !== undefined) {
      throw new TypeError('Non-domain lookup documents cannot contain domain identity fields.');
    }
    return;
  }

  const registrableDomain = requiredBoundedString(document.registrableDomain, 'registrableDomain');
  if (classified.registrableDomain !== canonicalSavedDomain(registrableDomain)) {
    throw new TypeError('query must identify the declared registrable domain.');
  }
  if (document.inputHostname !== undefined
    && requiredBoundedString(document.inputHostname, 'inputHostname') !== classified.inputHostname) {
    throw new TypeError('inputHostname must match the classified query.');
  }
  if (document.isSubdomain !== undefined && document.isSubdomain !== classified.isSubdomain) {
    throw new TypeError('isSubdomain must match the classified query.');
  }
  const availability = objectOrNull(document.availability);
  if (availability) {
    if (availability.domain != null && (typeof availability.domain !== 'string'
      || canonicalSavedDomain(availability.domain) !== classified.registrableDomain)) {
      throw new TypeError('availability.domain must identify the registrable domain.');
    }
    // Earlier files can omit the exact observation hostname. Its absence still
    // means apex evidence, rather than evidence from the submitted child.
    if (!validLookupObservationScope(availability, classified)) {
      throw new TypeError('Saved Lookup observation scope does not match the classified query.');
    }
  }
}

function assertLookupEnvelope(document: UnknownRecord, label: string, admission: SavedLookupAdmission): string {
  if (document.schema !== SAVED_LOOKUP_SCHEMA
    || typeof document.version !== 'number'
    || !Number.isSafeInteger(document.version)
    || !SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS.some((version) => version === document.version)) {
    throw new TypeError(`${label} must use ${SAVED_LOOKUP_SCHEMA} version ${SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS.join(' or ')}.`);
  }
  if (typeof document.type !== 'string' || !QUERY_TYPES.has(document.type)) {
    throw new TypeError(`${label} has an unsupported lookup type.`);
  }
  if (admission.domainOnly && document.type !== 'domain') {
    throw new TypeError(`${label} supports domain lookup documents only.`);
  }
  if (document.mode !== 'fast' && document.mode !== 'deep') {
    throw new TypeError(`${label} has an unsupported lookup mode.`);
  }
  const query = requiredBoundedString(document.query, 'query');
  assertLookupQueryIdentity(document, query, document.type as CliLookupQueryType, admission.classify);

  const rawGeneratedAt = requiredBoundedString(document.generatedAt, 'generatedAt');
  const generatedAt = normalizeExplicitIsoTimestamp(rawGeneratedAt);
  if (!generatedAt) {
    throw new TypeError('generatedAt must be a valid timestamp with an explicit timezone.');
  }

  const diagnostics = objectOrNull(document.diagnostics);
  const rdapDiagnostics = objectOrNull(diagnostics?.rdap);
  const whoisDiagnostics = objectOrNull(diagnostics?.whois);
  const rdapStatus = requiredStatus(rdapDiagnostics?.status, RDAP_STATUSES, 'diagnostics.rdap.status');
  const whoisStatus = requiredStatus(whoisDiagnostics?.status, WHOIS_STATUSES, 'diagnostics.whois.status');
  if (!validLookupRegistrationTimes(document)) {
    throw new TypeError(`${label} registration observation times contradict their diagnostics.`);
  }
  const rdap = objectOrNull(document.rdap);
  const whois = objectOrNull(document.whois);
  const availability = objectOrNull(document.availability);
  const pageIdentity = objectOrNull(availability?.pageIdentity);
  const http = objectOrNull(availability?.http);
  const httpResponse = objectOrNull(http?.response);
  const publicationMetadata = pageIdentity?.publicationMetadata;
  const deliveryMetadata = httpResponse?.deliveryMetadata;
  const registrarStanding = document.registrarStanding;
  if (document.collectionReceipt !== undefined) {
    if (Number(document.version) < COLLECTION_RECEIPT_CLI_LOOKUP_VERSION) throw new TypeError(`${label} collection receipt requires saved Lookup version ${COLLECTION_RECEIPT_CLI_LOOKUP_VERSION}.`);
    const receipt = parseLookupCollectionReceipt(document.collectionReceipt)!;
    if (receipt.targetClass !== document.type || receipt.requestedDepth !== document.mode) {
      throw new TypeError(`${label} collection receipt does not match the Lookup.`);
    }
  }
  if (document.version === PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION
    && (publicationMetadata !== undefined || deliveryMetadata !== undefined || registrarStanding !== undefined)) {
    throw new TypeError(`${label} version ${PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION} cannot contain version ${HOMEPAGE_CLI_LOOKUP_VERSION} evidence fields.`);
  }
  if (document.version >= HOMEPAGE_CLI_LOOKUP_VERSION
    && (publicationMetadata !== undefined && (
      !['success', 'partial'].includes(String(pageIdentity?.status))
      || !validPagePublicationMetadata(publicationMetadata)
    )
      || deliveryMetadata !== undefined && (
        !['success', 'partial'].includes(String(http?.status))
        || !validHttpDeliveryMetadata(deliveryMetadata)
      ))) {
    throw new TypeError(`${label} contains invalid homepage metadata.`);
  }
  if (document.version >= HOMEPAGE_CLI_LOOKUP_VERSION
    && registrarStanding !== undefined
    && !validRegistrarStanding(registrarStanding)) {
    throw new TypeError(`${label} contains invalid registrar standing.`);
  }
  if (document.version >= HOMEPAGE_CLI_LOOKUP_VERSION
    && registrarStanding !== undefined
    && !registrarStandingObservedBy(registrarStanding, generatedAt)) {
    throw new TypeError(`${label} registrar standing was observed after the saved Lookup time.`);
  }
  const rdapParsed = objectOrNull(rdap?.parsed);
  const whoisParsed = objectOrNull(whois?.parsed);
  if (rdapStatus === 'success' && !rdapParsed) {
    throw new TypeError('Successful RDAP input is missing normalised parsed data.');
  }
  if ((whoisStatus === 'complete' || whoisStatus === 'partial') && !whoisParsed) {
    throw new TypeError('Successful WHOIS input is missing normalised parsed data.');
  }
  if (document.version >= HOMEPAGE_CLI_LOOKUP_VERSION
    && validRegistrarStanding(registrarStanding)
    && registrarStanding.ianaId !== retainedRegistrarIanaId(rdapParsed, whoisParsed)
    && !(registrarStanding.ianaId === null && resolveRegistrarIanaId(rdapParsed, whoisParsed) === null)) {
    throw new TypeError(`${label} registrar standing does not match its retained registration sources.`);
  }
  return generatedAt;
}

/**
 * Validate and freeze one saved Lookup. The normalised document, with its
 * canonical generation time, must still fit the serialised byte limit.
 */
function normalizeSavedLookupDocument(
  value: unknown,
  label: string,
  admission: SavedLookupAdmission,
  origin: 'collected' | 'retained' = 'retained',
): CliLookupDocument {
  let snapshot = copyBoundedSavedLookupJson(value, label, admission.readContainer);
  let document = objectOrNull(snapshot.value);
  if (!document) throw new TypeError(`${label} must be one JSON object.`);
  const bounded = boundLookupClocks(document, origin);
  if (bounded !== document) {
    snapshot = copyBoundedSavedLookupJson(bounded, label, admission.readContainer);
    document = snapshot.value as UnknownRecord;
  }
  const generatedAt = assertLookupEnvelope(document, label, admission);
  const generatedAtByteDelta = jsonStringBytes(generatedAt)
    - jsonStringBytes(document.generatedAt as string);
  if (snapshot.compactBytes + generatedAtByteDelta > MAX_SAVED_LOOKUP_INPUT_BYTES
    || snapshot.prettyBytes + generatedAtByteDelta > MAX_SAVED_LOOKUP_INPUT_BYTES) {
    throw new TypeError(`${label} is limited to ${MAX_SAVED_LOOKUP_INPUT_BYTES} bytes.`);
  }
  const normalized: UnknownRecord = {};
  for (const [key, item] of Object.entries(document)) {
    if (key === 'registrarStanding' && validRegistrarStanding(item)
      && item.ianaId !== scopedRegistrarIanaId(document.registrableDomain,
        objectOrNull(document.rdap)?.parsed, objectOrNull(document.whois)?.parsed)) continue;
    normalized[key] = key === 'generatedAt' ? generatedAt : item;
  }
  return Object.freeze(normalized) as CliLookupDocument;
}

/** Bounded, duplicate-checked parse of one saved Lookup text. */
function parseSavedLookupText(
  text: unknown,
  label = DEFAULT_LABEL,
): Readonly<{ value: unknown; byteLength: number }> {
  if (typeof text !== 'string') throw new TypeError(`${label} must be a JSON document.`);
  const byteLength = utf8ByteLength(text, MAX_SAVED_LOOKUP_INPUT_BYTES);
  if (byteLength > MAX_SAVED_LOOKUP_INPUT_BYTES) {
    throw new TypeError(`${label} is limited to ${MAX_SAVED_LOOKUP_INPUT_BYTES} bytes.`);
  }
  const normalized = text.replace(/^﻿/u, '');
  try {
    scanBoundedJson(normalized);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : '';
    if (detail === 'Artefact input is not valid JSON.') {
      throw new TypeError(`${label} must be valid JSON.`);
    }
    const boundedDetail = detail.replace(/^Artefact JSON /u, '');
    throw new TypeError(boundedDetail ? `${label} ${boundedDetail}` : `${label} must be valid JSON.`);
  }
  try {
    return { value: JSON.parse(normalized) as unknown, byteLength };
  } catch {
    throw new TypeError(`${label} must be valid JSON.`);
  }
}

/** Use only with `parseSavedLookupText` output for the same selected input.
 * The original byte count and normalised size have separate budgets. */
function admitParsedSavedLookupDocument(
  parsed: unknown,
  byteLength: number,
  admission: SavedLookupAdmission,
  label = DEFAULT_LABEL,
): CliLookupDocument {
  if (byteLength > MAX_SAVED_LOOKUP_INPUT_BYTES) {
    throw new TypeError(`${label} is limited to ${MAX_SAVED_LOOKUP_INPUT_BYTES} bytes.`);
  }
  return normalizeSavedLookupDocument(parsed, label, admission);
}

/**
 * Whether selected JSON is a Lookup evidence export rather than a saved Lookup.
 * The check uses a structurally bounded parse; the matching reader then applies
 * its own, narrower limits.
 */
function isLookupEvidenceText(raw: string, maximumBytes = MAX_SAVED_LOOKUP_INPUT_BYTES): boolean {
  try {
    const json = lookupEvidenceJsonText(raw);
    const jsonByteBudget = maximumBytes - (json === raw ? 0 : 3);
    return parseBoundedJsonObject(json, { label: 'Selected JSON', maximumBytes: jsonByteBudget, limits: boundedJsonLimitsForBytes(maximumBytes) })
      .schema === LOOKUP_EVIDENCE_SCHEMA;
  } catch {
    return false;
  }
}

/**
 * Select the reader for one Lookup file. A file is read as a saved Lookup first,
 * and only a file that declares the evidence schema goes to the evidence
 * reader, which applies its own limits. A saved Lookup that fails admission is
 * rejected as a saved Lookup; it never falls back to another reader.
 */
function selectSavedLookupReviewInput(raw: string, admission: SavedLookupAdmission, label = DEFAULT_LABEL):
  | Readonly<{ kind: 'lookup_evidence' }>
  | Readonly<{ kind: 'saved_lookup'; document: CliLookupDocument }> {
  let input;
  try { input = parseSavedLookupText(raw, label); }
  catch (error) {
    if (isLookupEvidenceText(raw)) return { kind: 'lookup_evidence' };
    throw error;
  }
  if ((input.value as { schema?: unknown } | null)?.schema === LOOKUP_EVIDENCE_SCHEMA) {
    return { kind: 'lookup_evidence' };
  }
  return { kind: 'saved_lookup', document: admitParsedSavedLookupDocument(input.value, input.byteLength, admission, label) };
}

/** Narrow a document that has already passed the saved Lookup reader. */
function isSavedDomainLookup(document: CliLookupDocument | null): document is SavedLookupDocument {
  return document?.type === 'domain' && typeof document.registrableDomain === 'string';
}

export {
  DOMAIN_SAVED_LOOKUP_ADMISSION,
  admitParsedSavedLookupDocument,
  canonicalSavedLookup,
  isLookupEvidenceText,
  isSavedDomainLookup,
  normalizeSavedLookupDocument,
  parseSavedLookupText,
  selectSavedLookupReviewInput,
};
export type {
  CliLookupDocument,
  CliLookupQueryType,
  SavedLookupAdmission,
  SavedLookupClassification,
  SavedLookupContainer,
  SavedLookupContainerReader,
  SavedLookupDocument,
  UnknownRecord,
};
