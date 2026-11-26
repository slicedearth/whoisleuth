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
      const pair = new AbortController();
      async function read(url: string, bytes: number) {
        const deadline = AbortSignal.any([signal, pair.signal, AbortSignal.timeout(REGISTRAR_STANDING_REQUEST_TIMEOUT_MS)]);
        const body = await readTextCapped(await fetchExact(url, { signal: deadline }), bytes, { fatalUtf8: true });
        deadline.throwIfAborted();
        if (body.truncated || body.bytesRead === 0) throw new Error('Publisher data was incomplete.');
        return body.text;
      }
      const [csv, html] = await Promise.all([
        read(IANA_REGISTRAR_SOURCE_URL, MAX_IANA_SOURCE_BYTES),
        read(ICANN_COMPLIANCE_SOURCE_URL, MAX_ICANN_SOURCE_BYTES),
      ]).catch(error => { pair.abort(); throw error; });
      const catalogueYear = now.getUTCFullYear();
      const date = now.toISOString();
      const candidate = buildRegistrarStandingSnapshot({
        registrarRows: parseIanaRegistrarCsv(csv),
        notices: parseIcannComplianceNotices(html, catalogueYear),
      }, { generatedAt: date, ianaObservedAt: date, catalogueYear });
      const existing = baseline?.source === 'registrar' ? baseline.data : REGISTRAR_STANDING_CATALOGUE;
      const existingCurrent = baseline?.current ?? registrarStandingCatalogueHealth(now, existing).state === 'current';
      const registrarIds = new Set(candidate.iana.encodedStatuses.split(',').map(entry => entry.split(':', 1)[0]));
      const noticeIds = new Set(candidate.icann.notices.map(notice => notice.noticeId));
      if (candidate.icann.catalogueYear < existing.icann.catalogueYear) return { reason: 'publisher_revision' };
      const removed = existing.iana.encodedStatuses.split(',').filter(entry => !registrarIds.has(entry.split(':', 1)[0])).length
        + (candidate.icann.catalogueYear === existing.icann.catalogueYear
          ? existing.icann.notices.filter(notice => !noticeIds.has(notice.noticeId)).length : 0);
      if (removed) return { reason: 'publisher_removals', removed };
      const equal = (other: typeof existing) => candidate.icann.catalogueYear === other.icann.catalogueYear
        && candidate.iana.normalizedSha256 === other.iana.normalizedSha256
        && candidate.icann.normalizedSha256 === other.icann.normalizedSha256;
      // The staging slot can avoid repeat work, but it cannot veto a newer
      // reviewed baseline. Compare changes against the serving or bundled data.
      if ((existingCurrent && equal(existing)) || (previousCandidate?.source === 'registrar'
        && previousCandidate.current && equal(previousCandidate.data))) return 'unchanged';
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
    if (candidate.sources.some(item => existing.sources.some(previous => previous.id === item.id && item.sourceDate < previous.sourceDate))) {
      return { reason: 'publisher_revision' };
    }
    const equal = (other: typeof existing) => candidate.sources.every(item => other.sources.some(previous => previous.id === item.id
      && item.sourceDate === previous.sourceDate && item.sourceDigestSha256 === previous.sourceDigestSha256));
    if ((existingCurrent && equal(existing)) || (previousCandidate?.source === 'infrastructure'
      && previousCandidate.current && equal(previousCandidate.data))) return 'unchanged';
    return await prepareRetainedSourceData(source, candidate, now);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SourcePublisherUnavailable || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))) return 'unavailable';
    return { reason: error instanceof OfficialRangeMismatchError ? 'publisher_revision' : 'publisher_data_rejected' };
  }
}
