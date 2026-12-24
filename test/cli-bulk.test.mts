import { requiredValue } from './value-assertions.mts';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';

import { CliUsageError, parseCliArguments } from '../cli/arguments.mts';
import {
  MAX_BULK_INPUT_BYTES,
  MAX_DEEP_BULK_QUERIES,
  MAX_FAST_BULK_QUERIES,
  parseBulkQueries,
  readTextStreamBounded,
  runBulkLookups,
} from '../cli/bulk.mts';
import type { BulkLookupResult, ClassifiedQuery } from '../cli/bulk.mts';
import { formatBulkCsv, formatBulkDomainList, formatBulkQueryList, selectBulkItems } from '../cli/bulk-output.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { buildCliBulkDocument, formatJsonLines } from '../cli/formatters/json.mts';
import { formatTerminalBulk } from '../cli/formatters/terminal.mts';
import { runCli } from '../cli/runner.mts';
import { arrayValue, recordValue } from './value-assertions.mts';

function capture() {
  let value = '';
  return {
    stream: new Writable({
      write(chunk, _encoding, callback) {
        value += chunk.toString();
        callback();
      },
    }),
    value: () => value,
  };
}

function classified(query: string): ClassifiedQuery {
  const inputHostname = query.toLowerCase().replace(/^www\./, '');
  return {
    type: 'domain',
    value: inputHostname,
    inputHostname,
    registrableDomain: inputHostname,
    isSubdomain: false,
  };
}

function compactResult(domain: string) {
  return {
    availability: {
      applicable: true,
      domain,
      state: 'registered',
      confidence: 'high',
    },
    diagnostics: {
      version: 4,
      rdap: { status: 'success' },
      whois: { status: 'skipped' },
    },
  };
}

describe('bulk CLI argument parsing', () => {
  test('uses bounded fast defaults with stdin when no file is supplied', () => {
    assert.deepEqual(parseCliArguments(['bulk']), {
      action: 'bulk',
      source: null,
      output: 'terminal',
      deep: false,
      quiet: false,
      color: true,
      concurrency: 4,
      checkpoint: null,
      resume: false,
      events: false,
      plan: false,
      filter: 'all',
    });
  });

  test('accepts a file, JSONL output, and explicit deep concurrency', () => {
    assert.deepEqual(parseCliArguments(['bulk', 'domains.txt', '--jsonl', '--deep', '--concurrency', '3', '--no-color']), {
      action: 'bulk',
      source: 'domains.txt',
      output: 'jsonl',
      deep: true,
      quiet: false,
      color: false,
      concurrency: 3,
      checkpoint: null,
      resume: false,
      events: false,
      plan: false,
      filter: 'all',
    });
  });

  test('rejects conflicting formats, modes, files, and unsafe concurrency', () => {
    assert.throws(() => parseCliArguments(['bulk', '--json', '--jsonl']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--deep', '--fast']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', 'a.txt', 'b.txt']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--concurrency']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--concurrency', '0']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--deep', '--concurrency', '4']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--json', '--quiet']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--registered-only', '--inconclusive-only']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--errors-only', '--registered-only']), CliUsageError);
    const errorsOnly = parseCliArguments(['bulk', 'domains.txt', '--queries', '--errors-only']);
    assert.equal(errorsOnly.action, 'bulk');
    if (errorsOnly.action === 'bulk') assert.equal(errorsOnly.filter, 'errors');
  });
});

describe('bounded bulk input', () => {
  test('normalizes a BOM, blank lines, and case-insensitive raw duplicates', () => {
    assert.deepEqual(parseBulkQueries('\uFEFFExample.com\n\n example.COM \nother.test\r\n'), {
      queries: ['Example.com', 'other.test'],
      duplicates: 1,
      limit: MAX_FAST_BULK_QUERIES,
    });
  });

  test('enforces mode-specific query limits', () => {
    const fast = Array.from({ length: MAX_FAST_BULK_QUERIES + 1 }, (_, index) => `fast-${index}.test`).join('\n');
    const deep = Array.from({ length: MAX_DEEP_BULK_QUERIES + 1 }, (_, index) => `deep-${index}.test`).join('\n');
    assert.throws(() => parseBulkQueries(fast), /limited to 500/);
    assert.throws(() => parseBulkQueries(deep, { deep: true }), /limited to 50/);
  });

  test('rejects empty, controlled, overlong, and oversized inputs', () => {
    assert.throws(() => parseBulkQueries('\n \n'), /did not contain/);
    assert.throws(() => parseBulkQueries('example.com\u0000'), /control character/);
    assert.throws(() => parseBulkQueries('exa\u00admple.com'), /control character/);
    assert.throws(() => parseBulkQueries('exa\u034fmple.com'), /control character/);
    assert.throws(() => parseBulkQueries(`${'x'.repeat(1025)}.test`), /overlong query/);
    assert.throws(() => parseBulkQueries('x'.repeat(MAX_BULK_INPUT_BYTES + 1)), /limited to/);
    assert.deepEqual(parseBulkQueries('bücher.example'), {
      queries: ['bücher.example'], duplicates: 0, limit: MAX_FAST_BULK_QUERIES,
    });
  });

  test('stream reader enforces the byte limit and does not wait on a TTY', async () => {
    assert.equal(await readTextStreamBounded(Readable.from(['one.test\ntwo.test\n'])), 'one.test\ntwo.test\n');
    await assert.rejects(readTextStreamBounded(Readable.from(['x'.repeat(9)]), 8), /limited to 8 bytes/);
    assert.equal(await readTextStreamBounded({ isTTY: true }), '');
  });
});

describe('bulk lookup execution', () => {
  test('preserves input order, bounds concurrency, and uses compact shared lookups', async () => {
    const queries = ['one.test', 'two.test', 'three.test', 'four.test'];
    const receivedOptions: Array<{ fast: boolean; compact: true }> = [];
    let active = 0;
    let maximumActive = 0;
    const results = await runBulkLookups(queries, {
      concurrency: 2,
      classifyQuery: classified,
      runUnifiedLookup: async (item, options) => {
        receivedOptions.push(options);
        active++;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        return compactResult(item.value);
      },
    });
    assert.deepEqual(results.map((item) => item.query), queries);
    assert.equal(maximumActive, 2);
    assert.deepEqual(receivedOptions, Array(queries.length).fill(null).map(() => ({ fast: true, compact: true })));
  });

  test('canonically equivalent queries share one lookup while retaining ordered rows', async () => {
    let lookups = 0;
    const results = await runBulkLookups(['example.com', 'www.example.com'], {
      concurrency: 2,
      classifyQuery: (query) => ({
        type: 'domain' as const,
        value: 'example.com',
        inputHostname: query,
        registrableDomain: 'example.com',
        isSubdomain: query.startsWith('www.'),
      }),
      runUnifiedLookup: async () => {
        lookups++;
        await new Promise((resolve) => setImmediate(resolve));
        return compactResult('example.com');
      },
    });
    assert.equal(lookups, 1);
    assert.deepEqual(results.map((item) => {
      assert.equal(item.ok, true);
      return item.classified.inputHostname;
    }), ['example.com', 'www.example.com']);
  });

  test('keeps bounded classification and lookup failures beside successful results', async () => {
    const results = await runBulkLookups(['valid.test', 'invalid', 'failed.test'], {
      concurrency: 3,
      classifyQuery: (query) => {
        if (query === 'invalid') throw new Error(`invalid\n${'x'.repeat(500)}`);
        return classified(query);
      },
      runUnifiedLookup: async (item) => {
        if (item.value === 'failed.test') throw new Error('upstream failure');
        return compactResult(item.value);
      },
    });
    assert.deepEqual(results.map((item) => item.ok), [true, false, false]);
    const classificationFailure = requiredValue(results[1]);
    const lookupFailure = requiredValue(results[2]);
    assert.equal(classificationFailure.ok, false);
    assert.equal(lookupFailure.ok, false);
    assert.ok(classificationFailure.error.length <= 300);
    assert.doesNotMatch(classificationFailure.error, /[\x00-\x1f\x7f]/);
    assert.equal(lookupFailure.error, 'upstream failure');
  });

  test('reuses validated checkpoint results without repeating completed lookups', async () => {
    const queries = ['done.test', 'pending.test'];
    const completed: BulkLookupResult = {
      index: 0,
      query: 'done.test',
      ok: true,
      classified: classified('done.test'),
      result: compactResult('done.test'),
    };
    const requested: string[] = [];
    const results = await runBulkLookups(queries, {
      concurrency: 2,
      classifyQuery: classified,
      initialResults: [completed],
      runUnifiedLookup: async (item) => {
        requested.push(item.value);
        return compactResult(item.value);
      },
    });
    assert.deepEqual(requested, ['pending.test']);
    assert.deepEqual(results.map((item) => item.query), queries);
  });

  test('stops scheduling and does not convert analyst cancellation into an item failure', async () => {
    const controller = new AbortController();
    const work = runBulkLookups(['one.test', 'two.test'], {
      concurrency: 1,
      classifyQuery: classified,
      signal: controller.signal,
      runUnifiedLookup: async () => new Promise(() => {}),
    });
    setImmediate(() => controller.abort());
    await assert.rejects(work, (error: unknown) => (
      error instanceof DOMException && error.name === 'AbortError'
    ));
  });
});

describe('bulk output and runner', () => {
  test('JSON and JSONL outputs are versioned, timestamped, ordered, and summarized', () => {
    const items: BulkLookupResult[] = [
      { index: 0, query: 'one.test', ok: true, classified: classified('one.test'), result: compactResult('one.test') },
      { index: 1, query: 'bad', ok: false, error: 'Invalid query' },
    ];
    const metadata = { deep: false, duplicates: 2, generatedAt: '2026-07-14T00:00:00.000Z' };
    const document = buildCliBulkDocument(items, metadata);
    assert.equal(document.schema, 'whoisleuth.cli.bulk');
    assert.equal(document.version, 3);
    assert.deepEqual(document.summary, { collected: 2, matched: 2, succeeded: 1, failed: 1, duplicatesRemoved: 2 });
    assert.deepEqual(arrayValue(document.results).map((item) => recordValue(item).query), ['one.test', 'bad']);
    const lines = formatJsonLines(items, metadata).trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((item) => item.schema), ['whoisleuth.cli.bulk.item', 'whoisleuth.cli.bulk.item']);
    assert.ok(lines.every((item) => item.generatedAt === metadata.generatedAt));
    assert.ok(lines.every((item) => item.observedAt === null));
    assert.equal(formatJsonLines([], metadata), '');
  });

  test('terminal output presents each state and a compact summary', () => {
    const output = formatTerminalBulk([
      { query: 'one.test', ok: true, result: compactResult('one.test') },
      { query: 'bad', ok: false, error: 'Invalid query' },
    ], { duplicates: 1 });
    assert.match(output, /✓ one\.test: Registered \(High confidence\)/);
    assert.match(output, /! bad: Invalid query/);
    assert.match(output, /2 collected · 1 succeeded · 1 failed in output · 1 duplicates removed/);
  });

  test('runner emits successful and failed JSON items with partial-failure exit code', async () => {
    const stdout = capture();
    const stderr = capture();
    const code = await runCli(['bulk', '--json'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => '2026-07-14T00:00:00.000Z',
      readBulkInput: async () => 'one.test\nbad\none.test\n',
      classifyQuery: (query) => {
        if (query === 'bad') throw new Error('Invalid query');
        return classified(query);
      },
      runUnifiedLookup: async (item) => compactResult(item.value),
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(stderr.value(), '');
    const output = JSON.parse(stdout.value());
    assert.deepEqual(output.summary, { collected: 2, matched: 2, succeeded: 1, failed: 1, duplicatesRemoved: 1 });
  });

  test('streamed JSON Lines write each selected record as it settles and keep the input index', async () => {
    const stdout = capture();
    const writes: string[] = [];
    const stream = { write(chunk: string) { writes.push(chunk); return stdout.stream.write(chunk); } } as unknown as typeof stdout.stream;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const code = await runCli(['bulk', '--jsonl', '--stream', '--concurrency', '2'], {
      stdout: stream,
      stderr: capture().stream,
      now: () => '2026-07-14T00:00:00.000Z',
      readBulkInput: async () => 'first.test\nsecond.test\nbad\n',
      classifyQuery: (query) => {
        if (query === 'bad') throw new Error('Invalid query');
        return classified(query);
      },
      runUnifiedLookup: async (item) => {
        if (item.value === 'first.test') await firstGate;
        else queueMicrotask(releaseFirst);
        return compactResult(item.value);
      },
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    const records = stdout.value().trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(writes.length, 3, 'one write per settled record');
    assert.deepEqual(records.map((record) => record.query).sort(), ['bad', 'first.test', 'second.test']);
    assert.notEqual(records[0].query, 'first.test', 'the delayed first target is not written first');
    assert.deepEqual(new Set(records.map((record) => record.index)), new Set([0, 1, 2]));
    assert.ok(records.every((record) => record.schema === 'whoisleuth.cli.bulk.item'));
  });

  test('streaming requires JSON Lines and respects output filters', async () => {
    assert.throws(() => parseCliArguments(['bulk', '--stream']), CliUsageError);
    assert.throws(() => parseCliArguments(['bulk', '--json', '--stream']), CliUsageError);
    const streamed = parseCliArguments(['bulk', '--jsonl', '--stream']);
    assert.equal(streamed.action === 'bulk' && streamed.stream, true);
    const stdout = capture();
    await runCli(['bulk', '--jsonl', '--stream', '--errors-only'], {
      stdout: stdout.stream, stderr: capture().stream, now: () => '2026-07-14T00:00:00.000Z',
      readBulkInput: async () => 'one.test\nbad\n',
      classifyQuery: (query) => { if (query === 'bad') throw new Error('Invalid query'); return classified(query); },
      runUnifiedLookup: async (item) => compactResult(item.value),
    });
    const lines = stdout.value().trim().split('\n');
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]!).query, 'bad');
  });

  test('CSV and domain-list output retain bounded DNS summaries', () => {
    const baseResult = compactResult('one.test');
    const result = {
      ...baseResult,
      availability: {
        ...baseResult.availability,
        dns: {
          status: 'success',
          records: {
            a: ['192.0.2.10'],
            aaaa: ['2001:db8::10'],
            ns: ['ns1.example.test'],
            mx: [{ priority: 10, exchange: 'mail.example.test.' }],
          },
        },
        hasNullMx: false,
        hasSpf: true,
        hasDmarc: false,
      },
    };
    const items: BulkLookupResult[] = [
      { index: 0, query: 'one.test', ok: true, classified: classified('one.test'), result },
    ];
    const csv = formatBulkCsv(items);
    assert.match(csv, /^query,domain,outcome,availability,confidence,dns_status,/u);
    assert.match(csv, /192\.0\.2\.10/);
    assert.match(csv, /,2001:db8::10,/u);
    assert.match(csv, /10 mail\.example\.test/u);
    assert.match(csv, /observed,not_observed/u);
    assert.equal(formatBulkDomainList(items), 'one.test\n');
    assert.equal(formatBulkQueryList(items), 'one.test\n');
  });

  test('CSV output reports a missing mail record only when the query of that family settled', () => {
    const cells = (diagnostics?: Record<string, unknown>) => {
      const result = compactResult('one.test');
      const csv = formatBulkCsv([{ index: 0, query: 'one.test', ok: true, classified: classified('one.test'), result: {
        ...result, availability: { ...result.availability, hasMx: false, hasNullMx: false, hasSpf: false, hasDmarc: false, dns: { status: 'success', records: {}, ...(diagnostics ? { diagnostics } : {}) } },
      } }]);
      const [header = [], row = []] = csv.split('\n').map(line => line.split(','));
      return ['null_mx', 'spf', 'dmarc'].map(column => row[header.indexOf(column)]);
    };
    const none = { status: 'not_found', detail: 'no_data' }, timeout = { status: 'success', detail: 'timeout' };
    assert.deepEqual(cells({ mx: none, spf: timeout, dmarc: none }), ['not_observed', 'unknown', 'not_observed']);
    assert.deepEqual(cells({ mx: timeout, spf: none, dmarc: none }), ['unknown', 'not_observed', 'not_observed']);
    assert.deepEqual(cells({ mx: none, spf: none, dmarc: none }), ['not_observed', 'not_observed', 'not_observed']);
    assert.deepEqual(cells(), ['not_observed', 'not_observed', 'not_observed']);
  });

  test('CSV output neutralizes untrusted query and error formulas', () => {
    const csv = formatBulkCsv([{
      index: 0,
      query: '=IMPORTDATA("https://example.invalid")',
      ok: false,
      error: '@unexpected',
    }]);
    assert.match(csv, /"'=IMPORTDATA\(""https:\/\/example\.invalid""\)"/u);
    assert.match(csv, /,'@unexpected$/mu);
  });

  test('optional CSV metadata preserves independent clocks, source states and compact CSV bytes', () => {
    const items: BulkLookupResult[] = [{
      index: 0, query: 'one.test', ok: true, classified: classified('one.test'),
      observedAt: '2026-08-01T00:00:00.000Z', collectionOrigin: 'resumed_checkpoint',
      result: { ...compactResult('one.test'), diagnostics: {
        version: 4,
        rdap: { status: 'success', registrar: { status: 'partial' }, endpoint: 'private-sentinel' },
        whois: { status: 'skipped', message: 'private-sentinel' },
        sslbl: { status: 'private-sentinel' },
        extension: { status: 'success', token: 'fixture' },
      } },
    }, { index: 1, query: '=formula', ok: false, error: '@failure', observedAt: null }];
    const document = buildCliBulkDocument(items, { generatedAt: '2026-08-02T00:00:00.000Z' });
    const compact = formatBulkCsv(items);
    assert.equal(compact.split('\n')[0], 'query,domain,outcome,availability,confidence,dns_status,a,aaaa,ns,mx,null_mx,spf,dmarc,error');
    const enriched = formatBulkCsv(items, document);
    const [header, first, second] = enriched.split('\n');
    assert.equal(header, `${compact.split('\n')[0]},source_schema,source_version,observed_at,report_generated_at,collection_origin,scan_mode,diagnostics_version,source_health`);
    assert.ok(first!.startsWith(`${compact.split('\n')[1]},${document.schema},${document.version},`));
    assert.match(first!, /,2026-08-01T00:00:00\.000Z,2026-08-02T00:00:00\.000Z,resumed_checkpoint,fast,4,/u);
    assert.match(first!, /""rdap"":""success"",""registrar_rdap"":""partial"",""whois"":""skipped""/u);
    assert.match(first!, /""sslbl"":null/u);
    assert.match(second!, /^'=formula,/u);
    assert.match(second!, /,'@failure,whoisleuth\.cli\.bulk,3,unknown,2026-08-02T00:00:00\.000Z,current_run,fast,unknown,/u);
    assert.doesNotMatch(enriched, /private-sentinel|fixture|extension|endpoint|token/u);
    assert.equal(formatBulkCsv(items), compact);
    assert.throws(() => formatBulkCsv(items, { ...document, results: document.results.slice(1) }), /count/u);
    assert.throws(() => formatBulkCsv(items, { ...document, results: [...document.results].reverse() }), /identity/u);
    assert.throws(() => formatBulkCsv(items, { ...document, results: new Array(document.results.length) }), /identity/u);
    const invalidClocks = formatBulkCsv(items, {
      ...document, generatedAt: 'not a timestamp',
      results: document.results.map((item) => ({ ...item, observedAt: '2026-02-31T00:00:00Z' })),
    });
    assert.match(invalidClocks, /,unknown,unknown,resumed_checkpoint,/u);
  });

  test('metadata CSV is an explicit output choice and retains stderr event separation', async () => {
    const stdout = capture();
    const stderr = capture();
    let requests = 0;
    const code = await runCli(['bulk', '--csv-with-metadata', '--events'], {
      stdout: stdout.stream, stderr: stderr.stream, now: () => '2026-08-02T00:00:00.000Z',
      readBulkInput: async () => 'one.test\n', classifyQuery: classified,
      runUnifiedLookup: async (item) => { requests += 1; return compactResult(item.value); },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(requests, 1);
    assert.match(stdout.value(), /^query,domain,/u);
    assert.match(stdout.value(), /report_generated_at/u);
    assert.doesNotMatch(stdout.value(), /\x1b|"event":/u);
    assert.match(stderr.value(), /"event":"started"/u);
    for (const option of ['--csv', '--json', '--plan', '--quiet']) {
      assert.throws(() => parseCliArguments(['bulk', '--csv-with-metadata', option]), CliUsageError);
    }
  });

  test('registered, inconclusive, and error filters preserve authority-aware states', () => {
    const item = (domain: string, state: string): BulkLookupResult => ({
      index: 0,
      query: domain,
      ok: true,
      classified: classified(domain),
      result: { ...compactResult(domain), availability: { ...compactResult(domain).availability, state } },
    });
    const failed: BulkLookupResult = { index: 3, query: 'failed.test', ok: false, error: 'Unavailable' };
    const items = [item('registered.test', 'registered'), item('sale.test', 'for_sale'), item('unknown.test', 'unknown'), failed];
    assert.deepEqual(selectBulkItems(items, 'registered').map((value) => value.query), ['registered.test', 'sale.test']);
    assert.deepEqual(selectBulkItems(items, 'inconclusive').map((value) => value.query), ['unknown.test', 'failed.test']);
    assert.deepEqual(selectBulkItems(items, 'errors').map((value) => value.query), ['failed.test']);
  });

  test('errors-only emits an exact failed-query retry queue without changing the partial exit', async () => {
    const stdout = capture();
    const code = await runCli(['bulk', '--queries', '--errors-only'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      readBulkInput: async () => 'unknown.test\nfailed.test\n',
      classifyQuery: classified,
      runUnifiedLookup: async (item) => {
        if (item.value === 'failed.test') throw new Error('fixture collection failure');
        return {
          ...compactResult(item.value),
          availability: { ...compactResult(item.value).availability, state: 'unknown' },
        };
      },
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(stdout.value(), 'failed.test\n');

    const json = capture();
    await runCli(['bulk', '--json', '--errors-only'], {
      stdout: json.stream,
      stderr: capture().stream,
      readBulkInput: async () => 'unknown.test\nfailed.test\n',
      classifyQuery: (query) => {
        if (query === 'failed.test') throw new Error('fixture collection failure');
        return classified(query);
      },
      runUnifiedLookup: async (item) => ({
        ...compactResult(item.value),
        availability: { ...compactResult(item.value).availability, state: 'unknown' },
      }),
    });
    const report = JSON.parse(json.value());
    assert.equal(report.summary.collected, 2);
    assert.equal(report.summary.matched, 1);
    assert.deepEqual(report.results.map((item: { query: string }) => item.query), ['failed.test']);
  });

  test('runner treats unreadable input as usage failure before any lookup', async () => {
    const stderr = capture();
    let called = false;
    const code = await runCli(['bulk', 'missing.txt'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      readBulkInput: async () => { throw new Error('ENOENT\nsecret detail'); },
      runUnifiedLookup: async () => { called = true; },
    });
    assert.equal(code, EXIT_CODES.USAGE);
    assert.equal(called, false);
    assert.match(stderr.value(), /^Usage error: Could not read bulk input: ENOENT\. Next: Check the file/u);
    assert.doesNotMatch(stderr.value(), /secret detail/u);
  });
});
