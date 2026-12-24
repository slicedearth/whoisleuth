// The scheduled acquisition path is target-free and uses fixed publisher URLs.
import { safeFetchDetailed, readTextCapped } from './safe-fetch.mts';
import { CISA_KEV_CATALOG } from './generated/cisa-kev-catalog.mts';
import { KEV_SOURCE_URL, MAX_KEV_SOURCE_BYTES, parseKevSource, assessKevPublisherUpdate } from './cisa-kev-source.mts';
import { admitRetainedSourceData, prepareRetainedSourceData, type EditionFile } from './retained-source-data.mts';
import type { AutomaticSourceId, EditionReview } from '../packages/contracts/retained-source-edition.mts';

export class SourcePublisherUnavailable extends Error {}

/** Fixed, whole responses only; never follow a new endpoint or admit a partial response. */
export async function fetchSourcePublisher(url: string, init: RequestInit, fetcher = safeFetchDetailed): Promise<Response> {
  const result = await fetcher(url, init, { maxRedirects: 0 }).catch(() => {
    init.signal?.throwIfAborted();
    throw new SourcePublisherUnavailable();
  });
  if (result.finalUrl === url && !result.redirectLimitReached && result.response.status === 200) return result.response;
  void result.response.body?.cancel().catch(() => {});
  if (result.finalUrl !== url || result.redirectLimitReached || result.response.ok) throw new TypeError('Unexpected source response.');
  throw new SourcePublisherUnavailable();
}

export async function readAutomaticPublisher(
  source: AutomaticSourceId,
  signal: AbortSignal,
  fetcher: typeof safeFetchDetailed = safeFetchDetailed,
): Promise<string> {
  if (source !== 'kev') throw new TypeError('Source is not available for automatic refresh.');
  const response = await fetchSourcePublisher(KEV_SOURCE_URL, { signal }, fetcher);
  const body = await readTextCapped(response, MAX_KEV_SOURCE_BYTES, { fatalUtf8: true, preserveUtf8Bom: true });
  signal.throwIfAborted();
  if (body.truncated || body.bytesRead === 0) throw new Error('Publisher response is empty or exceeds its byte bound.');
  return body.text;
}

/** Build an edition only from current, consistent publisher data. */
export async function assessAutomaticSourceEdition(source: AutomaticSourceId, text: string, prior: EditionFile | null, now: Date): Promise<EditionFile | 'unchanged' | EditionReview> {
  if (source !== 'kev') return { reason: 'unsupported_source_action' };
  const baseline = prior && await admitRetainedSourceData(prior, source, now);
  try {
    const projection = parseKevSource(text);
    const current = baseline?.source === 'kev' ? baseline.data : CISA_KEV_CATALOG;
    const { status, added, removed } = assessKevPublisherUpdate(projection, current, now);
    if (status === 'unchanged') return status;
    if (status === 'review_required') return { reason: removed ? 'publisher_removals' : 'publisher_revision', added, removed };
    return await prepareRetainedSourceData(source, projection, now);
  } catch {
    return { reason: 'publisher_data_rejected' };
  }
}
