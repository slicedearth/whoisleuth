// Covers lib/classify.mts - the one place a raw query string is turned into
// a typed, validated value before it reaches a WHOIS TCP socket write, a
// DNS query, or an RDAP/MTA-STS fetch URL.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyQuery, isDirectLookupTarget } from '../lib/classify.mts';
import { canonicalRegistrableDomain } from '../lib/registrable-domain.mts';
import { classifyDomainQuery } from '../packages/analysis/domain-query.mts';

const CLASSIFIER_SOURCE = readFileSync(new URL('../lib/classify.mts', import.meta.url), 'utf8');
// Domain classification is shared with readers in both runtimes; the query
// classifier delegates its domain branch to this owner.
const DOMAIN_RULES_SOURCE = readFileSync(new URL('../packages/analysis/domain-query.mts', import.meta.url), 'utf8');

describe('control characters', () => {
  test('rejects an embedded CRLF (WHOIS protocol injection)', () => {
    // A normal URL-encoded query string (?q=example.com%0D%0AHELP) decodes
    // back into exactly this raw string before classifyQuery ever sees it -
    // lib/whois.mts writes the classified value straight onto a TCP socket
    // (`socket.write(query + '\r\n')`), so an embedded CR/LF here would let
    // one query become multiple WHOIS protocol lines.
    assert.throws(() => classifyQuery('example.com\r\nHELP'), /control characters/);
  });

  test('rejects a bare LF or CR', () => {
    assert.throws(() => classifyQuery('example.com\nHELP'), /control characters/);
    assert.throws(() => classifyQuery('example.com\rHELP'), /control characters/);
  });

  test('rejects a NUL byte and other C0 controls', () => {
    assert.throws(() => classifyQuery('example.com\x00'), /control characters/);
    assert.throws(() => classifyQuery('example.com\x1b'), /control characters/);
  });
});

describe('IP/ASN classification', () => {
  test('classifies a valid IPv4 address', () => {
    assert.deepEqual(classifyQuery('8.8.8.8'), { type: 'ipv4', value: '8.8.8.8' });
  });

  test('rejects an out-of-range IPv4 octet instead of misclassifying it as a domain', () => {
    assert.throws(() => classifyQuery('999.999.999.999'), /not a valid domain, IP, or ASN/);
  });

  test('classifies a valid IPv6 address, in whichever form it was written', () => {
    assert.deepEqual(classifyQuery('2606:4700:4700::1111'), { type: 'ipv6', value: '2606:4700:4700::1111' });
    assert.deepEqual(classifyQuery('::ffff:127.0.0.1'), { type: 'ipv6', value: '::ffff:127.0.0.1' });
  });

  test('classifies AS-prefixed and bare-numeric ASNs', () => {
    assert.deepEqual(classifyQuery('AS15169'), { type: 'asn', value: 'AS15169' });
    assert.deepEqual(classifyQuery('15169'), { type: 'asn', value: 'AS15169' });
  });

  test('accepts the boundary ASNs and rejects one past the 32-bit ceiling', () => {
    assert.equal(classifyQuery('AS0').value, 'AS0');
    assert.equal(classifyQuery('AS4294967295').value, 'AS4294967295');
    assert.throws(() => classifyQuery('AS4294967296'), /not a valid ASN/);
    assert.throws(() => classifyQuery('4294967296'), /not a valid ASN/);
  });
});

describe('domain classification', () => {
  test('lowercases and strips a protocol/www prefix and path, keeping input + registrable domain', () => {
    assert.deepEqual(classifyQuery('HTTPS://WWW.Example.COM/path?x=1'), {
      type: 'domain',
      value: 'example.com',
      inputHostname: 'www.example.com',
      registrableDomain: 'example.com',
      isSubdomain: true,
    });
  });

  test('trims surrounding whitespace', () => {
    assert.equal(classifyQuery('   example.com   ').value, 'example.com');
  });

  test('strips a stray port suffix rather than treating it as part of the hostname', () => {
    assert.equal(classifyQuery('example.com:8080').value, 'example.com');
  });

  test('punycode-encodes an internationalized domain name', () => {
    assert.equal(classifyQuery('münchen.example').value, 'xn--mnchen-3ya.example');
  });

  test('resolves a multi-level public suffix to the registrable domain', () => {
    const r = classifyQuery('shop.example.co.uk');
    assert.equal(r.value, 'example.co.uk');
    assert.equal(r.registrableDomain, 'example.co.uk');
  });

  test('rejects an embedded space', () => {
    assert.throws(() => classifyQuery('exa mple.com'), /not a valid domain, IP, or ASN/);
  });

  test('rejects a bare, dot-less string', () => {
    assert.throws(() => classifyQuery('notadomain'), /not a valid domain, IP, or ASN/);
  });

  test('rejects a bare public suffix (no registrable domain)', () => {
    assert.throws(() => classifyQuery('co.uk'), /not a registrable domain/);
    assert.throws(() => classifyQuery('com'), /not a valid domain, IP, or ASN/);
  });
});

// Priority-1 correctness: never let an arbitrary subdomain's RDAP 404 read as
// "available", and reject registration-domain labels that can't exist.
describe('registrable-domain safety (eliminating false availability)', () => {
  test('a subdomain resolves to its registrable domain, so it cannot be reported available', () => {
    const r = classifyQuery('login.example.com');
    // The lookup value is the registrable domain (example.com) - an RDAP 404
    // on `login.example.com` is never produced, because we never query it.
    assert.equal(r.value, 'example.com');
    assert.equal(r.registrableDomain, 'example.com');
    assert.equal(r.inputHostname, 'login.example.com');
    assert.equal(r.isSubdomain, true);
  });

  test('rejects underscores in the registration domain (foo_bar.com)', () => {
    assert.throws(() => classifyQuery('foo_bar.com'), /invalid domain label/);
    assert.throws(() => classifyQuery('foo_bar.example.com'), /invalid domain label/);
  });

  test('uses the canonical registrable-domain identity for every accepted domain form', () => {
    for (const [input, expected] of [
      ['portal.example.test', 'example.test'],
      ['https://portal.example.test:443/path', 'example.test'],
      ['münchen.example', 'xn--mnchen-3ya.example'],
      ['shop.example.co.uk', 'example.co.uk'],
      ['portal.example.test.', 'example.test'],
    ] as const) {
      const classified = classifyQuery(input);
      assert.equal(classified.type, 'domain', input);
      assert.equal(classified.registrableDomain, expected, input);
      assert.equal(canonicalRegistrableDomain(classified.inputHostname), expected, input);
    }
  });

  test('keeps registrable identity bound to the canonical owner', () => {
    assert.match(
      DOMAIN_RULES_SOURCE,
      /const registrableDomain = canonicalRegistrableDomain\(inputHostname\);/u,
    );
    // The classifier has exactly one domain path, through the shared owner.
    assert.match(CLASSIFIER_SOURCE, /return classifyDomainHost\(trimmed, q\);/u);
    assert.doesNotMatch(CLASSIFIER_SOURCE, /canonicalRegistrableDomain|new URL\(/u);
    for (const source of [CLASSIFIER_SOURCE, DOMAIN_RULES_SOURCE]) {
      assert.doesNotMatch(source, /parse\(inputHostname\)/u);
    }
  });

  test('rejects empty and hyphen-edged labels (a..com, -bad.com, bad-.com)', () => {
    assert.throws(() => classifyQuery('a..com'), /not a registrable domain|invalid domain label/);
    assert.throws(() => classifyQuery('-bad.com'), /not a registrable domain|invalid domain label/);
    assert.throws(() => classifyQuery('bad-.com'), /not a registrable domain|invalid domain label/);
  });

  test('rejects a label over 63 characters', () => {
    const longLabel = 'a'.repeat(64);
    assert.throws(() => classifyQuery(`${longLabel}.com`), /not a registrable domain|invalid domain label/);
  });

  test('normalizes a single terminal root dot', () => {
    assert.equal(classifyQuery('example.com.').value, 'example.com');
    assert.equal(classifyQuery('example.com.').inputHostname, 'example.com');
  });

  test('rejects more than one terminal dot', () => {
    assert.throws(() => classifyQuery('example.com..'), /more than one terminal dot/);
    assert.throws(() => classifyQuery('example.com...'), /more than one terminal dot/);
    assert.throws(() => classifyQuery(`example.com${'.'.repeat(100_000)}`), /more than one terminal dot/);
  });
});

describe('direct Lookup shorthand recognition', () => {
  test('accepts only complete unambiguous target operands', () => {
    for (const target of [
      'example.com',
      'login.example.com',
      'example.com.',
      'münchen.example',
      'münchen.de',
      '192.0.2.10',
      '2001:db8::10',
      'AS64496',
      '64496',
      'AS0',
      'AS4294967295',
    ]) {
      assert.equal(isDirectLookupTarget(target), true, target);
    }
  });

  test('rejects commands, convenient query forms, and malformed targets', () => {
    for (const target of [
      'lookup',
      'not-a-command',
      'https://example.com',
      'example.com/path',
      'example.com?query=1',
      'example.com#fragment',
      'user@example.com',
      'example.com:443',
      '[2001:db8::10]',
      'fe80::1%en0',
      ' example.com',
      'example.com ',
      'exa mple.com',
      'example.com..',
      'bad_label.example',
      'report.json',
      'not.a.command',
      'typo.internal',
      'example.invalid',
      'service.onion',
      'router.home.arpa',
      '1.0.0.127.in-addr.arpa',
      'b.a.9.8.7.6.5.0.4.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.e.f.ip6.arpa',
      'AS4294967296',
      '4294967296',
      '--version',
      'a'.repeat(1025),
      '',
    ]) {
      assert.equal(isDirectLookupTarget(target), false, target);
    }
  });
});

describe('shared domain rules', () => {
  const outcome = (classify: () => unknown) => {
    try { return { value: classify() }; } catch (error) { return { error: (error as Error).message }; }
  };

  test('classify a domain exactly as the query classifier does', () => {
    for (const input of [
      'example.com', ' Portal.Example.Test ', 'https://portal.example.test:443/path?q=1#x', 'münchen.example',
      'shop.example.co.uk', 'portal.example.test.', 'example.com..', 'bad_label.example', '-bad.com', 'a..com',
      `${'a'.repeat(64)}.com`, 'co.uk', 'localhost', 'example.com\r\nHELP', '', 'http://', 'user@example.com',
    ]) {
      assert.deepEqual(outcome(() => classifyDomainQuery(input)), outcome(() => classifyQuery(input)), input);
    }
  });

  test('never admit an IP literal or ASN that the query classifier assigns another type', () => {
    for (const input of [
      '192.0.2.10', '198.51.100.1.', 'https://203.0.113.5/path', '2001:db8::10', '::ffff:192.0.2.1', 'fe80::1%eth0',
      'AS64496', 'as64496', '64496', 'AS0', '0', 'AS4294967296', '4294967296',
    ]) {
      const classified = outcome(() => classifyQuery(input));
      assert.ok(!('value' in classified) || (classified.value as { type: string }).type !== 'domain', input);
      assert.throws(() => classifyDomainQuery(input), Error, input);
    }
  });
});
