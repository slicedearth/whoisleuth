import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewAssociations as review } from '../frontend/src/lib/analysis/app-associations.ts';
import { exampleAssociations as file } from '../frontend/src/lib/analysis/app-associations-example.ts';

test('a rotation lists both versions and does not carry an old signer to a replacement', () => {
  const [old, current] = review(file).android;
  assert.equal(old?.result, 'Host and signer listed');
  assert.equal(current?.result, 'Signer not listed for this app');
  const rotated = structuredClone(file);
  rotated.assetlinks[0]!.target.sha256_cert_fingerprints.push(current!.signer!);
  assert.equal(review(rotated).android[1]?.result, old?.result);
  for (const assetlinks of [null, [...file.assetlinks, ...file.assetlinks], [{...file.assetlinks[0], relation_extensions: {}}]]) {
    assert.match(review({...file, assetlinks}).android[0]!.result, /Not compared/);
  }
  assert.throws(() => review({...file, android: [...file.android, ...file.android]}));
});

test('universal link rules keep order and case; passkey association uses a separate exact origin', () => {
  assert.equal(review(file).apple[0]?.result, 'Path excluded');
  assert.equal(review({...file, path: '/offer/Private'}).apple[0]?.result, 'Path included');
  const applinks = {details: [{...file.applinks.details[0], components: [{'?':'token'}, {'/':'/*'}]}]};
  assert.match(review({...file, applinks}).apple[0]!.result, /Not compared/);
  assert.equal(review(file).passkey, 'Exact origin listed');
  assert.equal(review({...file, relatedOrigins:{origins:['https://links.shop.example:8443']}}).passkey, 'Exact origin not listed');
});

test('unsupported matching defaults and wildcard hosts do not become path or host conclusions', () => {
  for (const defaults of [{caseSensitive:false}, {substitutionVariables:{lang:['en']}}]) {
    for (const applinks of [{...file.applinks, defaults}, {details: [{...file.applinks.details[0], defaults}]}]) {
      assert.match(review({...file, applinks, path:'/offer/Private'}).apple[0]!.result, /Not compared/);
    }
  }
  assert.match(review({...file, android:[{...file.android[0], httpsHosts:['*.shop.example']}]}).android[0]!.result, /Not compared/);
});
