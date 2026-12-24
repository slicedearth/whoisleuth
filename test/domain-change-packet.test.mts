import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { verifyOfflineArtifact } from '../cli/artifact-verify.mts';
import { sha256ArtifactDigestV2 } from '../frontend/src/lib/analysis/artifact-integrity.ts';
import {
  DOMAIN_CHANGE_PACKET_INPUT_SCHEMA,
  DOMAIN_CHANGE_PACKET_SCHEMA,
  DOMAIN_CHANGE_PACKET_VERSION,
  buildDomainChangePacket,
} from '../lib/domain-change-packet.mts';

const NOW = '2026-08-05T06:00:00.000Z';

async function redigest<T extends Record<string, unknown>>(value: T): Promise<T> {
  const { integrity, ...unsigned } = value;
  return {
    ...unsigned,
    integrity: { ...(integrity as Record<string, unknown>), digestSha256: await sha256ArtifactDigestV2(unsigned) },
  } as unknown as T;
}

function changeInput(address: string) {
  return {
    schema: 'whoisleuth.domain-change.input',
    version: 1,
    domain: 'example.test',
    authoritySnapshots: [
      { label: 'Authority A', source: 'fixture authority', state: 'observed', observedAt: NOW, records: [{ owner: 'example.test', type: 'A', value: address, ttl: 300 }] },
      { label: 'Authority B', source: 'fixture authority', state: 'observed', observedAt: NOW, records: [{ owner: 'example.test', type: 'A', value: address, ttl: 600 }] },
    ],
    resolverSnapshots: [],
    acmeDependencies: [],
    certificate: null,
    hsts: null,
  };
}

function packetInput() {
  return {
    schema: DOMAIN_CHANGE_PACKET_INPUT_SCHEMA,
    version: 1,
    domain: 'example.test',
    reference: 'CHG-42',
    preChange: changeInput('192.0.2.10'),
    postChange: changeInput('192.0.2.20'),
    assurance: {
      schema: 'whoisleuth.domain-assurance.input',
      version: 2,
      kind: 'planned-change',
      domain: 'example.test',
      change: {
        reference: 'CHG-42',
        startsAt: '2026-08-05T05:00:00Z',
        endsAt: '2026-08-05T07:00:00Z',
        milestones: [{
          id: 'dns', label: 'DNS published', expectedBy: NOW, evidenceSource: 'saved authority evidence',
          state: 'observed', observedAt: NOW, evidenceReference: 'post-change:dns',
        }],
        rollbackCriteria: [{ id: 'rollback-resolution', condition: 'Resolution is unavailable', owner: 'Change lead', state: 'not_met' }],
        postChangeChecks: [{
          id: 'post-dns', label: 'DNS agrees', expectedState: 'Two authorities agree', evidenceSource: 'saved authority evidence',
          state: 'matched', evidenceReference: 'post-change:dns',
        }],
      },
    },
  };
}

describe('domain change packet', () => {
  test('post-change evidence must not predate the baseline, nor milestones postdate the review', async () => {
    const reversed = packetInput();
    reversed.postChange.authoritySnapshots[0]!.observedAt = '2026-08-05T05:30:00Z';
    const packet = await buildDomainChangePacket(reversed, NOW);
    assert.equal(packet.state, 'review');
    assert.match(packet.gate.reasons.join(' '), /predates the baseline/);
    assert.deepEqual(packet.summary.changedAuthoritativeRecordSets, []);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(packet))).state, 'verified');
    const future = packetInput();
    future.assurance.change.milestones[0]!.observedAt = '2026-08-05T06:00:01Z';
    await assert.rejects(buildDomainChangePacket(future, NOW), /after the review/);
  });

  test('repeated conflicts count once per automation type and remain verifiable', async () => {
    const value = packetInput();
    value.postChange.authoritySnapshots.forEach((snapshot, index) => {
      snapshot.records = Array.from({ length: 4 }, (_, zone) => ({
        owner: 'zone' + zone + '.example.test', type: 'CSYNC', value: (index + 1) + ' 3 A', ttl: 300,
      }));
    });
    const packet = await buildDomainChangePacket(value, NOW);
    assert.deepEqual(packet.evidence.postChange.dnssecAutomation.conflictingTypes, ['CSYNC']);
    assert.match(packet.gate.reasons.join(' '), /Comparison evidence is incomplete for example.test A/u);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(packet))).state, 'verified');
  });

  test('continues to verify the immutable published packet shape without inventing missing times', async () => {
    const bytes = readFileSync(new URL('./fixtures/cli-domain-change-packet-v2.json', import.meta.url), 'utf8');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), 'fa140ed955f32ed351a37316c5e0ca28cd0b85376d96afe051e0d7836d837868');
    const original = JSON.parse(bytes);
    assert.equal(original.version, 2);
    assert.equal(original.evidence.preChange.version, 1);
    assert.equal(Object.hasOwn(original.evidence.preChange.certificate, 'observedAt'), false);
    assert.equal((await verifyOfflineArtifact(bytes)).state, 'verified');
    assert.equal(JSON.stringify(original, null, 2) + '\n', bytes);
  });

  test('verifies source times in current packets and rejects missing or internally contradictory provenance', async () => {
    const value = packetInput();
    value.preChange.authoritySnapshots[0]!.observedAt = '2026-08-04T06:00:00.000Z';
    const packet = await buildDomainChangePacket(value, NOW);
    assert.equal(packet.version, 4);
    assert.equal(packet.evidence.preChange.version, 3);
    assert.equal(packet.evidence.preChange.authoritativeRecordMatrix[0]?.observations[0]?.observedAt, '2026-08-04T06:00:00.000Z');
    assert.equal(packet.evidence.postChange.authoritativeRecordMatrix[0]?.observations[0]?.observedAt, NOW);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(packet))).state, 'verified');
    const mutations: Array<(item: typeof packet) => void> = [
      (item) => { Reflect.deleteProperty(item.evidence.preChange, 'sourceObservations'); },
      (item) => { Reflect.deleteProperty(item.evidence.preChange.authoritativeRecordMatrix[0]!.observations[0]!, 'observedAt'); },
      (item) => { Reflect.set(item.evidence.preChange.authoritativeRecordMatrix[0]!.observations[0]!, 'observedAt', NOW); },
      (item) => { Reflect.set(item.evidence.preChange.certificate, 'observedAt', NOW); },
      (item) => { Reflect.set(item.evidence.preChange, 'version', 1); },
      (item) => { Reflect.set(item, 'version', 999); },
    ];
    for (const mutate of mutations) {
      const invalid = structuredClone(packet);
      mutate(invalid);
      await assert.rejects(verifyOfflineArtifact(JSON.stringify(await redigest(invalid))), /unsupported|malformed|version/iu);
    }
  });

  test('assembles a ready digest-protected packet without collection', async () => {
    const packet = await buildDomainChangePacket(packetInput(), NOW);
    assert.equal(packet.schema, DOMAIN_CHANGE_PACKET_SCHEMA);
    assert.equal(packet.version, DOMAIN_CHANGE_PACKET_VERSION);
    assert.equal(packet.state, 'ready');
    assert.equal(packet.summary.changedAuthoritativeRecordSets.length, 1);
    assert.equal(packet.summary.changedAuthoritativeRecordSets[0]?.type, 'A');
    assert.match(packet.integrity.digestSha256, /^sha256:[a-f0-9]{64}$/u);
    const verified = await verifyOfflineArtifact(JSON.stringify(packet));
    assert.equal(verified.artifact.kind, 'signed_review_artifact');
    assert.equal(verified.state, 'verified');
  });

  test('future authority observations cannot claim a change in a verifiable packet', async () => {
    for (const side of ['preChange', 'postChange'] as const) {
      const value = packetInput();
      value[side].authoritySnapshots[0]!.observedAt = '2026-08-05T06:00:00.001Z';
      const packet = await buildDomainChangePacket(value, NOW);
      assert.equal(packet.state, 'review');
      assert.equal(packet.gate.pass, false);
      assert.match(packet.gate.reasons.join(' '), /after the review time/u);
      assert.match(packet.gate.reasons.join(' '), /Comparison evidence is incomplete for example.test A/u);
      assert.deepEqual(packet.summary.changedAuthoritativeRecordSets, []);
      assert.equal(packet.evidence[side].sourceObservations.authorities[0]!.queries[0]!.state, 'partial');
      assert.equal((await verifyOfflineArtifact(JSON.stringify(packet))).state, 'verified');
    }
  });

  test('keeps unavailable and inconsistent authority evidence out of the changed-set summary', async () => {
    const unavailable = packetInput();
    unavailable.postChange.authoritySnapshots = unavailable.postChange.authoritySnapshots.map((snapshot) => ({
      ...snapshot, state: 'unavailable', records: [],
    }));
    const unavailablePacket = await buildDomainChangePacket(unavailable, NOW);
    assert.deepEqual(unavailablePacket.summary.changedAuthoritativeRecordSets, []);
    assert.match(unavailablePacket.gate.reasons.join(' '), /Post-change evidence.*unavailable/iu);

    const inconsistent = packetInput();
    inconsistent.postChange.authoritySnapshots[1]!.records[0]!.value = '192.0.2.30';
    const inconsistentPacket = await buildDomainChangePacket(inconsistent, NOW);
    assert.deepEqual(inconsistentPacket.summary.changedAuthoritativeRecordSets, []);
    assert.match(inconsistentPacket.gate.reasons.join(' '), /Post-change evidence.*differ/iu);
  });

  test('never infers removal from an unrelated complete query', async () => {
    const completeEmpty = packetInput();
    completeEmpty.preChange.authoritySnapshots.forEach((snapshot) => {
      snapshot.records.push({ owner: 'example.test', type: 'NS', value: 'ns1.example.test', ttl: 300 });
    });
    completeEmpty.postChange.authoritySnapshots.forEach((snapshot) => {
      snapshot.records = [{ owner: 'example.test', type: 'NS', value: 'ns1.example.test', ttl: 300 }];
    });
    const packet = await buildDomainChangePacket(completeEmpty, NOW);
    assert.equal(packet.summary.changedAuthoritativeRecordSets.some((item) => item.type === 'A'), false);
    assert.equal(packet.gate.pass, false);
    assert.match(packet.gate.reasons.join(' '), /Comparison evidence is incomplete for example.test A/u);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(packet))).state, 'verified');

    const covered = {
      ...completeEmpty,
      postChange: {
        ...completeEmpty.postChange, version: 2,
        authoritySnapshots: completeEmpty.postChange.authoritySnapshots.map((snapshot) => ({
          ...snapshot, queries: ['A', 'NS'].map((type) => ({ owner: 'example.test', type, state: 'observed' })),
        })),
      },
    };
    const explicitEmpty = await buildDomainChangePacket(covered, NOW);
    const removed = explicitEmpty.summary.changedAuthoritativeRecordSets.find((item) => item.type === 'A');
    assert.deepEqual(removed?.beforeValues, ['192.0.2.10']);
    assert.deepEqual(removed?.afterValues, []);
    assert.equal(explicitEmpty.gate.pass, true);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(explicitEmpty))).state, 'verified');

    const forged = structuredClone(explicitEmpty);
    Reflect.set(forged.evidence.postChange.sourceObservations.authorities[0]!, 'queries', []);
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(await redigest(forged))), /query provenance.*unsupported or malformed structure/iu);
  });

  test('preserves independently pinned version-3 packet verification', async () => {
    const bytes = readFileSync(new URL('./fixtures/cli-domain-change-packet-v3.json', import.meta.url), 'utf8');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), '5aabc8fcd0a198e1e2b23ce0e8eaca2b521974e203f9189e61c48cc5bfe22dae');
    const packet = JSON.parse(bytes);
    assert.equal(packet.version, 3);
    assert.equal(packet.evidence.preChange.version, 2);
    assert.equal(Object.hasOwn(packet.evidence.preChange.sourceObservations.authorities[0], 'queries'), false);
    assert.equal((await verifyOfflineArtifact(bytes)).state, 'verified');
    assert.equal(JSON.stringify(packet, null, 2) + '\n', bytes);
  });

  test('rejects mixed-domain evidence and reports incomplete inputs as review', async () => {
    const mixed = packetInput();
    mixed.postChange.domain = 'other.test';
    await assert.rejects(() => buildDomainChangePacket(mixed, NOW), /same domain/iu);

    const incomplete = packetInput();
    incomplete.postChange.authoritySnapshots = incomplete.postChange.authoritySnapshots.slice(0, 1);
    const packet = await buildDomainChangePacket(incomplete, NOW);
    assert.equal(packet.state, 'review');
    assert.match(packet.gate.reasons.join(' '), /Post-change evidence/iu);
  });

  test('rejects re-digested outer state, evidence linkage, and change-summary divergence', async () => {
    const incomplete = packetInput();
    incomplete.postChange.authoritySnapshots = incomplete.postChange.authoritySnapshots.slice(0, 1);
    const reviewPacket = await buildDomainChangePacket(incomplete, NOW);
    const forcedReady = structuredClone(reviewPacket) as unknown as Record<string, unknown>;
    forcedReady.state = 'ready';
    forcedReady.gate = { pass: true, reasons: [] };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await redigest(forcedReady))),
      /domain change packet gate.*unsupported or malformed structure/iu,
    );

    const readyPacket = await buildDomainChangePacket(packetInput(), NOW);
    const mismatchedTime = structuredClone(readyPacket) as unknown as Record<string, unknown>;
    const evidence = mismatchedTime.evidence as Record<string, unknown>;
    (evidence.preChange as Record<string, unknown>).generatedAt = '2026-08-05T06:00:01.000Z';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await redigest(mismatchedTime))),
      /domain change packet evidence linkage.*unsupported or malformed structure/iu,
    );

    const missingChange = structuredClone(readyPacket) as unknown as Record<string, unknown>;
    const summary = missingChange.summary as Record<string, unknown>;
    summary.changedAuthoritativeRecordSets = [];
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await redigest(missingChange))),
      /domain change packet summary.*unsupported or malformed structure/iu,
    );
  });
});
