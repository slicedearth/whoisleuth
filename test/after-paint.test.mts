import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { afterPaint } from '../frontend/src/lib/after-paint.ts';

// A page whose frames and timers run only when a test asks for them.
let frames = new Map<number, () => void>(), timers = new Map<number, () => void>(), last = 0, hidden = false;
const names = ['document', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] as const;
const before = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeEach(() => {
  frames = new Map(); timers = new Map(); hidden = false;
  const add = (into: () => Map<number, () => void>) => (work: () => void) => { into().set(++last, work); return last; };
  const values = { document: { get hidden() { return hidden; } }, requestAnimationFrame: add(() => frames), cancelAnimationFrame: (id: number) => frames.delete(id),
    setTimeout: add(() => timers), clearTimeout: (id: number) => timers.delete(id) };
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
});
afterEach(() => { for (const [name, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });

const run = (queue: Map<number, () => void>) => { const work = [...queue.values()]; queue.clear(); for (const item of work) item(); return work.length; };
/** One frame, and then the tasks that were waiting for it. */
const frame = () => { run(frames); run(timers); };

test('work starts after a frame, never inside it, and each piece gets a frame of its own', () => {
  const done: string[] = [];
  for (const name of ['first', 'second', 'third']) afterPaint(() => { done.push(name); });
  assert.equal(run(timers), 0);
  run(frames);
  assert.deepEqual(done, [], 'the browser draws the frame before any work');
  run(timers);
  assert.deepEqual(done, ['first']);
  frame();
  assert.deepEqual(done, ['first', 'second']);
  frame();
  assert.deepEqual(done, ['first', 'second', 'third']);
  assert.equal(frames.size + timers.size, 0, 'nothing keeps running');
});

test('cancelled work never runs, before or after its frame, and does not hold up the rest', () => {
  const done: string[] = [];
  const first = afterPaint(() => { done.push('first'); }), second = afterPaint(() => { done.push('second'); });
  afterPaint(() => { done.push('third'); });
  first();
  run(frames);
  second();
  run(timers);
  assert.deepEqual(done, ['third']);
  const only = afterPaint(() => { done.push('only'); });
  only();
  assert.equal(frames.size + timers.size, 0, 'a frame that nobody waits for is not asked for');
  only();
  afterPaint(() => { done.push('later'); });
  first();
  frame();
  assert.deepEqual(done, ['third', 'later'], 'cancelling twice leaves other work alone');
});

test('work that asks for more, or fails, leaves the queue in order', () => {
  const done: string[] = [];
  afterPaint(() => { done.push('first'); afterPaint(() => { done.push('fourth'); }); });
  afterPaint(() => { done.push('second'); throw new Error('drawing failed'); });
  afterPaint(() => { done.push('third'); });
  frame();
  assert.throws(frame, /drawing failed/u);
  frame(); frame();
  assert.deepEqual(done, ['first', 'second', 'third', 'fourth']);
});

test('a hidden page has no frames, so its work does not wait for one', () => {
  const done: string[] = [];
  hidden = true;
  afterPaint(() => { done.push('first'); });
  afterPaint(() => { done.push('second'); });
  assert.equal(frames.size, 0);
  run(timers); run(timers);
  assert.deepEqual(done, ['first', 'second']);
});
