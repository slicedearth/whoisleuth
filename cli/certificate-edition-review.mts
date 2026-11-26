import { recordOrEmpty } from '../lib/bounded-contract-normalizers.mts';
import { admitRetainedSourceData } from '../lib/retained-source-data.mts';
import { inspectSslblCertificate, sslblSnapshotHealth, type SslblSnapshot } from '../lib/sslbl-intelligence.mts';
import { MAX_CLI_SOURCE_CACHE_BYTES, MAX_RETAINED_SOURCE_EDITION_BYTES } from '../packages/contracts/retained-source-edition.mts';
import { lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { isSavedDomainLookup, type CliLookupDocument } from './saved-lookup.mts';
import { readSourceCache } from './source-cache.mts';
import type { CliCommandContext } from './runner-types.mts';

export const CERTIFICATE_EDITION_REVIEW_SCHEMA = 'whoisleuth.cli.certificate-edition-review';
type Edition = { snapshot: SslblSnapshot; digest: string };
export type SelectedEdition = { path: string; digest?: string };

async function readEdition(file: SelectedEdition, read: CliCommandContext['readInput'], now: Date): Promise<Edition | null> {
  if (file.path === '-') throw new TypeError('Select a named local SSLBL edition or cache.');
  if (file.digest !== undefined) {
    const text = await read(file.path, MAX_RETAINED_SOURCE_EDITION_BYTES, 'SSLBL edition');
    const edition = await admitRetainedSourceData({ text, digest: file.digest }, 'sslbl', now);
    if (edition.source !== 'sslbl') throw new TypeError('Expected an SSLBL edition.');
    return { snapshot: edition.data, digest: file.digest };
  }
  const { cache, admitted } = await readSourceCache(await read(file.path, MAX_CLI_SOURCE_CACHE_BYTES, 'SSLBL cache'), now, 'sslbl');
  return admitted?.source === 'sslbl' && cache.current ? { snapshot: admitted.data, digest: cache.current.digest } : null;
}

export async function reviewCertificateEdition(document: CliLookupDocument, selection: SelectedEdition, previousPath: string | null,
  read: CliCommandContext['readInput'], reviewedAt: string) {
  if (!isSavedDomainLookup(document) || document.mode !== 'deep') throw new TypeError('Select a private saved Deep domain Lookup for a certificate edition review.');
  const availability = recordOrEmpty(document.availability);
  const hostname = lookupObservationHostname(availability);
  const tls = recordOrEmpty(availability.tls);
  const observedAt = normalizeExplicitIsoTimestamp(tls.observedAt);
  const now = new Date(reviewedAt);
  const usable = hostname && (tls.status === 'success' || tls.status === 'partial')
    && (tls.sniHost == null || tls.sniHost === hostname) && Date.parse(document.generatedAt) <= now.getTime()
    && (tls.observedAt == null || (observedAt !== null && Date.parse(observedAt) <= now.getTime()));
  const project = (edition: Edition | null, at: string) => {
    if (!edition) return null;
    const { snapshot, digest } = edition;
    const match = inspectSslblCertificate(usable ? tls : null, { snapshot, now: at });
    return { editionDigest: digest, sourceUpdatedAt: snapshot.sourceUpdatedAt, editionGeneratedAt: snapshot.generatedAt,
      health: sslblSnapshotHealth({ snapshot, now: at }).state, evaluatedAt: at, fingerprintSha1: match.fingerprintSha1, membership: match.verdict };
  };
  const current = project(await readEdition(selection, read, now), reviewedAt);
  const prior = previousPath ? await readEdition({ path: previousPath }, read, now) : null;
  const previous = prior ? project(prior, prior.snapshot.generatedAt) : null;
  const comparable = current && previous && current.health === 'current' && previous.health === 'current'
    && current.fingerprintSha1 && previous.fingerprintSha1 === current.fingerprintSha1
    && Date.parse(previous.sourceUpdatedAt) < Date.parse(current.sourceUpdatedAt)
    && previous.membership !== 'inconclusive' && current.membership !== 'inconclusive';
  return { schema: CERTIFICATE_EDITION_REVIEW_SCHEMA, version: 1, observationHostname: hostname, observedAt: usable ? observedAt : null, lookupGeneratedAt: document.generatedAt,
    reviewedAt, current, previous, change: !comparable ? 'not_comparable' : previous.membership === current.membership ? 'unchanged'
      : current.membership === 'listed' ? 'newly_listed_between_editions' : 'no_longer_listed_between_editions' };
}

export function formatCertificateEditionReview(report: Awaited<ReturnType<typeof reviewCertificateEdition>>): string {
  return [`Certificate edition review · ${report.observationHostname ?? 'Unknown hostname'}`,
    `TLS observed: ${report.observedAt ?? 'Unknown'} · Reviewed: ${report.reviewedAt}`,
    ...([['Selected', report.current], ['Previous', report.previous]] as const).map(([label, item]) => item
      ? `${label}: ${item.membership.replaceAll('_', ' ')} · publisher ${item.sourceUpdatedAt} · ${item.health} at ${item.evaluatedAt}` : `${label}: no edition available`),
    `Change: ${report.change.replaceAll('_', ' ')}. This compares editions, not the live host or its risk score.`].join('\n') + '\n';
}
