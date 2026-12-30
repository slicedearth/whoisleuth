import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendFile, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../cli/runner.mts';
import { parseCliArguments } from '../cli/arguments.mts';
import { commandDefinition, commandHelp } from '../cli/command-reference.mts';
import { MAX_DOMAIN_FEED_COMMAND_SELECTORS } from '../cli/workflow-command-definitions.mts';
import { DOMAIN_FEED_LIMITS } from '../packages/monitoring/domain-feed-selection.mts';
import { readDomainFeedFile } from '../cli/domain-feed.mts';
import { checkInstalledDomainFeed } from '../tools/cli-domain-feed-package-check.mts';

const deny = () => assert.fail('Offline feed review must not perform collection.');
async function run(args: readonly string[], extra: Parameters<typeof runCli>[1] = {}) {
  let stdout = '', stderr = '';
  const code = await runCli(args, { stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } },
    now: () => '2026-10-04T00:00:00.000Z', runUnifiedLookup: deny, safeFetch: deny, resolvePublicAddresses: deny,
    whoisQuery: deny, fetchHomepage: deny, collectTlsIntelligence: deny, ...extra });
  return { code, stdout, stderr };
}

test('canonical CLI command is unconditionally offline with explicit feed, file and literal selectors', async () => {
  assert.equal(commandDefinition('domain-feed').execution.networkEffect, 'offline');
  assert.match(commandHelp('domain-feed'), /Always available offline/u);
  const parsed = parseCliArguments(['domain-feed', 'review', 'nrd7', 'feed.txt', '--select', 'host:exact.example', '--select', 'term:brand', '--json']);
  assert.equal(parsed.action, 'domain-feed');
  for (const args of [
    ['domain-feed', 'review', 'nrd7', 'feed.txt'],
    ['domain-feed', 'review', 'unlisted', 'feed.txt', '--select', 'host:exact.example'],
    ['domain-feed', 'review', 'nrd7', 'feed.txt', '--select', 'host:https://exact.example'],
    ['domain-feed', 'review', 'nrd7', 'feed.txt', '--select', 'regex:.*'],
    ['domain-feed', 'watch-input', 'nrd7', 'feed.txt', '--select', 'host:exact.example'],
    ['domain-feed', 'review', 'nrd7', 'feed.txt', 'context.json', '--select', 'host:exact.example'],
  ]) assert.throws(() => parseCliArguments(args));
  const help = await run(['domain-feed', '--help'], { readDomainFeedInput: () => assert.fail('Help must not open the feed') });
  assert.equal(help.code, 0); assert.equal(help.stderr, '');
});

test('refused selectors are usage problems that open no file and repeat no input', async () => {
  let reads = 0;
  const review = (args: readonly string[]) => run(['domain-feed', 'review', 'nrd7', 'feed.txt', ...args, '--json'], {
    readDomainFeedInput: () => { reads++; return { async *[Symbol.asyncIterator]() { yield new TextEncoder().encode('example.test\n'); } }; },
  });
  const refused: readonly (readonly [selectors: readonly string[], reason: RegExp, input: string])[] = [
    [['host:privatelabel'], /plain domain names/u, 'privatelabel'],
    [['host:https://private.example'], /plain domain names/u, 'private.example'],
    [['host:example.test', 'host:private.example:8443'], /plain domain names/u, 'private.example'],
    [['term:qz'], /3–80 characters/u, 'qz'],
    [['term:example', 'exclude:qz'], /3–80 characters/u, 'qz'],
    [[`term:${'q'.repeat(81)}`], /3–80 characters/u, 'qqq'],
    [Array.from({ length: DOMAIN_FEED_LIMITS.terms + 1 }, (_, index) => `term:private${index}`), /at most 20/iu, 'private'],
    [['regex:private'], /host:<plain-hostname>/u, 'private'],
    [['exclude:private'], /exact host or literal term/u, 'private'],
  ];
  for (const [selectors, reason, input] of refused) {
    const result = await review(selectors.flatMap(value => ['--select', value]));
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stderr, /startup/u);
    assert.ok(!result.stderr.includes(input), result.stderr);
  }
  assert.equal(reads, 0);
  for (const selector of ['host:example.test', 'term:example']) {
    const result = await review(['--select', selector]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).matches.map((value: { domain: string }) => value.domain), ['example.test']);
  }
  assert.equal(reads, 2);

  const broken = ['domain-feed', 'review', 'nrd7', 'feed.txt', '--select', 'host:example.test'];
  Object.defineProperty(broken, 5, { get() { throw new TypeError('private runtime detail'); } });
  const fault = await run(broken, { readDomainFeedInput: () => assert.fail('A startup fault must not open the feed') });
  assert.equal(fault.code, 70);
  assert.equal(fault.stdout, '');
  assert.match(fault.stderr, /startup failed/u);
  assert.doesNotMatch(fault.stderr, /private runtime detail/u);
});

test('the stated selector allowance is the one a command can use, with or without optional arguments', async () => {
  const selectors = (count: number) => Array.from({ length: count }, (_, index) => ['--select', `host:host-${index}.example`]).flat();
  const review = ['domain-feed', 'review', 'nrd7', 'feed.txt'];
  const watch = ['domain-feed', 'watch-input', 'nrd7', 'feed.txt', 'context.json'];
  const shapes: readonly (readonly [base: readonly string[], options: readonly string[], room: number])[] = [
    [review, [], MAX_DOMAIN_FEED_COMMAND_SELECTORS],
    [review, ['--json'], MAX_DOMAIN_FEED_COMMAND_SELECTORS],
    [review, ['--json', '--output', 'review.json'], MAX_DOMAIN_FEED_COMMAND_SELECTORS - 1],
    [watch, [], MAX_DOMAIN_FEED_COMMAND_SELECTORS],
    [watch, ['--json'], MAX_DOMAIN_FEED_COMMAND_SELECTORS - 1],
    [watch, ['--json', '--output', 'watch.json'], MAX_DOMAIN_FEED_COMMAND_SELECTORS - 2],
  ];
  for (const [base, options, room] of shapes) {
    const label = [base[1], ...options].join(' ');
    const parsed = parseCliArguments([...base, ...selectors(room), ...options]);
    assert.ok(parsed.action === 'domain-feed', label);
    assert.equal(parsed.selection.hosts.length, room, label);
    assert.throws(() => parseCliArguments([...base, ...selectors(room + 1), ...options]), /command arguments are supported/u, label);
  }
  assert.ok(MAX_DOMAIN_FEED_COMMAND_SELECTORS < DOMAIN_FEED_LIMITS.hosts);

  // Help and both guides state this allowance apart from the larger number of retained matches.
  const documents = await Promise.all(['cli-specialist', 'brand-candidate-review']
    .map(name => readFile(new URL(`../docs/${name}.md`, import.meta.url), 'utf8')));
  for (const text of [commandHelp('domain-feed'), commandDefinition('domain-feed').collection.scope, ...documents]) {
    assert.match(text.replace(/\s+/gu, ' '), new RegExp(`at most ${MAX_DOMAIN_FEED_COMMAND_SELECTORS} selectors`, 'u'));
  }
  assert.match(commandHelp('domain-feed').replace(/\s+/gu, ' '), new RegExp(`at most ${DOMAIN_FEED_LIMITS.matches} matched hosts`, 'u'));
});

test('installed-command verification helper composes real local streams with watchlist plan/export and refuses URLs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'domain-feed-cli-'));
  const labels: string[] = [];
  try {
    await checkInstalledDomainFeed(directory, async (args, label, expected = 0, diagnostics) => {
      const result = await run(args); assert.equal(result.code, expected, result.stderr);
      if (diagnostics) assert.match(result.stderr, diagnostics); else assert.equal(result.stderr, '');
      labels.push(label); return result.stdout;
    });
    assert.equal(labels.length, 5);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('changed, malformed, symlinked or aborted local files never emit a partial CLI document', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'domain-feed-admission-'));
  try {
    const source = join(directory, 'feed.txt'), linked = join(directory, 'linked.txt');
    await writeFile(source, 'exact.example\nhttps://bad.example/path');
    let result = await run(['domain-feed', 'review', 'tif-mini', source, '--select', 'host:exact.example', '--json']);
    assert.equal(result.code, 3); assert.equal(result.stdout, ''); assert.match(result.stderr, /plain domain/u);
    await writeFile(source, 'exact.example\n');
    const reader = readDomainFeedFile(source);
    assert.equal((await reader.next()).done, false);
    await appendFile(source, 'later.example\n');
    await assert.rejects(async () => { while (!(await reader.next()).done) { /* Drain admitted bytes. */ } }, /changed/u);
    await symlink(source, linked);
    await assert.rejects(readDomainFeedFile(linked).next(), /ELOOP|symbolic link/iu);
    const activeAbort = new AbortController(), activeReader = readDomainFeedFile(source, activeAbort.signal);
    assert.equal((await activeReader.next()).done, false);
    activeAbort.abort();
    await assert.rejects(() => activeReader.next(), /cancelled/u);
    const abort = new AbortController(); abort.abort();
    result = await run(['domain-feed', 'review', 'tif-mini', source, '--select', 'host:exact.example', '--json'], { signal: abort.signal });
    assert.equal(result.code, 130); assert.equal(result.stdout, '');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('watch-input cannot smuggle unreviewed candidates through an existing context document', async () => {
  let reads = 0;
  const result = await run(['domain-feed', 'watch-input', 'tif-mini', 'feed.txt', 'context.json', '--select', 'host:exact.example', '--json'], {
    readDomainFeedInput: () => { reads++; return { async *[Symbol.asyncIterator]() { yield new TextEncoder().encode('exact.example'); } }; },
    readArtifactInput: () => JSON.stringify({ schema: 'whoisleuth.candidate-watch-input', version: 1, watchlists: null,
      selection: { name: 'Explicit review', candidates: [{ domain: 'unreviewed.example', sources: [], matches: [] }], brandProfileId: null, priority: 'p3', reason: 'Review explicit candidates.' } }),
  });
  assert.equal(result.code, 2); assert.equal(result.stdout, ''); assert.equal(reads, 0); assert.match(result.stderr, /empty candidates/u);
});

test('CLI negative selectors veto before the bound and cannot select a feed alone', async () => {
  const result = await run(['domain-feed', 'review', 'nrd7', 'feed.txt', '--select', 'term:launch', '--select', 'exclude:excluded', '--json'], {
    readDomainFeedInput: () => ({ async *[Symbol.asyncIterator]() {
      yield new TextEncoder().encode(`${Array.from({ length: 220 }, (_, i) => `excluded-launch-${i}.example`).join('\n')}\nlaunch.example\n`);
    } }),
  });
  assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, '');
  const review = JSON.parse(result.stdout);
  assert.deepEqual(review.selection.negativeTerms, ['excluded']);
  assert.deepEqual(review.matches.map((value: { domain: string }) => value.domain), ['launch.example']);
  assert.equal(review.truncated, false);
  assert.match(commandHelp('domain-feed'), /exclude:<literal>/u);
  assert.throws(() => parseCliArguments(['domain-feed', 'review', 'nrd7', 'feed.txt', '--select', 'exclude:launch']), /exact host or literal term/u);
});
