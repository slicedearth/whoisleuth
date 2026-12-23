import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
import type { CaseEvidencePin } from '../../../../packages/cases/case-response-records.mts';
import { caseRecheckComparisonBlockers, caseRecheckComparisonWarnings, type CaseRecheckAnswerContext } from '../../../../packages/cases/case-recheck-model.mts';
import type { CompactWatchlistRecord, WatchlistEntry } from '../../../../packages/workspace/watchlist-history.mts';
import { casePinHasCompleteObservation } from '../../../../packages/cases/case-evidence-quality.mts';
import { MAX_CLI_LOOKUP_BYTES } from '../../../../packages/contracts/cli-lookup.mts';
import { decodeBoundedUtf8 } from '../../../../packages/analysis/bounded-text.mts';
import { DOMAIN_SAVED_LOOKUP_ADMISSION, selectSavedLookupReviewInput } from '../../../../lib/saved-lookup-document.mts';
import { buildLookupCheckpointFacts, buildLookupReplayCheckpointFacts, checkpointPinInputs, registrationFactUnidentified, REPLAY_CHECKPOINT_FIELDS, type CheckpointFact } from './case-evidence-checkpoint.ts';
import { sourceClock } from './lookup-source-clock.ts';
import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, parseLookupEvidenceReplay } from './lookup-evidence-replay.ts';
import type { LookupHttpResponse } from './lookup-response.ts';

/** Structured baselines whose retained Lookup facts carry a comparable source, scope and measured time. */
const RETAINED_RECHECK_CATEGORIES = new Set(['registration', 'dns']);
/** The Registration and DNS fields a portable export can supply. For these, the replay fact ID is the checkpoint field. */
const PORTABLE_RECHECK_FIELDS: ReadonlySet<string> = new Set(Object.values(REPLAY_CHECKPOINT_FIELDS)
  .filter((item) => RETAINED_RECHECK_CATEGORIES.has(item.category)).map((item) => item.field));
/** Compact Monitor records keep only these registration values, without a per-source time or completeness. */
const MONITOR_FIELDS: Readonly<Record<string, (record: CompactWatchlistRecord) => string | null>> = Object.freeze({
  'registration.registrar': (record) => record.registrarName,
  'registration.nameservers': (record) => record.nameservers.length ? record.nameservers.join(', ') : null,
});
export const MAX_RETAINED_RECHECK_MONITOR_ROWS = 8;

export type RetainedRecheckBaseline =
  | Readonly<{ state: 'ready'; baseline: CaseEvidencePin & { field: string; observedAt: string } }>
  | Readonly<{ state: 'unavailable'; reason: string }>;

/** A saved open question qualifies only with a structured, dated Registration or DNS baseline and no exact object. */
export function retainedRecheckBaseline(context: CaseRecheckAnswerContext | undefined, pins: readonly CaseEvidencePin[]): RetainedRecheckBaseline {
  if (!context) return { state: 'unavailable', reason: 'Choose a saved open question first.' };
  if (context.responseObject) {
    return { state: 'unavailable', reason: 'This question concerns an exact object. Hostname-level or Fast Lookup evidence cannot answer it.' };
  }
  const baseline = pins.find((pin) => pin.id === context.baselinePinId);
  if (!baseline) return { state: 'unavailable', reason: 'This question has no retained baseline evidence.' };
  if (!baseline.field || !baseline.category || !RETAINED_RECHECK_CATEGORIES.has(baseline.category)) {
    return { state: 'unavailable', reason: 'Retained evidence can answer only questions with a structured Registration or DNS baseline.' };
  }
  const observedAt = normalizeExplicitIsoTimestamp(baseline.observedAt);
  if (!observedAt) return { state: 'unavailable', reason: 'The baseline has no measured observation time.' };
  if (baseline.observationHostname !== context.targetHostname) {
    return { state: 'unavailable', reason: 'The baseline is not scoped to this question’s exact hostname or registrable domain.' };
  }
  if (!casePinHasCompleteObservation(baseline)) return { state: 'unavailable', reason: 'The baseline is not a complete source observation.' };
  return { state: 'ready', baseline: { ...baseline, field: baseline.field, observedAt } };
}

/** Why a recorded value cannot be used. It keeps the source and scope for the explanation, never the value or its time. */
type WithheldObservation = Readonly<{ source: string; hostname: string | null; reason: 'undated' | 'after_save' | 'incomplete' | 'unidentified' }>;

export type RetainedRecheckRead =
  | Readonly<{ state: 'facts'; format: 'saved_lookup' | 'portable'; facts: readonly CheckpointFact[]; withheld: ReadonlyMap<string, WithheldObservation> }>
  | Readonly<{ state: 'omitted' | 'oversize' | 'unverified' | 'unsupported' }>;

const READ_MESSAGES: Readonly<Record<Exclude<RetainedRecheckRead['state'], 'facts'>, string>> = Object.freeze({
  omitted: 'This workspace does not hold the original bytes for this reference.',
  oversize: 'This original exceeds the size limit of its Lookup format.',
  unverified: 'The original bytes do not match the Case reference, so they were not read.',
  unsupported: 'This original is not a supported private saved Lookup or Lookup evidence export.',
});

/** The larger of the two Lookup formats' own byte limits; each format's limit is applied again once it is known. */
export const MAX_RETAINED_RECHECK_BYTES = Math.max(MAX_CLI_LOOKUP_BYTES, LOOKUP_EVIDENCE_REPLAY_MAX_BYTES);

/** Keep only scoped Registration and DNS facts with a measured source time; nothing else from the file is retained. */
function scopedFacts(facts: readonly CheckpointFact[]): readonly CheckpointFact[] {
  return Object.freeze(facts.filter((fact) => RETAINED_RECHECK_CATEGORIES.has(fact.category)
    && Boolean(fact.observationHostname) && normalizeExplicitIsoTimestamp(fact.observedAt) !== null));
}

/**
 * Read one explicitly selected Case original with the existing Lookup readers. The size is checked against the
 * reference before any bytes are read, and the bytes must match the reference before either reader runs.
 */
export async function readRetainedRecheckFacts(file: Blob | null, reference: Pick<CaseAttachment, 'byteLength' | 'digestSha256'>): Promise<RetainedRecheckRead> {
  if (!file) return { state: 'omitted' };
  if (reference.byteLength > MAX_RETAINED_RECHECK_BYTES) return { state: 'oversize' };
  if (file.size !== reference.byteLength) return { state: 'unverified' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (bytes.byteLength !== reference.byteLength || await sha256ArtifactBytes(bytes) !== reference.digestSha256) return { state: 'unverified' };
    const digest = /^sha256:([a-f0-9]{64})$/u.exec(reference.digestSha256)?.[1];
    if (!digest) return { state: 'unsupported' };
    try {
      const selection = selectSavedLookupReviewInput(decodeBoundedUtf8(bytes, 'Retained original'), DOMAIN_SAVED_LOOKUP_ADMISSION, 'Retained original');
      // Missing and rejected times are both null after qualification.
      const withheld = new Map<string, WithheldObservation>();
      if (selection.kind === 'saved_lookup') {
        // Here generatedAt is the file's save time, not a live response clock.
        const { generatedAt, ...observation } = selection.document;
        const savedAt = normalizeExplicitIsoTimestamp(generatedAt) ?? '';
        const projected = buildLookupCheckpointFacts(observation as unknown as LookupHttpResponse, { collectionDepth: observation.mode });
        const facts = scopedFacts(projected).filter(fact => sourceClock(fact.observedAt, savedAt));
        for (const fact of projected) {
          const unidentified = registrationFactUnidentified(fact);
          if (!RETAINED_RECHECK_CATEGORIES.has(fact.category) || !unidentified && fact.value === null || fact.sourceState === 'skipped' || facts.includes(fact)) continue;
          withheld.set(fact.field, { source: fact.source, hostname: fact.observationHostname ?? null,
            reason: unidentified ? 'unidentified' : fact.observedAt === null ? 'undated' : 'after_save' });
        }
        return { state: 'facts', format: 'saved_lookup', facts, withheld };
      }
      if (bytes.byteLength > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) return { state: 'oversize' };
      const replay = await parseLookupEvidenceReplay(bytes, { expectedSha256: digest, includePublishedNameservers: true });
      const facts = scopedFacts(buildLookupReplayCheckpointFacts(replay));
      const sources = new Map(replay.sources.map((source) => [source.id, source]));
      for (const fact of replay.facts) {
        if (!PORTABLE_RECHECK_FIELDS.has(fact.id) || fact.sourceState === 'skipped' || facts.some((item) => item.field === fact.id)) continue;
        // Nameservers can fall back to the resolver, which answers for the service hostname and is not a registration source.
        withheld.set(fact.id, { source: fact.source, hostname: (fact.sourceId === 'dns' ? replay.observationHostname : replay.caseDomain) ?? null,
          reason: sources.get(fact.sourceId)?.observedAt ? 'incomplete' : 'undated' });
      }
      return { state: 'facts', format: 'portable', facts, withheld };
    } catch (error) {
      if (error instanceof Error) return { state: 'unsupported' };
      throw error;
    }
  } finally { bytes.fill(0); }
}

export type RetainedRecheckCandidate = Readonly<{
  eligible: boolean;
  reasons: readonly string[];
  fact: CheckpointFact | null;
}>;

/**
 * Judge one retained fact against the question with the same rules as a pinned current observation:
 * same field and source, the question's exact scope, a complete observation and a strictly later measured
 * time. Conditions remain the analyst's separate confirmation in the recheck form.
 */
export function retainedRecheckCandidate(
  context: CaseRecheckAnswerContext,
  pins: readonly CaseEvidencePin[],
  read: RetainedRecheckRead,
  now: string,
): RetainedRecheckCandidate {
  const baseline = retainedRecheckBaseline(context, pins);
  if (baseline.state !== 'ready') return { eligible: false, reasons: [baseline.reason], fact: null };
  if (read.state !== 'facts') return { eligible: false, reasons: [READ_MESSAGES[read.state]], fact: null };
  const matching = read.facts.filter((fact) => fact.field === baseline.baseline.field);
  if (!matching.length) return { eligible: false, fact: null, reasons: [unavailableReason(context, baseline.baseline, read)] };
  // Prefer the observation that would be eligible; otherwise explain the first.
  const judged = matching.map((fact) => ({ fact, reasons: factReasons(context, pins, fact, now) }));
  const chosen = judged.find((item) => !item.reasons.length) ?? judged[0]!;
  return { eligible: !chosen.reasons.length, reasons: chosen.reasons, fact: chosen.fact };
}

/** Explain a baseline field with no usable fact, without describing a recorded value as absent. */
function unavailableReason(context: CaseRecheckAnswerContext, { field, label, source }: CaseEvidencePin & { field: string },
  read: Extract<RetainedRecheckRead, { state: 'facts' }>): string {
  if (read.format === 'portable' && !PORTABLE_RECHECK_FIELDS.has(field)) {
    return `A Lookup evidence export cannot recheck ${label}. Use a private saved Lookup that records it.`;
  }
  const withheld = read.withheld.get(field);
  if (!withheld) return `This original records no value for ${label} from ${source}.`;
  if (withheld.reason === 'unidentified') return `The ${withheld.source} publication in this original does not identify the domain it was collected for, so it cannot answer for ${label}.`;
  if (withheld.hostname !== context.targetHostname) return `This original records ${label} for a different or unknown hostname.`;
  if (withheld.source !== source) return `The ${label} value read from this original comes from a different source (${withheld.source}).`;
  if (withheld.reason === 'after_save') return `This original’s observation of ${label} is dated after the file was saved, so it cannot date a recheck.`;
  return withheld.reason === 'undated'
    ? `This original records ${label}, but the ${source} observation time could not be verified.`
    : `This original records ${label}, but ${source} does not establish a complete observation for ${context.targetHostname}.`;
}

function factReasons(context: CaseRecheckAnswerContext, pins: readonly CaseEvidencePin[], fact: CheckpointFact, now: string): string[] {
  const [input] = checkpointPinInputs([fact], [fact.field]);
  if (!input) return [`This original records no value for ${fact.label} from ${fact.source}.`];
  const observedAt = Date.parse(input.observedAt!);
  if (!Number.isFinite(observedAt) || observedAt > Date.parse(now)) return ['This observation time is later than now and cannot date a recheck.'];
  const transient = { ...input, id: 'retained-recheck-candidate', createdAt: now } as CaseEvidencePin;
  const conditions = new Set(['different_conditions', 'unconfirmed_conditions']);
  const comparable = { ...context, conditionsMatch: 'comparable' as const };
  if (caseRecheckComparisonBlockers(comparable, pins, transient).every((reason) => conditions.has(reason))) return [];
  return caseRecheckComparisonWarnings(comparable, pins, transient);
}

/** The first limitation line of a prefill; a saved recheck may carry it only while its binding is current. */
export const RETAINED_RECHECK_PROVENANCE_PREFIX = 'From retained original ';

export type RetainedRecheckPrefill = Readonly<{
  effectObservedAt: string;
  effectSourceClass: 'analyst';
  effectSource: string;
  effectCompleteness: 'complete';
  effectLimitations: string;
}>;

/** Values for the existing manual fields; nothing is pinned or saved until the analyst records the recheck. */
export function retainedRecheckPrefill(fact: CheckpointFact, attachment: Pick<CaseAttachment, 'fileName' | 'digestSha256'>): RetainedRecheckPrefill {
  const observedAt = normalizeExplicitIsoTimestamp(fact.observedAt);
  if (!observedAt || fact.completeness !== 'complete') throw new TypeError('Only a complete, dated retained observation can prefill a recheck.');
  const provenance = `${RETAINED_RECHECK_PROVENANCE_PREFIX}${attachment.fileName} (SHA-256 ${attachment.digestSha256.slice(7, 19)}…): ${fact.label} for ${fact.observationHostname ?? 'no recorded hostname'}, read again without collection; not pinned to this Case.`;
  return {
    effectObservedAt: observedAt.slice(0, -1),
    effectSourceClass: 'analyst',
    effectSource: fact.source.slice(0, 80),
    effectCompleteness: 'complete',
    effectLimitations: [provenance, ...fact.limitations].join('\n').slice(0, 2000),
  };
}

export type RetainedMonitorContext = Readonly<{ watchlist: string; value: string | null; latestWatchlistCheck: string | null }>;

/**
 * Matching Monitor records are context only: they keep a compact Fast value and the scan time, not a
 * per-source observation time, source identity or completeness, so they never prefill a recheck.
 */
export function retainedMonitorContext(watchlists: Readonly<Record<string, WatchlistEntry>>, scope: string, field: string): Readonly<{ rows: readonly RetainedMonitorContext[]; omitted: number }> {
  const read = MONITOR_FIELDS[field];
  if (!read) return { rows: [], omitted: 0 };
  const rows = Object.entries(watchlists).flatMap(([watchlist, entry]) => {
    // Monitor records are registration-led; only the question's own registrable scope matches.
    const record = entry.results.find((item) => item.domain === scope);
    if (!record) return [];
    // A watchlist-level check time, not a measured time for this saved value.
    const latestWatchlistCheck = entry.history.filter((event) => normalizeExplicitIsoTimestamp(event.checkedAt)).map((event) => event.checkedAt!).sort().at(-1) ?? null;
    return [{ watchlist, value: read(record), latestWatchlistCheck }];
  });
  return { rows: rows.slice(0, MAX_RETAINED_RECHECK_MONITOR_ROWS), omitted: Math.max(0, rows.length - MAX_RETAINED_RECHECK_MONITOR_ROWS) };
}
