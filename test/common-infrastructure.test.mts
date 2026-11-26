import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  buildCommonInfrastructureSnapshot,
  DEFAULT_UPSTREAM_COMMIT,
  FRESHNESS_DAYS,
  MAX_SOURCE_BYTES,
  main,
  parseArguments,
  SNAPSHOT_PATH,
  verifyCloudflareRanges,
  commonInfrastructureHealth,
  parseSource,
  SOURCE_DEFINITIONS,
  CLOUDFLARE_RANGE_URLS,
} from '../tools/common-infrastructure-snapshot.mts';
import { OFFICIAL_CLOUD_RANGE_URLS } from '../packages/contracts/common-infrastructure.mts';
import { infrastructureSource } from './fixtures/common-infrastructure-sources.mts';
import {
  classifyCommonInfrastructureAddress,
  COMMON_INFRASTRUCTURE_SNAPSHOT,
  parseCommonInfrastructureSnapshot,
} from '../frontend/src/lib/analysis/common-infrastructure.ts';
import { encodeRetainedSourceEdition } from '../packages/evidence/retained-source-edition.mts';
import { readCurrentInfrastructureEdition } from '../packages/relationships/infrastructure-edition.mts';

function warningList(version: number, list: string[]) {
  return JSON.stringify({
    name: 'Fixture warning list',
    version,
    type: 'cidr',
    matching_attributes: ['ip-src', 'ip-dst'],
    list,
  });
}

function verifiedWarningFetch(version: number): typeof fetch {
  return async input => {
    const url = String(input);
    if (url === CLOUDFLARE_RANGE_URLS[0]) return new Response('198.19.0.0/24\n');
    if (url === CLOUDFLARE_RANGE_URLS[1]) return new Response('2001:db8::/32\n');
    return new Response(infrastructureSource(url === OFFICIAL_CLOUD_RANGE_URLS['amazon-aws'] ? 'amazon-aws'
      : url === OFFICIAL_CLOUD_RANGE_URLS['google-gcp'] ? 'google-gcp' : 'cloudflare', version, ['198.19.0.0/24', '2001:db8::/32']));
  };
}

function snapshotWithRanges(values: string[]) {
  return {
    ...structuredClone(COMMON_INFRASTRUCTURE_SNAPSHOT),
    entryCount: values.length,
    sources: COMMON_INFRASTRUCTURE_SNAPSHOT.sources.map((source) => ({
      ...source, values: source.id === 'public-dns-core' ? [...values] : [],
    })),
  };
}

describe('Common-infrastructure catalogue', () => {
  test('projects current official cloud ranges with exact source identity, both families and historical compatibility', () => {
    const now = new Date('2026-09-23T12:00:00.000Z');
    for (const id of ['amazon-aws', 'google-gcp']) {
      const definition = SOURCE_DEFINITIONS.find(item => item.id === id)!;
      const text = infrastructureSource(id, 20260923, ['192.0.2.0/24', '2001:db8::/32', '192.0.2.0/24']);
      const { snapshot, ageDays } = parseSource(definition, text, now);
      assert.equal(ageDays, 0);
      assert.deepEqual(snapshot.values, ['192.0.2.0/24', '2001:db8::/32']);
      assert.equal(snapshot.sourceDate, '2026-09-23');
      assert.match(snapshot.sourcePath, /^https:/u);
      const raw = snapshotWithRanges([]);
      const index = raw.sources.findIndex(item => item.id === id);
      // Historical snapshots may have excluded this provider.
      if (index >= 0) raw.sources.splice(index, 1);
      raw.sources.push({ ...snapshot, values: [...snapshot.values] });
      raw.excludedSources = raw.excludedSources.filter(item => item.id !== id);
      raw.entryCount = snapshot.values.length;
      const admitted = parseCommonInfrastructureSnapshot(raw);
      const match = classifyCommonInfrastructureAddress('192.0.2.1', admitted).find(item => item.sourceId === id)!;
      assert.ok(match);
      assert.ok(match.provenance.includes(snapshot.sourcePath));
      assert.equal(match.sourceDigestSha256, snapshot.sourceDigestSha256);
      const compact = parseSource(definition, infrastructureSource(id, 20260923, [
        '192.0.2.0/25', '192.0.2.128/26', '192.0.2.192/26', '192.0.2.4/32',
        '198.51.100.0/25', '198.51.100.192/26',
        '2001:db8::/33', '2001:db8:8000::/33', '2001:db8::1/128',
      ]), now).snapshot;
      assert.deepEqual(compact.values, ['192.0.2.0/24', '198.51.100.0/25', '198.51.100.192/26', '2001:db8::/32']);
      const legacy = structuredClone(raw);
      const provider = legacy.sources.find(item => item.id === id)!;
      Object.assign(provider, { sourcePath: `lists/${id}/list.json` });
      assert.match(classifyCommonInfrastructureAddress('192.0.2.1', parseCommonInfrastructureSnapshot(legacy))[0]!.provenance, /warning-lists/u);
      for (const bad of [
        infrastructureSource(id, 20260924, snapshot.values),
        infrastructureSource(id, 20260231, snapshot.values),
        text.replace('192.0.2.0/24', 'private invalid range'),
        text.replace('syncToken', 'missingToken'),
        text.replace('00-00-00', '99-00-00').replace('T00:00:00', 'T99:00:00'),
      ]) assert.throws(() => parseSource(definition, bad, now), /future|valid|malformed/u);
    }
  });
  test('keeps publisher age separate from bounded official verification and rejects altered proof', async () => {
    const now = new Date('2026-09-23T12:00:00.000Z');
    const snapshot = await buildCommonInfrastructureSnapshot(DEFAULT_UPSTREAM_COMMIT, { now: () => now, fetchImpl: verifiedWarningFetch(20260811) });
    const health = commonInfrastructureHealth(now, snapshot);
    assert.equal(health.state, 'stale'); // Other, unverified older sources are excluded.
    assert.equal(health.sourceAges.find(item => item.id === 'cloudflare')?.ageDays, 0);
    assert.equal(snapshot.sources.find(item => item.id === 'cloudflare')?.sourceDate, '2026-08-11');
    assert.equal(commonInfrastructureHealth(new Date('2026-09-22'), snapshot).state, 'unavailable');
    const changed = structuredClone(snapshot);
    const proof = changed.sources.find(item => item.id === 'cloudflare')?.verification;
    assert.ok(proof);
    for (const mutation of [
      { rangesSha256: '0'.repeat(64) }, { observedAt: '2026-09-24T00:00:00.000Z' },
      { observedAt: '2026-08-01T00:00:00.000Z' }, { sources: [] },
    ]) {
      assert.throws(() => commonInfrastructureHealth(now, { ...snapshot, sources: snapshot.sources.map(source => source.id === 'cloudflare'
        ? { ...source, verification: { ...proof, ...mutation } } : source) }), /provenance/u);
    }
  });
  test('keeps official attribution through a verified edition without changing historical edition support', async () => {
    const now = new Date('2026-09-23T12:00:00.000Z');
    const snapshot = await buildCommonInfrastructureSnapshot(DEFAULT_UPSTREAM_COMMIT, { now: () => now, fetchImpl: verifiedWarningFetch(20260923) });
    const file = await encodeRetainedSourceEdition('infrastructure', snapshot);
    const admitted = await readCurrentInfrastructureEdition(file.text, file.digest, now);
    const cloudMatches = classifyCommonInfrastructureAddress('2001:db8::1', admitted).filter(item => item.category === 'cloud_platform');
    assert.equal(cloudMatches.length, 2);
    assert.ok(cloudMatches.every(item => item.provenance.includes('https://')));
    await assert.rejects(readCurrentInfrastructureEdition(file.text + ' ', file.digest, now), /digest/u);
    const historical = structuredClone(snapshot);
    for (const source of historical.sources) Object.assign(source, { sourcePath: `lists/${source.id}/list.json` });
    const legacyFile = await encodeRetainedSourceEdition('infrastructure', historical);
    const legacy = await readCurrentInfrastructureEdition(legacyFile.text, legacyFile.digest, now);
    assert.equal(classifyCommonInfrastructureAddress('2001:db8::1', legacy).length, 3);
    const wrongPublisher = structuredClone(snapshot);
    Object.assign(wrongPublisher.sources[0]!, { sourcePath: 'https://publisher.example/ranges.json' });
    const invalidFile = await encodeRetainedSourceEdition('infrastructure', wrongPublisher);
    await assert.rejects(readCurrentInfrastructureEdition(invalidFile.text, invalidFile.digest, now), /publisher URL/u);
  });
  test('uses the checked-in bounded, attributed snapshot without a runtime request', () => {
    assert.equal(COMMON_INFRASTRUCTURE_SNAPSHOT.schema, 'whoisleuth.common-infrastructure');
    assert.equal(COMMON_INFRASTRUCTURE_SNAPSHOT.version, 1);
    assert.ok(COMMON_INFRASTRUCTURE_SNAPSHOT.entryCount > 0);
    assert.ok(COMMON_INFRASTRUCTURE_SNAPSHOT.entryCount <= 20_000);
    assert.match(COMMON_INFRASTRUCTURE_SNAPSHOT.source.repository, /^https:\/\/github\.com\/MISP\//u);
    assert.match(COMMON_INFRASTRUCTURE_SNAPSHOT.source.commit, /^[0-9a-f]{40}$/u);
    assert.equal(COMMON_INFRASTRUCTURE_SNAPSHOT.source.licence, 'CC0-1.0 OR BSD-2-Clause');
    const activeIds = COMMON_INFRASTRUCTURE_SNAPSHOT.sources.map((source) => source.id);
    const excludedIds = COMMON_INFRASTRUCTURE_SNAPSHOT.excludedSources.map((source) => source.id);
    assert.deepEqual([...activeIds, ...excludedIds].sort(), [
      'amazon-aws', 'cloudflare', 'google-gcp', 'public-dns-core',
    ]);
    assert.ok(activeIds.includes('public-dns-core'));
  });

  test('qualifies exact IPv4 and IPv6 CIDR matches with provenance and limitations', () => {
    const ipv4Source = COMMON_INFRASTRUCTURE_SNAPSHOT.sources.find((source) =>
      source.values.some((value) => /^\d/u.test(value)));
    assert.ok(ipv4Source);
    const ipv4Range = ipv4Source.values.find((value) => /^\d/u.test(value));
    assert.ok(ipv4Range);
    const ipv4 = ipv4Range.split('/')[0];
    const ipv4Matches = classifyCommonInfrastructureAddress(ipv4);
    assert.ok(ipv4Matches.some((match) => match.sourceId === ipv4Source.id));
    assert.match(ipv4Matches[0]?.limitation ?? '', /not an origin host/iu);
    assert.match(ipv4Matches[0]?.sourceDigestSha256 ?? '', /^[0-9a-f]{64}$/u);

    const customSources = [
      ...structuredClone(COMMON_INFRASTRUCTURE_SNAPSHOT.sources)
        .filter((source) => source.id !== 'google-gcp'),
      {
        id: 'google-gcp', label: 'Google Cloud Platform', category: 'cloud_platform',
        sourceDate: '2026-08-10', sourceDigestSha256: '1'.repeat(64), values: ['2001:4860::/32'],
      },
    ];
    const custom = parseCommonInfrastructureSnapshot({
      ...structuredClone(COMMON_INFRASTRUCTURE_SNAPSHOT),
      entryCount: customSources.reduce((total, source) => total + source.values.length, 0),
      sources: customSources,
      excludedSources: COMMON_INFRASTRUCTURE_SNAPSHOT.excludedSources
        .filter((source) => source.id !== 'google-gcp'),
    });
    assert.ok(classifyCommonInfrastructureAddress('2001:4860::1', custom)
      .some((match) => match.sourceId === 'google-gcp'));
  });

  test('keeps malformed and non-matching values neutral', () => {
    assert.deepEqual(classifyCommonInfrastructureAddress(''), []);
    assert.deepEqual(classifyCommonInfrastructureAddress('not-an-address'), []);
    assert.deepEqual(classifyCommonInfrastructureAddress('192.0.2.1'), []);
    assert.deepEqual(classifyCommonInfrastructureAddress('2001:db8::1'), []);
  });

  test('matches independent family, exact-host and prefix-edge cases without crossing address families', () => {
    for (const [cidr, positive, negative] of [
      ['192.0.2.0/24', '192.0.2.255', '192.0.3.0'],
      ['192.0.2.128/25', '192.0.2.128', '192.0.2.127'],
      ['192.0.2.1/32', '192.0.2.1', '192.0.2.2'],
      ['255.255.255.255/32', '255.255.255.255', '255.255.255.254'],
      ['0.0.0.0/0', '255.255.255.255', '::1'],
      ['2001:db8::/32', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff', '2001:db9::'],
      ['2001:db8::1/128', '2001:0db8:0:0:0:0:0:1', '2001:db8::2'],
      ['::/0', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '192.0.2.1'],
      ['::ffff:192.0.2.1/128', '::ffff:c000:201', '192.0.2.1'],
    ] as const) {
      const snapshot = parseCommonInfrastructureSnapshot(snapshotWithRanges([cidr]));
      const matches = classifyCommonInfrastructureAddress(positive, snapshot);
      assert.deepEqual(matches.map((match) => match.cidr), [cidr]);
      assert.equal(matches[0]?.sourceId, 'public-dns-core');
      assert.deepEqual(classifyCommonInfrastructureAddress(negative, snapshot), []);
    }
  });

  test('preserves source order and the first matching range instead of selecting the narrowest prefix', () => {
    const raw = snapshotWithRanges(['192.0.2.0/24', '192.0.2.1/32']);
    const other = raw.sources.find((source) => source.id !== 'public-dns-core');
    assert.ok(other);
    other.values = ['::/0', '192.0.2.1/32'];
    raw.entryCount += other.values.length;
    const snapshot = parseCommonInfrastructureSnapshot(raw);
    const matches = classifyCommonInfrastructureAddress('192.0.2.1', snapshot);
    assert.deepEqual(matches.map((match) => match.sourceId), raw.sources.filter((source) => source.values.length).map((source) => source.id));
    assert.equal(matches.find((match) => match.sourceId === 'public-dns-core')?.cidr, '192.0.2.0/24');
    assert.equal(matches.find((match) => match.sourceId === other.id)?.cidr, '192.0.2.1/32');
  });

  test('detaches admitted data from the caller and never caches a mutable direct-call snapshot', () => {
    const raw = snapshotWithRanges(['192.0.2.1/32']);
    const snapshot = parseCommonInfrastructureSnapshot(raw);
    const source = raw.sources.find((item) => item.id === 'public-dns-core');
    assert.ok(source);
    assert.equal(classifyCommonInfrastructureAddress('192.0.2.1', raw).length, 1);
    source.values[0] = '198.51.100.1/32';
    source.label = 'Updated fixture label';
    assert.equal(classifyCommonInfrastructureAddress('192.0.2.1', raw).length, 0);
    assert.equal(classifyCommonInfrastructureAddress('198.51.100.1', raw)[0]?.sourceLabel, 'Updated fixture label');
    const retained = classifyCommonInfrastructureAddress('192.0.2.1', snapshot);
    assert.equal(retained.length, 1);
    assert.notEqual(retained[0]?.sourceLabel, 'Updated fixture label');
    assert.equal(classifyCommonInfrastructureAddress('198.51.100.1', snapshot).length, 0);
    const retainedSource = snapshot.sources.find((item) => item.id === 'public-dns-core');
    assert.ok(retainedSource);
    assert.throws(() => Object.assign(retainedSource, { label: 'Cannot mutate an admitted snapshot' }), TypeError);
    assert.throws(() => Object.assign(retainedSource.values, { 0: '198.51.100.1/32' }), TypeError);
    assert.equal(Object.isFrozen(snapshot.source), true);
    assert.equal(Object.isFrozen(snapshot.excludedSources), true);
    assert.equal(Object.isFrozen(snapshot.limitations), true);
  });

  test('admits the existing maximum inventory without changing its boundary', () => {
    const values = Array.from({ length: 20_000 }, (_, index) => `198.18.${Math.floor(index / 256)}.${index % 256}/32`);
    const raw = snapshotWithRanges(values);
    const snapshot = parseCommonInfrastructureSnapshot(raw);
    assert.equal(snapshot.entryCount, 20_000);
    assert.equal(classifyCommonInfrastructureAddress('198.18.78.31', snapshot)[0]?.cidr, '198.18.78.31/32');
    assert.deepEqual(classifyCommonInfrastructureAddress('198.18.78.32', snapshot), []);
    assert.throws(() => parseCommonInfrastructureSnapshot(snapshotWithRanges([...values, '198.18.78.32/32'])), /invalid contract|entry count/u);
    const aggregate = snapshotWithRanges([]);
    assert.ok(aggregate.sources[0] && aggregate.sources[1]);
    aggregate.sources[0].values = values.slice(0, 19_999);
    aggregate.sources[1].values = ['198.51.100.1/32', '198.51.100.2/32'];
    Object.defineProperty(aggregate.sources[1].values, 0, { get() { throw new Error('Over-limit ranges must not be read'); } });
    aggregate.entryCount = 20_000;
    assert.throws(() => parseCommonInfrastructureSnapshot(aggregate), /invalid contract/u);
  });

  test('distinguishes an old publication date from an independently verified allocation', async () => {
    const bodies = [
      infrastructureSource('amazon-aws', 20260720, ['198.18.0.0/24', '2001:db8::/32']),
      warningList(20260720, ['198.19.0.0/24']),
      infrastructureSource('google-gcp', 20260720, ['2001:4860::/32']),
    ];
    let calls = 0;
    const snapshot = await buildCommonInfrastructureSnapshot('a'.repeat(40), {
      now: () => new Date('2026-07-31T00:00:00.000Z'),
      fetchImpl: async () => new Response(bodies[calls++] ?? '', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    });

    assert.equal(snapshot.sources.length, 4);
    assert.deepEqual(snapshot.excludedSources, []);
    assert.equal(snapshot.entryCount, 10);

    const stale = await buildCommonInfrastructureSnapshot('a'.repeat(40), {
      now: () => new Date('2026-07-31T00:00:00.000Z'),
      fetchImpl: verifiedWarningFetch(20240101),
    });
    assert.deepEqual(stale.sources.map((source) => source.id), ['cloudflare', 'public-dns-core']);
    assert.equal(stale.sources[0]?.sourceDate, '2024-01-01');
    assert.equal(stale.sources[0]?.verification?.observedAt, '2026-07-31T00:00:00.000Z');
    assert.equal(stale.sources[0]?.verification?.sources.length, 2);
    assert.equal(stale.excludedSources.length, 2);
    assert.ok(stale.excludedSources.every((source) => source.reason === 'stale'));

    const exactBoundary = await buildCommonInfrastructureSnapshot('a'.repeat(40), {
      now: () => new Date('2026-07-31T00:00:00.000Z'),
      fetchImpl: verifiedWarningFetch(20260701),
    });
    assert.equal(exactBoundary.sources.length, 4, `A source exactly ${FRESHNESS_DAYS} days old remains active.`);
    const beyondBoundary = await buildCommonInfrastructureSnapshot('a'.repeat(40), {
      now: () => new Date('2026-07-31T00:00:00.000Z'),
      fetchImpl: verifiedWarningFetch(20260630),
    });
    assert.equal(beyondBoundary.sources.length, 2);
    assert.equal(beyondBoundary.excludedSources.length, 2);

    await assert.rejects(
      buildCommonInfrastructureSnapshot('a'.repeat(40), {
        now: () => new Date('2026-03-01T00:00:00.000Z'),
        fetchImpl: verifiedWarningFetch(20260231),
      }),
      /not a valid date/iu,
    );
  });

  test('cannot renew verification with changed, malformed, unavailable or oversized official ranges', async () => {
    const values = ['198.19.0.0/24', '2001:db8::/32'];
    const now = new Date('2026-07-31T00:00:00.000Z');
    const proof = await verifyCloudflareRanges(values, now, verifiedWarningFetch(20240101));
    assert.match(proof.rangesSha256, /^[a-f0-9]{64}$/u);
    for (const [response, expected] of [
      [() => new Response('198.19.1.0/24\n'), /ranges differ/u],
      [() => new Response('198.19.0.0/24\n198.19.0.0/24\n'), /duplicate entries/u],
      [() => new Response('<html>Unavailable</html>'), /malformed entries/u],
      [() => new Response('unavailable', { status: 503 }), /HTTP 503/u],
      [() => new Response('x'.repeat(16 * 1024 + 1)), /response byte limit/u],
    ] as const) {
      await assert.rejects(verifyCloudflareRanges(values, now, async input => String(input).endsWith('/ips-v6')
        ? new Response('2001:db8::/32\n') : response()), expected);
    }
  });

  test('rejects oversized responses before parsing', async () => {
    let cancelled = false;
    const payload = new ReadableStream({ cancel() { cancelled = true; } });
    await assert.rejects(
      buildCommonInfrastructureSnapshot('b'.repeat(40), {
        now: () => new Date('2026-07-31T00:00:00.000Z'),
        fetchImpl: async () => new Response(payload, {
          status: 200,
          headers: { 'content-length': String(MAX_SOURCE_BYTES + 1) },
        }),
      }),
      /exceeds its byte limit/iu,
    );
    assert.equal(cancelled, true);
  });

  test('fails closed when any required upstream source cannot be validated', async () => {
    let calls = 0;
    await assert.rejects(
      buildCommonInfrastructureSnapshot('b'.repeat(40), {
        now: () => new Date('2026-07-31T00:00:00.000Z'),
        fetchImpl: async () => {
          calls += 1;
          return calls === 2
            ? new Response('temporarily unavailable', { status: 503 })
            : new Response(infrastructureSource('amazon-aws', 20260720, ['198.18.0.0/24', '2001:db8::/32']));
        },
      }),
      /HTTP 503/iu,
    );
    assert.equal(calls, 2);
  });

  test('check-only compares the complete retained source set rather than only the commit', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-common-infrastructure-'));
    const outputPath = path.join(directory, SNAPSHOT_PATH);
    const bodies = [
      infrastructureSource('amazon-aws', 20260720, ['198.18.0.0/24', '2001:db8::/32']),
      warningList(20260720, ['198.19.0.0/24']),
      infrastructureSource('google-gcp', 20260720, ['2001:4860::/32']),
    ];
    const buildOptions = () => {
      let calls = 0;
      return {
        now: () => new Date('2026-07-31T00:00:00.000Z'),
        fetchImpl: async () => new Response(bodies[calls++] ?? '', { status: 200 }),
      };
    };
    try {
      const snapshot = await buildCommonInfrastructureSnapshot('c'.repeat(40), buildOptions());
      await mkdir(path.dirname(outputPath), { recursive: true });
      await writeFile(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        stdout: { write: () => true },
        stderr: { write: () => true },
      }), 0);

      let message = '';
      let diagnostic = '';
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        now: () => new Date('2026-08-20T00:00:00.000Z'),
        stdout: { write: value => { message += value; } },
        stderr: { write: value => { diagnostic += value; } },
      }), 1);
      assert.match(message, /Validated retained content/u);
      assert.match(diagnostic, /Freshness review required.*amazon-aws, cloudflare, google-gcp/u);
      assert.doesNotMatch(diagnostic, /differs/u);
      assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')), snapshot, 'a freshness check cannot refresh or remove evidence');

      let futureCalls = 0;
      diagnostic = '';
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        now: () => new Date('2026-07-30T00:00:00.000Z'),
        fetchImpl: async () => { futureCalls++; throw new Error('Future retained input must fail before fetching'); },
        stdout: { write: () => true },
        stderr: { write: value => { diagnostic += value; } },
      }), 1);
      assert.match(diagnostic, /generatedAt is in the future/u);
      assert.equal(futureCalls, 0);

      const changed = structuredClone(snapshot);
      const firstSource = changed.sources[0];
      assert.ok(firstSource);
      Object.assign(firstSource, { sourceDigestSha256: '0'.repeat(64) });
      await writeFile(outputPath, `${JSON.stringify(changed, null, 2)}\n`, 'utf8');
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        stdout: { write: () => true },
        stderr: { write: () => true },
      }), 1);

      const changedValue = structuredClone(snapshot);
      const changedSource = changedValue.sources[0];
      assert.ok(changedSource);
      Object.assign(changedSource, {
        values: changedSource.values.map((value, index) => index === 0 ? '203.0.113.0/24' : value),
      });
      await writeFile(outputPath, `${JSON.stringify(changedValue, null, 2)}\n`, 'utf8');
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        stdout: { write: () => true },
        stderr: { write: () => true },
      }), 1);

      const changedLabel = structuredClone(snapshot);
      const labelledSource = changedLabel.sources[0];
      assert.ok(labelledSource);
      Object.assign(labelledSource, { label: 'Unreviewed replacement label' });
      await writeFile(outputPath, `${JSON.stringify(changedLabel, null, 2)}\n`, 'utf8');
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        stdout: { write: () => true },
        stderr: { write: () => true },
      }), 1);

      const changedContract = structuredClone(snapshot) as Record<string, unknown>;
      changedContract.maximumEntries = 19_999;
      await writeFile(outputPath, `${JSON.stringify(changedContract, null, 2)}\n`, 'utf8');
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        stdout: { write: () => true },
        stderr: { write: () => true },
      }), 1);

      const changedGeneratedAt = structuredClone(snapshot) as Record<string, unknown>;
      changedGeneratedAt.generatedAt = '2026-07-30T00:00:00.000Z';
      await writeFile(outputPath, `${JSON.stringify(changedGeneratedAt, null, 2)}\n`, 'utf8');
      assert.equal(await main(['--commit', 'c'.repeat(40), '--check-only'], {
        repositoryRoot: directory,
        ...buildOptions(),
        stdout: { write: () => true },
        stderr: { write: () => true },
      }), 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects incomplete, duplicated, malformed, and partially excluded retained snapshots', () => {
    const snapshot = structuredClone(COMMON_INFRASTRUCTURE_SNAPSHOT) as Record<string, unknown>;
    const sources = snapshot.sources as Array<Record<string, unknown>>;
    assert.throws(
      () => parseCommonInfrastructureSnapshot({ ...snapshot, sources: sources.slice(1) }),
      /unsupported contract|entry count/iu,
    );
    assert.throws(
      () => parseCommonInfrastructureSnapshot({ ...snapshot, sources: [sources[0], sources[0], ...sources.slice(2)] }),
      /invalid contract/iu,
    );
    assert.throws(
      () => parseCommonInfrastructureSnapshot({ ...snapshot, excludedSources: [{ id: 'missing', reason: 'stale' }] }),
      /excluded source|entry count/iu,
    );
    const malformed = structuredClone(snapshot) as Record<string, unknown>;
    const malformedSources = malformed.sources as Array<Record<string, unknown>>;
    malformedSources[0] = { ...malformedSources[0], sourceDate: '2026-02-31' };
    assert.throws(() => parseCommonInfrastructureSnapshot(malformed), /invalid contract/iu);
    const invalidCidr = structuredClone(snapshot) as Record<string, unknown>;
    const invalidSources = invalidCidr.sources as Array<Record<string, unknown>>;
    invalidSources[0] = { ...invalidSources[0], values: ['999.1.1.1/24'] };
    invalidCidr.entryCount = 1 + invalidSources.slice(1)
      .reduce((total, source) => total + (source.values as unknown[]).length, 0);
    assert.throws(() => parseCommonInfrastructureSnapshot(invalidCidr), /invalid contract/iu);
  });

  test('parses explicit maintenance arguments without accepting moving refs', () => {
    assert.deepEqual(parseArguments([]), {
      commit: COMMON_INFRASTRUCTURE_SNAPSHOT.source.commit,
      checkOnly: false,
    });
    assert.deepEqual(parseArguments(['--commit', 'c'.repeat(40), '--check-only']), {
      commit: 'c'.repeat(40),
      checkOnly: true,
    });
    assert.throws(() => parseArguments(['--commit', 'main']), /full lowercase SHA-1/iu);
  });
});
