import { Buffer } from 'node:buffer';
import { types as utilTypes } from 'node:util';
import { classifyQuery, type ClassifiedQuery } from '../lib/classify.mts';
import { isSafeJsonObjectKey } from '../packages/analysis/bounded-json.mts';
import { decodeBoundedUtf8 } from '../lib/bounded-file.mts';
import { CliUsageError } from './errors.mts';
import type { BoundedTextStream } from './bulk.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { parseLookupCollectionReceipt, type LookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import {
  CLI_LOOKUP_SCHEMA as SAVED_LOOKUP_SCHEMA,
  CLI_LOOKUP_VERSION as SAVED_LOOKUP_SCHEMA_VERSION,
  PUBLIC_CLI_LOOKUP_VERSION as PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION,
  MAX_CLI_LOOKUP_BYTES as MAX_SAVED_LOOKUP_INPUT_BYTES,
  MAX_CLI_LOOKUP_JSON_CONTAINER_ITEMS as MAX_BOUNDED_JSON_CONTAINER_ITEMS,
  MAX_CLI_LOOKUP_STRING_LENGTH as MAX_SAVED_LOOKUP_STRING_LENGTH,
  SUPPORTED_CLI_LOOKUP_VERSIONS as SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS,
} from '../packages/contracts/cli-lookup.mts';
import {
  admitParsedSavedLookupDocument,
  canonicalSavedLookup,
  isSavedDomainLookup,
  normalizeSavedLookupDocument,
  parseSavedLookupText,
  type CliLookupDocument,
  type CliLookupQueryType,
  type SavedLookupAdmission,
  type SavedLookupContainer,
  type SavedLookupDocument,
  type UnknownRecord,
} from '../lib/saved-lookup-document.mts';

const QUERY_TYPES = new Set(['domain', 'ipv4', 'ipv6', 'asn']);

type LookupCollectionContext = Readonly<{
  observerLabel?: string;
  vantageLabel?: string;
  collectionReceipt?: LookupCollectionReceipt | undefined;
}>;
type SavedLookupReadOptions = { limit?: number; label?: string };
type SavedLookupParseOptions = { label?: string };

function snapshotLookupResultRoot(value: UnknownRecord): UnknownRecord {
  if (utilTypes.isProxy(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Lookup result must be one ordinary object.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length > MAX_BOUNDED_JSON_CONTAINER_ITEMS) {
    throw new TypeError(`Lookup result contains more than ${MAX_BOUNDED_JSON_CONTAINER_ITEMS} fields.`);
  }
  const result: UnknownRecord = {};
  for (const key of keys) {
    if (typeof key !== 'string' || !isSafeJsonObjectKey(key)) {
      throw new TypeError('Lookup result contains an unsafe object key.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new TypeError('Lookup result contains a non-ordinary object field.');
    }
    result[key] = descriptor.value;
  }
  return result;
}

function snapshotKnownDataFields(
  value: unknown,
  label: string,
  allowedKeys: ReadonlySet<string>,
): UnknownRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value) || utilTypes.isProxy(value)) {
    throw new TypeError(`${label} must be one ordinary object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be one ordinary object.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.some((key) => typeof key !== 'string' || !allowedKeys.has(key))) {
    throw new TypeError(`${label} contains an unsupported field.`);
  }
  const result: UnknownRecord = {};
  for (const key of keys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new TypeError(`${label} contains a non-ordinary field.`);
    }
    result[key] = descriptor.value;
  }
  return result;
}

/**
 * Arbitrary in-memory values reach the shared bounded copy only through this
 * reader. It rejects proxies, foreign prototypes, accessors, hidden or symbol
 * fields, and sparse or extended arrays before any entry is read; the shared
 * copy then applies the saved Lookup value, depth, key and byte budgets.
 */
function readOrdinaryContainer(value: object, label: string): SavedLookupContainer {
  if (utilTypes.isProxy(value)) {
    throw new TypeError(`${label} contains a non-ordinary object.`);
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype
      || Object.prototype.hasOwnProperty.call(value, Symbol.iterator)) {
      throw new TypeError(`${label} contains a non-ordinary array.`);
    }
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    const length = lengthDescriptor && 'value' in lengthDescriptor ? lengthDescriptor.value : null;
    if (!Number.isSafeInteger(length)
      || Number(length) < 0
      || Number(length) > MAX_BOUNDED_JSON_CONTAINER_ITEMS) {
      throw new TypeError(`${label} contains a container with more than ${MAX_BOUNDED_JSON_CONTAINER_ITEMS} items.`);
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length !== Number(length) + 1
      || keys.at(-1) !== 'length'
      || keys.slice(0, -1).some((key, index) => key !== String(index))) {
      throw new TypeError(`${label} contains a sparse or extended array.`);
    }
    return {
      array: true,
      length: Number(length),
      entry(index) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
          throw new TypeError(`${label} contains a non-ordinary array entry.`);
        }
        return descriptor.value;
      },
    };
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} contains a non-ordinary object.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length > MAX_BOUNDED_JSON_CONTAINER_ITEMS) {
    throw new TypeError(`${label} contains a container with more than ${MAX_BOUNDED_JSON_CONTAINER_ITEMS} items.`);
  }
  return {
    array: false,
    keys,
    entry(key) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError(`${label} contains a non-ordinary object field.`);
      }
      return descriptor.value;
    },
  };
}

/** The CLI classifies every target class and guards arbitrary in-memory values. */
const CLI_SAVED_LOOKUP_ADMISSION: SavedLookupAdmission = Object.freeze({
  classify: classifyQuery,
  readContainer: readOrdinaryContainer,
});

function normalizeCliLookupDocument(
  value: unknown,
  options: SavedLookupParseOptions = {},
): CliLookupDocument {
  return normalizeSavedLookupDocument(value, options.label || 'Saved lookup input', CLI_SAVED_LOOKUP_ADMISSION);
}

export function parseCliLookupJson(
  text: unknown,
  label = 'Saved lookup input',
): Readonly<{ value: unknown; byteLength: number }> {
  try {
    return parseSavedLookupText(text, label);
  } catch (cause) {
    throw new CliUsageError(cause instanceof Error ? cause.message : `${label} must be valid JSON.`);
  }
}

/** Use only with a bounded, duplicate-checked parse of the same selected input.
 * The original byte count and normalised size have separate budgets. */
export function admitParsedCliLookupDocument(
  parsed: unknown,
  byteLength: number,
  label = 'Saved lookup input',
): CliLookupDocument {
  try {
    return admitParsedSavedLookupDocument(parsed, byteLength, CLI_SAVED_LOOKUP_ADMISSION, label);
  } catch (cause) {
    throw new CliUsageError(cause instanceof Error ? cause.message : `${label} is invalid.`);
  }
}

function parseCliLookupDocument(text: unknown, options: SavedLookupParseOptions = {}): CliLookupDocument {
  const label = options.label || 'Saved lookup input';
  const { value, byteLength } = parseCliLookupJson(text, label);
  return admitParsedCliLookupDocument(value, byteLength, label);
}

function parseSavedLookupDocument(
  text: unknown,
  options: SavedLookupParseOptions = {},
): SavedLookupDocument {
  const label = options.label || 'Saved lookup input';
  return requireSavedDomainLookup(parseCliLookupDocument(text, { label }), label);
}

export function requireSavedDomainLookup(document: CliLookupDocument, label: string): SavedLookupDocument {
  if (!isSavedDomainLookup(document)) throw new CliUsageError(`${label} supports domain lookup documents only.`);
  return document;
}

function serialiseNormalizedCliLookupDocument(document: CliLookupDocument): string {
  const output = `${JSON.stringify(document, null, 2)}\n`;
  if (Buffer.byteLength(output, 'utf8') > MAX_SAVED_LOOKUP_INPUT_BYTES) {
    throw new TypeError(`Lookup document output is limited to ${MAX_SAVED_LOOKUP_INPUT_BYTES} bytes.`);
  }
  return output;
}

function serializeCliLookupDocument(value: unknown): string {
  return serialiseNormalizedCliLookupDocument(normalizeCliLookupDocument(value, {
    label: 'Lookup document output',
  }));
}

function buildCliLookupDocument(
  query: string,
  classified: ClassifiedQuery,
  result: UnknownRecord,
  generatedAt = new Date().toISOString(),
  mode = 'fast',
  collectionContext: LookupCollectionContext = {},
): CliLookupDocument {
  const normalizedGeneratedAt = normalizeExplicitIsoTimestamp(generatedAt);
  if (!normalizedGeneratedAt) {
    throw new TypeError('Lookup document generation time must be valid and include an explicit timezone.');
  }
  const classifiedSnapshot = snapshotKnownDataFields(
    classified,
    'Lookup classification',
    new Set(['type', 'value', 'inputHostname', 'registrableDomain', 'isSubdomain']),
  );
  const contextSnapshot = snapshotKnownDataFields(
    collectionContext,
    'Lookup collection context',
    new Set(['observerLabel', 'vantageLabel', 'collectionReceipt']),
  );
  const observerLabel = typeof contextSnapshot.observerLabel === 'string'
    ? contextSnapshot.observerLabel
    : null;
  const vantageLabel = typeof contextSnapshot.vantageLabel === 'string'
    ? contextSnapshot.vantageLabel
    : null;
  const resultSnapshot = snapshotLookupResultRoot(result);
  delete resultSnapshot.collectionContext;
  if (Object.hasOwn(contextSnapshot, 'collectionReceipt')) {
    delete resultSnapshot.collectionReceipt;
    const receipt = parseLookupCollectionReceipt(contextSnapshot.collectionReceipt);
    if (receipt) resultSnapshot.collectionReceipt = receipt;
  }
  const classifiedType = classifiedSnapshot.type;
  if (typeof classifiedType !== 'string' || !QUERY_TYPES.has(classifiedType)) {
    throw new TypeError('Lookup classification has an unsupported query type.');
  }
  const candidate: UnknownRecord = {
    ...resultSnapshot,
    schema: SAVED_LOOKUP_SCHEMA,
    version: SAVED_LOOKUP_SCHEMA_VERSION,
    generatedAt: normalizedGeneratedAt,
    mode: mode === 'deep' ? 'deep' : 'fast',
    query,
    type: classifiedType,
    ...(classifiedType === 'domain' ? {
      inputHostname: classifiedSnapshot.inputHostname,
      registrableDomain: classifiedSnapshot.registrableDomain,
      isSubdomain: classifiedSnapshot.isSubdomain,
    } : {}),
    ...((observerLabel || vantageLabel) ? {
      collectionContext: {
        ...(observerLabel ? { observerLabel } : {}),
        ...(vantageLabel ? { vantageLabel } : {}),
      },
    } : {}),
  };
  if (classifiedType !== 'domain') {
    delete candidate.inputHostname;
    delete candidate.registrableDomain;
    delete candidate.isSubdomain;
  }
  return normalizeSavedLookupDocument(candidate, 'Lookup document output', CLI_SAVED_LOOKUP_ADMISSION, 'collected');
}

async function readSavedLookupInputBounded(
  stream: BoundedTextStream | null | undefined,
  options: SavedLookupReadOptions = {},
): Promise<string> {
  const limit = options.limit || MAX_SAVED_LOOKUP_INPUT_BYTES;
  const label = options.label || 'Saved lookup input';
  if (!stream || stream.isTTY) return '';
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream as AsyncIterable<unknown>) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > limit) throw new CliUsageError(`${label} is limited to ${limit} bytes.`);
    chunks.push(buffer);
  }
  try {
    return decodeBoundedUtf8(Buffer.concat(chunks), label);
  } catch (cause) {
    throw new CliUsageError(cause instanceof Error ? cause.message : `${label} must contain valid UTF-8 text.`);
  }
}

export {
  CLI_SAVED_LOOKUP_ADMISSION,
  canonicalSavedLookup,
  isSavedDomainLookup,
  MAX_SAVED_LOOKUP_INPUT_BYTES,
  MAX_SAVED_LOOKUP_STRING_LENGTH,
  SAVED_LOOKUP_SCHEMA,
  PUBLIC_SAVED_LOOKUP_SCHEMA_VERSION,
  SAVED_LOOKUP_SCHEMA_VERSION,
  SUPPORTED_SAVED_LOOKUP_SCHEMA_VERSIONS,
  buildCliLookupDocument,
  normalizeCliLookupDocument,
  parseCliLookupDocument,
  parseSavedLookupDocument,
  readSavedLookupInputBounded,
  serializeCliLookupDocument,
};
export type {
  CliLookupDocument,
  CliLookupQueryType,
  LookupCollectionContext,
  SavedLookupDocument,
  SavedLookupParseOptions,
  SavedLookupReadOptions,
  UnknownRecord,
};
