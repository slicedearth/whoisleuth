import { locateSimilarRegion, regionScorer, prepareRegionSearch, REGION_SEARCH_FILE_BYTES, REGION_SEARCH_MAX_FILES, REGION_SEARCH_MAX_PIXELS,
  REGION_SEARCH_TOTAL_BYTES, resampleRegion, type RegionBox, type RegionSearchImage } from '../../../packages/comparison/image-region-search.mts';
import { readArtifactPngDimensions } from './artifact-preview.ts';

export type RegionCandidate = { state: 'lead'; error: number; region: RegionBox; preview: RegionSearchImage } | { state: 'no_lead' | 'ambiguous' | 'undersampled' | 'unavailable' };
export type LocalRegionSearchResult =
  | { state: 'insufficient_detail' }
  | { state: 'searched'; reference: RegionSearchImage; candidates: readonly RegionCandidate[]; masked?: readonly RegionCandidate[] | null };
export type LocalRegionSearchInput = Readonly<{ reference: Blob; region: RegionBox; masks?: readonly RegionBox[]; candidates: readonly (Blob | null)[] }>;

export async function readSearchPngSize(file: Blob) {
  if (!(file instanceof Blob) || !file.size || file.size > REGION_SEARCH_FILE_BYTES)
    throw new TypeError('Select a non-empty PNG up to 8 MiB.');
  const size = await readArtifactPngDimensions(file);
  if (size.width * size.height > REGION_SEARCH_MAX_PIXELS) throw new TypeError('The PNG exceeds the eight-megapixel search bound.');
  return size;
}
async function openPng(file: Blob) {
  await readSearchPngSize(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { return (await import('../../../packages/evidence/png-pixels.mts')).decodeEvidencePng(bytes); }
  finally { bytes.fill(0); }
}
const PREVIEW_EDGE = 192;
export function isRegionPreview(image: RegionSearchImage | undefined): image is RegionSearchImage {
  return !!image && Number.isSafeInteger(image.width) && image.width >= 1 && image.width <= PREVIEW_EDGE
    && Number.isSafeInteger(image.height) && image.height >= 1 && image.height <= PREVIEW_EDGE
    && image.pixels instanceof Uint8ClampedArray && image.pixels.length === image.width * image.height * 4;
}
function thumbnail(image: RegionSearchImage, region: RegionBox): RegionSearchImage {
  const scale = Math.min(1, PREVIEW_EDGE / Math.max(region.width, region.height));
  return resampleRegion(image, region, Math.max(1, Math.round(region.width * scale)), Math.max(1, Math.round(region.height * scale)));
}
async function describeReference(file: Blob, box: RegionBox, masks?: readonly RegionBox[]) {
  const image = await openPng(file);
  const template = prepareRegionSearch(image, box);
  return template ? { template, masked: masks?.length ? prepareRegionSearch(image, box, masks) : null, preview: thumbnail(image, box) } : null;
}
/** One disposable local operation. Candidate failures are distinct from a search with no lead. */
export async function searchSelectedPngRegions(input: LocalRegionSearchInput, scorer = regionScorer): Promise<LocalRegionSearchResult> {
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
  const reference = await describeReference(input.reference, input.region, input.masks);
  if (!reference) return { state: 'insufficient_detail' };
  const candidates: RegionCandidate[] = [], masked: RegionCandidate[] = [];
  function match(template: NonNullable<ReturnType<typeof prepareRegionSearch>>, image: RegionSearchImage | null): RegionCandidate {
    if (!image) return { state: 'unavailable' };
    const found = locateSimilarRegion(template, image, scorer);
    return found.state === 'lead'
      ? { state: 'lead', region: found.box, error: found.error, preview: thumbnail(image, found.box) } : found;
  }
  for (const file of input.candidates) {
    const image = file ? await openPng(file).catch(() => null) : null;
    candidates.push(match(reference.template, image));
    if (reference.masked) masked.push(match(reference.masked, image));
  }
  return { state: 'searched', reference: reference.preview, candidates,
    ...(input.masks?.length ? { masked: reference.masked ? masked : null } : {}) };
}

/** Only direct leads are ranked. Keep all abstentions in selection order. */
export function rankRegionCandidates(result: Extract<LocalRegionSearchResult, { state: 'searched' }>) {
  return result.candidates.map((original, index) => ({ original, index, match: result.masked?.[index] ?? original }))
    .sort((a, b) => (a.match.state === 'lead' ? a.match.error : Infinity) - (b.match.state === 'lead' ? b.match.error : Infinity));
}
