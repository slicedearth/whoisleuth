import type { InvestigationPackageRequest, InvestigationPackageResponse } from '../investigation-package-worker-model.ts';
import { searchSelectedPngRegions } from '../image-region-engine.ts';
import { loadRegionKernel } from '../region-kernel.ts';

const worker = self as unknown as { postMessage(response: InvestigationPackageResponse): void; onmessage: ((event: MessageEvent<InvestigationPackageRequest>) => void) | null };
worker.onmessage = async ({ data }) => {
  worker.onmessage = null;
  try {
    if (data?.kind !== 'regionSearch') throw new TypeError('Expected a screenshot search.');
    // Fall back only during initialisation. A failed image must never be
    // retried through a second reader or treated as a successful search.
    const kernel = await loadRegionKernel().catch(() => undefined);
    const result = await searchSelectedPngRegions(data.input, kernel);
    worker.postMessage({ kind: 'regionSearch', result });
  } catch {
    worker.postMessage({ kind: 'error', detail: 'The selected screenshot or region could not be searched within the image limits. No file was changed.' });
  }
};
