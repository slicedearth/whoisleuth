import assert from 'node:assert/strict';
import { test } from 'node:test';

import { delegationNameserverReview } from '../frontend/src/lib/analysis/lookup-dns-display.ts';

const authority = (nameserver: string, state: string, nameservers: string[] = [], serial: number | null = null) => ({ nameserver, state, nameservers, soa: serial === null ? null : { serial } });

test('each delegated nameserver gets one condition from already-collected evidence, ordered by attention', () => {
  const review = delegationNameserverReview({
    parentNameservers: ['ns1.example.test', 'ns2.example.test', 'ns3.example.test'],
    registryNameservers: ['ns1.example.test', 'ns2.example.test', 'ns5.example.test'],
    parentComplete: true,
    registryComplete: true,
    authorities: [
      authority('ns1.example.test', 'success', ['ns1.example.test', 'ns2.example.test', 'ns3.example.test'], 7),
      authority('ns2.example.test', 'lame'),
      authority('ns3.example.test', 'success', ['ns1.example.test', 'ns9.example.test'], 8),
      authority('ns5.example.test', 'partial', [], 7),
    ],
  });
  assert.deepEqual(review.rows.map((row) => [row.nameserver, row.listedBy, row.condition]), [
    ['ns2.example.test', 'recursive_and_registry', 'lame'],
    ['ns1.example.test', 'recursive_and_registry', 'disagrees'],
    ['ns3.example.test', 'recursive_only', 'disagrees'],
    ['ns5.example.test', 'registry_only', 'disagrees'],
  ]);
  // Serial disagreement names the other servers without deciding which one is right.
  assert.match(review.rows[1]!.reasons.join(' '), /SOA serial 7 differs from 8 at ns3\.example\.test/u);
  assert.match(review.rows[2]!.reasons.join(' '), /NS answer \(ns1\.example\.test, ns9\.example\.test\) differs/u);
  assert.equal(review.attention, 4);
  const steps = review.ownerSteps.join(' ');
  assert.match(steps, /Restore the zone in your own account at that provider, or remove that nameserver/u);
  assert.match(steps, /recursive and registry lists differ/u);
  assert.match(steps, /DNS answers cannot show it/u);
  assert.match(steps, /is normal and is not a finding/u);
  assert.doesNotMatch(JSON.stringify(review), /takeover|claimable|vulnerable|hijack/iu);
});

test('unqueried and unreachable servers are unconfirmed, and an agreeing delegation needs no attention', () => {
  const partial = delegationNameserverReview({
    parentNameservers: ['a.example.test', 'b.example.test', 'c.example.test', 'd.example.test', 'e.example.test'],
    registryNameservers: [],
    parentComplete: true,
    registryComplete: false,
    authorities: [authority('a.example.test', 'unreachable'), ...['b', 'c', 'd'].map((label) => authority(`${label}.example.test`, 'success',
      ['a.example.test', 'b.example.test', 'c.example.test', 'd.example.test', 'e.example.test'], 3))],
  });
  assert.deepEqual(partial.rows.map((row) => row.condition), ['unreachable', 'not_queried', 'answered', 'answered', 'answered']);
  assert.match(partial.ownerSteps.join(' '), /unconfirmed, not failed/u);
  assert.doesNotMatch(partial.ownerSteps.join(' '), /remove that nameserver|lists differ/u);
  const healthy = delegationNameserverReview({ parentNameservers: ['a.example.test'], registryNameservers: ['a.example.test'],
    parentComplete: true, registryComplete: true, authorities: [authority('a.example.test', 'success', ['a.example.test'], 1)] });
  assert.deepEqual([healthy.attention, healthy.rows[0]!.condition], [0, 'answered']);
});

test('withholds an exclusive listing for incomplete comparison evidence and distinguishes address-sample coverage', () => {
  const [a, b] = ['a.example.test', 'b.example.test'] as const;
  const input = {
    parentNameservers: [a], registryNameservers: [a, b], parentComplete: false, registryComplete: true,
    authorities: [
      { ...authority(a, 'success', [a, b], 1), attempts: [{ state: 'success' }, { state: 'unreachable' }] },
      authority(b, 'partial', [b], 1),
    ],
  };
  const review = delegationNameserverReview(input);
  assert.deepEqual(review.rows.map(({ nameserver, listedBy, condition }) => [nameserver, listedBy, condition]), [
    [a, 'recursive_and_registry', 'partial'], [b, 'registry_seen', 'partial'],
  ]);
  assert.ok(!review.ownerSteps.some(step => /lists differ/u.test(step)));
  const recursiveComplete = delegationNameserverReview({ ...input, parentComplete: true });
  assert.equal(recursiveComplete.rows.find(row => row.nameserver === b)?.condition, 'partial');
  assert.equal(recursiveComplete.rows.find(row => row.nameserver === a)?.condition, 'disagrees');
});
