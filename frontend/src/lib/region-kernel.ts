import type { RegionScorer } from '../../../packages/comparison/image-region-search.mts';
import type { TruecolourRows } from '../../../packages/evidence/png-pixels.mts';
import { KERNEL_BYTES, KERNEL_LENGTH, KERNEL_SHA256 } from '../../../packages/comparison/region-kernel.mts';

type Kernel = {
  memory: WebAssembly.Memory;
  input(): number;
  line(): number;
  reconstruct(width: number, channels: number, first: number): number;
  results(): number;
  score(start: number, count: number, ceiling: number): number;
  sweep(width: number, height: number, w: number, h: number, stride: number, count: number): number;
};

export type RegionKernel = { scorer: RegionScorer; rows: TruecolourRows };

/** The worker never accepts code or module URLs from its caller. */
export async function loadRegionKernel(bytes = Uint8Array.from(atob(KERNEL_BYTES), c => c.charCodeAt(0))): Promise<RegionKernel> {
  if (bytes.byteLength !== KERNEL_LENGTH) throw new TypeError('Invalid image kernel length.');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  if (Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') !== KERNEL_SHA256)
    throw new TypeError('Invalid image kernel digest.');
  const { instance } = await WebAssembly.instantiate(bytes);
  const { memory, input, line, results, reconstruct, score, sweep } = instance.exports as unknown as Kernel;
  const base = input(), rasterBytes = 384 * 384 * 4, gridBytes = 12 * 12 * 4;
  const raster = new Uint8Array(memory.buffer, base, rasterBytes);
  const samples = new Uint8Array(memory.buffer, base + rasterBytes, gridBytes);
  const locations = new Uint32Array(memory.buffer, base + rasterBytes + gridBytes, gridBytes / 4);
  const hits = new Uint32Array(memory.buffer, results(), 20 * 3);
  let previous: Uint8ClampedArray | undefined;
  // Each score or sweep consumes the grid just installed. Searches are
  // synchronous and never interleaved within this single-use worker.
  const scorer: RegionScorer = ({ pixels, width, height }, { offsets, target }) => {
    if (pixels !== previous) { raster.set(pixels); previous = pixels; }
    locations.set(offsets);
    samples.set(target);
    const divisor = offsets.length * 3;
    const evaluate = (start: number, ceiling: number) => score(start, offsets.length, Math.floor(ceiling * divisor)) / divisor;
    return Object.assign(evaluate, {
      sweep(w: number, h: number, stride: number) {
        const count = sweep(width, height, w, h, stride, offsets.length);
        return Array.from({ length: count }, (_, index) => ({
          error: hits[index * 3]! / divisor, y: hits[index * 3 + 1]!, x: hits[index * 3 + 2]!, width: w, height: h,
        }));
      },
    });
  };
  return { scorer, rows: (width, channels) => ({
    line: new Uint8Array(memory.buffer, line(), width * channels + 1),
    reconstruct: first => reconstruct(width, channels, Number(first)) === 1,
  }) };
}
