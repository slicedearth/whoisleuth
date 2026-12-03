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
