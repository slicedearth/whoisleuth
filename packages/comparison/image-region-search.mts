import { readEvidenceImageDimensions, type ImageRegion } from '../evidence/image-regions.mts';

export const REGION_SEARCH_MAX_FILES = 8;
export const REGION_SEARCH_FILE_BYTES = 8 * 1024 * 1024;
export const REGION_SEARCH_TOTAL_BYTES = 32 * 1024 * 1024;
export const REGION_SEARCH_MAX_PIXELS = 8 * 1024 * 1024;
export const REGION_SEARCH_MIN_EDGE = 32;
const MAX_RASTER_EDGE = 384;
const SCALES = [0.75, 1, 1.25];
const GRID = 12;
const LEADS = 20;
const MAX_ERROR = 22;
export type RegionBox = Omit<ImageRegion, 'kind'>;
export type RegionSearchImage = Readonly<{ width: number; height: number; pixels: Uint8ClampedArray }>;
type Frame = Pick<RegionSearchImage, 'width' | 'height'>;
type Lead = RegionBox & { error: number };

function admit(image: RegionSearchImage) {
  const { width, height } = readEvidenceImageDimensions(image.width, image.height);
  if (!(image.pixels instanceof Uint8ClampedArray) || width * height > REGION_SEARCH_MAX_PIXELS || image.pixels.length !== width * height * 4)
    throw new TypeError('The decoded image is outside the region-search pixel bound.');
}
function whole(image: Frame): RegionBox { return { x: 0, y: 0, width: image.width, height: image.height }; }

/** Fixed-size nearest-pixel samples; input boxes are already in bounds. */
export function resampleRegion(image: RegionSearchImage, box: RegionBox, width: number, height: number): RegionSearchImage {
  admit(image);
  if (![box.x, box.y, box.width, box.height, width, height].every(Number.isSafeInteger)
    || box.x < 0 || box.y < 0 || box.width < 1 || box.height < 1
    || box.x + box.width > image.width || box.y + box.height > image.height
    || width < 1 || height < 1 || width > MAX_RASTER_EDGE || height > MAX_RASTER_EDGE)
    throw new TypeError('The sample rectangle or dimensions are outside the search bounds.');
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const source = ((box.y + Math.floor((y + 0.5) * box.height / height)) * image.width
      + box.x + Math.floor((x + 0.5) * box.width / width)) * 4;
    const target = (y * width + x) * 4;
    for (let channel = 0; channel < 4; channel++) pixels[target + channel] = image.pixels[source + channel]!;
  }
  return { width, height, pixels };
}
function detailed(pixels: Uint8ClampedArray) {
  // Require opaque contrast in both directions, spread across the crop.
  // Reject flat colour, faint gradients, simple stripes and sparse marks.
  const parts = [0, 0, 0, 0];
  let horizontal = 0, vertical = 0, opaque = 0;
  const distance = (left: number, right: number) => Math.max(
    Math.abs(pixels[left]! - pixels[right]!), Math.abs(pixels[left + 1]! - pixels[right + 1]!),
    Math.abs(pixels[left + 2]! - pixels[right + 2]!));
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const at = (y * GRID + x) * 4;
    if (pixels[at + 3]! < 224) continue;
    opaque++;
    const h = x > 0 && pixels[at - 1]! >= 224 && distance(at, at - 4) > 32;
    const v = y > 0 && pixels[at - GRID * 4 + 3]! >= 224 && distance(at, at - GRID * 4) > 32;
    if (h) horizontal++;
    if (v) vertical++;
    if (h || v) parts[(x >= GRID / 2 ? 1 : 0) + (y >= GRID / 2 ? 2 : 0)]!++;
  }
  return opaque >= GRID * GRID * 0.9 && horizontal >= 12 && vertical >= 12 && parts.filter(count => count >= 5).length >= 3;
}
export function prepareRegionSearch(image: RegionSearchImage, box: RegionBox) {
  admit(image);
  if (![box.x, box.y, box.width, box.height].every(Number.isSafeInteger)
    || box.x < 0 || box.y < 0 || box.width < REGION_SEARCH_MIN_EDGE || box.height < REGION_SEARCH_MIN_EDGE
    || box.x + box.width > image.width || box.y + box.height > image.height)
    throw new TypeError('Choose a region inside the screenshot, at least 32 × 32 pixels.');
  const high = resampleRegion(image, box, GRID, GRID).pixels;
  if (!detailed(high)) return null;
  return { width: box.width, height: box.height, high, low: resampleRegion(image, box, 6, 6).pixels };
}
type PreparedRegion = NonNullable<ReturnType<typeof prepareRegionSearch>>;

function patchError(image: RegionSearchImage, box: RegionBox, reference: Uint8ClampedArray, grid: number) {
  let error = 0;
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
    const source = ((box.y + Math.floor((y + 0.5) * box.height / grid)) * image.width
      + box.x + Math.floor((x + 0.5) * box.width / grid)) * 4;
    const target = (y * grid + x) * 4;
    if (image.pixels[source + 3]! < 224 || reference[target + 3]! < 224) error += 765;
    else for (let channel = 0; channel < 3; channel++) error += Math.abs(image.pixels[source + channel]! - reference[target + channel]!);
  }
  return error / (grid * grid * 3);
}
function nearby(a: RegionBox, b: RegionBox) {
  const overlapWidth = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const overlapHeight = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return overlapWidth * overlapHeight >= Math.min(a.width * a.height, b.width * b.height) / 2;
}
function topLead(leads: Lead[], lead: Lead) {
  const prior = leads.findIndex(item => nearby(item, lead));
  if (prior >= 0 && leads[prior]!.error <= lead.error) return;
  if (prior >= 0) leads.splice(prior, 1);
  leads.push(lead);
  leads.sort((a, b) => a.error - b.error || a.y - b.y || a.x - b.x || a.width - b.width);
  if (leads.length > LEADS) leads.pop();
}

/** Search a capped raster at three scales. Abstention does not mean absence. */
export function locateSimilarRegion(template: PreparedRegion, input: RegionSearchImage): { state: 'lead'; box: RegionBox }
  | { state: 'no_lead' | 'ambiguous' | 'undersampled' } {
  admit(input);
  const ratio = Math.min(1, MAX_RASTER_EDGE / Math.max(input.width, input.height));
  const width = Math.max(1, Math.round(input.width * ratio)), height = Math.max(1, Math.round(input.height * ratio));
  const image = ratio === 1 ? input : resampleRegion(input, whole(input), width, height);
  const sx = width / input.width, sy = height / input.height;
  const refined: Lead[] = [];
  let searched = false;
  for (const scale of SCALES) {
    const w = Math.round(template.width * scale * sx), h = Math.round(template.height * scale * sy);
    if (w < GRID || h < GRID || w > width || h > height) continue;
    searched = true;
    const stride = Math.max(2, Math.min(4, Math.floor(Math.min(w, h) / 12)));
    const best: Lead[] = [];
    for (let y = 0; ; y = Math.min(height - h, y + stride)) {
      for (let x = 0; ; x = Math.min(width - w, x + stride)) {
        const box = { x, y, width: w, height: h };
        const error = patchError(image, box, template.low, 6);
        if (best.length < LEADS || error < best.at(-1)!.error) topLead(best, { ...box, error });
        if (x === width - w) break;
      }
      if (y === height - h) break;
    }
    for (const lead of best) {
      for (let y = Math.max(0, lead.y - stride); y <= Math.min(height - h, lead.y + stride); y++) {
        for (let x = Math.max(0, lead.x - stride); x <= Math.min(width - w, lead.x + stride); x++) {
          const box = { x, y, width: w, height: h };
          const error = patchError(image, box, template.high, GRID);
          if (error <= MAX_ERROR) topLead(refined, { ...box, error });
        }
      }
    }
  }
  if (!searched) return { state: 'undersampled' };
  const best = refined[0];
  if (!best) return { state: 'no_lead' };
  if (refined.some(lead => !nearby(best, lead) && lead.error - best.error <= 5)) return { state: 'ambiguous' };
  const x = Math.round(best.x / sx), y = Math.round(best.y / sy);
  return { state: 'lead', box: { x, y,
    width: Math.min(input.width - x, Math.round(best.width / sx)), height: Math.min(input.height - y, Math.round(best.height / sy)) } };
}
