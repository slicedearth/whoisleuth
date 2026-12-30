import assert from 'node:assert/strict';
import test from 'node:test';
import * as fc from 'fast-check';
import { differenceRuns, hostnameSubstitution } from '../frontend/src/lib/analysis/difference-runs.ts';
import { fastCheckParameters } from './helpers/fast-check-config.mts';

test('magnification describes one substitution in plain hostnames, not other edits or encodings', () => {
  assert.deepEqual(hostnameSubstitution('shop.example', 'sh0p.example'), { from: 'o', to: '0', position: 3 });
  for (const [left, right] of [
    ['x.example', 'x.example'], ['xyz.example', 'abc.example'], ['x.example', 'xy.example'],
    ['x.y.example', 'x-y.example'], ['xn--fox.example', 'xn--f0x.example'],
    ['192.0.2.1', '192.0.2.2'], ['é.example', 'e.example'],
    ['a'.repeat(250) + '.example', 'b' + 'a'.repeat(249) + '.example'],
  ] as const) assert.equal(hostnameSubstitution(left, right), null);
});

test('a hostname highlights the differing payload without marking its encoding prefix', () => {
  const name = 'www.xn--bcher-kva.example';
  const parts = differenceRuns(name, 'www.bcher.example', true);
  assert.equal(parts.map(part => part.text).join(''), name);
  assert.equal(parts.filter(part => part.changed).map(part => part.text).join(''), '-kva');
  assert.equal(differenceRuns(name, 'www.bcher.example').some(part => part.changed && part.text.includes('xn--')), true);
});

test('comparison marks separate edits without breaking graphemes or inventing removed text', () => {
  const edits = (value: string, other: string) => differenceRuns(value, other)
    .filter(part => part.changed).map(part => part.text);
  assert.deepEqual(edits('192.0.2.42', '193.0.2.41'), ['2', '2']);
  assert.deepEqual(edits('a\u0301.b', 'a.b'), ['a\u0301']);
  assert.deepEqual(edits('a.b', 'a.12b'), []);
  assert.deepEqual(edits('a.12b', 'a.b'), ['12']);
  assert.deepEqual(edits('a'.repeat(2049), 'b'), []);
  assert.deepEqual(edits('mail.' + 'a'.repeat(300) + '.test', 'mail.x.test'), ['a'.repeat(300)]);
});

test('both sides reproduce the original strings and agree on shared characters', async () => {
  await fc.assert(fc.property(fc.string(), fc.string(), (a, b) => {
    const read = (one: string, two: string) => {
      const parts = differenceRuns(one, two);
      assert.equal(parts.map(part => part.text).join(''), one);
      return parts.filter(part => !part.changed).map(part => part.text).join('');
    };
    assert.equal(read(a, b), read(b, a));
  }), fastCheckParameters(100));
});
