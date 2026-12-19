import { readEvidenceImageDimensions, type ImageRegion } from '../evidence/image-regions.mts';

export const REGION_SEARCH_MAX_FILES = 8;
export const REGION_SEARCH_FILE_BYTES = 8 * 1024 * 1024;
export const REGION_SEARCH_TOTAL_BYTES = 32 * 1024 * 1024;
export const REGION_SEARCH_MAX_PIXELS = 8 * 1024 * 1024;
export const REGION_SEARCH_MIN_EDGE = 32;
export const MAX_REGION_MASKS = 4;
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
function detailed(pixels: Uint8ClampedArray, visible: number) {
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
  return opaque >= visible * 0.9 && horizontal >= 12 && vertical >= 12 && parts.filter(count => count >= 5).length >= 3;
}
// Reject tiny remnants. A masked sample is neither a transparent pixel nor
// an edge: omit it on both sides, including when checking contrast.
function sample(image: RegionSearchImage, box: RegionBox, grid: number, masks: readonly RegionBox[]) {
  const pixels = resampleRegion(image, box, grid, grid).pixels;
  const indices: number[] = [];
  for (let i = 0; i < grid * grid; i++) {
    const x = box.x + Math.floor((i % grid + 0.5) * box.width / grid);
    const y = box.y + Math.floor((Math.floor(i / grid) + 0.5) * box.height / grid);
    if (masks.some(mask => x >= mask.x && x < mask.x + mask.width && y >= mask.y && y < mask.y + mask.height))
      pixels[i * 4 + 3] = 0;
    else indices.push(i);
  }
  if (indices.length < grid * grid * 0.6) return null;
  return { grid, pixels, indices };
}
export function prepareRegionSearch(image: RegionSearchImage, box: RegionBox, masks: readonly RegionBox[] = []) {
  admit(image);
  if (![box.x, box.y, box.width, box.height].every(Number.isSafeInteger)
    || box.x < 0 || box.y < 0 || box.width < REGION_SEARCH_MIN_EDGE || box.height < REGION_SEARCH_MIN_EDGE
    || box.x + box.width > image.width || box.y + box.height > image.height)
    throw new TypeError('Choose a region inside the screenshot, at least 32 × 32 pixels.');
  if (!Array.isArray(masks) || masks.length > MAX_REGION_MASKS || masks.some(mask =>
    ![mask.x, mask.y, mask.width, mask.height].every(Number.isSafeInteger)
      || mask.x < box.x || mask.y < box.y || mask.width < 1 || mask.height < 1
      || mask.x + mask.width > box.x + box.width || mask.y + mask.height > box.y + box.height))
    throw new TypeError('Choose up to four masks inside the search rectangle.');
  const high = sample(image, box, GRID, masks), low = sample(image, box, GRID / 2, masks);
  if (!high || !low || !detailed(high.pixels, high.indices.length)) return null;
  return { width: box.width, height: box.height, high, low };
}
type PreparedRegion = NonNullable<ReturnType<typeof prepareRegionSearch>>;

// The image stride and patch dimensions are constant for an entire scale.
function positions(image: Frame, w: number, h: number, { grid, pixels, indices }: PreparedRegion['high']) {
  const offsets = new Uint32Array(indices.length), target = new Uint8ClampedArray(indices.length * 4);
  indices.forEach((i, j) => {
    offsets[j] = 4 * (Math.floor((Math.floor(i / grid) + 0.5) * h / grid) * image.width + Math.floor((i % grid + 0.5) * w / grid));
    target.set(pixels.subarray(i * 4, i * 4 + 4), j * 4);
  });
  return { offsets, target };
}

export type RegionScorer = (image: RegionSearchImage, samples: ReturnType<typeof positions>) =>
  ((start: number, ceiling: number) => number) & { sweep?(width: number, height: number, stride: number): Lead[] };

export function regionScorer({ pixels }: RegionSearchImage, { offsets, target }: ReturnType<typeof positions>) {
  const divisor = offsets.length * 3;
  return (start: number, ceiling: number) => {
    const limit = ceiling * divisor;
    let error = 0;
    for (let i = 0; i < offsets.length; i++) {
      const a = start + offsets[i]!, b = i * 4;
      if (pixels[a + 3]! < 224 || target[b + 3]! < 224) error += 765;
      else error += Math.abs(pixels[a]! - target[b]!) + Math.abs(pixels[a + 1]! - target[b + 1]!)
        + Math.abs(pixels[a + 2]! - target[b + 2]!);
      // Channel errors are non-negative. Never truncate a possible tie.
      if (error > limit) break;
    }
    return error / divisor;
  };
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

function coarseLeads(coarse: ReturnType<RegionScorer>, width: number, height: number, w: number, h: number, stride: number) {
  const best: Lead[] = [];
  for (let y = 0; ; y = Math.min(height - h, y + stride)) {
    for (let x = 0; ; x = Math.min(width - w, x + stride)) {
      const ceiling = best.length < LEADS ? 255 : best[LEADS - 1]!.error;
      const error = coarse((y * width + x) * 4, ceiling);
      if (best.length < LEADS || error < ceiling) topLead(best, { x, y, width: w, height: h, error });
      if (x === width - w) break;
    }
    if (y === height - h) break;
  }
  return best;
}

/** Share one admitted search raster across all templates for this candidate. */
export function prepareRegionCandidate(input: RegionSearchImage) {
  admit(input);
  const ratio = Math.min(1, MAX_RASTER_EDGE / Math.max(input.width, input.height));
  const width = Math.max(1, Math.round(input.width * ratio)), height = Math.max(1, Math.round(input.height * ratio));
  const image = ratio === 1 ? input : resampleRegion(input, whole(input), width, height);
  return (template: PreparedRegion, scorer: RegionScorer = regionScorer) => search(template, image, input, scorer);
}

export function locateSimilarRegion(template: PreparedRegion, input: RegionSearchImage, scorer: RegionScorer = regionScorer) {
  return prepareRegionCandidate(input)(template, scorer);
}

/** Search a capped raster at three scales. Abstention does not mean absence. */
function search(template: PreparedRegion, image: RegionSearchImage, input: Frame, scorer: RegionScorer):
  { state: 'lead'; box: RegionBox; error: number } | { state: 'no_lead' | 'ambiguous' | 'undersampled' } {
  const { width, height } = image;
  const sx = width / input.width, sy = height / input.height;
  const refined: Lead[] = [];
  let searched = false;
  for (const scale of SCALES) {
    const w = Math.round(template.width * scale * sx), h = Math.round(template.height * scale * sy);
    if (w < GRID || h < GRID || w > width || h > height) continue;
    searched = true;
    const stride = Math.max(2, Math.min(4, Math.floor(Math.min(w, h) / 12)));
    const coarse = scorer(image, positions(image, w, h, template.low));
    const best = coarse.sweep ? coarse.sweep(w, h, stride) : coarseLeads(coarse, width, height, w, h, stride);
    const refine = scorer(image, positions(image, w, h, template.high));
    for (const lead of best) {
      for (let y = Math.max(0, lead.y - stride); y <= Math.min(height - h, lead.y + stride); y++) {
        for (let x = Math.max(0, lead.x - stride); x <= Math.min(width - w, lead.x + stride); x++) {
          const error = refine((y * width + x) * 4, MAX_ERROR);
          if (error <= MAX_ERROR) topLead(refined, { x, y, width: w, height: h, error });
        }
      }
    }
  }
  if (!searched) return { state: 'undersampled' };
  const best = refined[0];
  if (!best) return { state: 'no_lead' };
  if (refined.some(lead => !nearby(best, lead) && lead.error - best.error <= 5)) return { state: 'ambiguous' };
  const x = Math.round(best.x / sx), y = Math.round(best.y / sy);
  return { state: 'lead', error: best.error, box: { x, y,
    width: Math.min(input.width - x, Math.round(best.width / sx)), height: Math.min(input.height - y, Math.round(best.height / sy)) } };
}
