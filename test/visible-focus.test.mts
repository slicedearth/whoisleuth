import assert from 'node:assert/strict';
import { test } from 'node:test';
import { horizontalKeyboardScroll } from '../frontend/src/lib/horizontal-keyboard-scroll.ts';
import { keepFocusBelow } from '../frontend/src/lib/visible-focus.ts';

test('a scroll region handles each arrow once and releases the key on removal', (context) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  Object.defineProperty(globalThis, 'getComputedStyle', {
    configurable: true,
    value: () => ({ overflowX: 'auto' }),
  });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'getComputedStyle', previous);
    else Reflect.deleteProperty(globalThis, 'getComputedStyle');
  });
  const region = Object.assign(new EventTarget(), {
    clientWidth: 320,
    scrollWidth: 960,
    scrollLeft: 0,
    scrollBy({ left = 0 }: ScrollToOptions) { this.scrollLeft += left; },
  });
  const arrow = () => region.dispatchEvent(Object.assign(
    new Event('keydown', { cancelable: true }), { key: 'ArrowRight' },
  ));

  for (const position of [80, 160]) {
    const detach = horizontalKeyboardScroll(region as unknown as HTMLElement);
    assert.equal(arrow(), false);
    assert.equal(region.scrollLeft, position);
    detach();
    assert.equal(arrow(), true);
    assert.equal(region.scrollLeft, position);
  }
});

test('sticky focus protection respects pointer release, modal ownership and teardown', (context) => {
  class ElementStub extends EventTarget {
    top = 10; bottom = 30; modal = false;
    children = new Set<ElementStub>();
    contains(value: ElementStub) { return value === this || this.children.has(value); }
    group: ElementStub | null = null;
    closest(selector: string) { return selector === '[data-focus-group]' ? this.group : this.modal ? this : null; }
    getBoundingClientRect() { return { top: this.top, bottom: this.bottom, height: this.bottom - this.top }; }
  }
  const container = new ElementStub(), target = new ElementStub(), boundary = new ElementStub();
  container.children.add(target); boundary.bottom = 54;
  const document = { activeElement: target as ElementStub | null };
  const movements: ScrollToOptions[] = [];
  const window = Object.assign(new EventTarget(), { innerHeight: 700, scrollBy(value: ScrollToOptions) { movements.push(value); } });
  for (const [key, value] of Object.entries({ HTMLElement: ElementStub, document, window })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    context.after(() => { if (before) Object.defineProperty(globalThis, key, before); else Reflect.deleteProperty(globalThis, key); });
  }
  let surface: ElementStub | null = boundary;
  const dock = new ElementStub();
  dock.top = dock.bottom = 0;
  const guard = keepFocusBelow(container as unknown as HTMLElement, () => surface as unknown as HTMLElement | null,
    () => dock as unknown as HTMLElement);
  const focus = () => container.dispatchEvent(new Event('focusin'));
  focus(); assert.deepEqual(movements, [{ top: -56, behavior: 'instant' }]);
  for (const release of ['pointerup', 'pointercancel', 'blur']) {
    const before: number = movements.length;
    container.dispatchEvent(new Event('pointerdown')); focus();
    assert.equal(movements.length, before, 'pressed targets must not move');
    window.dispatchEvent(new Event(release)); focus();
    assert.equal(movements.length, before + 1);
  }
  const before = movements.length;
  target.modal = true; focus(); target.modal = false;
  target.top = 100; target.bottom = 120; focus();
  target.top = -30; target.bottom = -10; focus();
  target.top = 10; target.bottom = 30;
  boundary.children.add(target); focus(); boundary.children.clear();
  boundary.bottom = -1; focus(); boundary.bottom = 54;
  // Mobile browsers can focus the page itself after a tap on ordinary text.
  document.activeElement = container; focus();
  assert.equal(movements.length, before, 'plain content must not scroll back to the container start');
  document.activeElement = new ElementStub(); focus();
  document.activeElement = null; focus(); document.activeElement = target;
  surface = null; focus(); surface = boundary;
  assert.equal(movements.length, before);
  guard.reveal(); assert.equal(movements.length, before + 1);

  // Native focus can leave a fraction of a pixel below the viewport. Keep the
  // whole control and its focus ring visible, not merely its rounded position.
  target.top = 660.3125; target.bottom = 700.3125;
  focus();
  assert.deepEqual(movements.at(-1), { top: 13, behavior: 'instant' });
  const afterReveal = movements.length;
  target.top = 600; target.bottom = 688; focus();
  assert.equal(movements.length, afterReveal, 'a control with lower-edge clearance must not move');
  target.top = 100; target.bottom = 750; focus();
  assert.equal(movements.length, afterReveal, 'an oversized target must not move its leading edge behind the sticky controls');
  target.top = 660.3125; target.bottom = 700.3125;
  target.modal = true; focus(); target.modal = false;
  container.dispatchEvent(new Event('pointerdown')); focus(); window.dispatchEvent(new Event('pointerup'));
  boundary.bottom = -1; focus(); boundary.bottom = 54;
  assert.equal(movements.length, afterReveal, 'lower-edge correction must preserve modal, pointer and boundary ownership');
  dock.top = 640; dock.bottom = 700;
  target.top = 560; target.bottom = 600;
  const group = new ElementStub();
  group.top = 530; group.bottom = 675;
  target.group = group;
  focus();
  assert.deepEqual(movements.at(-1), { top: 47, behavior: 'instant' }, 'live feedback must clear the bottom navigation');
  group.bottom = 1260;
  focus();
  assert.equal(movements.length, afterReveal + 1, 'a field must not move to reveal an oversized group');
  target.bottom = 660;
  focus();
  assert.deepEqual(movements.at(-1), { top: 32, behavior: 'instant' }, 'the field itself still clears the dock');
  guard.destroy(); focus(); assert.equal(movements.length, afterReveal + 2);
});
