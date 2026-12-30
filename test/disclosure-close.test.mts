import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onDisclosureClose } from '../frontend/src/lib/disclosure-close.ts';

test('every close of a disclosure is noticed, whatever state it ends in', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'MutationObserver', previous); else Reflect.deleteProperty(globalThis, 'MutationObserver'); });
  let report: (records: { oldValue: string | null }[]) => void = () => assert.fail('Nothing is observed yet.'), watching = false;
  Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, value: class {
    constructor(callback: typeof report) { report = callback; }
    observe(_target: unknown, options: unknown) { assert.deepEqual(options, { attributeFilter: ['open'], attributeOldValue: true }); watching = true; }
    disconnect() { watching = false; }
  } });
  let now: string | null = null, closed = 0;
  const stop = onDisclosureClose(() => { closed += 1; })({ getAttribute: () => now } as unknown as HTMLDetailsElement);
  assert.equal(watching, true);
  // Each row lists the states that the attribute left, then the state that it has now. An empty attribute means open.
  for (const [label, left, state, expected] of [
    ['opens', [null], '', 0], ['closes', [''], null, 1], ['closes and reopens', ['', null], '', 1],
    ['opens, closes and reopens', [null, '', null], '', 1], ['opens and closes', [null, ''], null, 1], ['is set open again', [''], '', 0],
  ] as const) {
    closed = 0; now = state;
    report(left.map(oldValue => ({ oldValue })));
    assert.equal(closed, expected, label);
  }
  stop();
  assert.equal(watching, false);
});
