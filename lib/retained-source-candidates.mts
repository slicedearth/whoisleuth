// These fixed public sources are candidates for review, never automatic promotions.
import { safeFetchDetailed, readTextCapped } from './safe-fetch.mts';
import {
  IANA_REGISTRAR_SOURCE_URL, ICANN_COMPLIANCE_SOURCE_URL,
} from './registrar-standing-catalogue-contract.mts';
import {
  buildRegistrarStandingSnapshot, parseIcannComplianceNotices, parseIanaRegistrarCsv,
  MAX_ICANN_SOURCE_BYTES, MAX_IANA_SOURCE_BYTES, REGISTRAR_STANDING_REQUEST_TIMEOUT_MS,
} from './registrar-standing-source.mts';
import { REGISTRAR_STANDING_CATALOGUE } from './generated/registrar-standing-catalogue.mts';
import { registrarStandingCatalogueHealth } from './registrar-standing.mts';
import { buildCommonInfrastructureSnapshot, DEFAULT_UPSTREAM_COMMIT, OfficialRangeMismatchError, SOURCE_DEFINITIONS } from './common-infrastructure-source.mts';
import { COMMON_INFRASTRUCTURE_SNAPSHOT } from '../packages/relationships/common-infrastructure.mts';
import { commonInfrastructureHealth } from '../packages/relationships/common-infrastructure-health.mts';
import type { ReviewSourceId } from '../packages/contracts/retained-source-edition.mts';
import { admitRetainedSourceData, prepareRetainedSourceData, type EditionFile } from './retained-source-data.mts';
import { fetchSourcePublisher, SourcePublisherUnavailable } from './retained-source-refresh.mts';
import type { EditionReview } from './retained-source-channel.mts';

export async function observeReviewCandidate(
  source: ReviewSourceId,
  prior: EditionFile | null,
  { now, signal, fetcher = safeFetchDetailed, staged = null }: Readonly<{
    now: Date;
    signal: AbortSignal;
    fetcher?: typeof safeFetchDetailed;
    staged?: EditionFile | null;
  }>,
): Promise<EditionFile | 'unchanged' | 'unavailable' | EditionReview> {
  const baseline = prior ? await admitRetainedSourceData(prior, source, now) : null;
  const previousCandidate = staged ? await admitRetainedSourceData(staged, source, now) : null;
  const fetchExact = (url: string, init: RequestInit) => fetchSourcePublisher(url, init, fetcher);
  try {
    if (source === 'registrar') {
      async function read(url: string, bytes: number) {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(REGISTRAR_STANDING_REQUEST_TIMEOUT_MS)]);
        const body = await readTextCapped(await fetchExact(url, { signal: deadline }), bytes, { fatalUtf8: true });
        deadline.throwIfAborted();
        if (body.truncated || body.bytesRead === 0) throw new Error('Publisher data was incomplete.');
        return body.text;
      }
      const [csv, html] = await Promise.all([
        read(IANA_REGISTRAR_SOURCE_URL, MAX_IANA_SOURCE_BYTES),
        read(ICANN_COMPLIANCE_SOURCE_URL, MAX_ICANN_SOURCE_BYTES),
      ]);
      const catalogueYear = now.getUTCFullYear();
      const date = now.toISOString();
      const candidate = buildRegistrarStandingSnapshot({
        registrarRows: parseIanaRegistrarCsv(csv),
        notices: parseIcannComplianceNotices(html, catalogueYear),
      }, { generatedAt: date, ianaObservedAt: date, catalogueYear });
      const existing = baseline?.source === 'registrar' ? baseline.data : REGISTRAR_STANDING_CATALOGUE;
      const existingCurrent = baseline?.current ?? registrarStandingCatalogueHealth(now, existing).state === 'current';
      const comparisons = [{ data: existing, current: existingCurrent }, ...(previousCandidate?.source === 'registrar' ? [previousCandidate] : [])];
      const registrarIds = new Set(candidate.iana.encodedStatuses.split(',').map(entry => entry.split(':', 1)[0]));
      const noticeIds = new Set(candidate.icann.notices.map(notice => notice.noticeId));
      let unchanged = false;
      for (const { data, current } of comparisons) {
        const sameYear = candidate.icann.catalogueYear === data.icann.catalogueYear;
        if (candidate.icann.catalogueYear < data.icann.catalogueYear) return { reason: 'publisher_revision' };
        const removed = data.iana.encodedStatuses.split(',').filter(entry => !registrarIds.has(entry.split(':', 1)[0])).length
          + (sameYear ? data.icann.notices.filter(notice => !noticeIds.has(notice.noticeId)).length : 0);
        if (removed) return { reason: 'publisher_removals', removed };
        unchanged ||= current && sameYear && candidate.iana.normalizedSha256 === data.iana.normalizedSha256
          && candidate.icann.normalizedSha256 === data.icann.normalizedSha256;
      }
      if (unchanged) return 'unchanged';
      return await prepareRetainedSourceData(source, candidate, now);
    }

    const candidate = await buildCommonInfrastructureSnapshot(DEFAULT_UPSTREAM_COMMIT, {
      now: () => now, signal, verifyEdgeRanges: true, fetchImpl: fetchExact,
    });
    if (candidate.excludedSources.length || !SOURCE_DEFINITIONS.every(source => candidate.sources.some(item => item.id === source.id))) {
      return { reason: 'candidate_not_current' };
    }
    const existing = baseline?.source === 'infrastructure' ? baseline.data : COMMON_INFRASTRUCTURE_SNAPSHOT;
    const existingCurrent = baseline?.current ?? commonInfrastructureHealth(now).state === 'current';
    const comparisons = [{ data: existing, current: existingCurrent }, ...(previousCandidate?.source === 'infrastructure' ? [previousCandidate] : [])];
    let unchanged = false;
    for (const { data, current } of comparisons) {
      if (candidate.sources.some(item => data.sources.some(previous => previous.id === item.id && item.sourceDate < previous.sourceDate))) {
        return { reason: 'publisher_revision' };
      }
      unchanged ||= current && candidate.sources.every(item => data.sources.some(previous => previous.id === item.id
        && item.sourceDate === previous.sourceDate && item.sourceDigestSha256 === previous.sourceDigestSha256));
    }
    if (unchanged) return 'unchanged';
    return await prepareRetainedSourceData(source, candidate, now);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SourcePublisherUnavailable || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))) return 'unavailable';
    return { reason: error instanceof OfficialRangeMismatchError ? 'publisher_revision' : 'publisher_data_rejected' };
  }
}
