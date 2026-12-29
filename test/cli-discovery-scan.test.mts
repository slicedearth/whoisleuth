import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';

import { CliUsageError, parseCliArguments } from '../cli/arguments.mts';
import type { BulkLookupResult, ClassifiedQuery } from '../cli/bulk.mts';
import {
  buildDiscoveryScanDocument,
  formatDiscoveryScanCsv,
  formatDiscoveryScanDomains,
  formatDiscoveryScanJsonLines,
  parseDiscoveryScanAllowlist,
  readDiscoveryScanListBounded,
  runDiscoveryScanChunks,
} from '../cli/discovery-scan.mts';
import {
  CLI_DISCOVERY_OBSERVATION_SCHEMA,
  CLI_DISCOVERY_OBSERVATION_VERSION,
  snapshotConfigurationDigest,
  updateDiscoveryObservationSnapshot,
} from '../cli/discovery-observation-snapshot.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { runCli } from '../cli/runner.mts';
import {
  createSelectedDnsResolvers,
  normalizeSelectedDnsResolvers,
} from '../lib/dns-resolver-selection.mts';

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

function classified(domain: string): ClassifiedQuery {
  return {
    type: 'domain', value: domain, inputHostname: domain, registrableDomain: domain, isSubdomain: false,
  };
}

function compactResult(domain: string, state = 'registered', shared = false) {
  return {
    availability: {
      applicable: true,
      domain,
      state,
      confidence: state === 'unknown' ? 'medium' : 'high',
      dns: {
        status: 'success',
        records: {
          a: [shared ? '192.0.2.10' : `192.0.2.${domain.length}`],
          aaaa: [],
          ns: [shared ? 'ns.shared.example' : `ns.${domain}`],
          mx: shared ? [{ priority: 10, exchange: 'mx.shared.example' }] : [],
        },
      },
      hasNullMx: false,
      hasSpf: shared,
      hasDmarc: shared,
    },
    diagnostics: { version: 8, rdap: { status: 'success' }, whois: { status: 'skipped' } },
  };
}

function success(index: number, domain: string, state = 'registered', shared = false): BulkLookupResult {
  return { index, query: domain, ok: true, classified: classified(domain), result: compactResult(domain, state, shared) };
}

function candidates() {
  return [
    { domain: 'one.example', source: 'brand.example', tld: 'example', mutationTypes: ['character_omission'] },
    { domain: 'two.example', source: 'brand.example', tld: 'example', mutationTypes: ['character_substitution'] },
    { domain: 'three.example', source: 'brand.example', tld: 'example', mutationTypes: ['tld_swap'] },
  ];
}

function metadata(overrides: Record<string, unknown> = {}) {
  return {
    generatedAt: '2026-08-01T00:00:00.000Z',
    seed: 'brand.example',
    preset: 'all',
    keyboardLayout: 'qwerty',
    tlds: ['example'],
    mutationFamilies: [],
    generatedCandidateCount: 3,
    selectedCandidateCount: 3,
    scanLimit: 100,
    chunkSize: 2,
    concurrency: 2,
    deep: true,
    filter: 'all' as const,
    resolverServers: [] as string[],
    ...overrides,
  };
}

describe('discover-scan CLI arguments', () => {
  test('uses bounded fast collection defaults', () => {
    assert.deepEqual(parseCliArguments(['discover-scan', 'brand.example']), {
      action: 'discover-scan', seed: 'brand.example', output: 'terminal', quiet: false, color: true,
      preset: 'all', keyboardLayout: 'qwerty', tldText: null, dictionarySource: null,
      familyText: null, deep: false, scanLimit: 100, chunkSize: 25, concurrency: 4,
      checkpoint: null, resume: false, resolverText: null, observationSnapshot: null,
      allowlistSource: null, filter: 'all', events: false, plan: false,
    });
  });

  test('accepts supervised collection controls and enforces mode bounds', () => {
    const parsed = parseCliArguments([
      'discover-scan', 'brand.example', '--deep', '--scan-limit', '40', '--chunk-size', '10',
      '--concurrency', '3', '--resolver', '8.8.8.8,2606:4700:4700::1111', '--allowlist', 'known.txt',
      '--checkpoint', 'state.json', '--resume', '--observation-snapshot', 'observed.json',
      '--registered-only', '--csv', '--events',
    ]);
    assert.equal(parsed.action, 'discover-scan');
    assert.equal(parsed.deep, true);
    assert.equal(parsed.scanLimit, 40);
    assert.equal(parsed.filter, 'registered');
    assert.equal(parsed.output, 'csv');
    assert.throws(() => parseCliArguments(['discover-scan', 'x.example', '--deep', '--scan-limit', '51']), CliUsageError);
    assert.throws(() => parseCliArguments(['discover-scan', 'x.example', '--deep', '--concurrency', '4']), CliUsageError);
    assert.throws(() => parseCliArguments(['discover-scan', 'x.example', '--resume']), CliUsageError);
    assert.throws(() => parseCliArguments(['discover-scan', 'x.example', '--registered-only', '--suppressed-only']), CliUsageError);
  });
});

describe('analyst-selected DNS resolvers', () => {
  test('accepts bounded public literal addresses and rejects non-public, hostname, or excessive selections', () => {
    assert.deepEqual(normalizeSelectedDnsResolvers('8.8.8.8, 2606:4700:4700::1111,8.8.8.8'), ['8.8.8.8', '2606:4700:4700::1111']);
    assert.throws(() => normalizeSelectedDnsResolvers('127.0.0.1'), /publicly routable/u);
    assert.throws(() => normalizeSelectedDnsResolvers('10.0.0.53'), /publicly routable/u);
    assert.throws(() => normalizeSelectedDnsResolvers('169.254.1.53'), /publicly routable/u);
    assert.throws(() => normalizeSelectedDnsResolvers('192.0.2.53'), /publicly routable/u);
    assert.throws(() => normalizeSelectedDnsResolvers('::1'), /publicly routable/u);
    assert.throws(() => normalizeSelectedDnsResolvers('fc00::53'), /publicly routable/u);
    assert.throws(() => normalizeSelectedDnsResolvers('resolver.example'), /literal IPv4 or IPv6/u);
    assert.throws(() => normalizeSelectedDnsResolvers('8.8.8.8,8.8.4.4,9.9.9.9,64.6.64.6'), /1 to 3/u);
    assert.throws(() => createSelectedDnsResolvers(['127.0.0.1']), /publicly routable/u);
    assert.deepEqual(Object.keys(createSelectedDnsResolvers(['8.8.8.8'])).sort(), [
      'resolve4', 'resolve6', 'resolveCaa', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveSoa', 'resolveTxt',
    ]);
  });
});

describe('discovery scan allowlists and relationships', () => {
  test('retains an admitted multi-part suffix beyond a single-label byte limit', () => {
    const suffix = `${'x'.repeat(63)}.ck`;
    const domain = `example.${suffix}`;
    const document = buildDiscoveryScanDocument(
      [{ domain, source: `original.${suffix}`, tld: suffix, mutationTypes: ['character_omission'] }],
      [success(0, domain)], metadata({ generatedCandidateCount: 1, selectedCandidateCount: 1 }), new Set(),
    );
    assert.equal(document.results[0]?.tld, suffix);
    assert.equal(document.results[0]?.domain, domain);
  });

  test('bounds and normalizes analyst allowlists without discarding evidence', async () => {
    const text = await readDiscoveryScanListBounded(Readable.from(['# reviewed\nONE.example\n']));
    const allowlist = parseDiscoveryScanAllowlist(text, (value) => classified(value.toLowerCase()));
    assert.deepEqual([...allowlist], ['one.example']);
    const document = buildDiscoveryScanDocument(
      candidates(),
      [success(0, 'one.example', 'registered', true), success(1, 'two.example', 'registered', true), success(2, 'three.example', 'available')],
      metadata(),
      allowlist,
    );
    assert.equal(document.results.length, 3);
    assert.equal(document.results[0]?.review.lane, 'suppressed');
    assert.equal(document.results[2]?.review.lane, 'acquisition_review');
    assert.equal(document.relationships.length, 3);
    assert.ok(document.relationships.every((relationship) => relationship.domainCount === 2));
    assert.equal(document.summary.suppressed, 1);
  });

  test('filters output without changing whole-run coverage or summaries', () => {
    const document = buildDiscoveryScanDocument(
      candidates(),
      [success(0, 'one.example'), success(1, 'two.example', 'unknown'), success(2, 'three.example', 'available')],
      metadata({ filter: 'acquisition' }),
      new Set(),
    );
    assert.deepEqual(document.results.map((item) => item.domain), ['three.example']);
    assert.equal(document.summary.collected, 3);
    assert.equal(document.summary.matched, 1);
    assert.match(formatDiscoveryScanCsv(document), /^domain,availability,/u);
    assert.equal(formatDiscoveryScanDomains(document), 'three.example\n');
  });

  test('neutralizes untrusted collection errors in CSV output', () => {
    const failed: BulkLookupResult = { index: 0, query: 'one.example', ok: false, error: '=HYPERLINK("https://example.invalid")' };
    const document = buildDiscoveryScanDocument(candidates().slice(0, 1), [failed], metadata({ generatedCandidateCount: 1, selectedCandidateCount: 1 }), new Set());
    assert.match(formatDiscoveryScanCsv(document), /"'=HYPERLINK\(""https:\/\/example\.invalid""\)"/u);
  });

  test('metadata CSV retains source versions, previous observation clocks and the original compact columns', () => {
    const retained = { ...success(0, 'one.example'), observedAt: '2026-07-31T00:00:00.000Z', collectionOrigin: 'resumed_checkpoint' as const };
    const document = buildDiscoveryScanDocument(candidates().slice(0, 1), [retained], metadata({ generatedCandidateCount: 1, selectedCandidateCount: 1 }), new Set());
    const compact = formatDiscoveryScanCsv(document);
    assert.equal(compact.split('\n')[0], 'domain,availability,confidence,review_lane,mutation_types,a,aaaa,ns,mx,relationship_ids,error');
    const enriched = formatDiscoveryScanCsv(document, true);
    assert.ok(enriched.split('\n')[1]!.startsWith(`${compact.split('\n')[1]},${document.schema},${document.version},`));
    assert.match(enriched, /,2026-07-31T00:00:00\.000Z,2026-08-01T00:00:00\.000Z,resumed_checkpoint,deep,8,/u);
    assert.match(enriched, /""whois"":""skipped""/u);
    assert.equal(formatDiscoveryScanCsv(document), compact);
    for (const option of ['--csv', '--json', '--plan', '--quiet']) {
      assert.throws(() => parseCliArguments(['discover-scan', 'example.test', '--csv-with-metadata', option]), CliUsageError);
    }
  });

  test('reversibly escapes terminal-unsafe collection errors in JSONL output', () => {
    const error = 'visible\u009b[31m\u202ereversed';
    const failed: BulkLookupResult = { index: 0, query: 'one.example', ok: false, error };
    const document = buildDiscoveryScanDocument(
      candidates().slice(0, 1),
      [failed],
      metadata({ generatedCandidateCount: 1, selectedCandidateCount: 1 }),
      new Set(),
    );
    const jsonl = formatDiscoveryScanJsonLines(document);
    assert.doesNotMatch(jsonl, /[\u0080-\u009f]|\p{Default_Ignorable_Code_Point}/u);
    assert.equal(JSON.parse(jsonl).error, error);
  });
});

describe('chunked discovery collection', () => {
  test('evaluates fulfilled source failures and uncertainty before filtering, including restored results', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-discovery-policies-'));
    const checkpoint = path.join(directory, 'scan.json');
    const argv = ['discover-scan', 'brand.example', '--tlds', 'example', '--scan-limit', '2', '--concurrency', '1'];
    let requests = 0;
    const dependencies = {
      now: () => '2026-08-01T00:00:00.000Z',
      runUnifiedLookup: async (item: ClassifiedQuery) => {
        requests++;
        const result = compactResult(item.value, requests === 1 ? 'unknown' : 'registered');
        result.diagnostics.rdap.status = 'partial';
        return result;
      },
    };
    try {
      const stdout = capture(), stderr = capture();
      assert.equal(await runCli([
        ...argv, '--checkpoint', checkpoint, '--acquisition-only', '--json', '--fail-on', 'source-failure',
      ], { ...dependencies, stdout: stdout.stream, stderr: stderr.stream }), EXIT_CODES.PARTIAL_FAILURE);
      assert.equal(requests, 2);
      const document = JSON.parse(stdout.value());
      assert.deepEqual(document.results, []);
      assert.equal(document.summary.succeeded, 2, 'fulfilled lookups still carry source failures');
      assert.equal(document.summary.failed, 0);
      assert.match(stderr.value(), /source-failure/iu);

      const resumedOutput = capture(), events = capture();
      assert.equal(await runCli([
        ...argv, '--checkpoint', checkpoint, '--resume', '--registered-only', '--domains',
        '--events', '--fail-on', 'inconclusive',
      ], { ...dependencies, stdout: resumedOutput.stream, stderr: events.stream }), EXIT_CODES.PARTIAL_FAILURE);
      assert.equal(requests, 2, 'restored results must not be collected again for policy evaluation');
      assert.equal(resumedOutput.value().trim().split('\n').length, 1, 'only the registered result is presented');
      const completed = JSON.parse(events.value().trim().split('\n').at(-1)!);
      assert.equal(completed.event, 'completed');
      assert.equal(completed.exitCode, EXIT_CODES.PARTIAL_FAILURE);

      const quiet = capture();
      assert.equal(await runCli([
        ...argv, '--checkpoint', checkpoint, '--resume', '--acquisition-only', '--quiet', '--fail-on', 'source-failure',
      ], { ...dependencies, stdout: quiet.stream, stderr: capture().stream }), EXIT_CODES.PARTIAL_FAILURE);
      assert.equal(quiet.value(), '');
      assert.equal(requests, 2);

      const ordinary = capture();
      assert.equal(await runCli([
        ...argv, '--checkpoint', checkpoint, '--resume', '--acquisition-only', '--json',
      ], { ...dependencies, stdout: ordinary.stream, stderr: capture().stream }), EXIT_CODES.SUCCESS);
      assert.deepEqual(JSON.parse(ordinary.value()).results, [], 'no selected policy means no new policy failure');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('runs deterministic chunks, preserves global indexes, and forwards resolver selection', async () => {
    const settled: number[] = [];
    const modes: unknown[] = [];
    const results = await runDiscoveryScanChunks(['one.example', 'two.example', 'three.example'], {
      deep: false,
      chunkSize: 2,
      concurrency: 2,
      dnsResolverServers: ['8.8.8.8'],
      classifyQuery: classified,
      runUnifiedLookup: async (item, options) => {
        modes.push(options);
        return compactResult(item.value);
      },
      onItemSettled: (item) => settled.push(item.index),
    });
    assert.deepEqual(results.map((item) => item.index), [0, 1, 2]);
    assert.deepEqual(settled.sort((a, b) => a - b), [0, 1, 2]);
    assert.ok(modes.every((value) => {
      const options = value as Record<string, unknown>;
      return options.fast === true && options.compact === true
        && JSON.stringify(options.dnsResolverServers) === JSON.stringify(['8.8.8.8']);
    }));
  });
});

describe('discovery observation snapshots', () => {
  test('rejects IP literals from domain-only observation snapshots', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-ip-'));
    try {
      await assert.rejects(() => updateDiscoveryObservationSnapshot(
        path.join(directory, 'observed.json'),
        [{ domain: '192.0.2.1' }],
        [success(0, '192.0.2.1')],
        { deep: true, resolverServers: [] },
        '2026-08-01T00:00:00.000Z',
      ), /invalid domain/u);
      await assert.rejects(() => updateDiscoveryObservationSnapshot(
        path.join(directory, 'time.json'),
        candidates().slice(0, 1),
        [success(0, 'one.example')],
        { deep: true, resolverServers: [] },
        '2026-08-01T00:00:00',
      ), /generation time is invalid/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('reports material changes and preserves prior evidence across a failed attempt', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-'));
    const snapshot = path.join(directory, 'observed.json');
    try {
      const selected = candidates().slice(0, 2);
      const first = await updateDiscoveryObservationSnapshot(
        snapshot, selected,
        [success(0, 'one.example'), success(1, 'two.example')],
        { deep: true, resolverServers: [] },
        '2026-08-01T00:00:00.000Z',
      );
      assert.equal(first.baselineCreated, true);
      const failed: BulkLookupResult = { index: 1, query: 'two.example', ok: false, error: 'timeout' };
      const changedResult = success(0, 'one.example', 'available');
      const second = await updateDiscoveryObservationSnapshot(
        snapshot, selected, [changedResult, failed],
        { deep: true, resolverServers: [] },
        '2026-08-02T00:00:00.000Z',
      );
      assert.deepEqual(second.unavailable, ['two.example']);
      assert.equal(second.changed[0]?.domain, 'one.example');
      const stored = JSON.parse(await readFile(snapshot, 'utf8'));
      assert.equal(stored.schema, CLI_DISCOVERY_OBSERVATION_SCHEMA);
      assert.equal(stored.version, CLI_DISCOVERY_OBSERVATION_VERSION);
      assert.equal(stored.observations[1].latestAttemptState, 'error');
      assert.equal(stored.observations[1].availabilityState, 'registered');
      assert.equal(stored.observations[1].registrationObservedAt, '2026-08-01T00:00:00.000Z');
      assert.equal(stored.observations[1].dnsObservedAt, '2026-08-01T00:00:00.000Z');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('newly usable components establish baselines without inventing changes or agreement', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-baseline-'));
    const snapshot = path.join(directory, 'observed.json');
    const selected = candidates().slice(0, 1);
    const next = (item: BulkLookupResult, day: number) => updateDiscoveryObservationSnapshot(
      snapshot, selected, [item], { deep: true, resolverServers: [] }, `2026-08-0${day}T00:00:00.000Z`);
    try {
      const failed: BulkLookupResult = { index: 0, query: 'one.example', ok: false, error: 'timeout' };
      await next(failed, 1);
      const partial = success(0, 'one.example', 'registered', true);
      assert.ok(partial.ok);
      (partial.result as ReturnType<typeof compactResult>).availability.dns.status = 'partial';
      const registered = success(0, 'one.example');
      for (const recovered of [await next(partial, 2), await next(registered, 3)]) {
        assert.deepEqual(recovered.changed, []);
        assert.equal(recovered.unchanged, 0);
        assert.match(recovered.limitations.join(' '), /newly usable component: 1/u);
      }
      assert.equal((await next(registered, 4)).unchanged, 1);
      await next(failed, 5);
      const changed = await next(success(0, 'one.example', 'available'), 6);
      assert.deepEqual(changed.changed[0]?.changes, [{ field: 'availabilityState', before: 'registered', after: 'available' }]);
      const mismatched = JSON.stringify({ ...JSON.parse(await readFile(snapshot, 'utf8')), observations: [], observationCount: 0 });
      await writeFile(snapshot, mismatched);
      await assert.rejects(next(registered, 7), /members do not match/u);
      assert.equal(await readFile(snapshot, 'utf8'), mismatched);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('resumed older observations cannot roll newer component baselines backwards', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-order-'));
    const snapshot = path.join(directory, 'observed.json');
    const selected = candidates().slice(0, 1);
    const configuration = { deep: true, resolverServers: [] };
    const priorAt = '2026-08-02T00:00:00.000Z';
    try {
      await updateDiscoveryObservationSnapshot(snapshot, selected, [success(0, 'one.example')], configuration, priorAt);
      const before = JSON.parse(await readFile(snapshot, 'utf8')).observations[0];
      const resumed = { ...success(0, 'one.example', 'available'), observedAt: '2026-08-01T00:00:00.000Z', collectionOrigin: 'resumed_checkpoint' as const };
      const report = await updateDiscoveryObservationSnapshot(snapshot, selected, [resumed], configuration, '2026-08-03T00:00:00.000Z');
      const after = JSON.parse(await readFile(snapshot, 'utf8')).observations[0];
      assert.deepEqual(report.changed, []);
      assert.deepEqual(report.unavailableComponents, [{ domain: 'one.example', components: ['registration', 'dns'] }]);
      assert.equal(after.registrationObservedAt, priorAt);
      assert.equal(after.dnsObservedAt, priorAt);
      assert.equal(after.observedAt, priorAt);
      assert.equal(after.availabilityState, before.availabilityState);
      assert.deepEqual(after.dns, before.dns);
      assert.equal(after.latestAttemptState, 'partial');
      assert.match(report.limitations.join(' '), /Older registration observations: 1/u);
      const recovered = await updateDiscoveryObservationSnapshot(snapshot, selected, [success(0, 'one.example', 'available')], configuration, '2026-08-04T00:00:00.000Z');
      assert.equal(recovered.changed.length, 1);
      assert.deepEqual(recovered.unavailable, []);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('equal-time component conflicts preserve the baseline and identify unavailable comparisons', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-tie-'));
    const snapshot = path.join(directory, 'observed.json');
    const selected = candidates().slice(0, 1);
    const configuration = { deep: true, resolverServers: [] };
    const at = '2026-08-02T00:00:00.000Z';
    try {
      await updateDiscoveryObservationSnapshot(snapshot, selected, [success(0, 'one.example')], configuration, at);
      const duplicate = await updateDiscoveryObservationSnapshot(snapshot, selected, [success(0, 'one.example')], configuration, at);
      assert.deepEqual(duplicate.unavailable, []);
      assert.deepEqual(duplicate.changed, []);
      const conflict = success(0, 'one.example', 'available');
      assert.ok(conflict.ok);
      const availability = (conflict.result as Record<string, unknown>).availability as Record<string, unknown>;
      availability.dns = { status: 'success', records: { a: ['192.0.2.99'], aaaa: [], ns: [], mx: [] } };
      const report = await updateDiscoveryObservationSnapshot(snapshot, selected, [conflict], configuration, at);
      assert.deepEqual(report.changed, []);
      assert.deepEqual(report.unavailableComponents, [{ domain: 'one.example', components: ['registration', 'dns'] }]);
      assert.match(report.limitations.join(' '), /Conflicting equal-time registration observations: 1/u);
      assert.match(report.limitations.join(' '), /Conflicting equal-time DNS observations: 1/u);
      const stored = JSON.parse(await readFile(snapshot, 'utf8')).observations[0];
      assert.equal(stored.availabilityState, 'registered');
      assert.deepEqual(stored.dns.a, ['192.0.2.11']);
      assert.equal(stored.latestRegistrationState, 'unavailable');
      assert.equal(stored.latestAttemptState, 'partial');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('preserves complete DNS evidence when a later component is partial', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-partial-'));
    const snapshot = path.join(directory, 'observed.json');
    try {
      const selected = candidates().slice(0, 1);
      await updateDiscoveryObservationSnapshot(
        snapshot, selected, [success(0, 'one.example')],
        { deep: true, resolverServers: [] }, '2026-08-01T00:00:00.000Z',
      );
      const partial = success(0, 'one.example');
      if (partial.ok) {
        const availability = (partial.result as Record<string, unknown>).availability as Record<string, unknown>;
        availability.dns = { status: 'partial', records: { a: [], aaaa: [], ns: [], mx: [] } };
      }
      const result = await updateDiscoveryObservationSnapshot(
        snapshot, selected, [partial],
        { deep: true, resolverServers: [] }, '2026-08-02T00:00:00.000Z',
      );
      assert.deepEqual(result.changed, []);
      assert.deepEqual(result.unavailable, ['one.example']);
      assert.deepEqual(result.unavailableComponents, [{ domain: 'one.example', components: ['dns'] }]);
      const stored = JSON.parse(await readFile(snapshot, 'utf8'));
      const observation = stored.observations[0];
      assert.equal(observation.latestAttemptState, 'partial');
      assert.equal(observation.latestDnsState, 'partial');
      assert.deepEqual(observation.dns.a, ['192.0.2.11']);
      assert.equal(observation.dns.status, 'success');
      assert.equal(observation.dnsObservedAt, '2026-08-01T00:00:00.000Z');
      assert.equal(observation.registrationObservedAt, '2026-08-02T00:00:00.000Z');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('DNS answers without a usable time are not dated by the attempt, and never replace dated ones', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-undated-'));
    const selected = candidates().slice(0, 1), configuration = { deep: true, resolverServers: [] };
    const query = { status: 'success', detail: 'records' };
    const check = (address: string, clock: Readonly<Record<string, unknown>>) => {
      const item = success(0, 'one.example');
      assert.ok(item.ok);
      const { availability } = item.result as { availability: Record<string, unknown> };
      Object.assign(availability, { hasNullMx: false, hasSpf: true, hasDmarc: true, dns: { source: 'dns', truncated: false,
        diagnostics: { a: query, spf: query, dmarc: query }, records: { a: [address], aaaa: [], ns: [], mx: [], spf: ['v=spf1 -all'], dmarc: ['v=DMARC1; p=none'] }, ...clock } });
      return item;
    };
    const dated = (day: number) => ({ status: 'success', complete: true, observedAt: `2026-08-0${day}T00:00:00.000Z` });
    const undated = { status: 'partial', complete: false, observedAt: null };
    try {
      for (const [name, first] of [['kept', dated(1)], ['empty', undated]] as const) {
        const snapshot = path.join(directory, `${name}.json`);
        const read = async (item: BulkLookupResult, day: number) => {
          const { changed } = await updateDiscoveryObservationSnapshot(snapshot, selected, [item], configuration, `2026-08-0${day}T00:00:00.000Z`);
          const { dnsObservedAt, latestDnsState, dns } = JSON.parse(await readFile(snapshot, 'utf8')).observations[0];
          return [dnsObservedAt, latestDnsState, dns.a[0], changed.length];
        };
        const known = first !== undated;
        assert.deepEqual(await read(check('192.0.2.1', first), 1), [known ? '2026-08-01T00:00:00.000Z' : null, known ? 'success' : 'partial', '192.0.2.1', 0]);
        assert.deepEqual(await read(check('192.0.2.2', undated), 2), [known ? '2026-08-01T00:00:00.000Z' : null, 'partial', '192.0.2.1', 0]);
        // The next dated answer is compared with the last dated one, where there is one.
        assert.deepEqual(await read(check('192.0.2.2', dated(3)), 3), ['2026-08-03T00:00:00.000Z', 'success', '192.0.2.2', known ? 1 : 0]);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('a limited query behind a successful summary is retained as partial DNS, not reported as a removal', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-limited-'));
    const selected = candidates().slice(0, 1), configuration = { deep: true, resolverServers: [] };
    const item = (hasSpf: boolean, spf?: Record<string, unknown>) => {
      const row = success(0, 'one.example');
      assert.ok(row.ok);
      const { availability } = row.result as ReturnType<typeof compactResult>;
      Object.assign(availability, { hasSpf });
      Object.assign(availability.dns, spf ? { diagnostics: { spf } } : {});
      return row;
    };
    const update = async (name: string, row: BulkLookupResult, at: string) => {
      const snapshot = path.join(directory, name);
      const report = await updateDiscoveryObservationSnapshot(snapshot, selected, [row], configuration, at);
      return { report, observation: JSON.parse(await readFile(snapshot, 'utf8')).observations[0] };
    };
    const limited = item(false, { status: 'success', detail: 'timeout' });
    try {
      await update('baseline.json', item(true), '2026-08-01T00:00:00.000Z');
      const held = await update('baseline.json', limited, '2026-08-02T00:00:00.000Z');
      assert.deepEqual(held.report.changed, []);
      assert.deepEqual(held.report.unavailableComponents, [{ domain: 'one.example', components: ['dns'] }]);
      assert.deepEqual([held.observation.latestDnsState, held.observation.dns.hasSpf], ['partial', true]);
      assert.equal(held.observation.dnsObservedAt, '2026-08-01T00:00:00.000Z');
      const first = await update('first.json', limited, '2026-08-02T00:00:00.000Z');
      assert.deepEqual([first.observation.dns.status, first.observation.dns.hasSpf, first.observation.dns.hasDmarc], ['partial', null, false]);
      // A settled negative answer still reports the removal.
      const removed = await update('baseline.json', item(false, { status: 'not_found', detail: 'no_data' }), '2026-08-03T00:00:00.000Z');
      assert.deepEqual(removed.report.changed, [{ domain: 'one.example', changes: [{ field: 'dns.hasSpf', before: true, after: false }] }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('a null MX needs its own settled query in the review reason and in the snapshot', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-null-mx-'));
    const selected = candidates().slice(0, 1), at = '2026-08-01T00:00:00.000Z';
    const records = { status: 'success', detail: 'records' }, timeout = { status: 'success', detail: 'timeout' };
    try {
      for (const status of ['success', 'partial']) for (const [mx, supported] of [[records, true], [undefined, true], [timeout, false], [{ ...records, discarded: 1 }, false]] as const) {
        const label = `${status} ${JSON.stringify(mx)}`;
        const row = success(0, 'one.example');
        assert.ok(row.ok);
        const { availability } = row.result as ReturnType<typeof compactResult>;
        Object.assign(availability, { hasMx: false, hasNullMx: true });
        Object.assign(availability.dns.records, { mx: [{ priority: 0, exchange: '.' }] });
        Object.assign(availability.dns, { status, ...(mx ? { diagnostics: { mx } } : {}) });
        const [item] = buildDiscoveryScanDocument(selected, [row], metadata({ generatedCandidateCount: 1, selectedCandidateCount: 1 }), new Set()).results;
        assert.ok(item);
        assert.equal(item.review.reasons.some(reason => /does not accept mail/u.test(reason)), supported, label);
        // The exported summary still mirrors the recorded flags beside the query itself.
        assert.equal(item.dnsSummary.hasNullMx, true, label);
        const snapshot = path.join(directory, 'observed.json');
        await updateDiscoveryObservationSnapshot(snapshot, selected, [row], { deep: true, resolverServers: [] }, at);
        const { dns } = JSON.parse(await readFile(snapshot, 'utf8')).observations[0];
        assert.deepEqual([dns.status, dns.hasNullMx, dns.hasSpf, dns.hasDmarc], [supported ? status : 'partial', supported ? true : null, false, false], label);
        await rm(snapshot);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects a reader-only version 1 snapshot without replacing its contents', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-observed-v1-'));
    const snapshot = path.join(directory, 'observed.json');
    const domains = ['one.example'];
    const configuration = { domains, deep: true, resolverServers: [] as string[] };
    try {
      const retired = `${JSON.stringify({
        schema: CLI_DISCOVERY_OBSERVATION_SCHEMA,
        version: 1,
        generatedAt: '2026-07-31T00:00:00.000Z',
        configurationDigestSha256: snapshotConfigurationDigest(configuration),
        observationCount: 1,
        observations: [{
          domain: 'one.example',
          observedAt: '2026-07-31T00:00:00.000Z',
          latestAttemptAt: '2026-07-31T00:00:00.000Z',
          latestAttemptState: 'success',
          availabilityState: 'registered',
          confidence: 'high',
          dns: { status: 'success', a: ['192.0.2.1'], aaaa: [], ns: [], mx: [], hasNullMx: false, hasSpf: false, hasDmarc: false },
        }],
      }, null, 2)}\n`;
      await writeFile(snapshot, retired, { mode: 0o600 });
      await assert.rejects(
        updateDiscoveryObservationSnapshot(
          snapshot, candidates().slice(0, 1), [success(0, 'one.example')],
          { deep: true, resolverServers: [] }, '2026-08-01T00:00:00.000Z',
        ),
        /must use whoisleuth\.cli\.discovery-observation-snapshot version 2/u,
      );
      assert.equal(await readFile(snapshot, 'utf8'), retired);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('discover-scan runner', () => {
  test('metadata CSV preserves a partial exit and emits events only on stderr', async () => {
    const stdout = capture();
    const stderr = capture();
    let requests = 0, tick = 0;
    const code = await runCli(['discover-scan', 'brand.example', '--scan-limit', '2', '--csv-with-metadata', '--events'], {
      stdout: stdout.stream, stderr: stderr.stream, now: () => new Date(Date.UTC(2026, 7, 2, 0, 0, tick++)).toISOString(),
      loadTyposquatGenerator: async () => ({
        MAX_GENERATION_TLDS: 20, MUTATION_FAMILY_IDS: ['character_omission'],
        MUTATION_LABELS: { character_omission: 'Character omission' },
        normalizeMutationFamilyIds: () => [], normalizeCustomDictionaryTerms: () => ({ values: [], rejectedCount: 0 }),
        generateTyposquatCandidateSet: () => ({ inputValid: true, candidates: candidates(), version: 1 }),
      }),
      classifyQuery: classified,
      runUnifiedLookup: async (item) => {
        requests += 1;
        if (item.value === 'two.example') throw new Error('=fixture failure');
        return compactResult(item.value);
      },
    });
    assert.equal(code, EXIT_CODES.PARTIAL_FAILURE);
    assert.equal(requests, 2);
    const clocks = [...stdout.value().matchAll(/,(\d{4}-[^,]+Z),(\d{4}-[^,]+Z),current_run,/gu)];
    assert.equal(clocks.length, 2);
    assert.ok(clocks.every(match => match[1]! < match[2]! && match[2] === clocks[0]![2]));
    assert.match(stdout.value(), /^domain,availability,/u);
    assert.match(stdout.value(), /,source_schema,source_version,observed_at,report_generated_at,/u);
    assert.match(stdout.value(), /,'=fixture failure,whoisleuth\.cli\.discovery-scan,/u);
    assert.doesNotMatch(stdout.value(), /\x1b|"event":/u);
    assert.match(stderr.value(), /"event":"started"/u);
  });
  test('rejects invalid or non-public resolver selections before planning or generation', async () => {
    let generationCalls = 0;
    for (const resolver of ['not-an-ip', '127.0.0.1', '192.0.2.1']) {
      const stdout = capture();
      const stderr = capture();
      const code = await runCli([
        'discover-scan', 'brand.example', '--plan', '--resolver', resolver, '--json',
      ], {
        stdout: stdout.stream,
        stderr: stderr.stream,
        loadTyposquatGenerator: async () => {
          generationCalls += 1;
          throw new Error('Candidate generation must not run for an invalid resolver');
        },
      });
      assert.equal(code, EXIT_CODES.USAGE);
      assert.equal(stdout.value(), '');
      assert.match(stderr.value(), /DNS resolver selection/u);
    }
    assert.equal(generationCalls, 0);
  });

  test('composes generation, compact collection, review, and JSON output', async () => {
    const stdout = capture();
    const stderr = capture();
    const received: Array<Record<string, unknown>> = [];
    let tick = 0;
    const code = await runCli([
      'discover-scan', 'brand.example', '--scan-limit', '2', '--resolver', '8.8.8.8', '--json',
    ], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => new Date(Date.UTC(2026, 7, 1, 0, 0, tick++)).toISOString(),
      loadTyposquatGenerator: async () => ({
        MAX_GENERATION_TLDS: 20,
        MUTATION_FAMILY_IDS: ['character_omission'],
        MUTATION_LABELS: { character_omission: 'Character omission' },
        normalizeMutationFamilyIds: () => [],
        normalizeCustomDictionaryTerms: () => ({ values: [], rejectedCount: 0 }),
        generateTyposquatCandidateSet: () => ({ inputValid: true, candidates: candidates(), version: 1 }),
      }),
      classifyQuery: classified,
      runUnifiedLookup: async (item, options) => {
        received.push(options as Record<string, unknown>);
        return compactResult(item.value);
      },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    const document = JSON.parse(stdout.value());
    assert.equal(document.schema, 'whoisleuth.cli.discovery-scan');
    assert.equal(document.summary.collected, 2);
    assert.equal(document.generation.generatedCandidateCount, 3);
    assert.deepEqual(document.collection, {
      chunkSize: 25,
      concurrency: 4,
      resolver: 'mixed',
      dnsResolver: 'analyst_selected',
      registryEndpointResolution: 'system_default',
      serviceAddressResolution: 'system_default',
      resolverServers: ['8.8.8.8'],
    });
    assert.match(document.limitations.join(' '), /selected resolver applies to DNS record and delegation evidence only/iu);
    assert.ok(received.every((options) => options.fast === true && options.compact === true));
    for (const result of document.results) {
      assert.ok(result.observedAt > '2026-08-01T00:00:00.000Z');
      assert.ok(result.observedAt < document.generatedAt);
    }
    assert.equal(document.results[0].collectionOrigin, 'current_run');
    assert.deepEqual(document.results[0].collectionContext, {
      dnsResolver: 'analyst_selected', resolverServers: ['8.8.8.8'],
    });
    assert.equal(stderr.value(), '');
  });

  test('preserves retained observation time and origin across complete and mixed resumes', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-discovery-resume-'));
    const generatedAt = '2026-09-05T00:00:00.000Z';
    const retainedAt = '2026-08-01T00:00:00.000Z';
    const selected = candidates().slice(0, 2);
    const context = { dnsResolver: 'analyst_selected' as const, resolverServers: ['8.8.8.8'] };
    const generator = async () => ({
      MAX_GENERATION_TLDS: 20,
      MUTATION_FAMILY_IDS: ['character_omission'],
      MUTATION_LABELS: { character_omission: 'Character omission' },
      normalizeMutationFamilyIds: () => [],
      normalizeCustomDictionaryTerms: () => ({ values: [], rejectedCount: 0 }),
      generateTyposquatCandidateSet: () => ({ inputValid: true, candidates: selected, version: 1 }),
    });
    const retained = selected.map((candidate, index) => ({
      ...success(index, candidate.domain),
      observedAt: retainedAt,
      collectionOrigin: 'resumed_checkpoint' as const,
      collectionContext: context,
    }));
    try {
      const completeStdout = capture();
      let completeCollections = 0;
      const completeCode = await runCli([
        'discover-scan', 'brand.example', '--scan-limit', '2', '--resolver', '8.8.8.8',
        '--checkpoint', 'fixture-state.json', '--resume', '--json',
      ], {
        stdout: completeStdout.stream,
        stderr: capture().stream,
        now: () => generatedAt,
        loadTyposquatGenerator: generator,
        classifyQuery: classified,
        createBulkCheckpointWriter: async () => ({
          initialResults: retained,
          record: () => {},
          flush: async () => {},
        }),
        runUnifiedLookup: async () => { completeCollections += 1; return compactResult('unused.example'); },
      });
      assert.equal(completeCode, EXIT_CODES.SUCCESS);
      assert.equal(completeCollections, 0);
      const complete = JSON.parse(completeStdout.value());
      assert.ok(complete.results.every((item: Record<string, unknown>) => item.observedAt === retainedAt));
      assert.ok(complete.results.every((item: Record<string, unknown>) => item.collectionOrigin === 'resumed_checkpoint'));

      const mixedStdout = capture();
      let mixedCollections = 0, offset = 0;
      const snapshot = path.join(directory, 'observed.json');
      const mixedCode = await runCli([
        'discover-scan', 'brand.example', '--deep', '--scan-limit', '2', '--resolver', '8.8.8.8',
        '--checkpoint', 'fixture-state.json', '--resume', '--observation-snapshot', snapshot, '--json',
      ], {
        stdout: mixedStdout.stream,
        stderr: capture().stream,
        now: () => new Date(Date.parse(generatedAt) + offset++).toISOString(),
        loadTyposquatGenerator: generator,
        classifyQuery: classified,
        createBulkCheckpointWriter: async () => ({
          initialResults: retained.slice(0, 1),
          record: () => {},
          flush: async () => {},
        }),
        runUnifiedLookup: async () => { mixedCollections += 1; throw new Error('fixture collection unavailable'); },
      });
      assert.equal(mixedCode, EXIT_CODES.PARTIAL_FAILURE);
      assert.equal(mixedCollections, 1);
      const mixed = JSON.parse(mixedStdout.value());
      assert.equal(mixed.results[0].observedAt, retainedAt);
      assert.equal(mixed.results[0].collectionOrigin, 'resumed_checkpoint');
      assert.ok(mixed.results[1].observedAt > generatedAt);
      assert.ok(mixed.results[1].observedAt < mixed.generatedAt);
      assert.equal(mixed.results[1].collectionOrigin, 'current_run');
      const stored = JSON.parse(await readFile(snapshot, 'utf8'));
      assert.equal(stored.observations[0].registrationObservedAt, retainedAt);
      assert.equal(stored.observations[0].dnsObservedAt, retainedAt);
      assert.equal(stored.observations[0].latestAttemptAt, retainedAt);
      assert.equal(stored.observations[0].collectionOrigin, 'resumed_checkpoint');
      assert.equal(stored.generatedAt, mixed.generatedAt);
      assert.equal(stored.observations[1].latestAttemptAt, mixed.results[1].observedAt);
      assert.equal(stored.observations[1].collectionOrigin, 'current_run');
      assert.equal(stored.observations[1].latestAttemptState, 'error');
      assert.equal(stored.observations[1].observedAt, null);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects retained checkpoints from a different DNS resolver context', async () => {
    let collectionCalls = 0;
    const code = await runCli([
      'discover-scan', 'brand.example', '--scan-limit', '1', '--resolver', '8.8.8.8',
      '--checkpoint', 'fixture-state.json', '--resume', '--json',
    ], {
      stdout: capture().stream,
      stderr: capture().stream,
      now: () => '2026-09-05T00:00:00.000Z',
      loadTyposquatGenerator: async () => ({
        MAX_GENERATION_TLDS: 20,
        MUTATION_FAMILY_IDS: ['character_omission'],
        MUTATION_LABELS: { character_omission: 'Character omission' },
        normalizeMutationFamilyIds: () => [],
        normalizeCustomDictionaryTerms: () => ({ values: [], rejectedCount: 0 }),
        generateTyposquatCandidateSet: () => ({ inputValid: true, candidates: candidates(), version: 1 }),
      }),
      classifyQuery: classified,
      createBulkCheckpointWriter: async () => ({
        initialResults: [{
          ...success(0, 'one.example'),
          observedAt: '2026-08-01T00:00:00.000Z',
          collectionOrigin: 'resumed_checkpoint',
          collectionContext: { dnsResolver: 'analyst_selected', resolverServers: ['9.9.9.9'] },
        }],
        record: () => {},
        flush: async () => {},
      }),
      runUnifiedLookup: async () => { collectionCalls += 1; return compactResult('one.example'); },
    });
    assert.equal(code, EXIT_CODES.USAGE);
    assert.equal(collectionCalls, 0);
  });
});
