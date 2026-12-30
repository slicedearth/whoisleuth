import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { VERSION } from '../cli/command-reference.mts';
import {
  admitBehaviourRecords, coverageBreaks, outcomeBreaks, readBehaviourFiles, readBehaviourRecord,
  runCliBehaviours, type CliBehaviourRun,
} from '../tools/cli-behaviour-contract.mts';
import { readExpectedPart, resultBreaks } from '../tools/cli-output-paths.mts';

const record = (runs: readonly CliBehaviourRun[]) => JSON.stringify({ release: '3.0.0', runs });
const command = 'watchlist-review';

test('the real exchange keeps the nested column definitions, arrays and undated values that scripts read', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/cli-release-3.0.0/watchlists-v9.json', import.meta.url), 'utf8'));
  const first = admitBehaviourRecords(VERSION, readBehaviourFiles(VERSION))[0]!;
  const lines = first.runs.find(run => run.line === 'watchlist-review export selection.json --json')!.result!
    .filter(line => !line.startsWith('watchlists["Contract review"]'));
  assert.deepEqual(resultBreaks(input, lines), []);
  const saved = input.watchlists.Saved.current;
  delete saved.columns['results[].domain'];
  assert.match(resultBreaks(input, lines).join(' '), /results\[\]\.domain.*missing/u);
  delete saved.columns;
  input.watchlists.Empty.updatedAt = '2026-11-03T00:00:00.000Z';
  saved.values[0][0] = 1;
  const failures = resultBreaks(input, lines).join(' ');
  assert.match(failures, /columns is missing/u);
  assert.match(failures, /not null/u);
  assert.match(failures, /not string/u);
});

test('every matching entry must qualify, a nullable field must exist, and optional checks need a witness', () => {
  const lines = ['rows[].when string|null', 'rows[].details?.zones[] string', 'rows[id="A"].active = true'];
  const first = { id: 'A', active: true, when: null, details: { zones: ['one'] } };
  const other = { id: 'B', when: 'now' };
  assert.deepEqual(resultBreaks({ rows: [other, first] }, lines), []);
  assert.ok(resultBreaks({ rows: [first, { id: 'A', active: false }] }, lines).length >= 2);
  assert.match(resultBreaks({ rows: [other] }, lines).join(' '), /occurs nowhere/u);
  assert.match(resultBreaks({ rows: [] }, lines).join(' '), /no entry/u);
  assert.match(resultBreaks({ rows: [{ ...first, details: { zones: [] } }] }, lines).join(' '), /no entry/u);
  for (const line of ['.name number', 'missing', 'rows[01] string', 'a = {}', 'a string|string', 'a'.repeat(401), 'a' + '.x'.repeat(16) + ' null']) {
    assert.throws(() => readExpectedPart(line), TypeError, line);
  }
});

test('examples cannot be silently edited, removed, repeated or made to collect from the installed package', () => {
  const example = { line: 'manual', text: ['SYNOPSIS'] };
  const text = record([example]);
  const expected = { '3.0.0': createHash('sha256').update(text).digest('hex') };
  assert.throws(() => admitBehaviourRecords('3.0.0', {}, expected), /missing/u);
  assert.throws(() => admitBehaviourRecords('3.0.0', { '3.0.0': text + ' ' }, expected), /changed/u);
  const later = text.replace('3.0.0', '3.1.0');
  const files = { '3.0.0': text, '3.1.0': later };
  const hashes = { ...expected, '3.1.0': createHash('sha256').update(later).digest('hex') };
  assert.equal(admitBehaviourRecords('3.0.0', files, hashes).length, 2);
  assert.throws(() => admitBehaviourRecords('3.0.0', files, hashes, 'release'), /newer than/u);
  assert.equal(admitBehaviourRecords('3.1.0', files, hashes, 'release').length, 2);
  assert.throws(() => readBehaviourRecord(record([example, example])), /twice/u);
  assert.throws(() => readBehaviourRecord(record([{ line: 'lookup example.test', installed: true }])), /cannot be repeated/u);
  assert.deepEqual(outcomeBreaks({ ...example, never: ['private'] }, {
    exit: 0, stdout: 'SYNOPSIS', stderr: 'private', changed: { 'extra.json': '[]' },
  }), ['reports a problem', 'reports "private"', 'changes extra.json']);
});

test('a command needs a real positive and a different outcome, not just an entry or a plan', async () => {
  const first = admitBehaviourRecords(VERSION, readBehaviourFiles(VERSION))[0]!;
  const selected = first.runs.filter(run => run.line.startsWith(command + ' '));
  const results = await runCliBehaviours(process.cwd(), [...selected, { line: 'lookup example.test --plan --json', network: 'answers' }]);
  const check = (rows: typeof results) => coverageBreaks(rows, [{ command, collection: { mode: 'offline' } }]);
  assert.deepEqual(check(results), []);
  assert.ok(check([]).length);
  const success = results.find(result => result.run.line === 'watchlist-review export selection.json --json')!;
  assert.match(check([success, success]).join(' '), /no run with an empty/u);
  assert.ok(results.at(-1)!.breaks.includes('never asks the recorded source'));
});
