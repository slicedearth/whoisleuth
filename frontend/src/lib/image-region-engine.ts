import { prepareRegionCandidate, prepareRegionSearch, resampleRegion, REGION_SEARCH_FILE_BYTES, REGION_SEARCH_MAX_FILES,
  REGION_SEARCH_TOTAL_BYTES, type RegionBox, type RegionSearchImage } from '../../../packages/comparison/image-region-search.mts';
import { decodeWorkerPng } from '../../../packages/evidence/png-pixels.mts';
import { PREVIEW_EDGE, readSearchPngSize, type LocalRegionSearchInput, type LocalRegionSearchResult, type RegionCandidate } from './image-region-search.ts';
import type { RegionKernel } from './region-kernel.ts';

async function openPng(file: Blob, kernel?: RegionKernel) {
  await readSearchPngSize(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { return await decodeWorkerPng(bytes, kernel?.rows); }
  finally { bytes.fill(0); }
}
function thumbnail(image: RegionSearchImage, region: RegionBox): RegionSearchImage {
  const scale = Math.min(1, PREVIEW_EDGE / Math.max(region.width, region.height));
  return resampleRegion(image, region, Math.max(1, Math.round(region.width * scale)), Math.max(1, Math.round(region.height * scale)));
}
async function describeReference(file: Blob, box: RegionBox, masks?: readonly RegionBox[], kernel?: RegionKernel) {
  const image = await openPng(file, kernel);
  const template = prepareRegionSearch(image, box);
  return template ? { template, masked: masks?.length ? prepareRegionSearch(image, box, masks) : null, preview: thumbnail(image, box) } : null;
}
/** One disposable local operation. Candidate failures are distinct from a search with no lead. */
export async function searchSelectedPngRegions(input: LocalRegionSearchInput, kernel?: RegionKernel): Promise<LocalRegionSearchResult> {
  if (!Array.isArray(input.candidates) || !input.candidates.length || input.candidates.length > REGION_SEARCH_MAX_FILES)
    throw new TypeError('Select one to eight retained PNG files.');
  let bytes = input.reference.size;
  for (const file of input.candidates) {
    if (file === null) continue;
    if (!(file instanceof Blob) || !file.size || file.size > REGION_SEARCH_FILE_BYTES)
      throw new TypeError('A candidate is outside the search file bound.');
    bytes += file.size;
  }
  if (bytes > REGION_SEARCH_TOTAL_BYTES) throw new TypeError('Selection exceeds the 32-MiB search bound.');
  const reference = await describeReference(input.reference, input.region, input.masks, kernel);
  if (!reference) return { state: 'insufficient_detail' };
  const candidates: RegionCandidate[] = [], masked: RegionCandidate[] = [];
  for (const file of input.candidates) {
    const image = file ? await openPng(file, kernel).catch(() => null) : null;
    if (!image) {
      candidates.push({ state: 'unavailable' });
      if (reference.masked) masked.push({ state: 'unavailable' });
      continue;
    }
    const search = prepareRegionCandidate(image);
    const match = (template: NonNullable<ReturnType<typeof prepareRegionSearch>>): RegionCandidate => {
      const found = search(template, kernel?.scorer);
      return found.state === 'lead'
        ? { state: 'lead', region: found.box, error: found.error, preview: thumbnail(image, found.box) } : found;
    };
    candidates.push(match(reference.template));
    if (reference.masked) masked.push(match(reference.masked));
  }
  return { state: 'searched', reference: reference.preview, candidates,
    ...(input.masks?.length ? { masked: reference.masked ? masked : null } : {}) };
}
