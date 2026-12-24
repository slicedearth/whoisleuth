import assert from 'node:assert/strict';
import { test } from 'node:test';
import { regionSearchPixels, regionSearchPng } from '../fixtures/region-search-example.mts';
import { locateSimilarRegion, prepareRegionSearch, resampleRegion } from '../packages/comparison/image-region-search.mts';
import { searchSelectedPngRegions } from '../frontend/src/lib/image-region-engine.ts';
import { rankRegionCandidates } from '../frontend/src/lib/image-region-search.ts';
import { loadRegionKernel } from '../frontend/src/lib/region-kernel.ts';
import { KERNEL_BYTES, KERNEL_LENGTH } from '../packages/comparison/region-kernel.mts';

const region = { x: 9, y: 13, width: 80, height: 80 };
const source = regionSearchPixels(160, 150, [{ x: region.x, y: region.y, edge: 80 }]);

test('the image kernel is self-contained and refuses changed or truncated bytes', async () => {
  const bytes = Uint8Array.from(Buffer.from(KERNEL_BYTES, 'base64'));
  assert.equal(bytes.length, KERNEL_LENGTH);
  const module = await WebAssembly.compile(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  await assert.rejects(loadRegionKernel(bytes.subarray(1)), /length/u);
  bytes[bytes.length - 1]! ^= 1;
  await assert.rejects(loadRegionKernel(bytes), /digest/u);
});

test('the single-use worker still returns the portable comparison when compilation is unavailable', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
  const replies: unknown[] = [];
  const scope = {
    onmessage: null as null | ((event: MessageEvent) => Promise<void>),
    postMessage(value: unknown) { replies.push(value); },
  };
  Object.defineProperty(globalThis, 'self', { configurable: true, value: scope });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'self', previous);
    else Reflect.deleteProperty(globalThis, 'self');
  });
  const compile = t.mock.method(WebAssembly, 'instantiate', async () => { throw new Error('Compilation disabled'); });
  const reference = new Blob([regionSearchPng(160, 150, [{ ...region, edge: 80 }]).slice().buffer]);
  const input = { reference, region, candidates: [reference, new Blob(['not a PNG'])] };
  const result = await searchSelectedPngRegions(input);
  assert.equal(result.state, 'searched');
  await import('../frontend/src/lib/workers/region-search.worker.ts');
  assert.ok(scope.onmessage);
  const pending = scope.onmessage(new MessageEvent('message', { data: { kind: 'regionSearch', input } }));
  assert.equal(scope.onmessage, null);
  await pending;
  assert.equal(compile.mock.callCount(), 1);
  assert.deepEqual(replies, [{ kind: 'regionSearch', result }]);
});

test('accelerated searches preserve previews, ties, abstentions, masks and unavailable entries', async () => {
  const png = (...args: Parameters<typeof regionSearchPng>) => new Blob([regionSearchPng(...args).slice().buffer]);
  const reference = png(160, 150, [{ ...region, edge: 80 }]);
  const candidates = [reference, null, new Blob(['not a PNG']), png(47, 45), png(230, 230),
    png(340, 280, [{ x: 41, y: 51, edge: 80 }, { x: 213, y: 167, edge: 80 }]),
    png(610, 497, [{ x: 132, y: 57, edge: 100 }]), png(240, 210, [{ x: 160, y: 130, edge: 80 }])];
  const kernel = await loadRegionKernel();
  for (const masks of [[], [{ ...region, width: 17, height: 31 }]]) {
    const input = { reference, region, candidates, masks };
    const original = await searchSelectedPngRegions(input);
    assert.equal(original.state, 'searched');
    assert.deepEqual(await searchSelectedPngRegions(input, kernel), original);
  }
});

test('locates a translated and resized selected region without comparing entire screenshots', () => {
  const template = prepareRegionSearch(source, region)!;
  for (const edge of [60, 80, 100]) {
    const found = locateSimilarRegion(template, regionSearchPixels(240, 210, [{ x: 103, y: 57, edge }]));
    assert.equal(found.state, 'lead');
    if (found.state !== 'lead') continue;
    assert.ok(Math.abs(found.box.x - 103) <= 3);
    assert.ok(Math.abs(found.box.y - 57) <= 3);
    assert.equal(found.box.width, edge);
  }
});

test('abstains on insufficient detail, unrelated images or two equally good regions', () => {
  assert.equal(prepareRegionSearch(regionSearchPixels(160, 150), region), null);
  const template = prepareRegionSearch(source, region)!;
  assert.equal(locateSimilarRegion(template, regionSearchPixels(240, 230)).state, 'no_lead');
  const repeated = regionSearchPixels(340, 280, [{ x: 41, y: 51, edge: 80 }, { x: 213, y: 167, edge: 80 }]);
  assert.equal(locateSimilarRegion(template, repeated).state, 'ambiguous');
  assert.throws(() => prepareRegionSearch(source, { ...region, x: 130 }), /rectangle|region/u);
  assert.throws(() => resampleRegion(source, region, 100_000, 100_000), /bounds/u);
});

test('opens only the selected bounded PNGs and distinguishes unavailable bytes from no lead', async () => {
  const reference = new Blob([regionSearchPng(160, 150, [{ x: region.x, y: region.y, edge: 80 }]).slice().buffer]);
  const candidate = new Blob([regionSearchPng(240, 210, [{ x: 103, y: 57, edge: 80 }]).slice().buffer]);
  const result = await searchSelectedPngRegions({ reference, region, candidates: [new Blob(['incorrect-png']), candidate, null] });
  assert.equal(result.state, 'searched');
  if (result.state !== 'searched') return;
  assert.deepEqual(result.candidates.map(item => item.state), ['unavailable', 'lead', 'unavailable']);
  assert.equal(result.reference.pixels.length, 80 * 80 * 4);
  await assert.rejects(searchSelectedPngRegions({ reference, region, candidates: Array(9).fill(candidate) }), /one to eight/u);
});

test('ignores a swapped corner on both sides, without inventing detail or accepting a tiny remnant', () => {
  const candidate = regionSearchPixels(240, 210, [{ x: 103, y: 57, edge: 80 }]);
  for (let y = 57; y < 97; y++) for (let x = 103; x < 143; x++)
    candidate.pixels.set([0, 0, 0, 255], (y * 240 + x) * 4);
  const mask = { ...region, width: 40, height: 40 };
  const full = locateSimilarRegion(prepareRegionSearch(source, region)!, candidate);
  assert.equal(full.state, 'no_lead');
  const match = locateSimilarRegion(prepareRegionSearch(source, region, [mask])!, candidate);
  assert.equal(match.state, 'lead');
  if (match.state === 'lead') assert.equal(match.error, 0);
  assert.equal(prepareRegionSearch(source, region, [region]), null);
  const onlyLogo = regionSearchPixels(160, 150, [{ x: 9, y: 13, edge: 40 }]);
  assert.equal(prepareRegionSearch(onlyLogo, region, [mask]), null);
  assert.throws(() => prepareRegionSearch(source, region, [{ ...mask, x: 0 }]));
  assert.throws(() => prepareRegionSearch(source, region, Array(5).fill(mask)));
});

test('ranks only direct masked matches and decodes each selected original once', async () => {
  const reference = new Blob([regionSearchPng(160, 150, [{ ...region, edge: 80 }]).slice().buffer]);
  const plain = new Blob([regionSearchPng(180, 160).slice().buffer]);
  let reads = 0;
  class Original extends Blob {
    override async arrayBuffer() { reads++; return super.arrayBuffer(); }
  }
  const result = await searchSelectedPngRegions({ reference, region, masks: [{ ...region, width: 20, height: 20 }],
    candidates: [plain, null, new Original([reference])] });
  assert.equal(result.state, 'searched');
  assert.equal(reads, 1);
  if (result.state === 'searched') {
    assert.deepEqual(result.masked?.map(item => item.state), ['no_lead', 'unavailable', 'lead']);
    assert.deepEqual(rankRegionCandidates(result).map(item => item.index), [2, 0, 1]);
  }
});
