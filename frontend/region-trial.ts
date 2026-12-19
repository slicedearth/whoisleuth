// Built in memory to compare the two production search paths.
import { searchSelectedPngRegions } from './src/lib/image-region-engine.ts';
import type { LocalRegionSearchInput } from './src/lib/image-region-search.ts';
import { loadRegionKernel } from './src/lib/region-kernel.ts';

self.onmessage = async (event: MessageEvent<null | { bytes: ArrayBuffer | null; input: LocalRegionSearchInput }>) => {
  try {
    if (event.data === null) {
      // Creating even an empty function from source must fail under both trial policies.
      new Function();
      self.postMessage({ error: 'String compilation unexpectedly permitted' });
      return;
    }
    const { bytes, input } = event.data;
    const kernel = bytes ? await loadRegionKernel(new Uint8Array(bytes)) : undefined;
    self.postMessage(await searchSelectedPngRegions(input, kernel));
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.name : 'unknown' });
  }
};
