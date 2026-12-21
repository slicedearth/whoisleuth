// Portable bounded NDJSON Lookup progress contract. Partial events are
// presentation-only; only a validated final ordinary Lookup result may cross
// the persistence boundary.

import { scanBoundedJson, MAX_BOUNDED_JSON_DEPTH, MAX_BOUNDED_JSON_KEYS, MAX_BOUNDED_JSON_VALUES } from '../packages/analysis/bounded-json.mts';
import { LOOKUP_SOURCE_IDS as SOURCE_IDS, LOOKUP_SOURCE_STATES } from '../packages/evidence/lookup-collection-receipt.mts';
import { isWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
export { LOOKUP_SOURCE_STATES } from '../packages/evidence/lookup-collection-receipt.mts';
export { plannedLookupSources } from '../packages/evidence/lookup-collection-receipt.mts';

export const LOOKUP_PROGRESS_SCHEMA = 'whoisleuth.lookup-progress';
export const LOOKUP_PROGRESS_VERSION = 1;
export const MAX_LOOKUP_PROGRESS_SOURCES = 16;
export const MAX_LOOKUP_PROGRESS_EVENTS = MAX_LOOKUP_PROGRESS_SOURCES + 2;
export const MAX_LOOKUP_PROGRESS_FRAGMENT_BYTES = 256 * 1024;
export const MAX_LOOKUP_PROGRESS_FINAL_BYTES = 8 * 1024 * 1024;
export const MAX_LOOKUP_PROGRESS_STREAM_BYTES = 12 * 1024 * 1024;

const SOURCE_ID_SET = new Set<string>(SOURCE_IDS);
const SOURCE_STATES = new Set([
  'success',
  'partial',
  'not_found',
  'skipped',
  'error',
  'unsupported',
  'unavailable',
  'rate_limited',
]);
// Final diagnostic states are distinct from the provisional progress subset.
const FINAL_SOURCE_STATES: ReadonlySet<string> = new Set(LOOKUP_SOURCE_STATES);

const DIAGNOSTIC_SOURCE_PATHS = Object.freeze({
  rdap: ['rdap'], registrar_rdap: ['rdap', 'registrar'], whois: ['whois'],
  availability: ['availability'], reverse_dns: ['reverseDns'], network_context: ['network'],
  security_txt: ['securityTxt'], sslbl: ['sslbl'],
} as const);

export function lookupDiagnosticEntries(value: unknown, qualifyReceipt = false): readonly Readonly<{
  source: string; path: string; present: boolean; state: typeof LOOKUP_SOURCE_STATES[number] | null;
}>[] {
  return Object.freeze(Object.entries(DIAGNOSTIC_SOURCE_PATHS).map(([source, keys]) => {
    let current = value;
    let present = true;
    for (const key of keys) {
      const parent = record(current);
      if (!parent || !Object.hasOwn(parent, key)) { present = false; break; }
      current = parent[key];
    }
    const diagnostic = record(current) ?? {};
    let state = present && Object.hasOwn(diagnostic, 'status') ? diagnostic.status : undefined;
    if (qualifyReceipt && (state === 'success' || state === 'complete')
      && (diagnostic.complete === false || diagnostic.truncated === true)) state = 'partial';
    return Object.freeze({
      source, path: `diagnostics.${keys.join('.')}.status`, present,
      state: typeof state === 'string' && FINAL_SOURCE_STATES.has(state) ? state as typeof LOOKUP_SOURCE_STATES[number] : null,
    });
  }));
}

export function lookupDiagnosticStates(value: unknown): Readonly<Record<string, typeof LOOKUP_SOURCE_STATES[number] | null>> {
  return Object.freeze(Object.fromEntries(lookupDiagnosticEntries(value).map(({ source, state }) => [source, state])));
}

/** Normalised field omissions are independent of transport success. */
export function lookupSourceTruncated(value: unknown, domain = false): boolean {
  const source = record(value);
  if (!source) return false;
  const parts = domain ? [source, source.dns, source.http, record(source.http)?.response, source.tls] : [source, source.parsed];
  return parts.some(item => {
    const part = record(item);
    return part && (Array.isArray(part.fieldsTruncated) && part.fieldsTruncated.length > 0
      || Object.keys(part).some(key => (key === 'truncated' || key.endsWith('Truncated')) && part[key] === true));
  });
}

export function domainEvidenceComplete(domain: UnknownRecord, truncated: boolean): boolean {
  const quality = domain.webCollectionQuality;
  return domain.deepScanComplete === true && !truncated && domain.complete !== false
    && [domain.dns, domain.http, domain.tls].map(record)
      .every(item => (item?.status === 'success' || item?.status === 'complete') && item.complete === true)
    && isWebCollectionQuality(quality) && quality.combined === 'complete';
}

/** Keep stored history byte-compatible. Only the review, not the retained
 * diagnostic, is qualified by explicit loss in a final publication. */
export function lookupReceiptDiagnosticStates(document: Readonly<Record<string, unknown>>) {
  const states = Object.fromEntries(lookupDiagnosticEntries(document.diagnostics, true).map(({ source, state }) => [source, state]));
  const observations = {
    rdap: document.rdap, whois: document.whois, registrar_rdap: record(document.rdap)?.registrarRdap,
    availability: document.availability, reverse_dns: document.reverseDns,
    network_context: document.networkContext, security_txt: document.securityTxt,
  };
  for (const [id, value] of Object.entries(observations)) {
    if (states[id] !== 'success' && states[id] !== 'complete') continue;
    const source = record(value);
    if (!source) continue;
    const truncated = lookupSourceTruncated(source, id === 'availability');
    if (truncated || source.complete === false || record(source.parsed)?.chainStatus === 'partial'
      || id === 'availability' && !domainEvidenceComplete(source, truncated)) states[id] = 'partial';
  }
  return states;
}
const SOURCE_ID_RE = /^[a-z][a-z0-9_]{0,39}$/u;

type LookupProgressSource = typeof SOURCE_IDS[number];
type LookupProgressState =
  | 'success'
  | 'partial'
  | 'not_found'
  | 'skipped'
  | 'error'
  | 'unsupported'
  | 'unavailable'
  | 'rate_limited';
type LookupProgressStartEvent = Readonly<{
  schema: typeof LOOKUP_PROGRESS_SCHEMA;
  version: typeof LOOKUP_PROGRESS_VERSION;
  event: 'start';
  sequence: 0;
  mode: 'fast' | 'deep';
  sources: readonly LookupProgressSource[];
  persistence: 'prohibited';
}>;
type LookupProgressSourceEvent = Readonly<{
  schema: typeof LOOKUP_PROGRESS_SCHEMA;
  version: typeof LOOKUP_PROGRESS_VERSION;
  event: 'source';
  sequence: number;
  source: LookupProgressSource;
  state: LookupProgressState;
  complete: boolean;
  truncated: boolean;
  fragment: unknown;
  persistence: 'prohibited';
}>;
type LookupProgressFinalEvent = Readonly<{
  schema: typeof LOOKUP_PROGRESS_SCHEMA;
  version: typeof LOOKUP_PROGRESS_VERSION;
  event: 'final';
  sequence: number;
  sources: readonly LookupProgressSource[];
  result: unknown;
  persistence: 'authoritative_after_validation';
}>;
type LookupProgressEvent =
  | LookupProgressStartEvent
  | LookupProgressSourceEvent
  | LookupProgressFinalEvent;
type LookupProgressSettledSource = Readonly<{
  source: LookupProgressSource;
  state: LookupProgressState;
  complete: boolean;
  truncated: boolean;
  fragment: unknown;
}>;
type LookupProgressSnapshot = Readonly<{
  started: boolean;
  mode: 'fast' | 'deep' | null;
  plannedSources: readonly LookupProgressSource[];
  settledSources: readonly LookupProgressSettledSource[];
  finalReceived: boolean;
  persistable: false;
}>;
type LookupProgressReducerOptions = Readonly<{
  validateFinalResult: (
    result: unknown,
    settledSources: readonly LookupProgressSettledSource[],
  ) => boolean;
}>;
type UnknownRecord = Record<string, unknown>;

const TEXT_ENCODER = new TextEncoder();

function byteLength(value: string): number {
  return TEXT_ENCODER.encode(value).byteLength;
}

function record(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function exactKeys(value: UnknownRecord, expected: readonly string[], label: string): void {
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    throw new TypeError(`${label} has an invalid field set.`);
  }
}

function sequence(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) >= MAX_LOOKUP_PROGRESS_EVENTS) {
    throw new TypeError('Lookup progress sequence is invalid.');
  }
  return Number(value);
}

function source(value: unknown): LookupProgressSource {
  if (typeof value !== 'string' || !SOURCE_ID_RE.test(value) || !SOURCE_ID_SET.has(value)) {
    throw new TypeError('Lookup progress source is invalid.');
  }
  return value as LookupProgressSource;
}

function sources(value: unknown): LookupProgressSource[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LOOKUP_PROGRESS_SOURCES) {
    throw new TypeError('Lookup progress sources are missing or exceed their bound.');
  }
  const normalized = value.map(source);
  if (new Set(normalized).size !== normalized.length) {
    throw new TypeError('Lookup progress sources contain duplicates.');
  }
  return normalized;
}

function cloneBounded(value: unknown, maximumBytes: number, label: string): unknown {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new TypeError(`${label} is not JSON serializable.`);
  }
  if (serialized === undefined || byteLength(serialized) > maximumBytes) {
    throw new TypeError(`${label} exceeds its ${maximumBytes}-byte bound.`);
  }
  return JSON.parse(serialized);
}

export function createLookupProgressStart(
  mode: 'fast' | 'deep',
  rawSources: readonly LookupProgressSource[],
): LookupProgressStartEvent {
  const planned = sources(rawSources);
  return Object.freeze({
    schema: LOOKUP_PROGRESS_SCHEMA,
    version: LOOKUP_PROGRESS_VERSION,
    event: 'start',
    sequence: 0,
    mode,
    sources: Object.freeze(planned),
    persistence: 'prohibited',
  });
}

export function createLookupProgressSource(
  sequenceValue: number,
  sourceValue: LookupProgressSource,
  state: LookupProgressState,
  fragment: unknown,
  options: Readonly<{ complete?: boolean; truncated?: boolean }> = {},
): LookupProgressSourceEvent {
  const normalizedSequence = sequence(sequenceValue);
  if (normalizedSequence === 0 || !SOURCE_STATES.has(state)) {
    throw new TypeError('Lookup source event sequence or state is invalid.');
  }
  return Object.freeze({
    schema: LOOKUP_PROGRESS_SCHEMA,
    version: LOOKUP_PROGRESS_VERSION,
    event: 'source',
    sequence: normalizedSequence,
    source: source(sourceValue),
    state,
    complete: options.complete === true,
    truncated: options.truncated === true,
    fragment: cloneBounded(fragment, MAX_LOOKUP_PROGRESS_FRAGMENT_BYTES, 'Lookup progress fragment'),
    persistence: 'prohibited',
  });
}

export function createLookupProgressFinal(
  sequenceValue: number,
  rawSources: readonly LookupProgressSource[],
  result: unknown,
): LookupProgressFinalEvent {
  const normalizedSequence = sequence(sequenceValue);
  if (normalizedSequence < 2) throw new TypeError('Lookup final event sequence is invalid.');
  return Object.freeze({
    schema: LOOKUP_PROGRESS_SCHEMA,
    version: LOOKUP_PROGRESS_VERSION,
    event: 'final',
    sequence: normalizedSequence,
    sources: Object.freeze(sources(rawSources)),
    result: cloneBounded(result, MAX_LOOKUP_PROGRESS_FINAL_BYTES, 'Final Lookup result'),
    persistence: 'authoritative_after_validation',
  });
}

export function parseLookupProgressEvent(raw: unknown): LookupProgressEvent {
  const value = record(raw);
  if (!value
    || value.schema !== LOOKUP_PROGRESS_SCHEMA
    || value.version !== LOOKUP_PROGRESS_VERSION) {
    throw new TypeError('Lookup progress event uses an unsupported contract.');
  }
  if (value.event === 'start') {
    exactKeys(value, ['schema', 'version', 'event', 'sequence', 'mode', 'sources', 'persistence'], 'Lookup start event');
    if (sequence(value.sequence) !== 0
      || !['fast', 'deep'].includes(String(value.mode))
      || value.persistence !== 'prohibited') {
      throw new TypeError('Lookup start event is invalid.');
    }
    return createLookupProgressStart(value.mode as 'fast' | 'deep', sources(value.sources));
  }
  if (value.event === 'source') {
    exactKeys(value, [
      'schema', 'version', 'event', 'sequence', 'source', 'state',
      'complete', 'truncated', 'fragment', 'persistence',
    ], 'Lookup source event');
    if (typeof value.complete !== 'boolean'
      || typeof value.truncated !== 'boolean'
      || value.persistence !== 'prohibited'
      || typeof value.state !== 'string'
      || !SOURCE_STATES.has(value.state)) {
      throw new TypeError('Lookup source event is invalid.');
    }
    return createLookupProgressSource(
      sequence(value.sequence),
      source(value.source),
      value.state as LookupProgressState,
      value.fragment,
      { complete: value.complete, truncated: value.truncated },
    );
  }
  if (value.event === 'final') {
    exactKeys(value, ['schema', 'version', 'event', 'sequence', 'sources', 'result', 'persistence'], 'Lookup final event');
    if (value.persistence !== 'authoritative_after_validation') {
      throw new TypeError('Lookup final event is invalid.');
    }
    return createLookupProgressFinal(sequence(value.sequence), sources(value.sources), value.result);
  }
  throw new TypeError('Lookup progress event type is invalid.');
}

export function encodeLookupProgressEvent(event: LookupProgressEvent): string {
  return `${JSON.stringify(parseLookupProgressEvent(event))}\n`;
}

export function createLookupProgressReducer(options: LookupProgressReducerOptions) {
  if (typeof options.validateFinalResult !== 'function') {
    throw new TypeError('Lookup progress reducer requires a final-result validator.');
  }
  let planned: LookupProgressSource[] = [];
  let mode: 'fast' | 'deep' | null = null;
  let expectedSequence = 0;
  let finalResult: unknown = null;
  let finalReceived = false;
  const settled = new Map<LookupProgressSource, LookupProgressSettledSource>();

  function apply(rawEvent: unknown): LookupProgressSnapshot {
    const event = parseLookupProgressEvent(rawEvent);
    if (event.sequence !== expectedSequence) {
      throw new TypeError(`Lookup progress sequence ${event.sequence} arrived while ${expectedSequence} was required.`);
    }
    if (event.event === 'start') {
      if (mode !== null) throw new TypeError('Lookup progress stream started more than once.');
      mode = event.mode;
      planned = [...event.sources];
    } else if (event.event === 'source') {
      if (mode === null || finalReceived || !planned.includes(event.source) || settled.has(event.source)) {
        throw new TypeError('Lookup source event is duplicate, unplanned, or out of order.');
      }
      settled.set(event.source, Object.freeze({
        source: event.source,
        state: event.state,
        complete: event.complete,
        truncated: event.truncated,
        fragment: cloneBounded(event.fragment, MAX_LOOKUP_PROGRESS_FRAGMENT_BYTES, 'Lookup progress fragment'),
      }));
    } else {
      if (mode === null || finalReceived
        || event.sources.length !== planned.length
        || event.sources.some((item, index) => item !== planned[index])
        || settled.size !== planned.length) {
        throw new TypeError('Final Lookup event arrived before every planned source settled.');
      }
      const settledSources = planned.map((item) => settled.get(item)).filter(
        (item): item is LookupProgressSettledSource => Boolean(item),
      );
      if (!options.validateFinalResult(event.result, settledSources)) {
        throw new TypeError('Final Lookup result failed its ordinary response validator.');
      }
      finalResult = cloneBounded(event.result, MAX_LOOKUP_PROGRESS_FINAL_BYTES, 'Final Lookup result');
      finalReceived = true;
    }
    expectedSequence += 1;
    return snapshot();
  }

  function snapshot(): LookupProgressSnapshot {
    return Object.freeze({
      started: mode !== null,
      mode,
      plannedSources: Object.freeze([...planned]),
      settledSources: Object.freeze(
        planned.map((item) => settled.get(item)).filter(
          (item): item is LookupProgressSettledSource => Boolean(item),
        ),
      ),
      finalReceived,
      persistable: false,
    });
  }

  function finish(): unknown {
    if (!finalReceived) {
      throw new TypeError('Lookup progress stream ended before a validated final result.');
    }
    return cloneBounded(finalResult, MAX_LOOKUP_PROGRESS_FINAL_BYTES, 'Final Lookup result');
  }

  return Object.freeze({ apply, snapshot, finish });
}

export function createLookupProgressNdjsonDecoder(
  onEvent: (event: LookupProgressEvent) => void,
) {
  if (typeof onEvent !== 'function') throw new TypeError('NDJSON decoder requires an event consumer.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  let pendingBytes = 0;
  let totalBytes = 0;
  let eventCount = 0;

  function consumeLine(line: string): void {
    if (!line) return;
    eventCount += 1;
    if (eventCount > MAX_LOOKUP_PROGRESS_EVENTS) {
      throw new TypeError('Lookup progress stream contains too many events.');
    }
    let parsed: unknown;
    try {
      // The ordinary result keeps its original limits after decoding. Allow
      // only the fixed progress envelope overhead around that same document.
      scanBoundedJson(line, {
        maximumDepth: MAX_BOUNDED_JSON_DEPTH + 1,
        maximumKeys: MAX_BOUNDED_JSON_KEYS + 8,
        maximumValues: MAX_BOUNDED_JSON_VALUES + MAX_LOOKUP_PROGRESS_SOURCES + 16,
      });
      parsed = JSON.parse(line);
    } catch {
      throw new TypeError('Lookup progress stream contains malformed JSON.');
    }
    onEvent(parseLookupProgressEvent(parsed));
  }

  function push(chunk: Uint8Array): void {
    if (!(chunk instanceof Uint8Array)) throw new TypeError('NDJSON chunks must be byte arrays.');
    totalBytes += chunk.byteLength;
    if (totalBytes > MAX_LOOKUP_PROGRESS_STREAM_BYTES) {
      throw new TypeError('Lookup progress stream exceeds its total byte bound.');
    }
    // Count incoming bytes once, before decoding or accumulation. LF cannot
    // occur inside a valid UTF-8 sequence; the fatal decoder still receives
    // every byte, including framing, so chunk boundaries cannot hide errors.
    for (let start = 0; start < chunk.length;) {
      const newline = chunk.indexOf(10, start);
      const end = newline < 0 ? chunk.length : newline;
      pendingBytes += end - start;
      const maximum = MAX_LOOKUP_PROGRESS_FINAL_BYTES + MAX_LOOKUP_PROGRESS_FRAGMENT_BYTES;
      const trailingCr = end > start ? chunk[end - 1] === 13 : pending.endsWith('\r');
      if (pendingBytes > maximum + (trailingCr ? 1 : 0)) {
        throw new TypeError('Lookup progress line exceeds its byte bound.');
      }
      const decoded = decoder.decode(chunk.subarray(start, end + (newline < 0 ? 0 : 1)), { stream: true });
      pending += newline < 0 ? decoded : decoded.slice(0, -1);
      if (newline >= 0) {
        consumeLine(pending.replace(/\r$/u, ''));
        pending = '';
        pendingBytes = 0;
      }
      start = end + 1;
    }
  }

  function finish(): void {
    pending += decoder.decode();
    if (pending) consumeLine(pending.replace(/\r$/u, ''));
    pending = '';
    pendingBytes = 0;
  }

  return Object.freeze({ push, finish });
}

export type {
  LookupProgressEvent,
  LookupProgressFinalEvent,
  LookupProgressReducerOptions,
  LookupProgressSettledSource,
  LookupProgressSnapshot,
  LookupProgressSource,
  LookupProgressSourceEvent,
  LookupProgressStartEvent,
  LookupProgressState,
};
