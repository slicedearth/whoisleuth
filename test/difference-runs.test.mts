import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { differenceRuns } from '../frontend/src/lib/analysis/difference-runs.ts';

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

test('both sides reproduce the original strings and agree on shared characters', () => {
  fc.assert(fc.property(fc.string(), fc.string(), (a, b) => {
    const read = (one: string, two: string) => {
      const parts = differenceRuns(one, two);
      assert.equal(parts.map(part => part.text).join(''), one);
      return parts.filter(part => !part.changed).map(part => part.text).join('');
    };
    assert.equal(read(a, b), read(b, a));
  }));
});
