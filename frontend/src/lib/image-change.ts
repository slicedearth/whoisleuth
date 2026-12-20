import { decodeArtifactPng, readArtifactPngDimensions } from './artifact-preview.ts';
import { loadRegionKernel } from './region-kernel.ts';
import { decodeWorkerPng } from '../../../packages/evidence/png-pixels.mts';
import { compareImagePixels, type PixelImage, type ImageChange } from '../../../packages/comparison/image-change.mts';
import { readImageRegionPlan, type ImageRegion } from '../../../packages/evidence/image-regions.mts';

export type LocalImageChange = ImageChange & { pixelSource: 'canvas' | 'png' };

/** Called in the one-shot image worker; decoded surfaces never enter a store. */
export async function compareLocalPngs(left: Blob, right: Blob, masks: readonly ImageRegion[]): Promise<LocalImageChange> {
  if (!Array.isArray(masks)) throw new TypeError('Image exclusions require bounded rectangles.');
  const dimensions = await readArtifactPngDimensions(left);
  if (masks.length && readImageRegionPlan({ ...dimensions, regions: masks }).regions.some(region => region.kind !== 'redact')) {
    throw new TypeError('Image exclusions must be rectangular masks.');
  }
  await readArtifactPngDimensions(right);
  // Choose one reader for the pair before decoding either file. A failed
  // decode never gets a second chance with different acceptance rules.
  const native = typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function';
  const kernel = native ? undefined : await loadRegionKernel().catch(() => undefined);
  const signal = new AbortController().signal;
  async function pixels(file: Blob): Promise<PixelImage> {
    if (!native) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      try { return await decodeWorkerPng(bytes, kernel?.rows); }
      finally { bytes.fill(0); }
    }
    const bitmap = await decodeArtifactPng(file, signal);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    try {
      const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!context) throw new TypeError('Local pixel comparison is unavailable.');
      context.drawImage(bitmap, 0, 0);
      return { width: bitmap.width, height: bitmap.height, pixels: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
    } finally { bitmap.close(); canvas.width = 1; canvas.height = 1; }
  }
  const result = compareImagePixels(await pixels(left), await pixels(right), masks);
  return { ...result, pixelSource: native ? 'canvas' : 'png' };
}
