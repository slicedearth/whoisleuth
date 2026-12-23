import { recordOrEmpty } from '../lib/bounded-contract-normalizers.mts';
import { admitRetainedSourceData } from '../lib/retained-source-data.mts';
import { inspectSslblCertificate, sslblSnapshotHealth, type SslblSnapshot } from '../lib/sslbl-intelligence.mts';
import { MAX_CLI_SOURCE_CACHE_BYTES, MAX_RETAINED_SOURCE_EDITION_BYTES } from '../packages/contracts/retained-source-edition.mts';
import { lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import { qualifyObservationTime } from '../packages/evidence/observation.mts';
import { isSavedDomainLookup, type CliLookupDocument } from './saved-lookup.mts';
import { readSourceCache } from './source-cache.mts';
import type { CliCommandContext } from './runner-types.mts';
import { CliUsageError } from './errors.mts';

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

/** The retained TLS observation of one saved Deep domain Lookup, used only when its host and time are coherent. */
function lookupTlsObservation(document: CliLookupDocument, now: Date) {
  const availability = recordOrEmpty(document.availability);
  const hostname = lookupObservationHostname(availability);
  const tls = recordOrEmpty(availability.tls);
  const { observedAt, timeStatus } = qualifyObservationTime(tls.observedAt, document.generatedAt);
  const rejected = timeStatus === 'rejected' || Boolean(recordOrEmpty(recordOrEmpty(document.diagnostics).clockIssues).tls);
  const usable = Boolean(hostname && (tls.status === 'success' || tls.status === 'partial')
    && (tls.sniHost == null || tls.sniHost === hostname) && Date.parse(document.generatedAt) <= now.getTime()
    && (tls.observedAt == null || (observedAt !== null && Date.parse(observedAt) <= now.getTime())));
  return { hostname, tls, observedAt, usable, rejected };
}

type TlsObservation = ReturnType<typeof lookupTlsObservation>;

/** Exact retained leaf SHA-1 membership in one edition; a leaf is never inferred from other certificate fields. */
function projectEdition(observation: TlsObservation, edition: Edition | null, at: string) {
  if (!edition) return null;
  const { snapshot, digest } = edition;
  const match = inspectSslblCertificate(observation.usable ? observation.tls : null, { snapshot, now: at });
  return { editionDigest: digest, sourceUpdatedAt: snapshot.sourceUpdatedAt, editionGeneratedAt: snapshot.generatedAt,
    health: sslblSnapshotHealth({ snapshot, now: at }).state, evaluatedAt: at, fingerprintSha1: match.fingerprintSha1, membership: match.verdict };
}

type EditionProjection = NonNullable<ReturnType<typeof projectEdition>>;

/** Shared comparability rule: two current, publisher-ordered editions and one exact leaf assessed in both. */
function editionComparability(current: EditionProjection | null, previous: EditionProjection | null) {
  const reasons: string[] = [];
  if (!current || !previous) reasons.push('edition_unavailable');
  else {
    if (current.health !== 'current' || previous.health !== 'current') reasons.push('edition_not_current');
    if (!(Date.parse(previous.sourceUpdatedAt) < Date.parse(current.sourceUpdatedAt))) reasons.push('editions_not_in_publisher_order');
    if (!current.fingerprintSha1 || previous.fingerprintSha1 !== current.fingerprintSha1) reasons.push('no_exact_leaf_fingerprint');
    else if (previous.membership === 'inconclusive' || current.membership === 'inconclusive') reasons.push('membership_inconclusive');
  }
  return reasons;
}

export async function reviewCertificateEdition(document: CliLookupDocument, selection: SelectedEdition, previousPath: string | null,
  read: CliCommandContext['readInput'], reviewedAt: string) {
  if (!isSavedDomainLookup(document) || document.mode !== 'deep') throw new TypeError('Select a private saved Deep domain Lookup for a certificate edition review.');
  const now = new Date(reviewedAt);
  const observation = lookupTlsObservation(document, now);
  const current = projectEdition(observation, await readEdition(selection, read, now), reviewedAt);
  const prior = previousPath ? await readEdition({ path: previousPath }, read, now) : null;
  const previous = prior ? projectEdition(observation, prior, prior.snapshot.generatedAt) : null;
  const comparable = !observation.rejected && !editionComparability(current, previous).length;
  return { schema: CERTIFICATE_EDITION_REVIEW_SCHEMA, version: 1, observationHostname: observation.hostname, observedAt: observation.usable ? observation.observedAt : null, lookupGeneratedAt: document.generatedAt,
    reviewedAt, current, previous, change: !comparable ? 'not_comparable' : previous!.membership === current!.membership ? 'unchanged'
      : current!.membership === 'listed' ? 'newly_listed_between_editions' : 'no_longer_listed_between_editions' };
}

/** A bounded, path-free reason for a failed read; the operating-system message is never relayed. */
export function boundedReadFailure(error: unknown): string {
  // The CLI reader rewraps filesystem errors; only their leading error code token is used, never the message.
  const ownCode = typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : '';
  const code = /^E[A-Z]+$/u.test(ownCode) ? ownCode : error instanceof Error ? /^(E[A-Z]{2,16}):/u.exec(error.message)?.[1] ?? '' : '';
  if (code === 'ENOENT') return 'it was not found';
  if (code === 'EACCES' || code === 'EPERM') return 'access was denied';
  if (code === 'EISDIR' || code === 'ENOTDIR') return 'it is not a readable file';
  if (/^E[A-Z]+$/u.test(code)) return 'it could not be read';
  if (error instanceof Error && /\blimited to \d+ bytes\b/u.test(error.message)) return 'it exceeds its byte limit';
  return 'it could not be read or verified';
}

async function readBatchEdition(slot: string, file: SelectedEdition, read: CliCommandContext['readInput'], now: Date) {
  try { return await readEdition(file, read, now); }
  catch (error) { throw new CliUsageError(`The ${slot} could not be used: ${boundedReadFailure(error)}.`); }
}

/** A TLS time must be measured and no later than both the saved file and the review. */
function batchTimeReasons(document: CliLookupDocument, observation: TlsObservation, reviewedAt: string): string[] {
  if (observation.rejected) return ['tls_observation_time_incoherent'];
  const tlsAt = observation.observedAt;
  if (!tlsAt) return ['tls_observation_time_unavailable'];
  const savedAt = Date.parse(document.generatedAt), reviewed = Date.parse(reviewedAt), observed = Date.parse(tlsAt);
  return !Number.isFinite(savedAt) || savedAt > reviewed || observed > savedAt || observed > reviewed ? ['tls_observation_time_incoherent'] : [];
}

export const CERTIFICATE_EDITION_BATCH_SCHEMA = 'whoisleuth.cli.certificate-edition-batch-review';
export const MAX_CERTIFICATE_EDITION_BATCH_LOOKUPS = 12;
export const MAX_CERTIFICATE_EDITION_BATCH_BYTES = 32 * 1024 * 1024;
const BATCH_LIMITATIONS = Object.freeze([
  'Each observation compares the exact retained TLS leaf SHA-1 in two explicitly selected SSLBL editions; it is not a check of the live host.',
  'Missing, stale, incomparable or out-of-order evidence is unassessed, not a membership change.',
  'Listing or delisting describes the publisher editions only and is not a safety, risk or ownership verdict.',
]);

/**
 * Review an explicitly selected, ordered batch of private saved Deep domain Lookups against two SSLBL
 * editions, each admitted once. Hostnames and fingerprints are included only when requested.
 */
export async function reviewCertificateEditionBatch(documents: readonly CliLookupDocument[], selection: SelectedEdition, previousPath: string,
  read: CliCommandContext['readInput'], reviewedAt: string, options: Readonly<{ includeIdentifiers: boolean }>) {
  if (!documents.length || documents.length > MAX_CERTIFICATE_EDITION_BATCH_LOOKUPS) throw new TypeError(`Select 1 to ${MAX_CERTIFICATE_EDITION_BATCH_LOOKUPS} saved Lookups.`);
  const now = new Date(reviewedAt);
  const selected = await readBatchEdition('selected SSLBL edition', selection, read, now);
  const prior = await readBatchEdition('earlier SSLBL cache', { path: previousPath }, read, now);
  const edition = (item: Edition | null, at: string | null) => item ? { editionDigest: item.digest, sourceUpdatedAt: item.snapshot.sourceUpdatedAt,
    editionGeneratedAt: item.snapshot.generatedAt, health: sslblSnapshotHealth({ snapshot: item.snapshot, now: at! }).state, evaluatedAt: at } : null;
  const current = edition(selected, reviewedAt), previous = edition(prior, prior?.snapshot.generatedAt ?? null);
  const chronology = !current || !previous ? 'unavailable'
    : Date.parse(previous.sourceUpdatedAt) < Date.parse(current.sourceUpdatedAt) ? 'publisher_order'
    : Date.parse(previous.sourceUpdatedAt) === Date.parse(current.sourceUpdatedAt) ? 'same_publication' : 'reversed';
  const observations = documents.map((document, index) => {
    const base = { position: index + 1, lookupGeneratedAt: document.generatedAt };
    if (!isSavedDomainLookup(document) || document.mode !== 'deep') {
      return { ...base, observedAt: null, currentMembership: null, previousMembership: null, change: 'unassessed' as const, reasons: ['not_private_deep_domain_lookup'] };
    }
    const observation = lookupTlsObservation(document, now);
    const latest = projectEdition(observation, selected, reviewedAt);
    const before = prior ? projectEdition(observation, prior, prior.snapshot.generatedAt) : null;
    const reasons = [...batchTimeReasons(document, observation, reviewedAt), ...editionComparability(latest, before)];
    const change = reasons.length ? 'unassessed' as const : before!.membership === latest!.membership ? 'unchanged' as const
      : latest!.membership === 'listed' ? 'newly_listed' as const : 'no_longer_listed' as const;
    return { ...base, observedAt: observation.usable && !reasons.some((reason) => reason.startsWith('tls_observation_time')) ? observation.observedAt : null,
      currentMembership: latest?.membership ?? null, previousMembership: before?.membership ?? null, change, reasons,
      ...(options.includeIdentifiers ? { observationHostname: observation.hostname, fingerprintSha1: latest?.fingerprintSha1 ?? before?.fingerprintSha1 ?? null } : {}) };
  });
  const count = (change: string) => observations.filter((item) => item.change === change).length;
  return { schema: CERTIFICATE_EDITION_BATCH_SCHEMA, version: 1, reviewedAt, current, previous, chronology,
    identifiers: options.includeIdentifiers ? 'included' as const : 'omitted' as const,
    counts: { newlyListed: count('newly_listed'), noLongerListed: count('no_longer_listed'), unchanged: count('unchanged'), unassessed: count('unassessed') },
    observations, limitations: [...BATCH_LIMITATIONS] };
}

const BATCH_REASON_TEXT: Readonly<Record<string, string>> = Object.freeze({
  not_private_deep_domain_lookup: 'not a private saved Deep domain Lookup',
  edition_unavailable: 'an edition is unavailable',
  edition_not_current: 'an edition is not current',
  editions_not_in_publisher_order: 'the editions are not in publisher order',
  no_exact_leaf_fingerprint: 'no exact retained leaf SHA-1',
  membership_inconclusive: 'membership is inconclusive',
  tls_observation_time_unavailable: 'the TLS observation has no measured time',
  tls_observation_time_incoherent: 'the TLS observation time is inconsistent or later than the saved file or review',
});

export function formatCertificateEditionBatch(report: Awaited<ReturnType<typeof reviewCertificateEditionBatch>>): string {
  const edition = (label: string, item: typeof report.current) => item
    ? `${label}: ${item.editionDigest.slice(0, 19)}… · publisher ${item.sourceUpdatedAt} · ${item.health} at ${item.evaluatedAt}` : `${label}: no edition available`;
  const { counts } = report;
  return [`Certificate edition batch review · ${report.observations.length} saved Lookup${report.observations.length === 1 ? '' : 's'} · Reviewed: ${report.reviewedAt}`,
    edition('Selected', report.current), edition('Previous', report.previous), `Chronology: ${report.chronology.replaceAll('_', ' ')}`,
    `Newly listed ${counts.newlyListed} · no longer listed ${counts.noLongerListed} · unchanged ${counts.unchanged} · unassessed ${counts.unassessed}`,
    ...report.observations.map((item) => [`Observation ${item.position}: ${item.change.replaceAll('_', ' ')}`,
      `selected ${item.currentMembership?.replaceAll('_', ' ') ?? 'not assessed'}`, `previous ${item.previousMembership?.replaceAll('_', ' ') ?? 'not assessed'}`,
      `TLS observed ${item.observedAt ?? 'unknown'}`,
      ...('observationHostname' in item ? [`host ${item.observationHostname ?? 'unknown'}`, `SHA-1 ${item.fingerprintSha1 ?? 'none'}`] : []),
      ...(item.reasons.length ? [`unassessed because ${item.reasons.map((reason) => BATCH_REASON_TEXT[reason] ?? reason).join('; ')}`] : [])].join(' · ')),
    ...(report.identifiers === 'omitted' ? ['Hostnames and fingerprints are omitted; add --include-identifiers to show them.'] : []),
    ...report.limitations.map((line) => `- ${line}`)].join('\n') + '\n';
}

export function formatCertificateEditionReview(report: Awaited<ReturnType<typeof reviewCertificateEdition>>): string {
  return [`Certificate edition review · ${report.observationHostname ?? 'Unknown hostname'}`,
    `TLS observed: ${report.observedAt ?? 'Unknown'} · Reviewed: ${report.reviewedAt}`,
    ...([['Selected', report.current], ['Previous', report.previous]] as const).map(([label, item]) => item
      ? `${label}: ${item.membership.replaceAll('_', ' ')} · publisher ${item.sourceUpdatedAt} · ${item.health} at ${item.evaluatedAt}` : `${label}: no edition available`),
    `Change: ${report.change.replaceAll('_', ' ')}. This compares editions, not the live host or its risk score.`].join('\n') + '\n';
}
