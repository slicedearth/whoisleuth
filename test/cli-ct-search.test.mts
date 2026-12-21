import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CliUsageError, parseCliArguments } from '../cli/arguments.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { buildCliCtSearchDocument } from '../cli/formatters/json.mts';
import {
  MAX_CT_TERMINAL_HOSTNAMES,
  MAX_CT_TERMINAL_MATCHES,
  formatTerminalCtSearch,
} from '../cli/formatters/terminal.mts';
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

function ctResult(overrides = {}) {
  return {
    domains: ['login.example.test', 'secure.example.test'],
    certCount: 3,
    truncated: false,
    certificateGroupsTruncated: false,
    certificateGroups: [{
      certificateKey: 'id:100',
      domains: ['example.test', 'example.net'],
      hostnames: ['login.example.test', 'secure.example.test', 'example.net'],
      observedAt: '2026-07-14T00:00:00.000Z',
      wildcardObserved: false,
    }],
    matches: [{
      domain: 'example.test',
      hostnames: ['login.example.test', 'secure.example.test'],
      firstObservedAt: '2026-07-01T00:00:00.000Z',
      lastObservedAt: '2026-07-14T00:00:00.000Z',
      certificateCount: 2,
    }],
    observation: {
      version: 1,
      status: 'success',
      source: 'certificate_transparency',
      observedAt: '2026-07-14T00:00:01.000Z',
      complete: true,
      truncated: false,
    },
    ...overrides,
  };
}

describe('ct-search CLI argument parsing', () => {
  test('accepts one quoted keyword with terminal defaults', () => {
    assert.deepEqual(parseCliArguments(['ct-search', 'example brand']), {
      action: 'ct-search',
      keyword: 'example brand',
      output: 'terminal',
      quiet: false,
      color: true,
    });
  });

  test('accepts stdin mode and JSON output', () => {
    assert.deepEqual(parseCliArguments(['ct-search', '--json', '--no-color']), {
      action: 'ct-search',
      keyword: null,
      output: 'json',
      quiet: false,
      color: false,
    });
  });

  test('rejects repeated output flags, multiple keywords, and unrelated scan options', () => {
    assert.throws(() => parseCliArguments(['ct-search', 'one', 'two']), CliUsageError);
    assert.throws(() => parseCliArguments(['ct-search', '--json', '--json']), CliUsageError);
    assert.throws(() => parseCliArguments(['ct-search', '--deep']), CliUsageError);
    assert.throws(() => parseCliArguments(['ct-search', '--json', '--quiet']), CliUsageError);
  });
});

describe('ct-search output', () => {
  test('builds a versioned machine document without changing the shared result', () => {
    const result = ctResult({ schema: 'upstream-value', version: 999, keyword: 'upstream-value' });
    const before = structuredClone(result);
    const document = buildCliCtSearchDocument('example brand', result, '2026-07-14T00:00:00.000Z');
    assert.equal(document.schema, 'whoisleuth.cli.ct-search');
    assert.equal(document.version, 1);
    assert.equal(document.generatedAt, '2026-07-14T00:00:00.000Z');
    assert.equal(document.keyword, 'example brand');
    assert.deepEqual(document.matches, result.matches);
    assert.deepEqual(result, before);
  });

  test('terminal output exposes provenance and completeness', () => {
    const output = formatTerminalCtSearch(buildCliCtSearchDocument('example', ctResult()));
    assert.match(output, /Keyword\s+example/);
    assert.match(output, /CT status\s+Success/);
    assert.match(output, /Certificates\s+3/);
    assert.match(output, /Issuance groups\s+1 \(1 cross-domain\)/);
    assert.match(output, /Group cap\s+Not reached/);
    assert.match(output, /example\.test/);
    assert.match(output, /login\.example\.test, secure\.example\.test/);
    assert.match(output, /2026-07-01T00:00:00\.000Z → 2026-07-14T00:00:00\.000Z/);
  });

  test('terminal-only display caps are explicit while machine results remain complete', () => {
    const hostnames = Array.from({ length: MAX_CT_TERMINAL_HOSTNAMES + 2 }, (_, index) => `host-${index}.example.test`);
    const matches = Array.from({ length: MAX_CT_TERMINAL_MATCHES + 1 }, (_, index) => ({
      domain: `example-${index}.test`,
      hostnames,
      firstObservedAt: null,
      lastObservedAt: null,
      certificateCount: 1,
    }));
    const document = buildCliCtSearchDocument('example', ctResult({ matches }));
    const output = formatTerminalCtSearch(document);
    assert.match(output, /\(\+2 more\)/);
    assert.match(output, /Showing 100 of 101 structured matches/);
    const documentMatches = arrayValue(document.matches);
    assert.equal(documentMatches.length, 101);
    assert.equal(arrayValue(recordValue(documentMatches[0]).hostnames).length, 7);
  });

  test('empty structured results remain an explicit successful state', () => {
    const output = formatTerminalCtSearch(buildCliCtSearchDocument('empty', ctResult({ domains: [], certCount: 0, matches: [] })));
    assert.match(output, /Certificates\s+0/);
    assert.match(output, /No structured registrable-domain matches/);
  });
});

describe('ct-search runner', () => {
  test('reuses the shared search function and emits its bounded result as JSON', async () => {
    const stdout = capture();
    const stderr = capture();
    let receivedKeyword;
    const code = await runCli(['ct-search', 'example brand', '--json'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => '2026-07-14T00:00:00.000Z',
      searchCertificateTransparency: async (keyword) => {
        receivedKeyword = keyword;
        return ctResult();
      },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(receivedKeyword, 'example brand');
    assert.equal(stderr.value(), '');
    const document = JSON.parse(stdout.value());
    assert.equal(document.schema, 'whoisleuth.cli.ct-search');
    assert.equal(document.observation.source, 'certificate_transparency');
  });

  test('accepts one stdin keyword and quiet mode still performs the search', async () => {
    const stdout = capture();
    let searches = 0;
    const code = await runCli(['ct-search', '--quiet'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      readStdin: async () => 'example brand',
      searchCertificateTransparency: async () => {
        searches++;
        return ctResult();
      },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(searches, 1);
    assert.equal(stdout.value(), '');
  });

  test('missing input is a usage error and never starts a search', async () => {
    const stderr = capture();
    let called = false;
    const code = await runCli(['ct-search'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      readStdin: async () => '',
      searchCertificateTransparency: async () => { called = true; },
    });
    assert.equal(code, EXIT_CODES.USAGE);
    assert.equal(called, false);
    assert.match(stderr.value(), /^Usage error:/);
  });

  test('upstream failures are bounded on stderr and use the lookup-failure exit code', async () => {
    const stderr = capture();
    const code = await runCli(['ct-search', 'example'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      searchCertificateTransparency: async () => { throw new Error(`overloaded\n${'x'.repeat(500)}`); },
    });
    assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
    assert.match(stderr.value(), /^Certificate Transparency search failed: .*Diagnostic details withheld\. Next: Run "whoisleuth ct-search --help"\./u);
    assert.doesNotMatch(stderr.value(), /: overloaded |x{10}/u);
    assert.ok(stderr.value().length < 360);
  });
});

describe('ct-search previous-output comparison', () => {
  const previousOutput = (overrides = {}) => JSON.stringify(buildCliCtSearchDocument('example brand', ctResult(overrides), '2026-07-01T00:00:00.000Z'));
  const current = ctResult({
    domains: ['login.example.test', 'shop.example.org'],
    matches: [
      { domain: 'example.test', hostnames: ['login.example.test'], firstObservedAt: null, lastObservedAt: null, certificateCount: 1 },
      { domain: 'example.org', hostnames: ['shop.example.org'], firstObservedAt: null, lastObservedAt: null, certificateCount: 1 },
    ],
    certificateGroups: [{ certificateKey: 'id:200', domains: ['example.org'], hostnames: ['shop.example.org'], observedAt: null, wildcardObserved: false }],
  });
  async function run(argv: string[], previous: string, search = async () => current) {
    const stdout = capture();
    let searches = 0;
    const code = await runCli(['ct-search', 'example brand', '--previous', 'earlier.json', ...argv], {
      stdout: stdout.stream, stderr: capture().stream, now: () => '2026-07-14T00:00:00.000Z',
      readPreviousCtSearchInput: async (source: string) => { assert.equal(source, 'earlier.json'); return previous; },
      searchCertificateTransparency: async () => { searches += 1; return search(); },
    });
    return { code, stdout: stdout.value(), searches };
  }

  test('rejects redirected UTF-16 baselines before collection and distinguishes other invalid bytes', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'previous-search-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const filename = join(directory, 'earlier.json');
    const previous = Buffer.from('\uFEFF' + previousOutput(), 'utf16le');
    let searches = 0;
    for (const [bytes, isUtf16] of [
      [previous, true],
      [Buffer.from(previous).swap16(), true],
      [Buffer.from([0xff, 0x80]), false],
      [Buffer.from([0xff, 0xfe, 0, 0]), false],
    ] as const) {
      await writeFile(filename, bytes);
      const stdout = capture(), stderr = capture();
      const code = await runCli(['ct-search', 'example brand', '--previous', filename, '--json'], {
        stdout: stdout.stream, stderr: stderr.stream,
        searchCertificateTransparency: async () => { searches++; return current; },
      });
      assert.equal(code, EXIT_CODES.USAGE);
      assert.equal(searches, 0);
      assert.equal(stdout.value(), '');
      assert.match(stderr.value(), /UTF-8/u);
      assert.equal(stderr.value().includes('UTF-16'), isUtf16);
      assert.equal(stderr.value().includes('--output'), isUtf16);
      assert.ok(!stderr.value().includes(filename));
    }
  });

  test('marks registrable domains absent from the earlier output without writing state', async () => {
    const { code, stdout } = await run(['--json'], previousOutput());
    assert.equal(code, EXIT_CODES.SUCCESS);
    const document = JSON.parse(stdout);
    assert.deepEqual(document.previous.newDomains, ['example.org']);
    assert.equal(document.previous.continuingCount, 1);
    assert.equal(document.previous.noLongerListedCount, 0);
    assert.equal(document.previous.previousGeneratedAt, '2026-07-01T00:00:00.000Z');
    assert.equal(document.previous.classificationComplete, true);
    assert.equal(document.matches.length, 2, 'without --new-only every match remains');
  });

  test('--new-only keeps only matches, hosts and groups involving a domain not previously listed', async () => {
    const document = JSON.parse((await run(['--new-only', '--json'], previousOutput())).stdout);
    assert.deepEqual(document.matches.map((match: { domain: string }) => match.domain), ['example.org']);
    assert.deepEqual(document.domains, ['shop.example.org']);
    assert.deepEqual(document.certificateGroups.map((group: { certificateKey: string }) => group.certificateKey), ['id:200']);
    assert.equal(document.newOnly, true);
  });

  test('only unfiltered output can be reused as a baseline for an unchanged search', async () => {
    const unfiltered = await run(['--json'], previousOutput());
    const unchanged = await run(['--json'], unfiltered.stdout);
    assert.deepEqual(JSON.parse(unchanged.stdout).previous.newDomains, []);
    const filtered = await run(['--json', '--new-only'], previousOutput());
    const rejected = await run(['--json'], filtered.stdout);
    assert.equal(rejected.code, EXIT_CODES.USAGE);
    assert.equal(rejected.searches, 0);
  });

  test('a real empty match set is distinct from missing or malformed evidence', async () => {
    const empty = await run(['--json'], previousOutput({ matches: [], domains: [], certCount: 0, certificateGroups: [] }));
    assert.equal(JSON.parse(empty.stdout).previous.newCount, 2);
    for (const overrides of [{ matches: undefined }, { matches: [{ domain: null }] }, { truncated: 'false' }]) {
      const rejected = await run(['--json'], previousOutput(overrides));
      assert.equal(rejected.code, EXIT_CODES.USAGE);
      assert.equal(rejected.searches, 0);
    }
  });

  test('truncated earlier output keeps the classification explicitly incomplete', async () => {
    const document = JSON.parse((await run(['--json'], previousOutput({ truncated: true }))).stdout);
    assert.equal(document.previous.classificationComplete, false);
    assert.match(document.previous.limitation, /truncated/u);
  });

  test('a mismatched or invalid earlier file fails before any request', async () => {
    for (const previous of ['{', JSON.stringify({ schema: 'other' }), JSON.stringify(buildCliCtSearchDocument('other term', ctResult()))]) {
      const result = await run(['--json'], previous);
      assert.equal(result.code, EXIT_CODES.USAGE);
      assert.equal(result.searches, 0);
    }
    assert.throws(() => parseCliArguments(['ct-search', 'example brand', '--new-only']), CliUsageError);
  });

  test('terminal output shows the comparison it computed', async () => {
    const terminal = (await run(['--no-color'], previousOutput())).stdout;
    const { previous } = JSON.parse((await run(['--json'], previousOutput())).stdout);
    for (const domain of previous.newDomains) assert.ok(terminal.includes(domain));
    assert.ok(terminal.includes(previous.limitation));
  });
});
