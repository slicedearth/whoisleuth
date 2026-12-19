import assert from 'node:assert/strict';
import { test } from 'node:test';
import { regionSearchPng } from '../fixtures/region-search-example.mts';
import { compareLocalPngs } from '../frontend/src/lib/image-change.ts';
import { compareImagePixels, IMAGE_CHANGE_GRID_AXIS } from '../packages/comparison/image-change.mts';
import { compareObservationContexts, readCaptureConditions, MAX_CAPTURE_COMPARISON_CONTEXTS } from '../packages/comparison/capture-context.mts';

function image(width = 4, height = 3) { const pixels = new Uint8Array(width * height * 4); for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255; return { width, height, pixels }; }
const context = { observedAt: '2026-09-13T00:00:00.000Z', observerLabel: 'analyst-a', vantageLabel: 'declared-egress-a', conditions: {
  browser: 'chromium', browserVersion: '151.0.0.0', viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1, locale: 'en-US', timezone: 'UTC', colourScheme: 'light' as const,
} };

test('comparison without a worker canvas admits both PNGs and applies exclusions to the decoded samples', async () => {
  const left = new Blob([regionSearchPng(64, 48).slice().buffer]);
  const bytes = regionSearchPng(64, 48, [{ x: 7, y: 5, edge: 8 }]);
  const right = new Blob([bytes.slice().buffer]);
  const change = await compareLocalPngs(left, right, []);
  assert.equal(change.pixelSource, 'png');
  assert.equal(change.state, 'different');
  assert.equal(change.changedPixels, 64);
  const masked = await compareLocalPngs(left, right, [{ kind: 'redact', x: 7, y: 5, width: 8, height: 8 }]);
  assert.equal(masked.state, 'same_pixels');
  assert.equal(masked.comparedPixels, 64 * 48 - 64);
  bytes[bytes.length - 1]! ^= 1;
  await assert.rejects(compareLocalPngs(left, new Blob([bytes.slice().buffer]), []), /checksum/u);
});

test('a failed native decode cannot restart the comparison with another reader', async t => {
  const original = ['OffscreenCanvas', 'createImageBitmap'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  t.after(() => {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const png = new Blob([regionSearchPng(64, 48).slice().buffer]);
  const failure = new Error('Native image input refused');
  Object.defineProperty(globalThis, 'OffscreenCanvas', { configurable: true, value: class {} });
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => { throw failure; } });
  await assert.rejects(compareLocalPngs(png, png, []), error => error === failure);
});

test('pixel comparison finds exact changed coordinates and never merges them into a risk score', () => {
  const left = image(), right = image(); right.pixels[(1 * 4 + 2) * 4] = 255;
  const result = compareImagePixels(left, right);
  assert.equal(result.state, 'different'); assert.equal(result.changedPixels, 1); assert.equal(result.comparedPixels, 12);
  assert.deepEqual(result.tiles, [{ x: 2, y: 1, width: 1, height: 1, changedPixels: 1, comparedPixels: 1 }]);
  assert.equal(result.changedPercent, 100 / 12); assert.ok(!('risk' in result));
  assert.equal(compareImagePixels(left, image()).state, 'same_pixels');
});
test('overlapping exclusions form a union; excluding everything is not image equality', () => {
  const left = image(), right = image(); right.pixels[0] = 255;
  const result = compareImagePixels(left, right, [{ kind: 'redact', x: 0, y: 0, width: 2, height: 2 }, { kind: 'redact', x: 1, y: 1, width: 2, height: 2 }]);
  assert.equal(result.excludedPixels, 7); assert.equal(result.comparedPixels, 5); assert.equal(result.changedPixels, 0);
  const all = compareImagePixels(left, right, [{ kind: 'redact', x: 0, y: 0, width: 4, height: 3 }]);
  assert.equal(all.state, 'all_excluded'); assert.equal(all.changedPercent, null);
});
test('comparison restores visible gaps when overlapping masks start and end on the same row', () => {
  const left = image(8, 7), right = image(8, 7);
  right.pixels.fill(255);
  const masks = [
    { kind: 'redact', x: 5, y: 1, width: 2, height: 4 },
    { kind: 'redact', x: 1, y: 1, width: 2, height: 4 },
    { kind: 'redact', x: 2, y: 2, width: 4, height: 2 },
    { kind: 'redact', x: 0, y: 4, width: 1, height: 1 },
    { kind: 'redact', x: 0, y: 6, width: 8, height: 1 },
  ] as const;
  const result = compareImagePixels(left, right, masks);
  assert.deepEqual(result.masks, masks);
  const visible = Array.from({ length: 7 }, (_, y) =>
    result.tiles.filter(tile => tile.y === y).map(tile => tile.x).join(''));
  assert.deepEqual(visible, ['01234567', '0347', '07', '07', '347', '01234567', '']);
  assert.equal(result.changedPixels, 27);
  assert.equal(result.excludedPixels, 29);
});
test('partial tiles, overlapping masks and translucent colours agree across buffer alignments', () => {
  const width = 69, height = 35;
  const masks = [{ kind: 'redact' as const, x: 1, y: 1, width: 31, height: 32 },
    { kind: 'redact' as const, x: 27, y: 5, width: 30, height: 18 }];
  const a = image(width, height), b = image(width, height);
  const visible = (value: number, alpha: number) => Math.round(255 - (255 - value) * alpha / 255);
  let compared = 0, changed = 0;
  for (let i = 0; i < width * height; i++) {
    const alpha = i % 256, blue = i % 8 === 0 ? 90 : 89;
    a.pixels.set([42, 64, 90, alpha], i * 4);
    b.pixels.set([42, 64, blue, alpha], i * 4);
    const x = i % width, y = Math.floor(i / width);
    if (masks.some(m => x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height)) continue;
    compared++;
    if (visible(90, alpha) !== visible(blue, alpha)) changed++;
  }
  const offset = new Uint8Array(b.pixels.length + 1).subarray(1);
  offset.set(b.pixels);
  const result = compareImagePixels(a, b, masks);
  assert.equal(result.changedPixels, changed);
  assert.equal(result.comparedPixels, compared);
  assert.equal(result.tiles.reduce((sum, tile) => sum + tile.changedPixels, 0), changed);
  assert.deepEqual(compareImagePixels(a, { width, height, pixels: offset }, masks), result);
});
test('dimensions remain incompatible without silently resizing either source', () => {
  const result = compareImagePixels(image(), image(3, 4));
  assert.equal(result.state, 'dimensions_differ'); assert.equal(result.changedPercent, null); assert.equal(result.comparedPixels, 0);
});
test('transparent hidden colours do not become visible differences', () => {
  const left = image(1, 1), right = image(1, 1); left.pixels.fill(0); right.pixels.set([255, 90, 7, 0]);
  assert.equal(compareImagePixels(left, right).state, 'same_pixels');
  right.pixels[3] = 255; assert.equal(compareImagePixels(left, right).state, 'different');
});
test('grid grouping retains every changed pixel including edge tiles', () => {
  const left = image(65, 49), right = image(65, 49); right.pixels.fill(255);
  const result = compareImagePixels(left, right);
  assert.ok(result.tiles.length <= IMAGE_CHANGE_GRID_AXIS ** 2);
  assert.equal(result.tiles.reduce((sum, tile) => sum + tile.changedPixels, 0), 65 * 49);
  assert.equal(result.changedPixels, 65 * 49); assert.equal(result.changedPercent, 100);
  assert.ok(result.tiles.every(tile => tile.x + tile.width <= 65 && tile.y + tile.height <= 49));
});
test('pixels and masks are admitted before comparison without silent clipping', () => {
  const source = image();
  for (const value of [{ ...source, width: 10001 }, { ...source, pixels: new Uint8Array(1) }, { ...source, pixels: new Uint8Array(new SharedArrayBuffer(48)) }]) assert.throws(() => compareImagePixels(value, source), TypeError);
  for (const mask of [{ kind: 'redact', x: 3, y: 0, width: 2, height: 1 }, { kind: 'redact', x: 0.5, y: 0, width: 1, height: 1 }, { kind: 'outline', x: 0, y: 0, width: 1, height: 1 }]) assert.throws(() => compareImagePixels(source, source, [mask as never]), TypeError);
  assert.throws(() => compareImagePixels(source, source, Array.from({ length: 65 }, () => ({ kind: 'redact', x: 0, y: 0, width: 1, height: 1 }))), TypeError);
});
test('missing and different capture conditions stay separate from verified independence', () => {
  assert.equal(readCaptureConditions(undefined), null);
  const equal = compareObservationContexts([context, context]);
  assert.equal(equal.time.state, 'same_instant'); assert.equal(equal.labels, 'repeated'); assert.equal(equal.independence, 'not_verified');
  const distinct = compareObservationContexts([context, { ...context, observedAt: '2026-09-13T02:00:00.000Z', vantageLabel: 'declared-egress-b', conditions: { ...context.conditions, locale: 'en-AU' } }]);
  assert.equal(distinct.labels, 'distinct'); assert.equal(distinct.independence, 'not_verified'); assert.equal(distinct.time.spanMilliseconds, 7_200_000);
  assert.equal(distinct.rows.find(row => row.id === 'locale')?.state, 'different');
  const unknown = compareObservationContexts([context, { observedAt: null, observerLabel: null, vantageLabel: null }]);
  assert.equal(unknown.time.state, 'unknown'); assert.equal(unknown.time.spanMilliseconds, null); assert.equal(unknown.labels, 'incomplete');
  assert.ok(unknown.rows.every(row => row.state === 'unknown'));
});
test('context readers reject unsupported fields, malformed times and unbounded conditions', () => {
  assert.throws(() => readCaptureConditions({ ...context.conditions, extra: true }), TypeError);
  assert.throws(() => readCaptureConditions({ ...context.conditions, deviceScaleFactor: Infinity }), TypeError);
  assert.throws(() => readCaptureConditions({ ...context.conditions, viewport: { width: 10000, height: 10000 } }), TypeError);
  assert.throws(() => compareObservationContexts([context, { ...context, observedAt: '2026-09-13' }]), TypeError);
  assert.throws(() => compareObservationContexts([context, { ...context, vantageLabel: 'x'.repeat(81) }]), TypeError);
});
test('multi-observation comparison preserves every selected context within its existing boundary', () => {
  const inputs = Array.from({ length: MAX_CAPTURE_COMPARISON_CONTEXTS }, (_, index) => ({ ...context,
    observerLabel: `analyst-${index}`, conditions: index === 0 ? null : { ...context.conditions, locale: index % 2 ? 'en-AU' : 'en-GB' },
  }));
  const original = structuredClone(inputs);
  const result = compareObservationContexts(inputs);
  assert.equal(result.observations.length, MAX_CAPTURE_COMPARISON_CONTEXTS);
  assert.equal(result.rows.find(row => row.id === 'observer')?.state, 'different');
  assert.deepEqual(result.rows.find(row => row.id === 'observer')?.values, inputs.map(input => input.observerLabel));
  assert.equal(result.rows.find(row => row.id === 'viewport')?.values[0], null);
  assert.equal(result.rows.find(row => row.id === 'viewport')?.state, 'unknown');
  assert.equal(result.time.state, 'same_instant');
  assert.equal(result.independence, 'not_verified');
  assert.deepEqual(inputs, original);
  assert.throws(() => compareObservationContexts([]), /between 2 and 20/u);
  assert.throws(() => compareObservationContexts([context]), /between 2 and 20/u);
  assert.throws(() => compareObservationContexts([...inputs, context]), /between 2 and 20/u);
});
