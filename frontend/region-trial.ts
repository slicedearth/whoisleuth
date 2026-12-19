// Built in memory by the offline trial. Never used by a product worker.
import { searchSelectedPngRegions, type LocalRegionSearchInput } from './src/lib/image-region-search.ts';
import type { regionScorer } from '../packages/comparison/image-region-search.mts';

declare const BUILD_HASH: string;
type Kernel = { memory: WebAssembly.Memory; input(): number; score(start: number, count: number, limit: number): number };

async function accelerated(bytes: ArrayBuffer): Promise<typeof regionScorer> {
  if (bytes.byteLength > 64 * 1024 || Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('') !== BUILD_HASH)
    throw new TypeError('Unexpected trial module');
  const { instance } = await WebAssembly.instantiate(bytes);
  const { memory, input, score } = instance.exports as unknown as Kernel;
  const base = input(), rasterBytes = 384 * 384 * 4, gridBytes = 12 * 12 * 4;
  const raster = new Uint8Array(memory.buffer, base, rasterBytes);
  const samples = new Uint8Array(memory.buffer, base + rasterBytes, gridBytes);
  const locations = new Uint32Array(memory.buffer, base + rasterBytes + gridBytes, gridBytes / 4);
  let previous: Uint8ClampedArray | null = null;
  return ({ pixels }, { offsets, target }) => {
    if (pixels !== previous) { raster.set(pixels); previous = pixels; }
    locations.set(offsets);
    samples.set(target);
    const divisor = offsets.length * 3;
    return (start, ceiling) => score(start, offsets.length, Math.floor(ceiling * divisor)) / divisor;
  };
}

self.onmessage = async (event: MessageEvent<null | { bytes: ArrayBuffer | null; input: LocalRegionSearchInput }>) => {
  try {
    if (event.data === null) {
      // Creating even an empty function from source must fail under both trial policies.
      new Function();
      self.postMessage({ error: 'String compilation unexpectedly permitted' });
      return;
    }
    const { bytes, input } = event.data;
    const scorer = bytes && await accelerated(bytes);
    self.postMessage(await searchSelectedPngRegions(input, scorer || undefined));
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.name : 'unknown' });
  }
};
