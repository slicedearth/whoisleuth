import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  MAX_SECURITY_TXT_BYTES,
  MAX_SECURITY_TXT_REDIRECTS,
  SECURITY_TXT_PATH,
  collectSecurityTxt,
  parseSecurityTxt,
} from '../lib/security-txt.mts';
import type { SecurityTxtDependencies } from '../lib/security-txt.mts';
import { recordValue, requiredValue } from './value-assertions.mts';
import { resolveAbuseRecipients } from '../frontend/src/lib/analysis/abuse-recipient-resolver.ts';

test('calendar-invalid disclosure expiries cannot become current reporting routes', () => {
  for (const expiry of ['2027-02-30T00:00:00Z', '2027-02-29T12:00:00+10:00', '2026-04-31T00:00:00Z']) {
    const result = parseSecurityTxt(`Contact: mailto:security@example.test\nExpires: ${expiry}`, { now: Date.parse('2026-09-08T00:00:00Z') });
    assert.equal(result.state, 'malformed');
    assert.equal(result.expiresAt, null);
    assert.equal(resolveAbuseRecipients({ securityTxt: result }).recipients.length, 0);
  }
  for (const [expiry, expected] of [
    ['2027-02-28T12:00:00+10:00', '2027-02-28T02:00:00.000Z'],
    ['2028-02-29T00:00:00.123Z', '2028-02-29T00:00:00.123Z'],
  ]) {
    const result = parseSecurityTxt(`Contact: mailto:security@example.test\nExpires: ${expiry}`, { now: Date.parse('2026-09-08T00:00:00Z') });
    assert.equal(result.state, 'present');
    assert.equal(result.expiresAt, expected);
  }
});

test('Canonical comparison counts unique full URLs and qualifies omitted comparisons', () => {
  const finalUrl = 'https://example.test/.well-known/security.txt?edition=current';
  const fields = ['Contact: mailto:security@example.test', 'Expires: 2027-01-01T00:00:00Z'];
  const matched = parseSecurityTxt([
    ...fields, ...Array.from({ length: 20 }, () => 'Canonical: https://other.example/security.txt'), `Canonical: ${finalUrl}`,
  ].join('\n'), { finalUrl, now: Date.parse('2026-09-08T00:00:00Z') });
  assert.equal(matched.state, 'present');
  assert.equal(matched.canonicalMatches, true);
  assert.equal(matched.truncated, false);
  assert.equal(matched.canonical.length, 2);
  const omitted = parseSecurityTxt([
    ...fields, ...Array.from({ length: 11 }, (_, index) => `Canonical: https://example.test/.well-known/security.txt?edition=${index}`), `Canonical: ${finalUrl}`,
  ].join('\n'), { finalUrl, now: Date.parse('2026-09-08T00:00:00Z') });
  assert.equal(omitted.state, 'partial');
  assert.equal(omitted.canonicalMatches, null);
  assert.equal(omitted.truncated, true);
  assert.ok(!omitted.limitations.some((value) => value.includes('was not listed')));
});

const now = Date.parse('2026-07-22T01:00:00.000Z');
const validBody = [
  'Contact: mailto:security@example.test',
  'Contact: https://example.test/report?channel=security#form',
  'Expires: 2027-01-01T00:00:00Z',
  'Policy: https://example.test/security-policy',
  'Encryption: openpgp4fpr:0123456789ABCDEF',
  'Preferred-Languages: en, fr-AU',
  'Canonical: https://example.test/.well-known/security.txt',
].join('\n');

type FetchDetailed = NonNullable<SecurityTxtDependencies['fetchDetailed']>;

function responseResult(
  url: string,
  status: number,
  body = '',
  headers: HeadersInit = { 'content-type': 'text/plain; charset=utf-8' },
  location: string | null = null,
): Awaited<ReturnType<FetchDetailed>> {
  return {
    response: new Response(body, { status, headers: { ...headers, ...(location ? { location } : {}) } }),
    requestedUrl: url,
    finalUrl: url,
    redirected: false,
    redirectCount: 0,
    redirectLimitReached: Boolean(location),
    hops: [{ url, status, location, durationMs: 1 }],
    durationMs: 1,
  };
}

describe('parseSecurityTxt', () => {
  test('normalizes the bounded standardized disclosure fields', () => {
    const result = parseSecurityTxt(validBody, {
      finalUrl: 'https://example.test/.well-known/security.txt',
      now,
    });

    assert.equal(result.securityTxtVersion, 1);
    assert.equal(result.state, 'present');
    assert.equal(result.status, 'success');
    assert.equal(result.complete, true);
    assert.deepEqual(result.contacts, [
      'mailto:security@example.test',
      'https://example.test/report',
    ]);
    assert.deepEqual(result.policies, ['https://example.test/security-policy']);
    assert.deepEqual(result.encryption, ['openpgp4fpr:0123456789ABCDEF']);
    assert.deepEqual(result.preferredLanguages, ['en', 'fr-au']);
    assert.equal(result.expiresAt, '2027-01-01T00:00:00.000Z');
    assert.equal(result.canonicalMatches, true);
  });

  test('requires at least one valid Contact and exactly one valid Expires', () => {
    const missingContact = parseSecurityTxt('Expires: 2027-01-01T00:00:00Z', { now });
    const duplicateExpires = parseSecurityTxt([
      'Contact: mailto:security@example.test',
      'Expires: 2027-01-01T00:00:00Z',
      'Expires: 2028-01-01T00:00:00Z',
    ].join('\n'), { now });

    assert.equal(missingContact.state, 'malformed');
    assert.equal(duplicateExpires.state, 'malformed');
    assert.equal(duplicateExpires.expiresAt, null);
  });

  test('distinguishes stale and partially valid publications', () => {
    const stale = parseSecurityTxt(validBody.replace('2027-01-01', '2025-01-01'), { now });
    const partial = parseSecurityTxt(`${validBody}\nPolicy: http://example.test/insecure`, {
      finalUrl: 'https://other.example.test/.well-known/security.txt',
      now,
    });

    assert.equal(stale.state, 'stale');
    assert.equal(stale.status, 'partial');
    assert.equal(partial.state, 'partial');
    assert.equal(partial.canonicalMatches, false);
    assert.equal(partial.diagnostics.malformedCount, 1);
  });

  test('compares Canonical retrieval queries without retaining them', () => {
    const body = validBody.replace(
      'Canonical: https://example.test/.well-known/security.txt',
      'Canonical: https://example.test/.well-known/security.txt?revision=one#ignored',
    );
    const matched = parseSecurityTxt(body, {
      finalUrl: 'https://example.test/.well-known/security.txt?revision=one#different',
      now,
    });
    assert.equal(matched.canonicalMatches, true);
    assert.deepEqual(matched.canonical, ['https://example.test/.well-known/security.txt']);

    const mismatched = parseSecurityTxt(body, {
      finalUrl: 'https://example.test/.well-known/security.txt?revision=two',
      now,
    });
    assert.equal(mismatched.canonicalMatches, false);
    assert.equal(mismatched.state, 'partial');
    assert.deepEqual(mismatched.canonical, ['https://example.test/.well-known/security.txt']);
  });

  test('normalizes Canonical authority case but preserves path and query case', () => {
    const authorityCase = parseSecurityTxt(validBody.replace(
      'Canonical: https://example.test/.well-known/security.txt',
      'Canonical: https://EXAMPLE.TEST/.well-known/security.txt?revision=One',
    ), {
      finalUrl: 'https://example.test/.well-known/security.txt?revision=One',
      now,
    });
    assert.equal(authorityCase.canonicalMatches, true);

    for (const finalUrl of [
      'https://example.test/.well-known/Security.txt?revision=One',
      'https://example.test/.well-known/security.txt?revision=one',
    ]) {
      const mismatch = parseSecurityTxt(validBody.replace(
        'Canonical: https://example.test/.well-known/security.txt',
        'Canonical: https://example.test/.well-known/security.txt?revision=One',
      ), { finalUrl, now });
      assert.equal(mismatch.canonicalMatches, false);
      assert.equal(mismatch.state, 'partial');
    }
  });

  test('rejects empty and malformed mail and telephone contacts', () => {
    for (const contact of [
      'mailto:', 'mailto:/', 'mailto:missing-at', 'mailto:@example.test',
      'mailto:security@', 'mailto:security@example', 'mailto:.security@example.test',
      'mailto:security..team@example.test', 'tel:', 'tel:/', 'tel:+--',
    ]) {
      const result = parseSecurityTxt(`Contact: ${contact}\nExpires: 2027-01-01T00:00:00Z`, { now });
      assert.equal(result.state, 'malformed', contact);
      assert.deepEqual(result.contacts, [], contact);
    }
    const valid = parseSecurityTxt('Contact: tel:+61-3-5550-0100\nExpires: 2027-01-01T00:00:00Z', { now });
    assert.equal(valid.state, 'present');
    assert.deepEqual(valid.contacts, ['tel:+61-3-5550-0100']);
  });

  test('rejects malformed UTF-8 replacement and control characters', () => {
    assert.equal(parseSecurityTxt(`${validBody}\ufffd`, { now }).state, 'malformed');
    assert.equal(parseSecurityTxt(`${validBody}\u0000`, { now }).state, 'malformed');
  });

  test('bounds lines and values while retaining required fields', () => {
    const contacts = Array.from({ length: 12 }, (_, index) => `Contact: mailto:security${index}@example.test`);
    const result = parseSecurityTxt([...contacts, 'Expires: 2027-01-01T00:00:00Z'].join('\n'), { now });
    assert.equal(result.contacts.length, 10);
    assert.equal(result.truncated, true);
    assert.equal(result.state, 'partial');
  });

  test('does not mislabel a capped prefix with missing required fields as malformed', () => {
    const result = parseSecurityTxt('Contact: mailto:security@example.test', { now, truncated: true });
    assert.equal(result.state, 'partial');
    assert.equal(result.truncated, true);
  });

  test('extracts clear-signed content without claiming signature verification', () => {
    const signed = [
      '-----BEGIN PGP SIGNED MESSAGE-----',
      'Hash: SHA256',
      '',
      'Contact: mailto:security@example.test',
      'Expires: 2027-01-01T00:00:00Z',
      '-----BEGIN PGP SIGNATURE-----',
      'fixture-only-signature',
      '-----END PGP SIGNATURE-----',
    ].join('\n');
    const result = parseSecurityTxt(signed, { now });
    assert.equal(result.state, 'present');
    assert.equal(result.signed, true);
    assert.match(requiredValue(result.limitations[0]), /not cryptographically verified/u);
  });
});

describe('collectSecurityTxt', () => {
  test('requests the exact hostname over HTTPS with bounded safe-fetch settings', async () => {
    const calls: Array<{
      url: string;
      options: Parameters<FetchDetailed>[1];
      dependencies: Parameters<FetchDetailed>[2];
    }> = [];
    let requestedCap = 0;
    const hostBody = validBody.replace(
      'Canonical: https://example.test/.well-known/security.txt',
      'Canonical: https://portal.example.test/.well-known/security.txt',
    );
    const result = await collectSecurityTxt('Portal.Example.Test', {
      now: () => now,
      fetchDetailed: async (url, options, dependencies) => {
        calls.push({ url, options, dependencies });
        return responseResult(url, 200, hostBody);
      },
      readResponse: async (response, cap) => {
        requestedCap = cap;
        return { text: await response.text(), truncated: false, bytesRead: hostBody.length };
      },
    });

    assert.equal(calls.length, 1);
    const call = requiredValue(calls[0]);
    assert.equal(call.url, `https://portal.example.test${SECURITY_TXT_PATH}`);
    assert.equal(new Headers(call.options?.headers).get('accept'), 'text/plain; charset=utf-8');
    assert.equal(requiredValue(call.dependencies).maxRedirects, 0);
    assert.equal(requestedCap, MAX_SECURITY_TXT_BYTES);
    assert.equal(result.state, 'present');
  });

  test('follows a bounded HTTPS redirect but rejects a downgrade', async () => {
    let calls = 0;
    const redirected = recordValue(await collectSecurityTxt('example.test', {
      now: () => now,
      fetchDetailed: async (url) => {
        calls += 1;
        return calls === 1
          ? responseResult(url, 302, '', {}, 'https://contact.example.test/.well-known/security.txt')
          : responseResult(url, 200, validBody);
      },
    }));
    assert.equal(calls, 2);
    assert.equal(redirected.redirectCount, 1);
    assert.equal(redirected.finalUrl, 'https://contact.example.test/.well-known/security.txt');

    const downgrade = await collectSecurityTxt('example.test', {
      now: () => now,
      fetchDetailed: async (url) => responseResult(url, 302, '', {}, 'http://example.test/security.txt'),
    });
    assert.equal(downgrade.state, 'unavailable');
    assert.match(downgrade.detail, /non-HTTPS/u);
  });

  test('enforces the redirect limit', async () => {
    let calls = 0;
    const result = await collectSecurityTxt('example.test', {
      now: () => now,
      fetchDetailed: async (url) => {
        calls += 1;
        return responseResult(url, 302, '', {}, `https://redirect${calls}.example.test/.well-known/security.txt`);
      },
    });
    assert.equal(calls, MAX_SECURITY_TXT_REDIRECTS + 1);
    assert.equal(result.state, 'unavailable');
    assert.match(result.detail, /redirect limit/u);
  });

  test('maps missing, unsupported, upstream, and transport outcomes explicitly', async () => {
    const collect = (factory: FetchDetailed) => collectSecurityTxt('example.test', { now: () => now, fetchDetailed: factory });
    assert.equal((await collect(async (url) => responseResult(url, 404))).state, 'absent');
    for (const [status, range] of [[206, null], [206, 'bytes 10-30/200'], [200, 'bytes 0-30/200']] as const) {
      const answer = await collect(async url => responseResult(url, status, validBody, {
        'content-type': 'text/plain', ...(range ? { 'content-range': range } : {}),
      }));
      assert.equal(answer.state, 'unavailable');
      assert.deepEqual(answer.contacts, []);
    }
    assert.equal((await collect(async (url) => responseResult(url, 200, validBody, { 'content-type': 'text/html' }))).state, 'unsupported');
    assert.equal((await collect(async (url) => responseResult(url, 200, validBody, { 'content-type': 'text/plain; charset=iso-8859-1' }))).state, 'unsupported');
    assert.equal((await collect(async (url) => responseResult(url, 503))).state, 'unavailable');
    assert.equal((await collect(async () => { throw new Error('fixture network failure'); })).state, 'unavailable');
  });

  test('reports capped content as partial and does not mutate inputs', async () => {
    const original = { hostname: 'example.test' };
    const result = await collectSecurityTxt(original.hostname, {
      now: () => now,
      fetchDetailed: async (url) => responseResult(url, 200, validBody),
      readResponse: async () => ({ text: validBody, truncated: true, bytesRead: MAX_SECURITY_TXT_BYTES }),
    });
    assert.equal(result.state, 'partial');
    assert.equal(result.truncated, true);
    assert.deepEqual(original, { hostname: 'example.test' });
  });

  test('rejects an invalid hostname before any request', async () => {
    let calls = 0;
    await assert.rejects(collectSecurityTxt('not-a-domain', {
      fetchDetailed: async () => { calls += 1; throw new Error('must not run'); },
    }), /valid domain hostname/u);
    await assert.rejects(collectSecurityTxt('example.test/path', {
      fetchDetailed: async () => { calls += 1; throw new Error('must not run'); },
    }), /valid domain hostname/u);
    assert.equal(calls, 0);
  });
});
