import { readEvidenceImageDimensions, readImageRegionPlan, type ImageDimensions, type ImageRegion } from '../evidence/image-regions.mts';

export type PixelImage = ImageDimensions & Readonly<{ pixels: Uint8Array | Uint8ClampedArray }>;
export const IMAGE_CHANGE_GRID_AXIS = 32;
export type ImageChangeTile = ImageDimensions & Readonly<{ x: number; y: number; changedPixels: number; comparedPixels: number }>;

function admit(image: PixelImage): ImageDimensions {
  const size = readEvidenceImageDimensions(image.width, image.height);
  if (!(image.pixels instanceof Uint8Array || image.pixels instanceof Uint8ClampedArray)
    || !(image.pixels.buffer instanceof ArrayBuffer) || image.pixels.byteLength !== size.width * size.height * 4) throw new TypeError('Image comparison requires bounded, non-shared RGBA pixels.');
  return size;
}

// Equality of four bytes does not depend on byte order. For different
// words use the original channels so alpha also works on unaligned views.
function words(pixels: PixelImage['pixels']) {
  return pixels.byteOffset % 4 === 0 ? new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4) : null;
}
function white(value: number, alpha: number) {
  return Math.round((value * alpha + 255 * (255 - alpha)) / 255);
}
function different(a: PixelImage['pixels'], b: PixelImage['pixels'], at: number) {
  const left = a[at + 3]!, right = b[at + 3]!;
  return white(a[at]!, left) !== white(b[at]!, right)
    || white(a[at + 1]!, left) !== white(b[at + 1]!, right)
    || white(a[at + 2]!, left) !== white(b[at + 2]!, right);
}

// The horizontal union is constant until a rectangle starts or ends. The
// caller supplies masks in left-edge order, separate from the reported order.
function maskBand(masks: readonly ImageRegion[], y: number, height: number) {
  let end = height;
  const intervals: Array<[number, number]> = [];
  for (const mask of masks) {
    if (mask.y > y) {
      end = Math.min(end, mask.y);
      continue;
    }
    const bottom = mask.y + mask.height;
    if (bottom <= y) continue;
    end = Math.min(end, bottom);
    const right = mask.x + mask.width;
    const prior = intervals.at(-1);
    if (prior && mask.x <= prior[1]) prior[1] = Math.max(prior[1], right);
    else intervals.push([mask.x, right]);
  }
  return { end, intervals };
}

/** Every pixel is compared; the bounded grid groups results, it does not downsample evidence. */
export function compareImagePixels(left: PixelImage, right: PixelImage, exclusions: readonly ImageRegion[] = []) {
  const dimensions = admit(left), other = admit(right);
  if (!Array.isArray(exclusions)) throw new TypeError('Image exclusions must be a bounded region list.');
  const masks = exclusions.length ? readImageRegionPlan({ ...dimensions, regions: exclusions }).regions : [];
  if (masks.some(region => region.kind !== 'redact')) throw new TypeError('Comparison masks must be explicit excluded rectangles.');
  const base = { method: 'rgba-white-pixel-grid-v1' as const, left: dimensions, right: other, masks,
    limitations: ['Pixels are compared after compositing onto white. The grid groups every changed pixel without resampling. Excluded pixels do not contribute to agreement.',
      'Pixel differences do not identify their cause, prove copying or establish maliciousness. Equal pixels are not proof of equal page behaviour.'] };
  if (dimensions.width !== other.width || dimensions.height !== other.height) return { ...base,
    state: 'dimensions_differ' as const, comparedPixels: 0, excludedPixels: 0, changedPixels: 0, changedPercent: null, tiles: [] as ImageChangeTile[] };
  const width = dimensions.width, height = dimensions.height;
  const tileWidth = Math.ceil(width / IMAGE_CHANGE_GRID_AXIS), tileHeight = Math.ceil(height / IMAGE_CHANGE_GRID_AXIS);
  const columns = Math.ceil(width / tileWidth), rows = Math.ceil(height / tileHeight);
  const changed = new Uint32Array(columns * rows), compared = new Uint32Array(columns * rows);
  let excludedPixels = 0, changedPixels = 0;
  const a = left.pixels, b = right.pixels, l = words(a), r = words(b);
  const byLeft = [...masks].sort((a, b) => a.x - b.x);
  let band = maskBand(byLeft, 0, height);
  for (let y = 0; y < height; y++) {
    if (y === band.end) band = maskBand(byLeft, y, height);
    const merged = band.intervals;
    const row = Math.floor(y / tileHeight) * columns;
    let x = 0;
    // Count whole visible spans per tile, outside the pixel loop.
    for (let i = 0; i <= merged.length; i++) {
      const mask = merged[i], stop = mask?.[0] ?? width;
      while (x < stop) {
        const column = Math.floor(x / tileWidth), end = Math.min(stop, (column + 1) * tileWidth);
        const limit = y * width + end;
        let count = 0;
        for (let pixel = y * width + x; pixel < limit; pixel++) {
          const at = pixel * 4;
          if (l && r) {
            if (l[pixel] === r[pixel]) continue;
            if (a[at + 3] === 255 && b[at + 3] === 255) { count++; continue; }
          }
          if (different(a, b, at)) count++;
        }
        compared[row + column]! += end - x;
        changed[row + column]! += count;
        changedPixels += count;
        x = end;
      }
      if (mask) { excludedPixels += mask[1] - mask[0]; x = mask[1]; }
    }
  }
  const tiles: ImageChangeTile[] = [];
  for (let index = 0; index < changed.length; index++) if (changed[index]) {
    const x = (index % columns) * tileWidth, y = Math.floor(index / columns) * tileHeight;
    tiles.push({ x, y, width: Math.min(tileWidth, width - x), height: Math.min(tileHeight, height - y), changedPixels: changed[index]!, comparedPixels: compared[index]! });
  }
  const comparedPixels = width * height - excludedPixels;
  return { ...base, state: comparedPixels === 0 ? 'all_excluded' as const : changedPixels ? 'different' as const : 'same_pixels' as const,
    comparedPixels, excludedPixels, changedPixels, changedPercent: comparedPixels ? changedPixels * 100 / comparedPixels : null, tiles };
}

export type ImageChange = ReturnType<typeof compareImagePixels>;
