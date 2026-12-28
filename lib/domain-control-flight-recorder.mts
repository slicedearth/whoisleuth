import { Buffer } from 'node:buffer';
import { canonicalDomainControlRecords } from '../packages/evidence/domain-control-runtime.mts';
import type { DomainControlRecordField } from '../packages/contracts/domain-control-manifest.mts';

import {
  requireBoundedString,
  requireDomainName,
  requireIsoTimestamp,
} from './bounded-contract-normalizers.mts';
import {
  DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA,
  DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_ROOT_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA,
  DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS,
  PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS,
  SOURCE_TIMED_FLIGHT_RECORDER_EVENT_KEYS,
  SOURCE_TIMED_FLIGHT_RECORDER_LIMITATIONS,
  FLIGHT_RECORDER_CHANGE_INTERVAL_KEYS,
  HISTORICAL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS,
  PUBLIC_MAX_FLIGHT_RECORDER_INPUT_VALUES,
  PUBLIC_MAX_FLIGHT_RECORDER_VALUES,
  PUBLIC_MAX_FLIGHT_RECORDER_VALUE_LENGTH,
  SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_WINDOW_KEYS,
  MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_BYTES,
  MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES,
  MAX_FLIGHT_RECORDER_FIELDS,
  MAX_FLIGHT_RECORDER_EVENTS,
  MAX_FLIGHT_RECORDER_INPUT_VALUES,
  MAX_FLIGHT_RECORDER_JSON_DEPTH,
  MAX_FLIGHT_RECORDER_JSON_VALUES,
  MAX_FLIGHT_RECORDER_OBSERVATIONS,
  MAX_FLIGHT_RECORDER_SOURCE_LENGTH,
  MAX_FLIGHT_RECORDER_VALUE_LENGTH,
  MAX_FLIGHT_RECORDER_VALUES,
  MAX_FLIGHT_RECORDER_WINDOWS,
  MAX_FLIGHT_RECORDER_WINDOW_ID_LENGTH,
  MAX_FLIGHT_RECORDER_WINDOW_REASON_LENGTH,
  MIN_FLIGHT_RECORDER_OBSERVATIONS,
  type DomainControlFlightRecorderField,
  type DomainControlFlightRecorderObservation,
  type DomainControlObservationState,
} from '../packages/contracts/domain-control-flight-recorder.mts';

export {
  DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS,
  DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA,
  DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA,
  DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
  MAX_FLIGHT_RECORDER_FIELDS,
  MAX_FLIGHT_RECORDER_OBSERVATIONS,
  MAX_FLIGHT_RECORDER_VALUES,
  MAX_FLIGHT_RECORDER_WINDOWS,
};
export type {
  DomainControlFlightRecorderField,
  DomainControlFlightRecorderObservation,
  DomainControlObservationState,
} from '../packages/contracts/domain-control-flight-recorder.mts';

type ApprovedWindow = Readonly<{
  id: string;
  domain: string;
  startsAt: string;
  endsAt: string;
  fields: readonly DomainControlFlightRecorderField[];
  reason: string;
}>;

const ROOT_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_KEYS);
const OBSERVATION_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS);
const FIELD_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS);
const PUBLIC_OBSERVATION_KEYS = new Set<string>(PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_OBSERVATION_KEYS);
const PUBLIC_FIELD_KEYS = new Set<string>(PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_FIELD_KEYS);
const WINDOW_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_WINDOW_KEYS);
const DOCUMENT_ROOT_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_ROOT_KEYS);
const EVENT_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS);
const EVENT_APPROVED_WINDOW_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS);
const SUMMARY_KEYS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS);
const FIELD_IDS = new Set<string>(DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS);
const STATES = new Set<string>(['observed', 'partial', 'unavailable', 'unsupported']);
const CONTROL_REPLACE_RE = /[\u0000-\u001f\u007f]+/gu;

function ordinalCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function exactRecord(
  value: unknown,
  keys: ReadonlySet<string>,
  label: string,
): Readonly<Record<string, unknown>> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError(`${label} must be an object.`);
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`${label} must be an ordinary object.`);
    }
    const ownKeys = Reflect.ownKeys(value);
    const unknownKey = ownKeys.find((key) => typeof key !== 'string' || !keys.has(key));
    if (unknownKey !== undefined) {
      throw new TypeError(`${label} contains an unknown field: ${String(unknownKey)}`);
    }
    if (ownKeys.length !== keys.size) {
      throw new TypeError(`${label} must use its exact registered fields.`);
    }
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError(`${label}.${key} must be an enumerable data field.`);
      }
      result[key] = descriptor.value;
    }
    return Object.freeze(result);
  } catch (cause) {
    if (cause instanceof TypeError && cause.message.startsWith(label)) throw cause;
    throw new TypeError(`${label} must be an ordinary object.`);
  }
}

function boundedDataArray(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
): readonly unknown[] {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
      throw new TypeError(`${label} must be an ordinary array.`);
    }
    if (Object.getOwnPropertyDescriptor(value, Symbol.iterator)
      || Object.getOwnPropertyDescriptor(value, 'toJSON')) {
      throw new TypeError(`${label} must not override array behaviour.`);
    }
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    const length = lengthDescriptor && !lengthDescriptor.enumerable && 'value' in lengthDescriptor
      ? lengthDescriptor.value
      : null;
    if (!Number.isSafeInteger(length) || Number(length) < minimum || Number(length) > maximum) {
      throw new TypeError(`${label} must contain from ${minimum} to ${maximum} entries.`);
    }
    const boundedLength = Number(length);
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length !== boundedLength + 1 || !ownKeys.includes('length')) {
      throw new TypeError(`${label} must be a dense array without additional fields.`);
    }
    const result: unknown[] = [];
    for (let index = 0; index < boundedLength; index += 1) {
      const key = String(index);
      if (!ownKeys.includes(key)) throw new TypeError(`${label} must be dense.`);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError(`${label}[${index}] must be an enumerable data field.`);
      }
      result.push(descriptor.value);
    }
    return Object.freeze(result);
  } catch (cause) {
    if (cause instanceof TypeError && cause.message.startsWith(label)) throw cause;
    throw new TypeError(`${label} must be an ordinary bounded array.`);
  }
}

class FlightRecorderJsonBudgetError extends Error {}
class FlightRecorderJsonStructureError extends Error {}

function addJsonBytes(current: number, addition: number, maximum: number): number {
  const total = current + addition;
  if (!Number.isSafeInteger(total) || total > maximum) throw new FlightRecorderJsonBudgetError();
  return total;
}

function jsonStringBytes(value: string, maximum: number): number {
  let bytes = 2;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    let addition = 0;
    if (code === 0x22 || code === 0x5c) addition = 2;
    else if (code <= 0x1f) {
      addition = code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d ? 2 : 6;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        addition = 4;
        index += 1;
      } else addition = 6;
    } else if (code >= 0xdc00 && code <= 0xdfff) addition = 6;
    else if (code <= 0x7f) addition = 1;
    else if (code <= 0x7ff) addition = 2;
    else addition = 3;
    bytes = addJsonBytes(bytes, addition, maximum);
  }
  return bytes;
}

function boundedPrettyJsonBytes(value: unknown, maximum: number): number {
  const active = new Set<object>();
  let valuesSeen = 0;

  const measure = (input: unknown, depth: number, arrayElement: boolean): number | null => {
    valuesSeen += 1;
    if (valuesSeen > MAX_FLIGHT_RECORDER_JSON_VALUES || depth > MAX_FLIGHT_RECORDER_JSON_DEPTH) {
      throw new FlightRecorderJsonStructureError();
    }
    if (input === null) return 4;
    if (typeof input === 'string') return jsonStringBytes(input, maximum);
    if (typeof input === 'boolean') return input ? 4 : 5;
    if (typeof input === 'number') return Number.isFinite(input) ? String(input).length : 4;
    if (typeof input === 'undefined' || typeof input === 'function' || typeof input === 'symbol') {
      return arrayElement ? 4 : null;
    }
    if (typeof input === 'bigint' || typeof input !== 'object' || active.has(input)) {
      throw new FlightRecorderJsonStructureError();
    }
    active.add(input);
    try {
      const childIndent = (depth + 1) * 2;
      const closingIndent = depth * 2;
      if (Array.isArray(input)) {
        const items = boundedDataArray(input, 'Domain control flight-recorder JSON array', 0, MAX_FLIGHT_RECORDER_JSON_VALUES);
        if (!items.length) return 2;
        let bytes = 1;
        for (let index = 0; index < items.length; index += 1) {
          if (index > 0) bytes = addJsonBytes(bytes, 1, maximum);
          bytes = addJsonBytes(bytes, 1 + childIndent, maximum);
          bytes = addJsonBytes(bytes, measure(items[index], depth + 1, true) ?? 4, maximum);
        }
        return addJsonBytes(bytes, 1 + closingIndent + 1, maximum);
      }
      const prototype = Object.getPrototypeOf(input);
      if (prototype !== Object.prototype && prototype !== null) throw new FlightRecorderJsonStructureError();
      if (Object.getOwnPropertyDescriptor(input, 'toJSON')) throw new FlightRecorderJsonStructureError();
      const keys = Reflect.ownKeys(input);
      let bytes = 1;
      let properties = 0;
      for (const key of keys) {
        if (typeof key !== 'string') throw new FlightRecorderJsonStructureError();
        const descriptor = Object.getOwnPropertyDescriptor(input, key);
        if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
          throw new FlightRecorderJsonStructureError();
        }
        const measured = measure(descriptor.value, depth + 1, false);
        if (measured === null) continue;
        if (properties > 0) bytes = addJsonBytes(bytes, 1, maximum);
        bytes = addJsonBytes(bytes, 1 + childIndent, maximum);
        bytes = addJsonBytes(bytes, jsonStringBytes(key, maximum), maximum);
        bytes = addJsonBytes(bytes, 2, maximum);
        bytes = addJsonBytes(bytes, measured, maximum);
        properties += 1;
      }
      return properties ? addJsonBytes(bytes, 1 + closingIndent + 1, maximum) : 2;
    } finally {
      active.delete(input);
    }
  };

  const bytes = measure(value, 0, false);
  if (bytes === null) throw new FlightRecorderJsonStructureError();
  return addJsonBytes(bytes, 1, maximum);
}

function assertPrettyJsonByteBudget(value: unknown, maximum: number, label: string): void {
  try {
    boundedPrettyJsonBytes(value, maximum);
  } catch (cause) {
    if (cause instanceof FlightRecorderJsonBudgetError) {
      throw new TypeError(`${label} exceeds ${maximum} serialised bytes.`);
    }
    throw new TypeError(`${label} must be serialisable as bounded JSON.`);
  }
}

function snapshotFlightRecorderInput(input: Readonly<Record<string, unknown>>, legacy: boolean): Readonly<Record<string, unknown>> {
  const observations = boundedDataArray(
    input.observations,
    'Domain control flight-recorder input observations',
    MIN_FLIGHT_RECORDER_OBSERVATIONS,
    MAX_FLIGHT_RECORDER_OBSERVATIONS,
  ).map((raw, index) => {
    const item = exactRecord(raw, legacy ? PUBLIC_OBSERVATION_KEYS : OBSERVATION_KEYS, `observations[${index}]`);
    const fields = boundedDataArray(item.fields, `observations[${index}].fields`, 0, MAX_FLIGHT_RECORDER_FIELDS)
      .map((fieldRaw, fieldIndex) => {
        const field = exactRecord(fieldRaw, legacy ? PUBLIC_FIELD_KEYS : FIELD_KEYS, `observations[${index}].fields[${fieldIndex}]`);
        return Object.freeze({
          id: field.id,
          source: field.source,
          state: field.state,
          ...(!legacy ? { observedAt: field.observedAt } : {}),
          values: boundedDataArray(
            field.values,
            `observations[${index}].fields[${fieldIndex}].values`,
            0,
            legacy ? PUBLIC_MAX_FLIGHT_RECORDER_INPUT_VALUES : MAX_FLIGHT_RECORDER_INPUT_VALUES,
          ),
        });
      });
    return Object.freeze({
      domain: item.domain,
      ...(legacy ? { observedAt: item.observedAt } : { capturedAt: item.capturedAt }),
      collectionDepth: item.collectionDepth,
      fields: Object.freeze(fields),
    });
  });
  const approvedWindows = boundedDataArray(input.approvedWindows, 'approvedWindows', 0, MAX_FLIGHT_RECORDER_WINDOWS)
    .map((raw, index) => {
      const item = exactRecord(raw, WINDOW_KEYS, `approvedWindows[${index}]`);
      return Object.freeze({
        id: item.id,
        domain: item.domain,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
        fields: boundedDataArray(item.fields, `approvedWindows[${index}].fields`, 1, MAX_FLIGHT_RECORDER_FIELDS),
        reason: item.reason,
      });
    });
  return Object.freeze({
    schema: DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA,
    version: input.version,
    observations: Object.freeze(observations),
    approvedWindows: Object.freeze(approvedWindows),
  });
}

function text(value: unknown, label: string, maximum = 240): string {
  return requireBoundedString(value, label, maximum)
    .replace(CONTROL_REPLACE_RE, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const RECORD_FIELDS: Readonly<Partial<Record<DomainControlFlightRecorderField, DomainControlRecordField>>> = Object.freeze({
  registry_nameservers: 'nameservers', whois_nameservers: 'nameservers', delegated_nameservers: 'nameservers',
  delegation_ds: 'ds', mail_exchangers: 'mx', caa_policy: 'caa',
});

function recorderValue(value: unknown, label: string, legacy: boolean, field: DomainControlFlightRecorderField, complete = true): string {
  if (legacy) return text(value, label, PUBLIC_MAX_FLIGHT_RECORDER_VALUE_LENGTH).toLowerCase();
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_FLIGHT_RECORDER_VALUE_LENGTH
    || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new TypeError(`${label} must be bounded text without control characters.`);
  }
  const recordField = RECORD_FIELDS[field];
  return recordField && complete ? canonicalDomainControlRecords([value], recordField)[0]! : value.trim();
}

function values(value: unknown, label: string, legacy: boolean, field: DomainControlFlightRecorderField, complete: boolean): string[] {
  const input = boundedDataArray(value, label, 0, legacy ? PUBLIC_MAX_FLIGHT_RECORDER_INPUT_VALUES : MAX_FLIGHT_RECORDER_INPUT_VALUES);
  const maximum = legacy ? PUBLIC_MAX_FLIGHT_RECORDER_VALUES : MAX_FLIGHT_RECORDER_VALUES;
  const output = new Set<string>();
  for (let index = 0; index < input.length; index += 1) {
    const normalized = recorderValue(input[index], `${label}[${index}]`, legacy, field, complete);
    if (normalized) output.add(normalized);
    if (output.size > maximum) {
      throw new TypeError(`${label} must contain at most ${maximum} unique normalised values.`);
    }
  }
  return [...output].sort(ordinalCompare);
}

function observation(value: unknown, index: number, legacy: boolean): DomainControlFlightRecorderObservation {
  const item = exactRecord(value, legacy ? PUBLIC_OBSERVATION_KEYS : OBSERVATION_KEYS, `observations[${index}]`);
  const capturedAt = requireIsoTimestamp(legacy ? item.observedAt : item.capturedAt, `observations[${index}].${legacy ? 'observedAt' : 'capturedAt'}`);
  const inputFields = boundedDataArray(item.fields, `observations[${index}].fields`, 0, MAX_FLIGHT_RECORDER_FIELDS);
  const seen = new Set<string>();
  const fields = inputFields.map((raw, fieldIndex) => {
    const field = exactRecord(raw, legacy ? PUBLIC_FIELD_KEYS : FIELD_KEYS, `observations[${index}].fields[${fieldIndex}]`);
    if (typeof field.id !== 'string' || !FIELD_IDS.has(field.id) || seen.has(field.id)) {
      throw new TypeError(`observations[${index}] contains an unsupported or duplicate field.`);
    }
    if (typeof field.state !== 'string' || !STATES.has(field.state)) {
      throw new TypeError(`observations[${index}].fields[${fieldIndex}].state is unsupported.`);
    }
    seen.add(field.id);
    let fieldState = field.state as DomainControlObservationState;
    let fieldValues = values(field.values, `observations[${index}].fields[${fieldIndex}].values`, legacy, field.id as DomainControlFlightRecorderField, fieldState === 'observed');
    const recordField = RECORD_FIELDS[field.id as DomainControlFlightRecorderField];
    if (legacy && recordField) {
      try { fieldValues = canonicalDomainControlRecords(fieldValues, recordField); }
      catch (cause) {
        if (!(cause instanceof TypeError)) throw cause;
        if (fieldState === 'observed') fieldState = 'partial';
      }
    }
    return Object.freeze({
      id: field.id as DomainControlFlightRecorderField,
      source: text(field.source, `observations[${index}].fields[${fieldIndex}].source`, MAX_FLIGHT_RECORDER_SOURCE_LENGTH),
      state: fieldState,
      values: Object.freeze(fieldValues),
      observedAt: legacy ? capturedAt : field.observedAt === null ? null
        : requireIsoTimestamp(field.observedAt, `observations[${index}].fields[${fieldIndex}].observedAt`),
    });
  }).sort((left, right) => ordinalCompare(left.id, right.id));
  const collectionDepth = item.collectionDepth === 'deep' || item.collectionDepth === 'fast'
    ? item.collectionDepth
    : item.collectionDepth === 'unknown'
      ? 'unknown'
      : null;
  if (!collectionDepth) throw new TypeError(`observations[${index}].collectionDepth is unsupported.`);
  return Object.freeze({
    domain: requireDomainName(item.domain, `observations[${index}].domain`),
    capturedAt,
    collectionDepth,
    fields: Object.freeze(fields),
  });
}

export function normalizeDomainControlFlightRecorderObservations(
  value: unknown,
  version: number,
): readonly DomainControlFlightRecorderObservation[] {
  if (!SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS.some((supported) => supported === version)) {
    throw new TypeError('Domain control observations use an unsupported version.');
  }
  return Object.freeze(boundedDataArray(value, 'observations', MIN_FLIGHT_RECORDER_OBSERVATIONS, MAX_FLIGHT_RECORDER_OBSERVATIONS)
    .map((item, index) => observation(item, index, version === PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION)));
}

function approvedWindow(value: unknown, index: number): ApprovedWindow {
  const item = exactRecord(value, WINDOW_KEYS, `approvedWindows[${index}]`);
  const inputFields = boundedDataArray(item.fields, `approvedWindows[${index}].fields`, 1, MAX_FLIGHT_RECORDER_FIELDS);
  const fields = [...new Set(inputFields.map((field) => {
    if (typeof field !== 'string' || !FIELD_IDS.has(field)) {
      throw new TypeError(`approvedWindows[${index}] contains an unsupported field.`);
    }
    return field as DomainControlFlightRecorderField;
  }))].sort(ordinalCompare);
  const startsAt = requireIsoTimestamp(item.startsAt, `approvedWindows[${index}].startsAt`);
  const endsAt = requireIsoTimestamp(item.endsAt, `approvedWindows[${index}].endsAt`);
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new TypeError(`approvedWindows[${index}].endsAt must be later than startsAt.`);
  }
  return Object.freeze({
    id: text(item.id, `approvedWindows[${index}].id`, MAX_FLIGHT_RECORDER_WINDOW_ID_LENGTH),
    domain: requireDomainName(item.domain, `approvedWindows[${index}].domain`),
    startsAt,
    endsAt,
    fields: Object.freeze(fields),
    reason: text(item.reason, `approvedWindows[${index}].reason`, MAX_FLIGHT_RECORDER_WINDOW_REASON_LENGTH),
  });
}

function sameValues(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function matchingWindow(
  windows: readonly ApprovedWindow[],
  domain: string,
  field: DomainControlFlightRecorderField,
  after: string,
  by: string,
): ApprovedWindow | null {
  return windows.find((window) => (
    window.domain === domain
    && window.fields.includes(field)
    && Date.parse(window.startsAt) <= Date.parse(after)
    && Date.parse(by) <= Date.parse(window.endsAt)
  )) ?? null;
}

type RecorderEventKind = 'first_observation' | 'observed_change' | 'collection_change' | 'recovered' | 'incomplete_observation';
type ChangeInterval = Readonly<{ after: string; by: string; incompleteObservations: number }>;
type RecorderEvent = Readonly<{
  id: string; domain: string; field: DomainControlFlightRecorderField;
  observedAt: string | null; capturedAt?: string;
  kind: RecorderEventKind; state: 'observed' | 'partial';
  before: readonly string[]; after: readonly string[]; source: string;
  approvedWindow: Readonly<{ id: string; reason: string; startsAt?: string; endsAt?: string }> | null; explanation: string;
  collectionDepth?: DomainControlFlightRecorderObservation['collectionDepth'];
  changeInterval?: ChangeInterval | null;
}>;
export type DomainControlFlightRecorderDocument = Readonly<{
  schema: typeof DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA;
  version: typeof SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS[number];
  generatedAt: string; domains: readonly string[]; observationCount: number;
  events: readonly RecorderEvent[];
  summary: Readonly<{
    firstObservations: number; observedChanges: number; approvedChanges: number;
    unexpectedChanges: number; collectionChanges: number; recoveredSources: number;
    incompleteFields?: number;
  }>;
  limitations: readonly string[];
}>;

/** Equal-capture disagreement stays incomplete, independently of input ordering. */
export function mergeConcurrentDomainControlFields(
  observations: readonly (readonly DomainControlFlightRecorderObservation['fields'][number][])[],
): readonly DomainControlFlightRecorderObservation['fields'][number][] {
  return Object.freeze(DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS.flatMap((id) => {
    const candidates = observations.flatMap((fields) => fields.filter((field) => field.id === id));
    const first = candidates[0];
    if (!first) return [];
    const identity = (field: typeof first) => JSON.stringify([field.source, field.state, field.observedAt, field.values]);
    if (candidates.every((field) => identity(field) === identity(first))) return [first];
    const retained = [...new Set(candidates.flatMap((field) => field.values))].sort(ordinalCompare);
    const omitted = Math.max(0, retained.length - MAX_FLIGHT_RECORDER_VALUES);
    const sources = new Set(candidates.map((field) => field.source));
    const times = new Set(candidates.map((field) => field.observedAt));
    return [Object.freeze({
      id, source: `${sources.size === 1 ? first.source.slice(0, 60) : 'Multiple sources'} (conflicting observations; ${omitted} omitted)`,
      state: 'partial' as const, observedAt: times.size === 1 ? first.observedAt : null,
      values: Object.freeze(retained.slice(0, MAX_FLIGHT_RECORDER_VALUES)),
    })];
  }));
}

function observationTimeline(
  observations: readonly DomainControlFlightRecorderObservation[],
): readonly DomainControlFlightRecorderObservation[] {
  const cohorts = new Map<string, DomainControlFlightRecorderObservation[]>();
  for (const item of observations) {
    const key = `${item.domain}\u0000${item.capturedAt}`;
    const cohort = cohorts.get(key) ?? [];
    cohort.push(item);
    cohorts.set(key, cohort);
  }
  return [...cohorts.values()].map((cohort) => {
    const first = cohort[0]!;
    const collectionDepth = cohort.every((item) => item.collectionDepth === first.collectionDepth)
      ? first.collectionDepth : 'unknown';
    return Object.freeze({ ...first, collectionDepth, fields: mergeConcurrentDomainControlFields(cohort.map((item) => item.fields)) });
  }).sort((left, right) => Date.parse(left.capturedAt) - Date.parse(right.capturedAt)
    || ordinalCompare(left.domain, right.domain));
}

export function buildDomainControlFlightRecorder(inputRaw: unknown, generatedAtValue = new Date().toISOString()): DomainControlFlightRecorderDocument {
  const inputRoot = exactRecord(inputRaw, ROOT_KEYS, 'Domain control flight-recorder input');
  if (inputRoot.schema !== DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA
    || !SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS.some((version) => version === inputRoot.version)) {
    throw new TypeError(`Domain control flight-recorder input must use ${DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA} supported version ${SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS.join(' or ')}.`);
  }
  const input = snapshotFlightRecorderInput(inputRoot, inputRoot.version === PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION);
  assertPrettyJsonByteBudget(
    input,
    MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_BYTES,
    'Domain control flight-recorder input',
  );
  const inputWindows = input.approvedWindows as readonly unknown[];
  const observations = normalizeDomainControlFlightRecorderObservations(input.observations, Number(input.version));
  const windows = inputWindows.map(approvedWindow);
  if (new Set(windows.map((window) => window.id)).size !== windows.length) {
    throw new TypeError('Approved change-window ids must be unique.');
  }
  const generatedAt = requireIsoTimestamp(generatedAtValue, 'generatedAt');
  if (observations.some((item) => Date.parse(item.capturedAt) > Date.parse(generatedAt))) {
    throw new TypeError('Domain control flight-recorder captures cannot be later than generatedAt.');
  }
  type Previous = Readonly<{
    field: DomainControlFlightRecorderObservation['fields'][number];
    collectionDepth: DomainControlFlightRecorderObservation['collectionDepth']; complete: boolean;
  }>;
  const latest = new Map<string, Previous>();
  const lastComplete = new Map<string, Previous>();
  // Version 3 counts intervening captures. Their source clocks need not fall inside the change interval.
  const incompleteSince = new Map<string, Array<string | null>>();
  const events: RecorderEvent[] = [];
  let incompleteFields = 0;
  for (const item of observationTimeline(observations)) {
    const fields = [...item.fields];
    for (const [key, previous] of latest) {
      if (key.startsWith(`${item.domain}\u0000`) && !fields.some(field => field.id === previous.field.id)) {
        fields.push({ id: previous.field.id, source: 'Not supplied in this capture', state: 'unavailable', observedAt: null, values: [] });
      }
    }
    fields.sort((a, b) => ordinalCompare(a.id, b.id));
    for (const field of fields) {
      const key = `${item.domain}\u0000${field.id}`;
      const previous = latest.get(key);
      let baseline = lastComplete.get(key);
      let complete = field.state === 'observed' && field.observedAt !== null
        && Date.parse(field.observedAt) <= Date.parse(item.capturedAt) && item.collectionDepth !== 'unknown';
      const sameContext = previous?.field.source === field.source && previous.collectionDepth === item.collectionDepth;
      const repeated = previous?.complete && complete && sameContext
        && previous.field.observedAt === field.observedAt && sameValues(previous.field.values, field.values);
      if (repeated) continue;
      let limitation = field.observedAt === null ? 'The source observation time is unavailable.'
        : Date.parse(field.observedAt) > Date.parse(item.capturedAt) ? 'The source observation time is later than capture.'
          : item.collectionDepth === 'unknown' ? 'Collection conditions are unknown or conflicting.'
            : `The source is ${field.state}.`;
      const contextChanged = baseline && field.source !== 'Not supplied in this capture'
        && (baseline.field.source !== field.source || (item.collectionDepth !== 'unknown' && baseline.collectionDepth !== item.collectionDepth));
      if (contextChanged) {
        if (complete) { complete = false; limitation = 'The source identity or collection conditions changed.'; }
        lastComplete.delete(key);
        baseline = undefined;
      } else if (complete && baseline && Date.parse(field.observedAt!) <= Date.parse(baseline.field.observedAt!)) {
        complete = false;
        limitation = 'The source observation time did not increase.';
      }
      latest.set(key, { field, collectionDepth: item.collectionDepth, complete });
      let kind: RecorderEventKind;
      let explanation: string;
      let before: readonly string[] = [];
      let approved: ApprovedWindow | null = null;
      let changeInterval: ChangeInterval | null = null;
      if (!complete) {
        const times = incompleteSince.get(key) ?? [];
        times.push(field.observedAt && field.observedAt <= item.capturedAt ? field.observedAt : null);
        incompleteSince.set(key, times);
        incompleteFields += 1;
        kind = previous?.complete ? 'collection_change' : 'incomplete_observation';
        before = previous?.complete ? previous.field.values : [];
        explanation = `${limitation} Retained values are incomplete; this is not evidence that a prior value disappeared or changed.`;
      } else if (baseline && !sameValues(baseline.field.values, field.values)) {
        kind = 'observed_change';
        before = baseline.field.values;
        const times = incompleteSince.get(key) ?? [];
        const after = baseline.field.observedAt!, by = field.observedAt!;
        changeInterval = Object.freeze({ after, by, incompleteObservations: times.length });
        const known = times.filter(time => time !== null);
        const inside = known.filter(time => time > after && time <= by).length;
        approved = matchingWindow(windows, item.domain, field.id, changeInterval.after, changeInterval.by);
        explanation = `Comparable complete observations contain different values. The change occurred after ${changeInterval.after} and by ${changeInterval.by}; its exact time is unknown.`
          + (times.length ? ` Intervening incomplete captures: ${times.length}. Source times inside the interval: ${inside}; outside: ${known.length - inside}; unknown: ${times.length - known.length}.` : '')
          + (approved ? ' The recorded approved window contains the entire interval.' : ' No recorded approved window contains the entire interval.');
      } else if (!previous) {
        kind = 'first_observation';
        explanation = 'The first complete source-timed value for this field was retained.';
      } else if (!previous.complete) {
        kind = 'recovered';
        explanation = baseline
          ? 'The recovered complete value matches the last comparable complete observation. Intervening changes during the incomplete interval remain unknown.'
          : 'A complete source-timed value is available after an incomplete observation; this does not establish a value change.';
      } else {
        lastComplete.set(key, { field, collectionDepth: item.collectionDepth, complete });
        incompleteSince.delete(key);
        continue;
      }
      if (complete) {
        lastComplete.set(key, { field, collectionDepth: item.collectionDepth, complete });
        incompleteSince.delete(key);
      }
      events.push(Object.freeze({
        id: `${item.domain}:${field.id}:${item.capturedAt}:${events.length + 1}`,
        domain: item.domain, field: field.id, observedAt: field.observedAt, capturedAt: item.capturedAt,
        kind, state: complete ? 'observed' : 'partial', before: Object.freeze([...before]), after: field.values,
        source: field.source, approvedWindow: approved ? Object.freeze({ id: approved.id, reason: approved.reason, startsAt: approved.startsAt, endsAt: approved.endsAt }) : null,
        collectionDepth: item.collectionDepth, changeInterval,
        explanation,
      }));
    }
  }
  const domains = [...new Set(observations.map((item) => item.domain))].sort(ordinalCompare);
  const observedChanges = events.filter((event) => event.kind === 'observed_change');
  const collectionChanges = events.filter((event) => event.kind === 'collection_change');
  const document = Object.freeze({
    schema: DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA,
    version: DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION,
    generatedAt,
    domains: Object.freeze(domains),
    observationCount: observations.length,
    events: Object.freeze(events),
    summary: Object.freeze({
      firstObservations: events.filter((event) => event.kind === 'first_observation').length,
      observedChanges: observedChanges.length,
      approvedChanges: observedChanges.filter((event) => event.approvedWindow !== null).length,
      unexpectedChanges: observedChanges.filter((event) => event.approvedWindow === null).length,
      collectionChanges: collectionChanges.length,
      recoveredSources: events.filter((event) => event.kind === 'recovered').length,
      incompleteFields,
    }),
    limitations: DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS,
  });
  serializeDomainControlFlightRecorder(document);
  return document;
}

function exactRecorderText(value: unknown, label: string, maximum: number): string {
  const normalized = text(value, label, maximum);
  if (normalized !== value) throw new TypeError(`${label} must use its canonical text form.`);
  return normalized;
}

function exactRecorderInteger(value: unknown, minimum: number, maximum: number, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) {
    throw new TypeError(`${label} must be an integer from ${minimum} to ${maximum}.`);
  }
  return Number(value);
}

function exactRecorderValues(value: unknown, label: string, legacy: boolean, field: DomainControlFlightRecorderField, complete: boolean): readonly string[] {
  const input = boundedDataArray(value, label, 0, legacy ? PUBLIC_MAX_FLIGHT_RECORDER_VALUES : MAX_FLIGHT_RECORDER_VALUES);
  const normalized = input.map((item, index) => {
    const result = legacy ? exactRecorderText(item, `${label}[${index}]`, PUBLIC_MAX_FLIGHT_RECORDER_VALUE_LENGTH)
      : recorderValue(item, `${label}[${index}]`, false, field, complete);
    if (result !== item) throw new TypeError(`${label} must use canonical values.`);
    return result;
  });
  if (new Set(normalized).size !== normalized.length
    || normalized.some((item, index) => index > 0 && normalized[index - 1]! >= item)) {
    throw new TypeError(`${label} must contain unique canonically ordered values.`);
  }
  return Object.freeze(normalized);
}

export function validateDomainControlFlightRecorderDocument(
  value: unknown,
): DomainControlFlightRecorderDocument {
  const root = exactRecord(value, DOCUMENT_ROOT_KEYS, 'Domain control flight-recorder document');
  if (root.schema !== DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA
    || !SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS.some((version) => version === root.version)) {
    throw new TypeError(`Domain control flight-recorder document must use ${DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA} supported version ${SUPPORTED_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSIONS.join(' or ')}.`);
  }
  const legacy = root.version === PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION;
  const intervalVersion = root.version === DOMAIN_CONTROL_FLIGHT_RECORDER_VERSION;
  const generatedAt = requireIsoTimestamp(root.generatedAt, 'Domain control flight-recorder document generatedAt');
  if (generatedAt !== root.generatedAt) {
    throw new TypeError('Domain control flight-recorder document generatedAt must use its canonical timestamp form.');
  }
  const domainInput = boundedDataArray(
    root.domains,
    'Domain control flight-recorder document domains',
    1,
    MAX_FLIGHT_RECORDER_OBSERVATIONS,
  );
  const domains = domainInput.map((item, index) => {
    const normalized = requireDomainName(item, `Domain control flight-recorder document domains[${index}]`);
    if (normalized !== item) {
      throw new TypeError(`Domain control flight-recorder document domains[${index}] must use its canonical form.`);
    }
    return normalized;
  });
  if (new Set(domains).size !== domains.length
    || domains.some((item, index) => index > 0 && domains[index - 1]! >= item)) {
    throw new TypeError('Domain control flight-recorder document domains must be unique and canonically ordered.');
  }
  const observationCount = exactRecorderInteger(
    root.observationCount,
    MIN_FLIGHT_RECORDER_OBSERVATIONS,
    MAX_FLIGHT_RECORDER_OBSERVATIONS,
    'Domain control flight-recorder document observationCount',
  );
  if (observationCount < domains.length) {
    throw new TypeError('Domain control flight-recorder document observationCount is inconsistent with its domains.');
  }
  const eventInput = boundedDataArray(
    root.events,
    'Domain control flight-recorder document events',
    0,
    MAX_FLIGHT_RECORDER_EVENTS,
  );
  const kindCounts = {
    first_observation: 0,
    observed_change: 0,
    collection_change: 0,
    recovered: 0,
    approved_change: 0,
    incomplete_observation: 0,
  };
  const seenIds = new Set<string>();
  const latest = new Map<string, RecorderEvent>();
  const lastComplete = new Map<string, RecorderEvent>();
  const incompleteSince = new Map<string, number>();
  let lastCapture = -Infinity;
  const events: RecorderEvent[] = eventInput.map((eventValue, index) => {
    const label = `Domain control flight-recorder document event ${index + 1}`;
    const event = exactRecord(eventValue, legacy ? new Set(PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_EVENT_KEYS)
      : intervalVersion ? EVENT_KEYS : new Set(SOURCE_TIMED_FLIGHT_RECORDER_EVENT_KEYS), label);
    const eventDomain = requireDomainName(event.domain, `${label}.domain`);
    if (eventDomain !== event.domain || !domains.includes(eventDomain)) {
      throw new TypeError(`${label}.domain must be present in the document domain list.`);
    }
    if (typeof event.field !== 'string' || !FIELD_IDS.has(event.field)) {
      throw new TypeError(`${label}.field is unsupported.`);
    }
    const observedAt = !legacy && event.observedAt === null ? null : requireIsoTimestamp(event.observedAt, `${label}.observedAt`);
    const capturedAt = legacy ? undefined : requireIsoTimestamp(event.capturedAt, `${label}.capturedAt`);
    if (observedAt !== event.observedAt || (legacy && Date.parse(observedAt!) > Date.parse(generatedAt))
      || (!legacy && (capturedAt !== event.capturedAt || Date.parse(capturedAt!) > Date.parse(generatedAt)
        || Date.parse(capturedAt!) < lastCapture))) throw new TypeError(`${label} contains an invalid or unordered timestamp.`);
    if (capturedAt) lastCapture = Date.parse(capturedAt);
    if (event.kind !== 'first_observation'
      && event.kind !== 'observed_change'
      && event.kind !== 'collection_change'
      && event.kind !== 'recovered'
      && (legacy || event.kind !== 'incomplete_observation')) {
      throw new TypeError(`${label}.kind is unsupported.`);
    }
    const kind = event.kind as RecorderEventKind;
    const expectedState = kind === 'collection_change' || kind === 'incomplete_observation' ? 'partial' : 'observed';
    if (event.state !== expectedState) throw new TypeError(`${label}.state is inconsistent.`);
    if (!legacy && expectedState === 'observed' && (observedAt === null || Date.parse(observedAt) > Date.parse(capturedAt!))) {
      throw new TypeError(`${label} cannot claim a complete observation without a source time at or before capture.`);
    }
    const collectionDepth = intervalVersion ? event.collectionDepth : undefined;
    if (intervalVersion && (collectionDepth !== 'deep' && collectionDepth !== 'fast' && collectionDepth !== 'unknown'
      || expectedState === 'observed' && collectionDepth === 'unknown')) {
      throw new TypeError(`${label} has invalid collection conditions.`);
    }
    const before = exactRecorderValues(event.before, `${label}.before`, legacy, event.field as DomainControlFlightRecorderField, expectedState === 'observed');
    const after = exactRecorderValues(event.after, `${label}.after`, legacy, event.field as DomainControlFlightRecorderField, expectedState === 'observed');
    if (((event.kind === 'first_observation' || event.kind === 'recovered') && before.length)
      || (legacy && event.kind === 'collection_change' && after.length)) {
      throw new TypeError(`${label} before/after values are inconsistent.`);
    }
    let changeInterval: ChangeInterval | null = null;
    if (intervalVersion && event.changeInterval !== null) {
      const interval = exactRecord(event.changeInterval, new Set(FLIGHT_RECORDER_CHANGE_INTERVAL_KEYS), `${label}.changeInterval`);
      const after = requireIsoTimestamp(interval.after, `${label}.changeInterval.after`);
      const by = requireIsoTimestamp(interval.by, `${label}.changeInterval.by`);
      if (kind !== 'observed_change' || after !== interval.after || by !== interval.by || by !== observedAt || Date.parse(after) >= Date.parse(by)) {
        throw new TypeError(`${label} has an inconsistent change interval.`);
      }
      changeInterval = Object.freeze({ after, by, incompleteObservations: exactRecorderInteger(interval.incompleteObservations, 0, MAX_FLIGHT_RECORDER_OBSERVATIONS, `${label}.changeInterval.incompleteObservations`) });
    }
    if (intervalVersion && (kind === 'observed_change') !== (changeInterval !== null)) throw new TypeError(`${label} must retain its change interval.`);
    let approvedWindow: RecorderEvent['approvedWindow'] = null;
    if (event.approvedWindow !== null) {
      if (event.kind !== 'observed_change') throw new TypeError(`${label}.approvedWindow is inconsistent.`);
      const window = exactRecord(event.approvedWindow, intervalVersion ? EVENT_APPROVED_WINDOW_KEYS : new Set(HISTORICAL_FLIGHT_RECORDER_APPROVED_WINDOW_KEYS), `${label}.approvedWindow`);
      const startsAt = intervalVersion ? requireIsoTimestamp(window.startsAt, `${label}.approvedWindow.startsAt`) : undefined;
      const endsAt = intervalVersion ? requireIsoTimestamp(window.endsAt, `${label}.approvedWindow.endsAt`) : undefined;
      if (intervalVersion && (!changeInterval || startsAt !== window.startsAt || endsAt !== window.endsAt
        || Date.parse(startsAt!) > Date.parse(changeInterval.after) || Date.parse(endsAt!) < Date.parse(changeInterval.by))) {
        throw new TypeError(`${label}.approvedWindow does not contain the change interval.`);
      }
      approvedWindow = Object.freeze({
        id: exactRecorderText(window.id, `${label}.approvedWindow.id`, MAX_FLIGHT_RECORDER_WINDOW_ID_LENGTH),
        reason: exactRecorderText(window.reason, `${label}.approvedWindow.reason`, MAX_FLIGHT_RECORDER_WINDOW_REASON_LENGTH),
        ...(intervalVersion ? { startsAt: startsAt!, endsAt: endsAt! } : {}),
      });
      kindCounts.approved_change += 1;
    }
    kindCounts[kind] += 1;
    const result: RecorderEvent = Object.freeze({
      id: exactRecorderText(event.id, `${label}.id`, 400),
      domain: eventDomain,
      field: event.field as DomainControlFlightRecorderField,
      observedAt,
      ...(capturedAt ? { capturedAt } : {}),
      kind,
      state: expectedState,
      before,
      after,
      source: exactRecorderText(event.source, `${label}.source`, MAX_FLIGHT_RECORDER_SOURCE_LENGTH),
      approvedWindow,
      explanation: exactRecorderText(event.explanation, `${label}.explanation`, legacy ? PUBLIC_MAX_FLIGHT_RECORDER_VALUE_LENGTH : MAX_FLIGHT_RECORDER_VALUE_LENGTH),
      ...(intervalVersion ? { collectionDepth: collectionDepth as DomainControlFlightRecorderObservation['collectionDepth'], changeInterval } : {}),
    });
    if (!legacy) {
      const key = `${eventDomain}\u0000${event.field}`;
      const previous = intervalVersion ? lastComplete.get(key) : latest.get(key);
      if (seenIds.has(result.id) || (kind === 'observed_change' && (!previous || previous.state !== 'observed'
        || previous.source !== result.source || Date.parse(previous.observedAt!) >= Date.parse(result.observedAt!)
        || !sameValues(previous.after, before) || sameValues(before, after)
        || intervalVersion && (previous.collectionDepth !== result.collectionDepth || !changeInterval
          || Date.parse(changeInterval.after) < Date.parse(previous.observedAt!)
          || changeInterval.incompleteObservations !== (incompleteSince.get(key) ?? 0))))) {
        throw new TypeError(`${label} has a duplicate identity or an unsupported observed-change claim.`);
      }
      seenIds.add(result.id);
      latest.set(key, result);
      if (intervalVersion) {
        if (expectedState === 'observed') {
          lastComplete.set(key, result);
          incompleteSince.delete(key);
        } else {
          incompleteSince.set(key, (incompleteSince.get(key) ?? 0) + 1);
          if (previous && result.source !== 'Not supplied in this capture'
            && (previous.source !== result.source || result.collectionDepth !== 'unknown' && previous.collectionDepth !== result.collectionDepth)) lastComplete.delete(key);
        }
      }
    }
    return result;
  });
  const summaryKeys = legacy ? PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS : DOMAIN_CONTROL_FLIGHT_RECORDER_SUMMARY_KEYS;
  const summaryInput = exactRecord(root.summary, legacy ? new Set(summaryKeys) : SUMMARY_KEYS, 'Domain control flight-recorder document summary');
  const expectedSummary = Object.freeze({
    firstObservations: kindCounts.first_observation,
    observedChanges: kindCounts.observed_change,
    approvedChanges: kindCounts.approved_change,
    unexpectedChanges: kindCounts.observed_change - kindCounts.approved_change,
    collectionChanges: kindCounts.collection_change,
    recoveredSources: kindCounts.recovered,
    ...(!legacy ? { incompleteFields: kindCounts.collection_change + kindCounts.incomplete_observation } : {}),
  });
  for (const key of summaryKeys) {
    const supplied = exactRecorderInteger(summaryInput[key], 0, MAX_FLIGHT_RECORDER_EVENTS, `Domain control flight-recorder document summary ${key}`);
    if (supplied !== expectedSummary[key]) {
      throw new TypeError('Domain control flight-recorder document summary is inconsistent.');
    }
  }
  const limitations = legacy ? PUBLIC_DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS
    : intervalVersion ? DOMAIN_CONTROL_FLIGHT_RECORDER_LIMITATIONS : SOURCE_TIMED_FLIGHT_RECORDER_LIMITATIONS;
  const limitationsInput = boundedDataArray(
    root.limitations,
    'Domain control flight-recorder document limitations',
    limitations.length,
    limitations.length,
  );
  if (limitationsInput.some((item, index) => item !== limitations[index])) {
    throw new TypeError('Domain control flight-recorder document limitations are invalid.');
  }
  const document = Object.freeze({
    schema: DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA,
    version: root.version as DomainControlFlightRecorderDocument['version'],
    generatedAt,
    domains: Object.freeze(domains),
    observationCount,
    events: Object.freeze(events),
    summary: expectedSummary,
    limitations,
  });
  assertPrettyJsonByteBudget(
    document,
    MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES,
    'Domain control flight-recorder document',
  );
  return document;
}

export function serializeDomainControlFlightRecorder(
  document: ReturnType<typeof buildDomainControlFlightRecorder>,
): string {
  assertPrettyJsonByteBudget(
    document,
    MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES,
    'Domain-control flight-recorder output',
  );
  const serialised = `${JSON.stringify(document, null, 2)}\n`;
  if (Buffer.byteLength(serialised, 'utf8') > MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES) {
    throw new TypeError(`Domain-control flight-recorder output exceeds ${MAX_DOMAIN_CONTROL_FLIGHT_RECORDER_OUTPUT_BYTES} serialised bytes.`);
  }
  return serialised;
}

export function formatDomainControlFlightRecorder(document: ReturnType<typeof buildDomainControlFlightRecorder>): string {
  const lines = [
    'Domain-control flight recorder',
    `Domains             ${document.domains.length}`,
    `Observations        ${document.observationCount}`,
    `Unexpected changes  ${document.summary.unexpectedChanges}`,
    `Approved changes    ${document.summary.approvedChanges}`,
    `Collection changes  ${document.summary.collectionChanges}`,
    ...(document.summary.incompleteFields === undefined ? [] : [`Incomplete fields   ${document.summary.incompleteFields}`]),
    '',
  ];
  for (const event of document.events.filter((item) => item.kind !== 'first_observation')) {
    lines.push(`${event.observedAt ?? 'Source time unavailable'}  ${event.domain}  ${event.field.replaceAll('_', ' ')}  ${event.kind.replaceAll('_', ' ')}`);
    if (event.capturedAt) lines.push(`  Captured ${event.capturedAt}`);
    lines.push(`  ${event.explanation}`);
  }
  if (!document.events.some((item) => item.kind !== 'first_observation')) {
    lines.push('No retained transition was available between the supplied observations.');
  }
  lines.push('', ...document.limitations.map((item) => `Limitation: ${item}`), '');
  return lines.join('\n');
}
