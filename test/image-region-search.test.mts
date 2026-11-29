import assert from 'node:assert/strict';
import { test } from 'node:test';
import { regionSearchPixels, regionSearchPng } from '../fixtures/region-search-example.mts';
import { locateSimilarRegion, prepareRegionSearch, resampleRegion } from '../packages/comparison/image-region-search.mts';
import { searchSelectedPngRegions } from '../frontend/src/lib/image-region-search.ts';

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
