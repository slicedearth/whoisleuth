import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ZEEK_DNS_BYTES, previewZeekDns } from '../packages/interchange/zeek-dns-preview.mts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';

const hostname = 'login.example.test';
const ts = Date.parse('2026-01-01T12:15:00Z') / 1000;
const encode = (text: string) => new TextEncoder().encode(text);
const jsonl = (...rows: unknown[]) => encode(rows.map(row => JSON.stringify(row)).join('\n'));

test('reads only the selected host and time while keeping Zeek reply and answer states distinct', () => {
  const base = { query: hostname.toUpperCase() + '.', ts, qtype: 1 };
  const result = previewZeekDns(jsonl(
    { ...base, rcode: 0, answers: ['private-answer.example.test'], 'id.orig_h': '192.0.2.91', 'id.resp_h': '192.0.2.92', uid: 'private-id' },
    { ...base, rcode: 3, answers: [] },
    { ...base, rcode: 0, answers: [], TC: true },
    { ...base, rcode: 0 },
    base,
    { ...base, query: 'example.test', rcode: 0 },
    { ...base, query: 'sibling.example.test', rcode: 0 },
    { ...base, ts: ts - 1, rcode: 0 },
    { ...base, query: 'login.example.test/not-a-host' },
    { ...base, rcode: '0' },
  ), { hostname, start: '2026-01-01T23:15:00+11:00', end: '2026-01-01T12:16:00Z' });
  assert.deepEqual(result.counts, { read: 10, outOfScope: 3, unreadable: 2, omitted: 0 });
  assert.deepEqual(result.rows.map(row => [row.responseCode, row.answerCount, row.truncated]), [
    ['NOERROR', 1, false], ['NXDOMAIN', 0, false], ['NOERROR', 0, true], ['NOERROR', null, false], [null, null, false],
  ]);
  assert.equal(result.rows[0]?.eventAt, '2026-01-01T12:15:00.000Z');
  assert.doesNotMatch(JSON.stringify(result), /private-|192\.0\.2|sibling/u);
});

test('caps rendering, rejects invalid selections and excludes unreadable or duplicate-key rows', () => {
  const row = { query: hostname, ts, rcode: 0 };
  const result = previewZeekDns(jsonl(...Array.from({ length: 41 }, () => row)), { hostname });
  assert.equal(result.rows.length, 40);
  assert.equal(result.counts.omitted, 1);
  assert.throws(() => previewZeekDns(jsonl(...Array.from({ length: 501 }, () => row)), { hostname }), /500/u);
  assert.throws(() => previewZeekDns(jsonl(row), { hostname, start: '2026-01-01T00:00:00Z' }), /both time limits/u);
  assert.throws(() => previewZeekDns(Uint8Array.of(0xff), { hostname }), /UTF-8/u);
  assert.throws(() => previewZeekDns(new Uint8Array(MAX_ZEEK_DNS_BYTES + 1), { hostname }), /384 KiB/u);
  const incomplete = previewZeekDns(encode('{"query":"login.example.test","ts":1,"ts":2}\nnot-json'), { hostname });
  assert.equal(incomplete.counts.unreadable, 2);
  assert.deepEqual(incomplete.rows, []);
});

test('uses the replay worker boundary, withholding raw fields and refusing oversized blobs before reading', async () => {
  const file = new Blob([jsonl({ query: hostname, ts, qtype: 28, rcode: 2, uid: 'unshared' })]);
  const response = await runLookupEvidenceReplayOperation({ kind: 'zeek', selection: { hostname }, file });
  assert.equal(response.kind, 'zeek');
  if (response.kind !== 'zeek') assert.fail('Expected bounded sensor rows.');
  assert.equal(response.result.rows[0]?.questionType, 'AAAA');
  assert.equal(response.result.rows[0]?.responseCode, 'SERVFAIL');
  assert.doesNotMatch(JSON.stringify(response), /unshared/u);
  const oversizedFile = Object.assign(new Blob([new Uint8Array(MAX_ZEEK_DNS_BYTES + 1)]), {
    arrayBuffer: () => assert.fail('An oversized blob must not be read.'),
  });
  const over = await runLookupEvidenceReplayOperation({ kind: 'zeek', selection: { hostname }, file: oversizedFile });
  assert.equal(over.kind, 'error');
  if (over.kind === 'error') assert.match(over.detail, /384 KiB/u);
});

import { MAX_DNS_EXPOSURE_REPLAY_BYTES, MAX_ZEEK_COHORT_HOSTNAMES, parseDnsExposureReplay, readDnsExposureReplay, replayZeekDnsCohort, serialiseDnsExposureReplay } from '../packages/interchange/zeek-dns-preview.mts';

const WINDOW = { start: '2026-01-01T12:00:00Z', end: '2026-01-01T12:30:00Z' };

test('cohort replay counts exact scoped rows per hostname within an explicit window and drops identifiers', () => {
  const result = replayZeekDnsCohort(jsonl(
    { query: hostname, ts, qtype: 1, rcode: 0, answers: ['192.0.2.50'], 'id.orig_h': '198.51.100.4', 'id.resp_h': '192.0.2.53', uid: 'Cclient', _system_name: 'sensor-a' },
    { query: hostname, ts: ts + 30, qtype: 28, rcode: 0, answers: [], _system_name: 'sensor-b' },
    { query: hostname, ts: ts + 60, rcode: 3 },
    { query: `sub.${hostname}`, ts, rcode: 0 },
    { query: 'campaign.example.test', ts: ts + 90, qtype: 1, rcode: 0, TC: true, _system_name: 'sensor-a' },
    { query: hostname, ts: ts + 7_200, rcode: 0 },
    { query: hostname, ts, _system_name: '\u0000bad' },
    'not-json',
  ), { hostnames: ['campaign.example.test', hostname.toUpperCase(), 'quiet.example.test'], ...WINDOW });
  assert.equal(result.unit, 'rows');
  assert.deepEqual(result.cohort, ['campaign.example.test', hostname, 'quiet.example.test']);
  assert.deepEqual(result.sightings.map(item => [item.hostname, item.state, item.rows]), [
    ['campaign.example.test', 'seen_in_examined_rows', 1], [hostname, 'seen_in_examined_rows', 4], ['quiet.example.test', 'not_seen_in_examined_rows', 0],
  ]);
  const login = result.sightings[1]!;
  assert.deepEqual(login.answers, { recorded: 1, empty: 1, notRecorded: 2 });
  assert.deepEqual(login.sensors, [{ value: 'sensor-a', rows: 1 }, { value: 'sensor-b', rows: 1 }]);
  assert.equal(login.sensorNotRecordedRows, 2);
  assert.deepEqual(result.exclusions, { unreadableRows: 1, outsideWindowRows: 1, unrelatedHostnameRows: 1, unreadableSensorLabels: 1 });
  assert.equal(result.coverage.rowsRead, 8);
  assert.equal(result.coverage.rowsExamined, 6);
  // The unrelated campaign row is in the cohort here; its sensor counts. Excerpt-wide coverage is counts only.
  assert.deepEqual(result.coverage, { rowsRead: 8, rowsExamined: 6, sensorRecordedRows: 3, sensorNotRecordedRows: 3 });
  assert.equal(result.sightings[0]?.truncatedRows, 1);
  assert.doesNotMatch(JSON.stringify(result), /192\.0\.2|198\.51|Cclient|sub\.login/u);
  // The minimised result reads back exactly; any extra field or broken accounting is refused.
  assert.deepEqual(parseDnsExposureReplay(JSON.stringify(result)), result);
  assert.throws(() => readDnsExposureReplay({ ...result, rows: [] }), /structure/u);
  assert.throws(() => readDnsExposureReplay({ ...result, exclusions: { ...result.exclusions, unreadableRows: 0 } }), /accounting/u);
  assert.throws(() => readDnsExposureReplay({ ...result, limitations: [] }), /limitations/u);
  assert.throws(() => readDnsExposureReplay({ ...result, sightings: result.sightings.map(item => ({ ...item, examples: item.examples.map(example => ({ ...example, sensor: 'x'.repeat(81) })) })) }), /sensor/u);
});

test('cohort replay requires a bounded unique cohort and a complete window, and caps examples', () => {
  const row = { query: hostname, ts, rcode: 0 };
  assert.throws(() => replayZeekDnsCohort(jsonl(row), { hostnames: [hostname], start: WINDOW.start, end: '' }), /both time limits/u);
  assert.throws(() => replayZeekDnsCohort(jsonl(row), { hostnames: [], ...WINDOW }), /1 to 20/u);
  assert.throws(() => replayZeekDnsCohort(jsonl(row), { hostnames: Array.from({ length: MAX_ZEEK_COHORT_HOSTNAMES + 1 }, (_, i) => `h${i}.example.test`), ...WINDOW }), /1 to 20/u);
  assert.throws(() => replayZeekDnsCohort(jsonl(row), { hostnames: [hostname, hostname], ...WINDOW }), /unique/u);
  assert.throws(() => replayZeekDnsCohort(jsonl(row), { hostnames: ['https://login.example.test/a'], ...WINDOW }), /exact hostname/u);
  const capped = replayZeekDnsCohort(jsonl(...Array.from({ length: 25 }, (_, i) => ({ ...row, ts: ts + i }))), { hostnames: [hostname], ...WINDOW });
  assert.equal(capped.sightings[0]?.examples.length, 20);
  assert.equal(capped.sightings[0]?.examplesOmitted, 5);
  assert.deepEqual(readDnsExposureReplay(structuredClone(capped)), capped);
});

test('cohort replay crosses the same worker boundary without returning raw fields', async () => {
  const file = new Blob([jsonl({ query: hostname, ts, qtype: 1, rcode: 0, answers: ['private-answer.example.test'], uid: 'unshared' })]);
  const response = await runLookupEvidenceReplayOperation({ kind: 'zeek_cohort', selection: { hostnames: [hostname], ...WINDOW }, file });
  assert.equal(response.kind, 'zeek_cohort');
  assert.doesNotMatch(JSON.stringify(response), /unshared|private-answer/u);
});

test('a sensor or time seen only on an unselected hostname never enters the result', () => {
  const result = replayZeekDnsCohort(jsonl(
    { query: hostname, ts, rcode: 0, _system_name: 'cohort-sensor' },
    { query: 'other.example.test', ts: ts + 5, rcode: 0, _system_name: 'off-cohort-sensor' },
  ), { hostnames: [hostname], ...WINDOW });
  const text = serialiseDnsExposureReplay(result);
  assert.doesNotMatch(text, /off-cohort-sensor|other\.example\.test/u);
  assert.equal(text.includes(new Date((ts + 5) * 1000).toISOString()), false);
  assert.deepEqual(result.coverage, { rowsRead: 2, rowsExamined: 2, sensorRecordedRows: 2, sensorNotRecordedRows: 0 });
});

test('a maximum supported excerpt fits the reader budget, reopens exactly and records what was trimmed', () => {
  const hosts = Array.from({ length: MAX_ZEEK_COHORT_HOSTNAMES }, (_, index) => `h${String(index).padStart(2, '0')}.example.test`);
  const rows = Array.from({ length: 500 }, (_, index) => ({ query: hosts[index % hosts.length], ts: ts + index, qtype: 1000 + Math.floor(index / 20), rcode: 6 + Math.floor(index / 20),
    answers: ['198.51.100.1'], TC: index % 2 === 0, _system_name: `sensor-${String(index).padStart(3, '0')}-${'x'.repeat(66)}` }));
  const result = replayZeekDnsCohort(jsonl(...rows), { hostnames: hosts, ...WINDOW });
  const text = serialiseDnsExposureReplay(result);
  assert.ok(new TextEncoder().encode(text).byteLength <= MAX_DNS_EXPOSURE_REPLAY_BYTES);
  assert.deepEqual(parseDnsExposureReplay(text), result);
  for (const sighting of result.sightings) {
    assert.equal(sighting.rows, 25);
    assert.equal(sighting.examples.length + sighting.examplesOmitted, sighting.rows);
    assert.equal(sighting.sensors.reduce((total, item) => total + item.rows, 0) + sighting.sensorNotRecordedRows <= sighting.rows, true);
    assert.ok(sighting.questionTypes.length <= 16 && sighting.questionTypes.length + sighting.questionTypesOmitted >= 16);
  }
  assert.ok(result.sightings.some(sighting => sighting.examplesOmitted > 5 || sighting.sensorsOmitted > 0), 'illustrative detail was trimmed and counted');
  assert.doesNotMatch(text, /198\.51\.100/u);
});

test('the reader refuses tallies that cannot come from the rows, including labels on a zero-row sighting', () => {
  const result = replayZeekDnsCohort(jsonl(
    { query: hostname, ts, qtype: 1, rcode: 0, _system_name: 'sensor-a' },
    { query: hostname, ts: ts + 1, qtype: 28, rcode: 3 },
  ), { hostnames: [hostname, 'quiet.example.test'], ...WINDOW });
  assert.deepEqual(readDnsExposureReplay(structuredClone(result)), result);
  const [seen, quiet] = result.sightings as [typeof result.sightings[number], typeof result.sightings[number]];
  const withSighting = (index: number, patch: Record<string, unknown>) => ({ ...result,
    sightings: result.sightings.map((item, position) => position === index ? { ...item, ...patch } : item) });
  assert.throws(() => readDnsExposureReplay(withSighting(1, { sensors: [{ value: 'phantom-sensor', rows: 1 }] })), /structure|account/u);
  assert.throws(() => readDnsExposureReplay(withSighting(1, { questionTypes: [{ value: 'A', rows: 1 }] })), /structure|account/u);
  assert.throws(() => readDnsExposureReplay(withSighting(0, { questionTypes: [{ value: 'A', rows: 1 }] })), /account/u);
  assert.throws(() => readDnsExposureReplay(withSighting(0, { sensors: [{ value: 'sensor-a', rows: 2 }] })), /account/u);
  assert.throws(() => readDnsExposureReplay(withSighting(0, { examples: seen.examples.map(example => ({ ...example, sensor: 'unlisted-sensor' })) })), /not listed/u);
  // A trimmed tally is consistent when its omitted kinds account for the remaining rows.
  assert.deepEqual(readDnsExposureReplay(withSighting(0, { questionTypes: [seen.questionTypes[0]], questionTypesOmitted: 1 })).sightings[0]?.questionTypesOmitted, 1);
  assert.equal(quiet.rows, 0);
});

test('the reader refuses summaries that contradict their own retained rows, labels or sensor accounting', () => {
  const result = replayZeekDnsCohort(jsonl({ query: hostname, ts, qtype: 1, rcode: 0, answers: [], TC: false, _system_name: 'sensor-a' }), { hostnames: [hostname], ...WINDOW });
  const [seen] = result.sightings as [typeof result.sightings[number]];
  assert.deepEqual(readDnsExposureReplay(structuredClone(result)), result);
  const withSighting = (patch: Record<string, unknown>) => ({ ...result, sightings: [{ ...seen, ...patch }] });
  // A false duration: one row cannot span a range, and the range must be the retained rows.
  assert.throws(() => readDnsExposureReplay(withSighting({ lastAt: '2026-01-01T12:20:00.000Z' })), /contradict/u);
  // An example contradicting the aggregate it is supposed to illustrate.
  const contrary = { ...seen.examples[0]!, responseCode: 'NXDOMAIN', answerCount: 2, truncated: true };
  assert.throws(() => readDnsExposureReplay(withSighting({ examples: [contrary] })), /contradict/u);
  // Label validity holds even when no example is kept to cross-check it.
  assert.throws(() => readDnsExposureReplay(withSighting({ sensors: [{ value: ' ', rows: 1 }], examples: [], examplesOmitted: 1 })), /invalid value/u);
  assert.throws(() => readDnsExposureReplay(withSighting({ questionTypes: [{ value: 'A <b>', rows: 1 }] })), /invalid value/u);
  // An unreadable sensor label is a row without a sensor name.
  assert.throws(() => readDnsExposureReplay({ ...result, exclusions: { ...result.exclusions, unreadableSensorLabels: 1 } }), /Unreadable sensor labels/u);
  // Real trimming stays admissible: examples dropped and sensor names omitted are counts, not contradictions.
  const trimmed = withSighting({ examples: [], examplesOmitted: 1, sensors: [], sensorsOmitted: 1 });
  assert.equal(readDnsExposureReplay(trimmed).sightings[0]?.examplesOmitted, 1);
});

test('every writer output over varied excerpts reopens unchanged through the stricter reader', () => {
  const hosts = ['a.example.test', 'b.example.test', 'c.example.test'];
  for (const size of [1, 2, 7, 23, 60, 180]) {
    const rows = Array.from({ length: size }, (_, index) => ({ query: hosts[index % 3], ts: ts + index * 3, qtype: [1, 28, 65, 999][index % 4], rcode: [0, 3, 2][index % 3],
      ...(index % 5 === 0 ? {} : { answers: index % 2 ? ['198.51.100.9'] : [] }), TC: index % 7 === 0,
      ...(index % 4 === 0 ? {} : { _system_name: index % 6 === 0 ? ' padded ' : `sensor-${index % 9}` }) }));
    const result = replayZeekDnsCohort(jsonl(...rows), { hostnames: hosts.slice(0, 2), ...WINDOW });
    assert.deepEqual(parseDnsExposureReplay(serialiseDnsExposureReplay(result)), result, `size ${size}`);
  }
});

test('one budget refuses trimmed summaries whose omitted rows cannot carry what the retained rows do not show', () => {
  const generate = (n: number) => replayZeekDnsCohort(jsonl(...Array.from({ length: n }, (_, i) => ({ query: hostname, ts: ts + i, qtype: 500 + i, rcode: 0, TC: false,
    answers: [], _system_name: `sensor-${100 + i}` }))), { hostnames: [hostname], ...WINDOW });
  const mutate = (n: number, change: (sighting: Record<string, unknown> & { examples: Record<string, unknown>[] }) => void) => {
    const result = generate(n);
    assert.deepEqual(readDnsExposureReplay(structuredClone(result)), result, `the unmodified ${n}-row output is admissible`);
    const copy = structuredClone(result) as unknown as { sightings: (Record<string, unknown> & { examples: Record<string, unknown>[] })[] };
    change(copy.sightings[0]!);
    return copy;
  };
  // n=17: every row kept, one omitted kind; a retained MX makes two unlisted kinds and leaves one listed kind unshown.
  assert.throws(() => readDnsExposureReplay(mutate(17, sighting => { sighting.examples[0]!.questionType = 'MX'; })), /question types/u);
  // n=21: 20 untruncated rows kept, one omitted, yet all 21 rows claimed truncated.
  assert.throws(() => readDnsExposureReplay(mutate(21, sighting => { sighting.truncatedRows = 21; })), /truncation/u);
  // n=13: one sensor name is omitted, but a listed one-row sensor now appears in two kept rows.
  assert.throws(() => readDnsExposureReplay(mutate(13, sighting => { sighting.examples[1]!.sensor = sighting.examples[0]!.sensor; })), /sensor/u);
  // n=21: one omitted row cannot extend both ends of the time range.
  assert.throws(() => readDnsExposureReplay(mutate(21, sighting => {
    sighting.firstAt = '2026-01-01T12:00:00.000Z'; sighting.lastAt = '2026-01-01T12:30:00.000Z';
  })), /time range/u);
  // A real omission stays usable: the genuine 21-row output's last time is carried by its one omitted row.
  const genuine = generate(21).sightings[0]!;
  assert.notEqual(genuine.lastAt, genuine.examples.at(-1)?.eventAt);
  assert.equal(genuine.examplesOmitted, 1);
  assert.equal(readDnsExposureReplay(generate(21)).sightings[0]?.lastAt, genuine.lastAt);
});
