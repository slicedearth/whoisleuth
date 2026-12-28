import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_PREFLIGHT_NAMESERVERS,
  NAMESERVER_PREFLIGHT_INPUT_SCHEMA,
  NAMESERVER_PREFLIGHT_REVIEW_VERSION,
  reviewNameserverPreflight,
} from '../lib/nameserver-preflight-review.mts';

const NOW = '2026-08-05T08:00:00.000Z';

function input() {
  return {
    schema: NAMESERVER_PREFLIGHT_INPUT_SCHEMA,
    version: 1,
    domain: 'example.test',
    intendedNameservers: ['ns1.example.test', 'ns2.outside.test'],
    observations: [
      {
        nameserver: 'ns1.example.test', state: 'observed', source: 'direct fixture', observedAt: NOW,
        addresses: ['93.184.216.34'], authoritative: true,
        servedNameservers: ['ns1.example.test', 'ns2.outside.test'], soaPrimary: 'ns1.example.test', soaSerial: 1,
      },
      {
        nameserver: 'ns2.outside.test', state: 'observed', source: 'direct fixture', observedAt: NOW,
        addresses: [], authoritative: true,
        servedNameservers: ['ns2.outside.test', 'ns1.example.test'], soaPrimary: 'ns1.example.test', soaSerial: 1,
      },
    ],
  };
}

describe('undelegated nameserver preflight review', () => {
  test('passes complete separately attributed authority, NS, SOA, and glue evidence', () => {
    const later = input();
    later.observations[0]!.observedAt = '2026-08-05T08:00:01Z';
    assert.throws(() => reviewNameserverPreflight(later, NOW), /after the review/);
    const result = reviewNameserverPreflight(input(), NOW);
    assert.equal(result.state, 'ready');
    assert.equal(result.gate.pass, true);
    assert.equal(result.rows[0]?.inBailiwick, true);
    assert.equal(result.rows[0]?.addressState, 'ready');
    assert.equal(result.rows[1]?.addressState, 'not_supplied');
  });

  test('only a complete observation establishes whether glue is present', () => {
    for (const state of ['observed', 'unavailable', 'partial']) {
      for (const addresses of [[], ['93.184.216.34']]) {
        const value = input();
        Object.assign(value.observations[0]!, { state, addresses });
        if (state === 'unavailable') {
          Object.assign(value.observations[0]!, { servedNameservers: [], authoritative: null, soaPrimary: null, soaSerial: null });
          if (addresses.length) {
            assert.throws(() => reviewNameserverPreflight(value, NOW), /when unavailable/u);
            continue;
          }
        }
        const review = reviewNameserverPreflight(value, NOW);
        assert.equal(review.rows[0]?.addressState, state !== 'observed' ? 'unknown' : addresses.length ? 'ready' : 'missing');
        assert.equal(review.gate.pass, state === 'observed' && addresses.length > 0);
        if (state === 'partial') assert.deepEqual(review.rows[0]?.publicAddresses, addresses);
      }
    }
  });

  test('keeps missing, partial, non-public, and inconsistent evidence outside the gate', () => {
    const value = input();
    value.observations[0]!.addresses = ['10.0.0.1'];
    value.observations[0]!.servedNameservers = ['ns1.example.test'];
    value.observations[1]!.state = 'partial';
    const result = reviewNameserverPreflight(value, NOW);
    assert.equal(result.gate.pass, false);
    assert.equal(result.rows[0]?.addressState, 'non_public');
    assert.equal(result.rows[0]?.servedSetState, 'different');
    assert.equal(result.rows[1]?.authorityState, 'unknown');
    assert.match(result.gate.reasons.join(' '), /no observed public address/iu);
  });

  test('rejects supplied private-only addresses for an out-of-bailiwick nameserver', () => {
    const value = input();
    value.observations[1]!.addresses = ['127.0.0.1'];
    const result = reviewNameserverPreflight(value, NOW);
    assert.equal(result.rows[1]?.inBailiwick, false);
    assert.equal(result.rows[1]?.addressState, 'non_public');
    assert.equal(result.rows[1]?.ready, false);
    assert.equal(result.state, 'review');
    assert.equal(result.gate.pass, false);
    assert.match(result.gate.reasons.join(' '), /no observed public address/iu);
  });

  function servers(rows: Record<string, { addresses?: string[]; state?: string } | null>) {
    const names = Object.keys(rows);
    return {
      schema: NAMESERVER_PREFLIGHT_INPUT_SCHEMA, version: 1, domain: 'example.test', intendedNameservers: names,
      observations: Object.entries(rows).flatMap(([nameserver, row]) => row ? [{
        nameserver, state: row.state ?? 'observed', source: 'direct fixture', observedAt: NOW, addresses: row.addresses ?? [],
        ...(row.state === 'unavailable' ? {} : { authoritative: true, servedNameservers: names, soaPrimary: names[0], soaSerial: 1 }),
      }] : []),
    };
  }
  const dependencies = (rows: Parameters<typeof servers>[0]) => reviewNameserverPreflight(servers(rows), NOW);

  test('names a shared parent and address without changing readiness', () => {
    const one = { addresses: ['93.184.216.34'] };
    const result = dependencies({ 'ns1.dns.test': one, 'ns2.dns.test': one, 'ns3.dns.test': one, 'ns4.dns.test': one });
    assert.equal(result.version, NAMESERVER_PREFLIGHT_REVIEW_VERSION);
    assert.equal(result.state, 'ready');
    assert.deepEqual(result.gate, { pass: true, reasons: [] });
    const all = ['ns1.dns.test', 'ns2.dns.test', 'ns3.dns.test', 'ns4.dns.test'];
    assert.deepEqual(result.dependencies.parents, [{ parent: 'dns.test', nameservers: all }]);
    assert.equal(result.dependencies.addressSharing, 'identical');
    assert.deepEqual(result.dependencies.sharedAddresses, [{ address: '93.184.216.34', nameservers: all }]);
    assert.ok(result.limitations.some((item) => /does not show one operator/u.test(item)));
  });

  test('keeps independent, overlapping and unknown address evidence apart', () => {
    const separate = dependencies({ 'ns1.one.test': { addresses: ['93.184.216.34'] }, 'ns1.two.test': { addresses: ['93.184.216.35'] } });
    assert.equal(separate.dependencies.addressSharing, 'separate');
    assert.deepEqual(separate.dependencies.parents.map((item) => item.parent), ['one.test', 'two.test']);

    const overlap = dependencies({
      'ns1.one.test': { addresses: ['93.184.216.34', '2606:2800:220:1::1'] }, 'ns1.two.test': { addresses: ['93.184.216.34', '2606:2800:220:1::2'] },
    });
    assert.equal(overlap.dependencies.addressSharing, 'shared', 'one shared IPv4 address does not make the sets the same');
    assert.deepEqual(overlap.dependencies.sharedAddresses, [{ address: '93.184.216.34', nameservers: ['ns1.one.test', 'ns1.two.test'] }]);

    // A missing or partial set can never show that names are separate or identical.
    for (const gap of [null, { state: 'unavailable' }, { addresses: [] }, { state: 'partial', addresses: ['93.184.216.35'] }]) {
      assert.equal(dependencies({ 'ns1.one.test': { addresses: ['93.184.216.34'] }, 'ns1.two.test': gap }).dependencies.addressSharing, 'unknown');
    }
    const partial = dependencies({ 'ns1.one.test': { addresses: ['93.184.216.34'] }, 'ns1.two.test': { state: 'partial', addresses: ['93.184.216.34'] } });
    assert.equal(partial.dependencies.addressSharing, 'shared', 'an address supplied twice is shared even when a set is partial');
    assert.deepEqual(partial.dependencies.addressCoverage, { supplied: ['ns1.one.test'], partial: ['ns1.two.test'], missing: [] });
    assert.equal(partial.state, 'review');
    assert.equal(dependencies({ 'ns1.one.test': { addresses: ['93.184.216.34'] } }).dependencies.addressSharing, 'single_name');
  });

  test('compares addresses by value, once each, in both families', () => {
    const spellings = dependencies({
      'ns1.one.test': { addresses: ['2606:2800:0220:0001::0001', '2606:2800:220:1::1'] }, 'ns1.two.test': { addresses: ['2606:2800:220:1:0:0:0:1'] },
    });
    assert.equal(spellings.dependencies.addressSharing, 'identical');
    assert.deepEqual(spellings.dependencies.sharedAddresses, [{ address: '2606:2800:220:1::1', nameservers: ['ns1.one.test', 'ns1.two.test'] }]);
    const repeated = dependencies({ 'ns1.one.test': { addresses: ['93.184.216.34', '93.184.216.34'] }, 'ns1.two.test': { addresses: ['93.184.216.35'] } });
    assert.deepEqual(repeated.dependencies.sharedAddresses, [], 'one name listing an address twice does not share it');
  });

  test('bounds inputs and rejects unrelated or internally contradictory observations', () => {
    assert.throws(() => reviewNameserverPreflight({ ...input(), unexpected: true }, NOW), /unknown field/iu);
    assert.throws(() => reviewNameserverPreflight({
      ...input(),
      intendedNameservers: Array.from({ length: MAX_PREFLIGHT_NAMESERVERS + 1 }, (_, index) => `ns${index}.outside.test`),
    }, NOW), /must contain/iu);
    const unrelated = input();
    unrelated.observations[0]!.nameserver = 'unrelated.example.net';
    assert.throws(() => reviewNameserverPreflight(unrelated, NOW), /only intended nameservers/iu);
    const unavailable = input();
    unavailable.observations[0]!.state = 'unavailable';
    assert.throws(() => reviewNameserverPreflight(unavailable, NOW), /cannot contain observed values/iu);
    assert.throws(() => reviewNameserverPreflight({ ...input(), domain: 'example.test\nignored.test' }, NOW), /control characters/iu);
    for (const domain of ['example.test/path', 'example.test?filter', 'example.test#fragment', 'example.test\\path']) {
      assert.throws(() => reviewNameserverPreflight({ ...input(), domain }, NOW), /valid hostname/iu);
    }
    assert.equal(reviewNameserverPreflight({ ...input(), domain: 'Example.Test.' }, NOW).domain, 'example.test');
  });
});
