import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import net from 'node:net';
import test from 'node:test';
import { runCli } from '../cli/runner.mts';
import { detachedRootAnchorSignatureFixture } from './root-trust-anchor-fixture.mts';
import { reviewRootTrustAnchors, MAX_ROOT_ANCHOR_XML_BYTES } from '../lib/root-trust-anchor-review.mts';

const at = '2026-11-01T00:00:00.000Z';
const publicKey = Uint8Array.from({ length: 64 }, (_, index) => index + 1);
const rdata = Buffer.concat([Uint8Array.of(1, 1, 3, 13), publicKey]);
const keyTag = (rdata.readUInt16BE(0) + rdata.readUInt16BE(2)
  + Array.from({ length: 32 }, (_, index) => rdata.readUInt16BE(4 + 2 * index)).reduce((sum, word) => sum + word, 0));
const tag = (keyTag + (keyTag >> 16)) & 0xffff;
const digest = createHash('sha256').update(Uint8Array.of(0)).update(rdata).digest('hex');
const key = `<KeyTag>${tag}</KeyTag><Algorithm>13</Algorithm><DigestType>2</DigestType><Digest>${digest}</Digest><PublicKey>${Buffer.from(publicKey).toString('base64')}</PublicKey><Flags>257</Flags>`;
const doc = `<?xml version="1.0" encoding="UTF-8"?>\n<TrustAnchor id="example" source="https://publisher.example/local.xml"><Zone>.</Zone>
  <!-- These dates describe this synthetic publication, not active signing. -->
  <KeyDigest id="old" validFrom="2023-02-01T00:00:00Z" validUntil="2026-10-01T00:00:00Z"><KeyTag>1</KeyTag><Algorithm>13</Algorithm><DigestType>2</DigestType><Digest>${'1'.repeat(64)}</Digest></KeyDigest>
  <KeyDigest id="fixture" validFrom="2026-08-01T00:00:00+00:00">${key}</KeyDigest>
</TrustAnchor>\n`;
const encode = (text: string) => new TextEncoder().encode(text);

test('file publication windows and DNSKEY consistency are separate from signing and authentication', async () => {
  const xml = encode(doc);
  const review = await reviewRootTrustAnchors({ xml, referenceAt: at }, at);
  assert.deepEqual(review.keys.map(entry => [entry.keyTag, entry.publishedWindow, entry.keyBinding]), [
    [1, 'window_ended', 'not_supplied'], [tag, 'within_window', 'matches'],
  ]);
  assert.equal(review.observedSigning, 'not_assessed');
  assert.equal(review.signature.state, 'not_requested');
  assert.equal(review.gate.pass, false);
  assert.doesNotMatch(JSON.stringify(review), /local\.xml|PublicKey|publisher\.example/u);
  const earlier = await reviewRootTrustAnchors({ xml, referenceAt: '2026-07-01T00:00:00Z' }, at);
  assert.equal(earlier.keys[1]!.publishedWindow, 'not_yet_valid');
  const wrong = await reviewRootTrustAnchors({ xml: encode(doc.replace('<Flags>257', '<Flags>256')), referenceAt: at }, at);
  assert.equal(wrong.keys[1]!.keyBinding, 'mismatch');
  const bound = await reviewRootTrustAnchors({ xml, referenceAt: '2026-10-01T00:00:00Z' }, at);
  assert.equal(bound.keys[0]!.publishedWindow, 'window_ended');
});

test('strictly rejects non-root, duplicate, invalid and over-bound XML formats', async () => {
  for (const xml of [
    encode(doc.replace('<Zone>.</Zone>', '<Zone>example.test.</Zone>')),
    encode(doc.replace('<Flags>257</Flags>', '<Flags>257</Flags><Flags>257</Flags>')),
    encode(doc.replace('<TrustAnchor ', '<!DOCTYPE TrustAnchor []><TrustAnchor ')),
    encode(doc.replace('validUntil="2026-10-01T00:00:00Z"', 'validUntil="2022-01-01T00:00:00Z"')),
    encode(doc.replace('<Flags>257</Flags>', '')),
    new Uint8Array(MAX_ROOT_ANCHOR_XML_BYTES + 1),
    Uint8Array.of(0xff),
  ]) await assert.rejects(reviewRootTrustAnchors({ xml, referenceAt: at }, at), TypeError);
});

test('detached CMS verification requires an exact-byte match, selected pin and valid signer path', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Offline root trust review attempted fetch'));
  t.mock.method(net.Socket.prototype, 'connect', () => assert.fail('Offline root trust review attempted transport'));
  // Deliberately pass a view with unrelated bytes in the backing ArrayBuffer.
  const xml = new Uint8Array(Buffer.from(`\ufeff${doc}`));
  const signature = await detachedRootAnchorSignatureFixture(xml);
  const offset = new Uint8Array(xml.length + 4);
  offset.set(xml, 2);
  const valid = await reviewRootTrustAnchors({ xml: offset.subarray(2, -2), referenceAt: '2026-08-01T00:00:00Z', signature }, at);
  assert.equal(valid.gate.pass, true, JSON.stringify(valid.signature));
  assert.equal(valid.revocation, 'not_checked');
  assert.equal(valid.signature.state, 'verified_to_selected_ca');
  const altered = await reviewRootTrustAnchors({ xml: encode(doc), referenceAt: at, signature }, at);
  assert.equal(altered.signature.checks.signature, 'mismatch');
  assert.equal(altered.signature.checks.path, 'not_checked');

  const other = await detachedRootAnchorSignatureFixture(xml, { differentCa: true });
  const wrongPin = await reviewRootTrustAnchors({ xml, referenceAt: at, signature: { ...signature, expectedCaSha256: other.expectedCaSha256 } }, at);
  assert.equal(wrongPin.signature.checks.caPin, 'mismatch');
  assert.equal(wrongPin.signature.checks.signature, 'matches');
  const wrongTrust = await reviewRootTrustAnchors({ xml, referenceAt: at, signature: { ...other, bytes: signature.bytes } }, at);
  assert.equal(wrongTrust.signature.checks.caPin, 'matches');
  assert.equal(wrongTrust.signature.checks.path, 'mismatch');
  const wrongPurpose = await reviewRootTrustAnchors({ xml, referenceAt: at,
    signature: await detachedRootAnchorSignatureFixture(xml, { purpose: '1.3.6.1.5.5.7.3.1' }) }, at);
  assert.equal(wrongPurpose.signature.checks.signerPurpose, 'mismatch');
  const expired = await reviewRootTrustAnchors({ xml, referenceAt: at, signature }, '2027-02-01T00:00:00Z');
  assert.equal(expired.keys[1]!.publishedWindow, 'within_window');
  assert.equal(expired.signature.checks.path, 'mismatch');
});

test('CLI reads named XML and binary proof files locally with independent trust and strict exit', async () => {
  const xml = encode(doc), signature = await detachedRootAnchorSignatureFixture(xml);
  const reads: string[] = [];
  let stdout = '', stderr = '';
  const files = new Map([['selected.xml', xml], ['selected.p7s', signature.bytes], ['private-ca-path.pem', encode(signature.caPem)]]);
  const args = ['review-evidence', 'selected.xml', '--anchor-at', at, '--json', '--strict-exit'];
  const dependencies = {
    readBinaryArtifactInput: (path: string) => {
      reads.push(path);
      const bytes = files.get(path);
      if (!bytes) throw new Error('Selected file unavailable.');
      return bytes;
    },
    now: () => at, stdout: { write(chunk: string) { stdout += chunk; } }, stderr: { write(chunk: string) { stderr += chunk; } },
    runUnifiedLookup: () => assert.fail('No live collection for selected files'),
  };
  assert.equal(await runCli(args, dependencies), 4, stderr);
  assert.deepEqual(reads, ['selected.xml']);
  assert.equal(JSON.parse(stdout).result.signature.state, 'not_requested');
  stdout = '';
  const signed = [...args, '--anchor-signature', 'selected.p7s', '--anchor-ca', 'private-ca-path.pem', '--anchor-ca-sha256', signature.expectedCaSha256];
  assert.equal(await runCli(signed, dependencies), 0, stderr);
  assert.equal(JSON.parse(stdout).result.gate.pass, true);
  assert.doesNotMatch(stdout, /private-ca-path|selected\.xml|BEGIN CERTIFICATE|Example Publication Signer/u);

  stdout = '';
  assert.equal(await runCli(signed.filter(arg => arg !== '--json'), dependencies), 0, stderr);
  assert.match(stdout, /Detached signature: verified to selected ca/u);
  assert.match(stdout, /Observed signing: not assessed\. Revocation: not checked\./u);
  assert.doesNotMatch(stdout, /private-ca-path|selected\.xml|BEGIN CERTIFICATE|Example Publication Signer/u);

  files.delete('private-ca-path.pem');
  stdout = '';
  stderr = '';
  assert.equal(await runCli(signed, dependencies), 2);
  assert.equal(stdout, '');
  assert.match(stderr, /Could not read the selected CA certificate PEM/u);
  assert.doesNotMatch(stderr, /private-ca-path/u);
  assert.equal(await runCli([...args, '--anchor-signature', 'selected.p7s'], dependencies), 2);
});
