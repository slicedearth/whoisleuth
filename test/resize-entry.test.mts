import assert from 'node:assert/strict';
import test from 'node:test';
import { borderSize, contentSize, UNMEASURED } from '../frontend/src/lib/resize-entry.ts';

test('a resize entry gives whole pixels, and nothing before the first measurement', () => {
  assert.deepEqual(borderSize([{ inlineSize: 320.4, blockSize: 99.5 }]), { width: 320, height: 100 });
  assert.deepEqual(contentSize({ width: 1279.6, height: 0.4 } as DOMRectReadOnly), { width: 1280, height: 0 });
  for (const size of [borderSize(undefined), borderSize(null), borderSize([]), contentSize(undefined), contentSize(null)]) assert.equal(size, UNMEASURED);
});
