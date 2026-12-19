import assert from 'node:assert/strict';
import { test } from 'node:test';
import { regionSearchPixels, regionSearchPng } from '../fixtures/region-search-example.mts';
import { locateSimilarRegion, prepareRegionSearch, resampleRegion } from '../packages/comparison/image-region-search.mts';
import { rankRegionCandidates, searchSelectedPngRegions } from '../frontend/src/lib/image-region-search.ts';

const region = { x: 9, y: 13, width: 80, height: 80 };
const source = regionSearchPixels(160, 150, [{ x: region.x, y: region.y, edge: 80 }]);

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
