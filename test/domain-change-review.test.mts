import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  DOMAIN_CHANGE_INPUT_SCHEMA,
  MAX_DOMAIN_CHANGE_RECORDS,
  reviewDomainChange,
} from '../lib/domain-change-review.mts';
import { buildOfflineEvidenceReview } from '../cli/offline-evidence-review.mts';

const NOW = '2026-08-05T05:00:00.000Z';

function input() {
  return {
    schema: DOMAIN_CHANGE_INPUT_SCHEMA,
    version: 1,
    domain: 'example.test',
    authoritySnapshots: [
      {
        label: 'Authority A', source: 'direct authority fixture', state: 'observed', observedAt: NOW,
        records: [
          { owner: 'example.test', type: 'A', ttl: 300, value: '192.0.2.10' },
          { owner: 'example.test', type: 'CDS', ttl: 300, value: '12345 13 2 aabb' },
          { owner: '_submission._tcp.example.test', type: 'SRV', ttl: 300, value: '10 5 587 mail.example.test' },
          { owner: 'example.test', type: 'TXT', ttl: 300, value: 'sensitive fixture value' },
        ],
      },
      {
        label: 'Authority B', source: 'direct authority fixture', state: 'observed', observedAt: NOW,
        records: [
          { owner: 'example.test', type: 'A', ttl: 600, value: '192.0.2.10' },
          { owner: 'example.test', type: 'CDS', ttl: 600, value: '12345 13 2 aabb' },
        ],
      },
    ],
    resolverSnapshots: [
      { label: 'Resolver A', source: 'resolver fixture', state: 'observed', observedAt: NOW, records: [{ owner: 'example.test', type: 'A', value: '192.0.2.10' }] },
      { label: 'Resolver B', source: 'resolver fixture', state: 'observed', observedAt: NOW, records: [{ owner: 'example.test', type: 'A', value: '192.0.2.20' }] },
    ],
    acmeDependencies: [
      { method: 'dns-01', owner: '_acme-challenge.example.test', target: 'validation.example.net', provider: 'Fixture CA', state: 'partial' },
    ],
    certificate: {
      state: 'observed', observedAt: NOW,
      currentSpkiSha256: 'a'.repeat(64), plannedSpkiSha256: 'b'.repeat(64),
      mustStaple: true, ocspStapled: false, embeddedSctCount: 0,
    },
    hsts: {
      state: 'observed', observedAt: NOW, header: 'max-age=31536000; includeSubDomains',
      preloadState: 'not_listed', source: 'analyst-supplied pinned fixture',
    },
  };
}

describe('domain change review', () => {
  test('preserves TXT spaces and requires independent authority observations for automation', () => {
    const value = input();
    value.authoritySnapshots.forEach((snapshot, i) => {
      snapshot.records = [
        { owner: '@', type: 'TXT', value: i ? '"alpha beta"' : '"alpha  beta"', ttl: 300 },
        { owner: '@', type: 'CSYNC', value: '1 3 A', ttl: 300 },
      ];
    });
    const matrix = reviewDomainChange(value, NOW).authoritativeRecordMatrix;
    assert.equal(matrix.find(row => row.type === 'TXT')?.state, 'different');
    value.authoritySnapshots.pop();
    assert.equal(reviewDomainChange(value, NOW).dnssecAutomation.state, 'partial');
  });

  test('distinguishes a queried empty set from missing and partial query scope', () => {
    const value = {
      schema: DOMAIN_CHANGE_INPUT_SCHEMA, version: 2, domain: 'example.test',
      authoritySnapshots: ['A', 'B', 'C'].map((label) => ({
        label, source: 'fixture authority', state: 'observed', observedAt: NOW, records: [],
        queries: [{ owner: '@', type: 'MX', state: 'observed' }],
      })),
    };
    const complete = reviewDomainChange(value, NOW);
    assert.equal(complete.gate.pass, true);
    assert.equal(complete.authoritativeRecordMatrix[0]?.state, 'aligned');
    assert.deepEqual(complete.authoritativeRecordMatrix[0]?.observations.map((item) => item.values), [[], [], []]);
    for (const state of ['partial', 'unavailable']) {
      const incomplete = structuredClone(value);
      incomplete.authoritySnapshots[2]!.state = state;
      incomplete.authoritySnapshots[2]!.queries[0]!.state = state;
      const result = reviewDomainChange(incomplete, NOW);
      assert.equal(result.authoritativeRecordMatrix[0]?.state, 'insufficient');
      assert.equal(result.gate.pass, false);
    }
    value.authoritySnapshots[2]!.queries = [];
    const unqueried = reviewDomainChange(value, NOW);
    assert.equal(unqueried.gate.pass, false);
    assert.equal(unqueried.authoritativeRecordMatrix[0]?.observations[2]?.state, 'not_queried');
    assert.equal(unqueried.authoritativeRecordMatrix[0]?.state, 'insufficient');
    assert.throws(() => reviewDomainChange({ ...value, version: 3 }, NOW), /version 1 or 2/u);
  });

  test('does not describe queried-empty DNSSEC automation types as published records', () => {
    const value = {
      schema: DOMAIN_CHANGE_INPUT_SCHEMA, version: 2, domain: 'example.test',
      authoritySnapshots: ['A', 'B'].map((label) => ({
        label, source: 'fixture authority', state: 'observed', observedAt: NOW, records: [],
        queries: ['CDS', 'CDNSKEY', 'CSYNC'].map((type) => ({ owner: '@', type, state: 'observed' })),
      })),
    };
    const review = reviewDomainChange(value, NOW);
    assert.equal(review.dnssecAutomation.state, 'not_observed');
    assert.equal(review.dnssecAutomation.cdsObserved, false);
    assert.equal(review.dnssecAutomation.cdnskeyObserved, false);
    assert.equal(review.dnssecAutomation.csyncObserved, false);
  });

  test('preserves each contributing observation time separately from review generation', () => {
    const value = input();
    value.authoritySnapshots[0]!.observedAt = '2026-08-01T01:00:00.000Z';
    value.authoritySnapshots[1]!.observedAt = '2026-08-02T02:00:00.000Z';
    value.resolverSnapshots[0]!.observedAt = '2026-08-03T03:00:00.000Z';
    value.certificate.observedAt = '2026-08-04T04:00:00.000Z';
    const before = structuredClone(value);
    const review = reviewDomainChange(value, NOW);
    assert.equal(review.version, 3);
    assert.equal(review.generatedAt, NOW);
    assert.deepEqual(review.authoritativeRecordMatrix[0]?.observations.map((item) => item.observedAt), [
      '2026-08-01T01:00:00.000Z', '2026-08-02T02:00:00.000Z',
    ]);
    assert.equal(review.resolverDivergenceMatrix[0]?.observations[0]?.observedAt, '2026-08-03T03:00:00.000Z');
    assert.equal(review.certificate.observedAt, '2026-08-04T04:00:00.000Z');
    assert.deepEqual(review.sourceObservations.authorities.map((item) => item.observedAt), [
      '2026-08-01T01:00:00.000Z', '2026-08-02T02:00:00.000Z',
    ]);
    assert.deepEqual(value, before);
    for (const snapshot of value.authoritySnapshots) { snapshot.state = 'unavailable'; snapshot.records = []; }
    const empty = reviewDomainChange({ ...value, certificate: null }, NOW);
    assert.deepEqual(empty.authoritativeRecordMatrix, []);
    assert.equal(empty.sourceObservations.authorities.length, 2);
    assert.equal(empty.sourceObservations.authorities[0]?.observedAt, '2026-08-01T01:00:00.000Z');
    assert.equal(empty.sourceObservations.authorities[0]?.state, 'unavailable');
    assert.equal(empty.certificate.observedAt, null);
  });

  test('an optional resolver comparison needs query evidence, even for empty answers', () => {
    const pair = (role: string, queried: boolean) => ['A', 'B'].map(label => ({
      label: role + label, source: 'fixture', state: 'observed', observedAt: NOW, records: [],
      queries: queried ? [{ owner: '@', type: 'A', state: 'observed' }] : [],
    }));
    const value = { schema: DOMAIN_CHANGE_INPUT_SCHEMA, version: 2, domain: 'example.test', authoritySnapshots: pair('Authority', true) };
    assert.equal(reviewDomainChange(value, NOW).gate.pass, true);
    const empty = reviewDomainChange({ ...value, resolverSnapshots: pair('Resolver', false) }, NOW);
    assert.equal(empty.gate.pass, false);
    assert.match(empty.gate.reasons.join(' '), /resolver query evidence/u);
    assert.equal(reviewDomainChange({ ...value, resolverSnapshots: pair('Resolver', true) }, NOW).gate.pass, true);
  });

  test('future authority and resolver observations retain provenance but cannot establish agreement', () => {
    const samples = (role: string) => ['A', 'B', 'C'].map(label => ({
      label: `${role} ${label}`, source: 'fixture', state: 'observed', observedAt: NOW,
      records: [{ owner: '@', type: 'CDS', value: '12345 13 2 aabb' }],
      queries: ['CDS', 'MX'].map(type => ({ owner: '@', type, state: 'observed' })),
    }));
    for (const key of ['authoritySnapshots', 'resolverSnapshots'] as const) {
      const value = { schema: DOMAIN_CHANGE_INPUT_SCHEMA, version: 2, domain: 'example.test',
        authoritySnapshots: samples('Authority'), resolverSnapshots: samples('Resolver') };
      const future = '2026-08-05T06:00:00.001+01:00';
      value[key][1]!.observedAt = future;
      const original = structuredClone(value);
      const result = reviewDomainChange(value, NOW);
      assert.deepEqual(value, original);
      assert.equal(result.state, 'review');
      assert.equal(result.gate.pass, false);
      assert.match(result.gate.reasons.join(' '), /B evidence is after the review time/u);
      const authority = key === 'authoritySnapshots';
      const rows = authority ? result.authoritativeRecordMatrix : result.resolverDivergenceMatrix;
      assert.deepEqual(rows.map(row => row.state), ['insufficient', 'insufficient']);
      assert.deepEqual(rows.map(row => row.observations[1]!.state), ['partial', 'partial']);
      assert.equal(result.dnssecAutomation.state, authority ? 'partial' : 'review_ready');
      const sources = authority ? result.sourceObservations.authorities : result.sourceObservations.resolvers;
      assert.equal(sources[1]!.observedAt, '2026-08-05T05:00:00.001Z');
      assert.equal(sources[1]!.state, 'partial');
      assert.equal(reviewDomainChange(value, future).gate.pass, true);
      value[key][1]!.queries[0]!.state = 'unavailable';
      assert.throws(() => reviewDomainChange(value, NOW), /contradicts/u);
    }
  });

  test('future certificate or HSTS evidence cannot satisfy the readiness gate', () => {
    for (const role of ['certificate', 'hsts'] as const) {
      const value = input();
      for (const item of value.authoritySnapshots) item.records = item.records.slice(0, 1);
      value.resolverSnapshots = [];
      value.acmeDependencies = [];
      value.certificate.ocspStapled = true;
      value.certificate.embeddedSctCount = 1;
      assert.equal(reviewDomainChange(value, NOW).gate.pass, true);
      value[role].observedAt = '2026-08-05T05:00:00.001Z';
      const result = reviewDomainChange(value, NOW);
      assert.equal(result.gate.pass, false);
      assert.match(result.gate.reasons.join(' '), /after the review time/u);
    }
  });

  test('fails closed without two complete, comparable authority observations', () => {
    const empty = reviewDomainChange({
      schema: DOMAIN_CHANGE_INPUT_SCHEMA,
      version: 1,
      domain: 'example.test',
      authoritySnapshots: [],
      resolverSnapshots: [],
      acmeDependencies: [],
      certificate: null,
      hsts: null,
    }, NOW);
    assert.equal(empty.state, 'review');
    assert.equal(empty.gate.pass, false);
    assert.match(empty.gate.reasons.join(' '), /two complete authority observations/iu);
    assert.match(empty.gate.reasons.join(' '), /No comparable authority record evidence/iu);

    const oneAuthorityBase = input();
    const oneAuthority = {
      ...oneAuthorityBase,
      authoritySnapshots: oneAuthorityBase.authoritySnapshots.slice(0, 1),
      resolverSnapshots: [],
      acmeDependencies: [],
      certificate: null,
      hsts: null,
    };
    assert.equal(reviewDomainChange(oneAuthority, NOW).gate.pass, false);

    const emptyAuthorities = input();
    emptyAuthorities.authoritySnapshots.forEach((snapshot) => { snapshot.records = []; });
    assert.equal(reviewDomainChange({
      ...emptyAuthorities,
      resolverSnapshots: [],
      acmeDependencies: [],
      certificate: null,
      hsts: null,
    }, NOW).gate.pass, false);

    const aligned = input();
    aligned.authoritySnapshots.forEach((snapshot) => {
      snapshot.records = [{ owner: 'example.test', type: 'A', ttl: 300, value: '192.0.2.10' }];
    });
    assert.equal(reviewDomainChange({
      ...aligned,
      resolverSnapshots: [],
      acmeDependencies: [],
      certificate: null,
      hsts: null,
    }, NOW).gate.pass, true);
  });

  test('fails closed for explicitly incomplete certificate and HSTS evidence', () => {
    const value = input();
    value.authoritySnapshots.forEach((snapshot) => {
      snapshot.records = [{ owner: 'example.test', type: 'A', ttl: 300, value: '192.0.2.10' }];
    });
    const result = reviewDomainChange({
      ...value,
      resolverSnapshots: [],
      acmeDependencies: [],
      certificate: {
        state: 'unavailable', observedAt: NOW,
        currentSpkiSha256: null, plannedSpkiSha256: null,
        mustStaple: null, ocspStapled: null, embeddedSctCount: null,
      },
      hsts: {
        state: 'observed', observedAt: NOW, header: null,
        preloadState: 'unavailable', source: 'analyst-supplied pinned fixture',
      },
    }, NOW);
    assert.equal(result.gate.pass, false);
    assert.match(result.gate.reasons.join(' '), /Certificate evidence is unavailable/iu);
    assert.match(result.gate.reasons.join(' '), /HSTS preload evidence is unavailable/iu);
  });

  test('keeps authority, resolver, DNSSEC, ACME, TLS, service, and preload evidence explicit', () => {
    const result = reviewDomainChange(input(), NOW);
    assert.equal(result.schema, 'whoisleuth.domain-change.review');
    assert.equal(result.state, 'review');
    assert.equal(result.gate.pass, false);
    assert.equal(result.authoritativeRecordMatrix.find((row) => row.type === 'A')?.state, 'aligned');
    assert.equal(result.resolverDivergenceMatrix.find((row) => row.type === 'A')?.state, 'different');
    assert.equal(result.dnssecAutomation.state, 'review_ready');
    assert.equal(result.certificate.continuity, 'changes');
    assert.equal(result.certificate.findings.length, 2);
    assert.equal(result.services[0]?.owner, '_submission._tcp.example.test');
    assert.equal(result.hsts?.preloadState, 'not_listed');
    assert.match(result.gate.reasons.join(' '), /Resolver observations differ/iu);
  });

  test('hashes TXT data and never calls unavailable evidence an empty answer', () => {
    const value = input();
    value.authoritySnapshots[1]!.state = 'unavailable';
    value.authoritySnapshots[1]!.records = [];
    const result = reviewDomainChange(value, NOW);
    const txt = result.authoritativeRecordMatrix.find((row) => row.type === 'TXT');
    assert.match(txt?.observations[0]?.values[0] ?? '', /^sha256:[a-f0-9]{64}$/u);
    assert.equal(txt?.state, 'insufficient');
    assert.match(result.gate.reasons.join(' '), /Authority B evidence is unavailable/iu);
    assert.doesNotMatch(JSON.stringify(result), /sensitive fixture value/u);
  });

  test('preserves case-sensitive CDNSKEY public-key material', () => {
    const value = input();
    value.authoritySnapshots[0]!.records.push({
      owner: 'example.test',
      type: 'CDNSKEY',
      ttl: 300,
      value: '257 3 13 AbCdEf+/=',
    });
    const result = reviewDomainChange(value, NOW);
    const cdnskey = result.authoritativeRecordMatrix.find((row) => row.type === 'CDNSKEY');
    assert.deepEqual(cdnskey?.observations[0]?.values, ['257 3 13 AbCdEf+/=']);
  });

  test('canonicalises structured DNS data without changing case-sensitive service parameters', () => {
    const value = input();
    value.authoritySnapshots[0]!.records.push(
      {
        owner: 'example.test',
        type: 'HTTPS',
        ttl: 300,
        value: '1 service.example.test alpn=h2 ech=AbCdEf+/=',
      },
      {
        owner: 'example.test',
        type: 'CAA',
        ttl: 300,
        value: '0 ISSUE "ca.example"',
      },
      {
        owner: 'example.test',
        type: 'NS',
        ttl: 300,
        value: 'ns1.other.test',
      },
    );
    const result = reviewDomainChange(value, NOW);
    const https = result.authoritativeRecordMatrix.find((row) => row.type === 'HTTPS');
    const caa = result.authoritativeRecordMatrix.find((row) => row.type === 'CAA');
    const nameserver = result.authoritativeRecordMatrix.find((row) => row.type === 'NS');
    assert.deepEqual(https?.observations[0]?.values, ['1 service.example.test alpn=h2 ech=AbCdEf+/=']);
    assert.deepEqual(caa?.observations[0]?.values, ['0 issue ca.example']);
    assert.deepEqual(nameserver?.observations[0]?.values, ['ns1.other.test']);
  });

  test('dispatches through the offline review command contract', () => {
    const envelope = buildOfflineEvidenceReview(JSON.stringify(input()), NOW);
    assert.equal(envelope.kind, 'domain_change');
    assert.equal((envelope.result as { schema: string }).schema, 'whoisleuth.domain-change.review');
  });

  test('rejects unknown keys, invalid addresses, and record-count overflow', () => {
    assert.throws(() => reviewDomainChange({ ...input(), unexpected: true }, NOW), /unknown field/iu);
    const invalidAddress = input();
    invalidAddress.authoritySnapshots[0]!.records[0]!.value = 'not-an-address';
    assert.throws(() => reviewDomainChange(invalidAddress, NOW), /A data must contain one valid address/iu);
    const overflow = input();
    overflow.authoritySnapshots = [{
      label: 'Authority A', source: 'fixture', state: 'observed', observedAt: NOW,
      records: Array.from({ length: MAX_DOMAIN_CHANGE_RECORDS + 1 }, () => ({ owner: 'example.test', type: 'NS', ttl: 300, value: 'ns.example.test' })),
    }];
    assert.throws(() => reviewDomainChange(overflow, NOW), /limited to/iu);
    assert.throws(() => reviewDomainChange({ ...input(), domain: 'example.test\nignored.test' }, NOW), /control characters/iu);
  });
});
