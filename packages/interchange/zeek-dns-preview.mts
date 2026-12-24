import { parseBoundedJson } from '../analysis/bounded-json.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { array, enumeration, exact, integer } from '../evidence/artifact-structure.mts';

export const MAX_ZEEK_DNS_BYTES = 384 * 1024;
const MAX_ROW_BYTES = 16 * 1024;
const MAX_ROWS = 500;
const MAX_DISPLAY_ROWS = 40;
export const MAX_ZEEK_COHORT_HOSTNAMES = 20;
export const MAX_ZEEK_COHORT_EXAMPLE_ROWS = 20;
const MAX_SENSOR_LABEL = 80;
const MAX_SENSORS = 12;
const MAX_COUNT_KINDS = 16;
// Illustrative detail is trimmed in these steps until the compact result fits
// the reader's byte budget. Totals and omission counts are never trimmed.
const EXAMPLE_BUDGET_STEPS = [MAX_ZEEK_COHORT_EXAMPLE_ROWS, 10, 5, 2, 0] as const;
const SENSOR_BUDGET_STEPS = [MAX_SENSORS, 6, 3, 0] as const;
export const DNS_EXPOSURE_REPLAY_SCHEMA = 'whoisleuth.dns-exposure-replay';
export const DNS_EXPOSURE_REPLAY_VERSION = 1;
export const MAX_DNS_EXPOSURE_REPLAY_BYTES = 96 * 1024;
const QUESTION_TYPES: Readonly<Record<number, string>> = {
  1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT',
  28: 'AAAA', 33: 'SRV', 64: 'SVCB', 65: 'HTTPS', 257: 'CAA',
};
const RESPONSE_CODES: Readonly<Record<number, string>> = {
  0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED',
};

export type ZeekDnsSelection = Readonly<{ hostname: string; start?: string; end?: string }>;
type ZeekDnsRow = Readonly<{
  line: number;
  eventAt: string;
  questionType: string | null;
  responseCode: string | null;
  answerCount: number | null;
  truncated: boolean;
}>;
type ReadableZeekRow = ZeekDnsRow & Readonly<{ query: string; sensor: string | null; sensorUnreadable: boolean }>;

function exactHostname(value: unknown): string {
  return typeof value === 'string' && value.length <= 254 && !/[\\/:@?#%\s]/u.test(value)
    ? normalizeDomain(value) : '';
}

function code(value: unknown, maximum: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum ? value : null;
}

function readExcerptText(bytes: Uint8Array): string {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ZEEK_DNS_BYTES) throw new TypeError('Choose a non-empty Zeek DNS JSONL excerpt of at most 384 KiB.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new TypeError('The selected excerpt must be UTF-8 JSON Lines.'); }
}

function timeWindow(startValue: unknown, endValue: unknown, required: boolean) {
  const start = normalizeExplicitIsoTimestamp(startValue);
  const end = normalizeExplicitIsoTimestamp(endValue);
  if ((required || startValue || endValue) && (!start || !end || start > end)) {
    throw new TypeError(required
      ? 'Enter both time limits as ISO timestamps with offsets, in chronological order.'
      : 'Enter both time limits as ISO timestamps with offsets, in chronological order, or leave both empty.');
  }
  return { start, end };
}

function validSensorLabel(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= MAX_SENSOR_LABEL
    && value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value);
}

/** Optional Zeek log-extension column; an unusable label is reported, never guessed. */
function sensorLabel(row: Record<string, unknown>): Readonly<{ sensor: string | null; unreadable: boolean }> {
  if (row._system_name === undefined) return { sensor: null, unreadable: false };
  return validSensorLabel(row._system_name) ? { sensor: row._system_name, unreadable: false } : { sensor: null, unreadable: true };
}

/**
 * The one canonical reader for both previews: bounded rows, strict field types,
 * and only the projected fields leave it. Answer strings, endpoints, ports and
 * connection identifiers are read for type only and never returned.
 */
function readZeekRows(raw: string, visit: (row: ReadableZeekRow) => void) {
  let read = 0, unreadable = 0;
  for (let offset = 0, lineNumber = 1; offset < raw.length; lineNumber++) {
    const next = raw.indexOf('\n', offset);
    const line = raw.slice(offset, next === -1 ? raw.length : next);
    offset = next === -1 ? raw.length : next + 1;
    if (!line.trim()) continue;
    if (++read > MAX_ROWS) throw new TypeError('Limit the selected Zeek excerpt to 500 non-empty rows.');
    try {
      const value = parseBoundedJson(line, { maximumBytes: MAX_ROW_BYTES, limits: {
        maximumDepth: 8, maximumKeys: 256, maximumValues: 512, maximumContainerItems: 128,
      } });
      if (!value || typeof value !== 'object' || Array.isArray(value)) { unreadable++; continue; }
      const row = value as Record<string, unknown>;
      const query = exactHostname(row.query);
      const observed = typeof row.ts === 'number' ? Math.floor(row.ts * 1_000) : NaN;
      const questionCode = code(row.qtype, 65_535), responseCode = code(row.rcode, 4_095);
      if (!query || !Number.isSafeInteger(observed) || observed < 0 || observed > 253_402_300_799_999
        || (row.qtype !== undefined && questionCode === null)
        || (row.rcode !== undefined && responseCode === null)
        || (row.TC !== undefined && typeof row.TC !== 'boolean')
        || (row.answers !== undefined && (!Array.isArray(row.answers) || !row.answers.every(answer => typeof answer === 'string')))) {
        unreadable++;
        continue;
      }
      const sensor = sensorLabel(row);
      visit({
        line: lineNumber, query, eventAt: new Date(observed).toISOString(),
        questionType: questionCode === null ? null : QUESTION_TYPES[questionCode] ?? `Type ${questionCode}`,
        responseCode: responseCode === null ? null : RESPONSE_CODES[responseCode] ?? `RCODE ${responseCode}`,
        answerCount: Array.isArray(row.answers) ? row.answers.length : null,
        truncated: row.TC === true,
        sensor: sensor.sensor, sensorUnreadable: sensor.unreadable,
      });
    } catch { unreadable++; }
  }
  if (!read) throw new TypeError('The selected excerpt has no JSONL rows.');
  return { read, unreadable };
}

/** Read a bounded JSONL excerpt, not an infrastructure import or a DNS verdict. */
export function previewZeekDns(bytes: Uint8Array, selection: ZeekDnsSelection) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ZEEK_DNS_BYTES) throw new TypeError('Choose a non-empty Zeek DNS JSONL excerpt of at most 384 KiB.');
  const hostname = exactHostname(selection.hostname);
  if (!hostname) throw new TypeError('The saved Lookup must supply an exact observed hostname.');
  const { start, end } = timeWindow(selection.start, selection.end, false);
  const raw = readExcerptText(bytes);
  const rows: ZeekDnsRow[] = [];
  let outOfScope = 0, omitted = 0;
  const { read, unreadable } = readZeekRows(raw, row => {
    if (row.query !== hostname || (start && row.eventAt < start) || (end && row.eventAt > end)) { outOfScope++; return; }
    if (rows.length >= MAX_DISPLAY_ROWS) { omitted++; return; }
    rows.push({ line: row.line, eventAt: row.eventAt, questionType: row.questionType,
      responseCode: row.responseCode, answerCount: row.answerCount, truncated: row.truncated });
  });
  return { hostname, start, end, rows, counts: { read, outOfScope, unreadable, omitted } };
}

export type ZeekDnsPreview = ReturnType<typeof previewZeekDns>;

export type ZeekDnsCohortSelection = Readonly<{ hostnames: readonly unknown[]; start: unknown; end: unknown }>;
type ValueCount = Readonly<{ value: string; rows: number }>;

const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const tally = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
const sortedCounts = (counts: Map<string, number>): ValueCount[] => [...counts.entries()]
  .sort(([left], [right]) => compare(left, right))
  .map(([value, rows]) => ({ value, rows }));

export const DNS_EXPOSURE_REPLAY_LIMITATIONS = Object.freeze([
  'Counts are excerpt rows, not people, devices, visits or sessions. One lookup can appear in several rows and one row can serve several clients.',
  'A hostname with no matching row was not seen in the examined rows of this excerpt and window. That is not evidence that nobody was exposed.',
  'A DNS question or answer is not a page visit, sign-in, credential entry, compromise or common operator. DNS rows never show which URL path was requested.',
  'Sensor names come from an optional log-extension column and are kept only for cohort rows. Rows without one have unknown collection points; coverage is limited to the supplied excerpt.',
  'Client identifiers, addresses, ports, connection identifiers, answer strings, unrelated rows and their sensors and times are dropped from this result. Illustrative examples and tallies are bounded; omitted counts are reported. The supplied file is not retained.',
] as const);

type CohortExample = Readonly<{ eventAt: string; questionType: string | null; responseCode: string | null;
  answerCount: number | null; truncated: boolean; sensor: string | null }>;
type CohortGroup = { rows: number; firstAt: string; lastAt: string; questionTypes: Map<string, number>;
  responseCodes: Map<string, number>; answers: { recorded: number; empty: number; notRecorded: number }; truncated: number;
  sensors: Map<string, number>; sensorNotRecorded: number; examples: CohortExample[]; examplesOmitted: number };
type SightingState = 'not_seen_in_examined_rows' | 'seen_in_examined_rows';

/**
 * Replay an explicitly selected hostname cohort over a bounded excerpt and an
 * explicit time window. Only exact query names count; subdomains are separate.
 * The result is minimised: aggregate rows per hostname with bounded examples.
 */
export function replayZeekDnsCohort(bytes: Uint8Array, selection: ZeekDnsCohortSelection) {
  if (!Array.isArray(selection.hostnames) || !selection.hostnames.length || selection.hostnames.length > MAX_ZEEK_COHORT_HOSTNAMES) {
    throw new TypeError(`Select 1 to ${MAX_ZEEK_COHORT_HOSTNAMES} exact hostnames for the replay cohort.`);
  }
  const cohort = selection.hostnames.map(exactHostname);
  if (cohort.some(value => !value)) throw new TypeError('Each cohort entry must be an exact hostname without a path, port or address.');
  if (new Set(cohort).size !== cohort.length) throw new TypeError('Cohort hostnames must be unique.');
  const { start, end } = timeWindow(selection.start, selection.end, true) as { start: string; end: string };
  const raw = readExcerptText(bytes);
  const selected = new Set(cohort);
  const groups = new Map<string, CohortGroup>();
  // Excerpt-wide accounting is counts only: no label or time from an unselected row is kept.
  let examined = 0, outsideWindow = 0, unrelated = 0, sensorRecordedRows = 0, coverageSensorNotRecorded = 0, sensorUnreadable = 0;
  const { read, unreadable } = readZeekRows(raw, row => {
    if (row.eventAt < start || row.eventAt > end) { outsideWindow++; return; }
    examined++;
    if (row.sensorUnreadable) sensorUnreadable++;
    if (row.sensor) sensorRecordedRows++; else coverageSensorNotRecorded++;
    if (!selected.has(row.query)) { unrelated++; return; }
    let group = groups.get(row.query);
    if (!group) groups.set(row.query, group = { rows: 0, firstAt: row.eventAt, lastAt: row.eventAt, questionTypes: new Map(),
      responseCodes: new Map(), answers: { recorded: 0, empty: 0, notRecorded: 0 }, truncated: 0,
      sensors: new Map(), sensorNotRecorded: 0, examples: [], examplesOmitted: 0 });
    group.rows++;
    if (row.eventAt < group.firstAt) group.firstAt = row.eventAt;
    if (row.eventAt > group.lastAt) group.lastAt = row.eventAt;
    tally(group.questionTypes, row.questionType ?? 'not recorded');
    tally(group.responseCodes, row.responseCode ?? 'not recorded');
    if (row.answerCount === null) group.answers.notRecorded++;
    else if (row.answerCount === 0) group.answers.empty++;
    else group.answers.recorded++;
    if (row.truncated) group.truncated++;
    if (row.sensor) tally(group.sensors, row.sensor); else group.sensorNotRecorded++;
    if (group.examples.length < MAX_ZEEK_COHORT_EXAMPLE_ROWS) group.examples.push({ eventAt: row.eventAt, questionType: row.questionType,
      responseCode: row.responseCode, answerCount: row.answerCount, truncated: row.truncated, sensor: row.sensor });
    else group.examplesOmitted++;
  });
  const build = (exampleLimit: number, sensorLimit: number) => {
    const sightings = [...cohort].sort(compare).map(hostname => {
      const group = groups.get(hostname);
      if (!group) return { hostname, state: 'not_seen_in_examined_rows' as SightingState,
        rows: 0, firstAt: null as string | null, lastAt: null as string | null,
        questionTypes: [] as ValueCount[], questionTypesOmitted: 0, responseCodes: [] as ValueCount[], responseCodesOmitted: 0,
        answers: { recorded: 0, empty: 0, notRecorded: 0 }, truncatedRows: 0,
        sensors: [] as ValueCount[], sensorsOmitted: 0, sensorNotRecordedRows: 0, examples: [] as CohortExample[], examplesOmitted: 0 };
      const groupSensors = sortedCounts(group.sensors), questionTypes = sortedCounts(group.questionTypes), responseCodes = sortedCounts(group.responseCodes);
      const listedSensors = new Set(groupSensors.slice(0, sensorLimit).map(item => item.value));
      // An example names only a sensor that is also listed, so no trimmed label survives in an example.
      const examples = [...group.examples].sort((left, right) => compare(left.eventAt, right.eventAt)).slice(0, exampleLimit)
        .map(example => example.sensor && listedSensors.has(example.sensor) ? example : { ...example, sensor: null });
      return { hostname, state: 'seen_in_examined_rows' as SightingState,
        rows: group.rows, firstAt: group.firstAt as string | null, lastAt: group.lastAt as string | null,
        questionTypes: questionTypes.slice(0, MAX_COUNT_KINDS), questionTypesOmitted: Math.max(0, questionTypes.length - MAX_COUNT_KINDS),
        responseCodes: responseCodes.slice(0, MAX_COUNT_KINDS), responseCodesOmitted: Math.max(0, responseCodes.length - MAX_COUNT_KINDS),
        answers: group.answers, truncatedRows: group.truncated, sensors: groupSensors.slice(0, sensorLimit),
        sensorsOmitted: Math.max(0, groupSensors.length - sensorLimit), sensorNotRecordedRows: group.sensorNotRecorded,
        examples, examplesOmitted: group.rows - examples.length };
    });
    return {
      schema: DNS_EXPOSURE_REPLAY_SCHEMA as typeof DNS_EXPOSURE_REPLAY_SCHEMA,
      version: DNS_EXPOSURE_REPLAY_VERSION as typeof DNS_EXPOSURE_REPLAY_VERSION,
      unit: 'rows' as const,
      window: { start, end },
      cohort: [...cohort].sort(compare),
      coverage: { rowsRead: read, rowsExamined: examined, sensorRecordedRows, sensorNotRecordedRows: coverageSensorNotRecorded },
      exclusions: { unreadableRows: unreadable, outsideWindowRows: outsideWindow, unrelatedHostnameRows: unrelated,
        unreadableSensorLabels: sensorUnreadable },
      sightings,
      limitations: [...DNS_EXPOSURE_REPLAY_LIMITATIONS] as string[],
    };
  };
  for (const exampleLimit of EXAMPLE_BUDGET_STEPS) for (const sensorLimit of SENSOR_BUDGET_STEPS) {
    const result = build(exampleLimit, sensorLimit);
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength <= MAX_DNS_EXPOSURE_REPLAY_BYTES) return result;
  }
  throw new TypeError('The replay result cannot fit its bounded export. Choose fewer hostnames.');
}

/** The exact compact bytes a download contains; the reader admits this form. */
export function serialiseDnsExposureReplay(result: DnsExposureReplay): string {
  return JSON.stringify(result);
}

export type DnsExposureReplay = ReturnType<typeof replayZeekDnsCohort>;

function time(value: unknown, label: string, nullable = false): string | null {
  if (nullable && value === null) return null;
  const normalised = normalizeExplicitIsoTimestamp(value);
  if (!normalised || normalised !== value) throw new TypeError(`${label} must be a canonical UTC timestamp.`);
  return normalised;
}

const CODE_VALUE = /^(?:[A-Z]{1,10}|Type \d{1,5}|RCODE \d{1,4}|not recorded)$/u;

function counts(value: unknown, label: string, maximum: number, total: number, valid: (value: string) => boolean = validSensorLabel): ValueCount[] {
  const items = array(value, label, maximum).map(raw => {
    const item = exact(raw, ['value', 'rows'], label);
    if (typeof item.value !== 'string' || !valid(item.value)) throw new TypeError(`${label} has an invalid value.`);
    return { value: item.value, rows: integer(item.rows, label, 1, total) };
  });
  if (items.some((item, index) => index > 0 && compare(items[index - 1]!.value, item.value) >= 0)) throw new TypeError(`${label} must be unique and ordered.`);
  return items;
}

function optionalSensor(value: unknown): string | null {
  if (value === null) return null;
  if (!validSensorLabel(value)) throw new TypeError('Retained example sensor is invalid.');
  return value;
}

type ExampleCheck = Readonly<{ rows: number; firstAt: string | null; lastAt: string | null; examples: readonly CohortExample[]; examplesOmitted: number;
  questionTypes: readonly ValueCount[]; questionTypesOmitted: number; responseCodes: readonly ValueCount[]; responseCodesOmitted: number;
  answers: Readonly<{ recorded: number; empty: number; notRecorded: number }>; truncatedRows: number; sensors: readonly ValueCount[];
  sensorsOmitted: number; sensorNotRecordedRows: number }>;

/**
 * Retained example rows are real rows of this sighting. One budget applies to
 * every summary: whatever the retained rows do not show must be carried by the
 * omitted rows, each of which is one row of one kind with one time. Omitted-kind
 * counts are kinds, not rows, and each needs at least one omitted row unless a
 * retained row already shows it. The writer drops a trimmed sensor name from an
 * example, so an unnamed example may be an unlisted sensor or an unnamed row.
 */
function assertExamplesConsistent(item: ExampleCheck): void {
  const fail = (detail: string) => { throw new TypeError(`Sighting examples contradict its summary: ${detail}.`); };
  const omittedRows = item.examplesOmitted;
  const times = item.examples.map(example => example.eventAt);
  if (times.some((value, index) => index > 0 && compare(times[index - 1]!, value) > 0)) fail('examples are not in time order');
  if (item.rows === 1 && item.firstAt !== item.lastAt) fail('one row cannot span a time range');
  if (item.rows > 0) {
    // An extremum not shown by a retained row needs its own omitted row.
    const missingExtrema = !times.length ? (item.firstAt === item.lastAt ? 1 : 2)
      : (item.firstAt !== times[0] ? 1 : 0) + (item.lastAt !== times.at(-1) ? 1 : 0);
    if (missingExtrema > omittedRows) fail('the time range needs more omitted rows than exist');
  }
  const tally = (values: readonly string[]) => { const map = new Map<string, number>(); for (const value of values) map.set(value, (map.get(value) ?? 0) + 1); return map; };
  const kindsFit = (derived: Map<string, number>, listed: readonly ValueCount[], omittedKinds: number) => {
    const byValue = new Map(listed.map(entry => [entry.value, entry.rows]));
    let deficit = 0, unlistedSeen = 0;
    for (const [value, rows] of derived) {
      const total = byValue.get(value);
      if (total === undefined) unlistedSeen++;
      else if (rows > total) return false;
    }
    for (const [value, total] of byValue) deficit += total - (derived.get(value) ?? 0);
    return unlistedSeen <= omittedKinds && deficit + (omittedKinds - unlistedSeen) <= omittedRows;
  };
  if (!kindsFit(tally(item.examples.map(example => example.questionType ?? 'not recorded')), item.questionTypes, item.questionTypesOmitted)) fail('question types');
  if (!kindsFit(tally(item.examples.map(example => example.responseCode ?? 'not recorded')), item.responseCodes, item.responseCodesOmitted)) fail('response codes');
  const answers = { recorded: item.examples.filter(example => example.answerCount !== null && example.answerCount > 0).length,
    empty: item.examples.filter(example => example.answerCount === 0).length, notRecorded: item.examples.filter(example => example.answerCount === null).length };
  for (const key of ['recorded', 'empty', 'notRecorded'] as const)
    if (answers[key] > item.answers[key] || item.answers[key] - answers[key] > omittedRows) fail('answer lists');
  const truncated = item.examples.filter(example => example.truncated).length;
  if (truncated > item.truncatedRows || item.truncatedRows - truncated > omittedRows
    || item.examples.length - truncated > item.rows - item.truncatedRows) fail('truncation');
  const named = tally(item.examples.flatMap(example => example.sensor ? [example.sensor] : []));
  const listedRows = item.sensors.reduce((total, entry) => total + entry.rows, 0);
  let sensorDeficit = 0;
  for (const entry of item.sensors) {
    const retained = named.get(entry.value) ?? 0;
    if (retained > entry.rows) fail('a sensor appears in more retained rows than its count');
    sensorDeficit += entry.rows - retained;
  }
  const unnamed = item.examples.filter(example => example.sensor === null).length;
  if (sensorDeficit > omittedRows || unnamed > item.rows - listedRows) fail('sensors');
}

/**
 * Admit a previously minimised replay result, for example before an explicit
 * selection into a containment rehearsal. It accepts only the derived shape:
 * a document carrying any additional field, such as raw rows, is refused.
 */
export function readDnsExposureReplay(raw: unknown): DnsExposureReplay {
  const root = exact(raw, ['schema', 'version', 'unit', 'window', 'cohort', 'coverage', 'exclusions', 'sightings', 'limitations'], 'DNS exposure replay');
  if (root.schema !== DNS_EXPOSURE_REPLAY_SCHEMA || root.version !== DNS_EXPOSURE_REPLAY_VERSION || root.unit !== 'rows') throw new TypeError('Unsupported DNS exposure replay version.');
  const window = exact(root.window, ['start', 'end'], 'Replay window');
  const start = time(window.start, 'Replay window start')!, end = time(window.end, 'Replay window end')!;
  if (start > end) throw new TypeError('The replay window is not chronological.');
  const cohort = array(root.cohort, 'Replay cohort', MAX_ZEEK_COHORT_HOSTNAMES, 1).map(value => {
    const hostname = exactHostname(value);
    if (!hostname || hostname !== value) throw new TypeError('Replay cohort entries must be canonical hostnames.');
    return hostname;
  });
  if (cohort.some((value, index) => index > 0 && compare(cohort[index - 1]!, value) >= 0)) throw new TypeError('Replay cohort must be unique and ordered.');
  const coverage = exact(root.coverage, ['rowsRead', 'rowsExamined', 'sensorRecordedRows', 'sensorNotRecordedRows'], 'Replay coverage');
  const rowsRead = integer(coverage.rowsRead, 'Rows read', 1, MAX_ROWS);
  const rowsExamined = integer(coverage.rowsExamined, 'Rows examined', 0, rowsRead);
  const coverageResult = { rowsRead, rowsExamined,
    sensorRecordedRows: integer(coverage.sensorRecordedRows, 'Rows with sensor', 0, rowsExamined),
    sensorNotRecordedRows: integer(coverage.sensorNotRecordedRows, 'Rows without sensor', 0, rowsExamined) };
  if (coverageResult.sensorRecordedRows + coverageResult.sensorNotRecordedRows !== rowsExamined) throw new TypeError('Replay sensor accounting is inconsistent.');
  const exclusionInput = exact(root.exclusions, ['unreadableRows', 'outsideWindowRows', 'unrelatedHostnameRows', 'unreadableSensorLabels'], 'Replay exclusions');
  const exclusions = { unreadableRows: integer(exclusionInput.unreadableRows, 'Unreadable rows', 0, rowsRead),
    outsideWindowRows: integer(exclusionInput.outsideWindowRows, 'Rows outside window', 0, rowsRead),
    unrelatedHostnameRows: integer(exclusionInput.unrelatedHostnameRows, 'Unrelated rows', 0, rowsExamined),
    unreadableSensorLabels: integer(exclusionInput.unreadableSensorLabels, 'Unreadable sensor labels', 0, rowsExamined) };
  if (exclusions.unreadableRows + exclusions.outsideWindowRows + rowsExamined !== rowsRead) throw new TypeError('Replay row accounting is inconsistent.');
  let scoped = 0;
  const sightings = array(root.sightings, 'Replay sightings', MAX_ZEEK_COHORT_HOSTNAMES, 1).map((value, index) => {
    const item = exact(value, ['hostname', 'state', 'rows', 'firstAt', 'lastAt', 'questionTypes', 'questionTypesOmitted', 'responseCodes', 'responseCodesOmitted', 'answers', 'truncatedRows', 'sensors', 'sensorsOmitted', 'sensorNotRecordedRows', 'examples', 'examplesOmitted'], 'Replay sighting');
    if (item.hostname !== cohort[index]) throw new TypeError('Replay sightings must follow the cohort.');
    const state = enumeration(item.state, ['seen_in_examined_rows', 'not_seen_in_examined_rows'] as const, 'Sighting state');
    const rows = integer(item.rows, 'Sighting rows', 0, rowsExamined);
    scoped += rows;
    const firstAt = time(item.firstAt, 'First sighting', true), lastAt = time(item.lastAt, 'Last sighting', true);
    if ((state === 'seen_in_examined_rows') !== (rows > 0) || (rows > 0) !== (firstAt !== null) || (firstAt === null) !== (lastAt === null)
      || (firstAt && lastAt && (firstAt > lastAt || firstAt < start || lastAt > end))) throw new TypeError('Replay sighting state contradicts its rows.');
    const answers = exact(item.answers, ['recorded', 'empty', 'notRecorded'], 'Sighting answers');
    const answerCounts = { recorded: integer(answers.recorded, 'Recorded answers', 0, rows), empty: integer(answers.empty, 'Empty answers', 0, rows),
      notRecorded: integer(answers.notRecorded, 'Answers not recorded', 0, rows) };
    if (answerCounts.recorded + answerCounts.empty + answerCounts.notRecorded !== rows) throw new TypeError('Sighting answer accounting is inconsistent.');
    const examples = array(item.examples, 'Sighting examples', MAX_ZEEK_COHORT_EXAMPLE_ROWS).map(raw => {
      const example = exact(raw, ['eventAt', 'questionType', 'responseCode', 'answerCount', 'truncated', 'sensor'], 'Sighting example');
      const eventAt = time(example.eventAt, 'Example time')!;
      if (!firstAt || !lastAt || eventAt < firstAt || eventAt > lastAt) throw new TypeError('Example time is outside its sighting.');
      for (const field of [example.questionType, example.responseCode]) if (field !== null && (typeof field !== 'string' || field.length > 16 || !/^[A-Za-z0-9 ]+$/u.test(field))) throw new TypeError('Example code is invalid.');
      if (example.answerCount !== null) integer(example.answerCount, 'Example answer count', 0, 128);
      if (typeof example.truncated !== 'boolean') throw new TypeError('Example truncation is invalid.');
      return { eventAt, questionType: example.questionType as string | null, responseCode: example.responseCode as string | null,
        answerCount: example.answerCount as number | null, truncated: example.truncated, sensor: optionalSensor(example.sensor) };
    });
    const examplesOmitted = integer(item.examplesOmitted, 'Omitted examples', 0, rows);
    if (examples.length + examplesOmitted !== rows) throw new TypeError('Sighting example accounting is inconsistent.');
    const isCode = (value: string) => CODE_VALUE.test(value);
    const questionTypes = counts(item.questionTypes, 'Question types', MAX_COUNT_KINDS, rows, isCode);
    const questionTypesOmitted = integer(item.questionTypesOmitted, 'Omitted question types', 0, rows);
    const responseCodes = counts(item.responseCodes, 'Response codes', MAX_COUNT_KINDS, rows, isCode);
    const responseCodesOmitted = integer(item.responseCodesOmitted, 'Omitted response codes', 0, rows);
    const sensors = counts(item.sensors, 'Sighting sensors', MAX_SENSORS, rows);
    const sensorsOmitted = integer(item.sensorsOmitted, 'Omitted sighting sensors', 0, rows);
    const sensorNotRecordedRows = integer(item.sensorNotRecordedRows, 'Sighting rows without sensor', 0, rows);
    const sum = (values: readonly ValueCount[]) => values.reduce((total, value) => total + value.rows, 0);
    // A listed tally plus its omitted kinds must account for the rows: exactly when nothing
    // was trimmed, and with at least one row per omitted kind when something was.
    const accounted = (listed: number, omitted: number, base = 0) => omitted === 0 ? listed + base === rows : listed + base + omitted <= rows;
    if (!accounted(sum(questionTypes), questionTypesOmitted) || !accounted(sum(responseCodes), responseCodesOmitted)
      || !accounted(sum(sensors), sensorsOmitted, sensorNotRecordedRows)) throw new TypeError('Sighting tallies do not account for its rows.');
    const listedSensors = new Set(sensors.map(value => value.value));
    if (examples.some(example => example.sensor !== null && !listedSensors.has(example.sensor))) throw new TypeError('An example names a sensor that is not listed.');
    const truncatedRows = integer(item.truncatedRows, 'Truncated rows', 0, rows);
    assertExamplesConsistent({ rows, firstAt, lastAt, examples, examplesOmitted, questionTypes, questionTypesOmitted, responseCodes, responseCodesOmitted,
      answers: answerCounts, truncatedRows, sensors, sensorsOmitted, sensorNotRecordedRows });
    return { hostname: item.hostname as string, state, rows, firstAt, lastAt, questionTypes, questionTypesOmitted, responseCodes, responseCodesOmitted,
      answers: answerCounts, truncatedRows, sensors, sensorsOmitted, sensorNotRecordedRows, examples, examplesOmitted };
  });
  if (sightings.length !== cohort.length || scoped + exclusions.unrelatedHostnameRows !== rowsExamined) throw new TypeError('Replay sightings do not account for the examined rows.');
  // A row with an unreadable sensor label is counted as a row without a sensor name.
  if (exclusions.unreadableSensorLabels > coverageResult.sensorNotRecordedRows) throw new TypeError('Unreadable sensor labels exceed the rows without a sensor name.');
  if (sightings.reduce((total, item) => total + item.sensorNotRecordedRows, 0) > coverageResult.sensorNotRecordedRows
    || sightings.reduce((total, item) => total + item.rows - item.sensorNotRecordedRows, 0) > coverageResult.sensorRecordedRows) {
    throw new TypeError('Cohort sensor tallies exceed the examined rows.');
  }
  if (JSON.stringify(root.limitations) !== JSON.stringify(DNS_EXPOSURE_REPLAY_LIMITATIONS)) throw new TypeError('A replay result must retain its row, exposure and privacy limitations.');
  return { schema: DNS_EXPOSURE_REPLAY_SCHEMA, version: DNS_EXPOSURE_REPLAY_VERSION, unit: 'rows', window: { start, end }, cohort,
    coverage: coverageResult, exclusions, sightings, limitations: [...DNS_EXPOSURE_REPLAY_LIMITATIONS] };
}

/** Parse a selected replay file with fixed byte and structure bounds. */
export function parseDnsExposureReplay(text: string): DnsExposureReplay {
  return readDnsExposureReplay(parseBoundedJson(text, { label: 'DNS exposure replay', maximumBytes: MAX_DNS_EXPOSURE_REPLAY_BYTES }));
}
