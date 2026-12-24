import { REGION_SEARCH_FILE_BYTES, REGION_SEARCH_MAX_PIXELS, type RegionBox, type RegionSearchImage } from '../../../packages/comparison/image-region-search.mts';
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
export const PREVIEW_EDGE = 192;
export function isRegionPreview(image: RegionSearchImage | undefined): image is RegionSearchImage {
  return !!image && Number.isSafeInteger(image.width) && image.width >= 1 && image.width <= PREVIEW_EDGE
    && Number.isSafeInteger(image.height) && image.height >= 1 && image.height <= PREVIEW_EDGE
    && image.pixels instanceof Uint8ClampedArray && image.pixels.length === image.width * image.height * 4;
}
/** Only direct leads are ranked. Keep all abstentions in selection order. */
export function rankRegionCandidates(result: Extract<LocalRegionSearchResult, { state: 'searched' }>) {
  return result.candidates.map((original, index) => ({ original, index, match: result.masked?.[index] ?? original }))
    .sort((a, b) => (a.match.state === 'lead' ? a.match.error : Infinity) - (b.match.state === 'lead' ? b.match.error : Infinity));
}
