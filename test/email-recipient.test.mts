import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contactMailto, emailRecipient, recipientMailto } from '../packages/evidence/email-recipient.mts';
import { outreachAction } from '../frontend/src/lib/drafts.ts';
import { resolveAbuseRecipients } from '../frontend/src/lib/analysis/abuse-recipient-resolver.ts';

function resolved(contact: string) {
  return resolveAbuseRecipients({ registryInsights: { version: 1, publications: [], abuseRouting: [
    { kind: 'registrar', channel: 'email', contact, source: 'Fixture publication', observedAt: '2026-01-01T01:02:03.000Z' },
  ] } }).recipients;
}

test('configured role addresses remain one recipient with delimiters encoded as data', () => {
  const address = 'privacy!team?#%&=+desk@example.test';
  assert.equal(contactMailto(address, { subject: 'Help', body: 'Details' }),
    'mailto:privacy!team%3F%23%25%26%3D%2Bdesk@example.test?subject=Help&body=Details');
  assert.equal(recipientMailto(address), null);
});

test('a contact cannot add recipients or headers to a manually opened message', () => {
  for (const address of ['abuse@example.test?subject=injected&body=text', 'abuse@example.test#part',
    'abuse@example.test,bcc@example.test', 'abuse@example.test&bcc=another@example.test',
    'abuse@@example.test', 'abuse@example.test@another.test',
    'abuse@example.test\r\nBcc: another@example.test', 'a'.repeat(321)]) {
    assert.equal(emailRecipient(address), null, address);
    assert.equal(recipientMailto(address), null, address);
    assert.equal(contactMailto(address, { subject: '', body: '' }), null, address);
    assert.equal(outreachAction('example.test', { email: address }), null, address);
    assert.deepEqual(resolved(address), [], address);
  }
});

test('literal percent-encoded delimiters remain recipient text rather than URI syntax', () => {
  const address = 'review%40case%3Fsubject%3Dtext@example.test';
  const uri = recipientMailto(address);
  assert.equal(uri, 'mailto:review%2540case%253Fsubject%253Dtext@example.test');
  const parsed = new URL(uri!);
  assert.equal(decodeURIComponent(parsed.pathname), address);
  assert.equal(parsed.search, '');
  assert.equal(parsed.hash, '');
});

test('plus-addressing and literal percent characters stay in the recipient, while only authored headers are emitted', () => {
  const address = 'review+case%23@example.test';
  const uri = recipientMailto(address, { subject: 'Reviewed & bounded', body: 'Line 1\nLine 2' });
  assert.ok(uri);
  assert.equal(uri, 'mailto:review%2Bcase%2523@example.test?subject=Reviewed%20%26%20bounded&body=Line%201%0ALine%202');
  const parsed = new URL(uri);
  assert.equal(decodeURIComponent(parsed.pathname), address);
  assert.deepEqual([...parsed.searchParams], [['subject', 'Reviewed & bounded'], ['body', 'Line 1\nLine 2']]);
  assert.equal(parsed.hash, '');
  assert.equal(resolved('mailto:review%2Bcase@example.test?bcc=ignored@example.test')[0]?.contact, 'review+case@example.test');
  assert.deepEqual(resolved('mailto:review%0D%0ABcc%3Aother@example.test'), []);
});

test('draft headers keep supplementary characters and replace only surrogates without a pair', () => {
  const address = 'desk@example.test';
  const cases: ReadonlyArray<readonly [value: string, expected: string]> = [
    ['Review \u{1F50E} \u{20BB7}', 'Review \u{1F50E} \u{20BB7}'],
    ['cut \uD83D', 'cut \uFFFD'],
    ['\uDD0E cut', '\uFFFD cut'],
    [String.fromCharCode(0xD83D, 0xD83D, 0xDD0E, 0xDD0E), '\uFFFD\u{1F50E}\uFFFD'],
    ['\uDD0E\uD83D', '\uFFFD\uFFFD'],
  ];
  for (const [value, expected] of cases) {
    for (const compose of [contactMailto, recipientMailto]) {
      for (const headers of [{ subject: value, body: 'Details' }, { subject: 'Help', body: value }]) {
        const uri = compose(address, headers);
        assert.ok(uri);
        assert.deepEqual([...new URL(uri).searchParams], [
          ['subject', headers.subject === value ? expected : 'Help'],
          ['body', headers.body === value ? expected : 'Details'],
        ]);
      }
    }
  }
});
