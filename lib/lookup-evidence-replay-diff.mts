import { lookupEvidenceReplayPageFactComparable, REPLAY_FACT_PREVIEW, type LookupEvidenceReplay } from './lookup-evidence-replay.mts';
import { sourceEligibility } from '../packages/evidence/evidence-eligibility.mts';

export const LOOKUP_EVIDENCE_REPLAY_DIFF_VERSION = 1;
const MAX_DIFF_ROWS = 64;
const HOSTNAME_SCOPED_SOURCES = new Set(['dns', 'http', 'tls', 'page-identity', 'technology', 'security-posture', 'network-context', 'sslbl']);
const WEB_SCOPED_SOURCES = new Set(['http', 'page-identity', 'technology', 'security-posture']);

function selectedPageContext(left: LookupEvidenceReplay, right: LookupEvidenceReplay): boolean {
  return left.webObservationMode === 'selected_url' || right.webObservationMode === 'selected_url';
}

/** Null means that a domain export does not establish which host was examined. Its registration is not a substitute. */
function observedHost(replay: LookupEvidenceReplay): string | null {
  return replay.observationHostname === null && replay.caseDomain ? null
    : replay.observationHostname ?? replay.caseDomain ?? replay.target;
}

function sameObservationTarget(left: LookupEvidenceReplay, right: LookupEvidenceReplay): boolean {
  return sameCanonicalText(observedHost(left), observedHost(right));
}

export type LookupEvidenceReplayDiffRow = Readonly<{
  id: string;
  label: string;
  kind: 'collection_quality_difference' | 'interpretation_difference' | 'observed_change' | 'unchanged';
  left: string;
  right: string;
  explanation: string;
}>;

// Browser replay and the CLI name each difference class with these labels.
const LOOKUP_EVIDENCE_REPLAY_DIFF_KIND_LABELS: Readonly<Record<LookupEvidenceReplayDiffRow['kind'], string>> = Object.freeze({
  observed_change: 'observed change',
  collection_quality_difference: 'collection difference',
  interpretation_difference: 'interpretation difference',
  unchanged: 'unchanged',
});
export function lookupEvidenceReplayDiffLabel(row: LookupEvidenceReplayDiffRow): string {
  // Keep the versioned collection-difference bucket, but do not imply that
  // a fact with unclear coverage represents an actual collection change.
  return row.kind === 'collection_quality_difference' && (row.id.startsWith('fact:') || row.left === row.right)
    ? 'not comparable' : LOOKUP_EVIDENCE_REPLAY_DIFF_KIND_LABELS[row.kind];
}
export const LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES = 'No differences were found in the compared facts and sources.';

function sameCanonicalText(left: unknown, right: unknown): boolean {
  return String(left ?? '').trim().toLowerCase() === String(right ?? '').trim().toLowerCase();
}

function sameExactText(left: unknown, right: unknown): boolean {
  return String(left ?? '').trim() === String(right ?? '').trim();
}

const CASE_INSENSITIVE_FACTS = new Set([
  'registration.domain',
  'website.activity',
  'tls.connected-address',
  'tls.certificate-fingerprint',
  'page.password-field',
  'page.external-form-action',
]);

function sameFactValue(id: string, left: string, right: string): boolean {
  if (id === 'website.final-url') {
    try { return new URL(left).href === new URL(right).href; } catch { return sameExactText(left, right); }
  }
  return CASE_INSENSITIVE_FACTS.has(id)
    ? sameCanonicalText(left, right)
    : sameExactText(left, right);
}

function nameserverComparisonValue(values: readonly string[], other: ReadonlySet<string>): string {
  // Show the different names first even when a common prefix fills the preview.
  const ordered = [...values.filter(value => !other.has(value)), ...values.filter(value => other.has(value))];
  const shown = ordered.slice(0, 12).join(', ');
  return ordered.length > 12 ? `${shown} (+${ordered.length - 12} more)` : shown;
}

function factSourceEligible(
  fact: LookupEvidenceReplay['facts'][number] | undefined,
  other: LookupEvidenceReplay['facts'][number] | undefined,
  replay: LookupEvidenceReplay,
  address: boolean,
): boolean {
  if (address && !fact) return false;
  if (address && fact?.sourceState === 'not_found') return fact.sourceComplete === true;
  const source = fact ? { state: fact.sourceState, complete: fact.sourceComplete }
    : replay.sources.find(item => item.id === other?.sourceId);
  return sourceEligibility(source, { requireExplicitComplete: address || !fact || !other }).eligible;
}

type ReplayMetadataKey = 'pagePublicationMetadata' | 'httpDeliveryMetadata';

function appendMetadataRows(
  rows: LookupEvidenceReplayDiffRow[],
  left: LookupEvidenceReplay,
  right: LookupEvidenceReplay,
  key: ReplayMetadataKey,
  label: string,
): void {
  const before = left[key];
  const after = right[key];
  if (!before && !after) return;
  const id = key === 'pagePublicationMetadata' ? 'publication' : 'delivery';
  if (!sameObservationTarget(left, right) || selectedPageContext(left, right)) {
    rows.push({ id: `metadata:${id}`, label, kind: 'collection_quality_difference',
      left: observedHost(left) ?? 'not recorded',
      right: observedHost(right) ?? 'not recorded',
      explanation: 'These observations have different or unrecorded hostnames, or a selected URL whose complete identity is not retained; their values are not evidence of change at one target.' });
    return;
  }
  if (left.schemaVersion !== right.schemaVersion && (!before || !after)) {
    rows.push({
      id: `metadata:${id}`,
      label,
      kind: 'interpretation_difference',
      left: before ? 'represented' : `not represented by schema ${left.schemaVersion}`,
      right: after ? 'represented' : `not represented by schema ${right.schemaVersion}`,
      explanation: 'The evidence schemas represent different bounded metadata contracts, so this is not reported as target change.',
    });
    return;
  }
  if (!before || !after) {
    rows.push({
      id: `metadata:${id}`,
      label,
      kind: 'collection_quality_difference',
      left: before ? `${before.status} metadata` : 'not recorded',
      right: after ? `${after.status} metadata` : 'not recorded',
      explanation: 'One capture does not contain this optional metadata, so no target change is inferred.',
    });
    return;
  }
  const rowIds = [...new Set([...before.rows.map((item) => item.id), ...after.rows.map((item) => item.id)])].sort();
  for (const rowId of rowIds) {
    const beforeRow = before.rows.find((item) => item.id === rowId);
    const afterRow = after.rows.find((item) => item.id === rowId);
    const unchanged = Boolean(beforeRow && afterRow && sameExactText(beforeRow.value, afterRow.value));
    const complete = before.complete && after.complete;
    const kind = unchanged ? 'unchanged' : complete ? 'observed_change' : 'collection_quality_difference';
    rows.push({
      id: `metadata:${rowId}`,
      label: beforeRow?.label ?? afterRow?.label ?? label,
      kind,
      left: beforeRow?.value ?? 'not recorded',
      right: afterRow?.value ?? 'not recorded',
      explanation: kind === 'observed_change'
        ? 'The bounded metadata value differs between two complete retained observations.'
        : kind === 'collection_quality_difference'
          ? 'At least one metadata observation is partial or missing, so the difference is not represented as target change.'
          : 'The bounded metadata value is unchanged.',
    });
  }
}

export function buildLookupEvidenceReplayDiff(
  left: LookupEvidenceReplay,
  right: LookupEvidenceReplay,
) {
  if (left.target.toLowerCase() !== right.target.toLowerCase()) {
    throw new Error('Two-capture evidence comparison requires exports for the same target.');
  }
  const rows: LookupEvidenceReplayDiffRow[] = [];
  const observationTargetChanged = !sameObservationTarget(left, right);
  const sameRegistration = Boolean(left.caseDomain && right.caseDomain && sameCanonicalText(left.caseDomain, right.caseDomain));
  if (observationTargetChanged) rows.push({
    id: 'collection:hostname', label: 'DNS, TLS and web observation hostname', kind: 'collection_quality_difference',
    left: observedHost(left) ?? 'not recorded',
    right: observedHost(right) ?? 'not recorded',
    explanation: observedHost(left) && observedHost(right) ? 'Supporting observations examined different hostnames.'
      : 'At least one export does not establish which hostname its supporting observations examined.',
  });
  const sourceIds = [...new Set([...left.sources.map((item) => item.id), ...right.sources.map((item) => item.id)])].sort();
  for (const id of sourceIds) {
    const before = left.sources.find((item) => item.id === id);
    const after = right.sources.find((item) => item.id === id);
    const unchanged = before && after && before.state === after.state && before.complete === after.complete;
    rows.push({
      id: `source:${id}`,
      label: before?.label ?? after?.label ?? id,
      kind: unchanged ? 'unchanged' : 'collection_quality_difference',
      left: before ? `${before.state}${before.complete === false ? ' · incomplete' : ''}` : 'not recorded',
      right: after ? `${after.state}${after.complete === false ? ' · incomplete' : ''}` : 'not recorded',
      explanation: unchanged
        ? 'The retained source state and completeness are unchanged.'
        : 'Source state or completeness differs, so missing or changed facts may reflect collection conditions rather than target change.',
    });
  }
  const factIds = [...new Set([...left.facts.map((item) => item.id), ...right.facts.map((item) => item.id)])].sort();
  for (const id of factIds) {
    const before = left.facts.find((item) => item.id === id);
    const after = right.facts.find((item) => item.id === id);
    const label = before?.label ?? after?.label ?? id;
    if (id.startsWith('registration.') && !sameRegistration) {
      rows.push({
        id: `fact:${id}`, label, kind: 'collection_quality_difference',
        left: before?.value ?? 'not recorded', right: after?.value ?? 'not recorded',
        explanation: 'The two observations do not identify the same registration. These values cannot be compared.',
      });
      continue;
    }
    if (id === 'registration.nameservers') {
      const previous = left.publishedNameservers;
      const current = right.publishedNameservers;
      const comparable = previous && current && before?.sourceId === after?.sourceId;
      const unchanged = comparable && previous.length === current.length
        && previous.every((value, index) => value === current[index]);
      rows.push({
        id: `fact:${id}`, label,
        kind: !comparable ? 'collection_quality_difference' : unchanged ? 'unchanged' : 'observed_change',
        left: comparable ? nameserverComparisonValue(previous, new Set(current)) : before?.value ?? 'not recorded',
        right: comparable ? nameserverComparisonValue(current, new Set(previous)) : after?.value ?? 'not recorded',
        explanation: !comparable ? 'A complete nameserver publication from the same registration source was not retained on both sides. A DNS fallback is not a registry publication.'
          : unchanged ? 'The published nameserver set is unchanged.'
          : 'The published nameserver set differs between the retained observations.',
      });
      continue;
    }
    const dnsFamily = id === 'dns.a' || id === 'dns.aaaa';
    const incompleteSource = !factSourceEligible(before, after, left, dnsFamily)
      || !factSourceEligible(after, before, right, dnsFamily);
    const firstKey = left.comparisonKeys?.[id], secondKey = right.comparisonKeys?.[id];
    const previewOnly = (value?: string, key?: string) => value && !key
      && (value.length >= REPLAY_FACT_PREVIEW || id === 'technology.detected');
    const incompletePreview = !dnsFamily && (previewOnly(before?.value, firstKey) || previewOnly(after?.value, secondKey));
    const unchanged = before && after && (firstKey && secondKey
      ? firstKey === secondKey : sameFactValue(id, before.value, after.value));
    const sourceChanged = Boolean(before && after && before.sourceId !== after.sourceId);
    const scopeChanged = [before?.sourceId, after?.sourceId].some((source) => source && (
      observationTargetChanged && HOSTNAME_SCOPED_SOURCES.has(source)
      || selectedPageContext(left, right) && WEB_SCOPED_SOURCES.has(source)));
    const incompletePage = !lookupEvidenceReplayPageFactComparable(left, id) || !lookupEvidenceReplayPageFactComparable(right, id);
    const kind = sourceChanged || scopeChanged || incompletePage || incompleteSource || incompletePreview
      ? 'collection_quality_difference'
      : unchanged ? 'unchanged' : 'observed_change';
    rows.push({
      id: `fact:${id}`,
      label,
      kind,
      left: before?.value ?? 'not recorded',
      right: after?.value ?? 'not recorded',
      explanation: kind === 'observed_change'
        ? before?.value === after?.value ? 'The full retained values differ beyond the displayed preview.'
          : 'The bounded normalised value differs between two retained observations.'
        : kind === 'collection_quality_difference'
          ? scopeChanged
            ? 'The hostname differs or is not recorded, or a selected URL has no retained complete target identity; this is not reported as change at one target.'
            : sourceChanged
            ? 'The retained source attribution changed, so the values are not represented as a target change even when they differ.'
            : dnsFamily
              ? 'The DNS family outcome is unknown or incomplete on at least one side; this is not evidence of address removal.'
              : incompletePage
                ? 'Page collection was incomplete or unavailable on at least one side, so this page result is not represented as a target change.'
              : incompletePreview
                ? 'A display preview cannot establish whether the complete values match.'
              : 'At least one source did not establish this fact conclusively; no observed removal is inferred.'
          : 'The bounded normalised value is unchanged.',
    });
  }
  appendMetadataRows(rows, left, right, 'pagePublicationMetadata', 'Homepage publication metadata');
  appendMetadataRows(rows, left, right, 'httpDeliveryMetadata', 'HTTP delivery metadata');
  if (left.generatorVersion !== right.generatorVersion) {
    rows.push({
      id: 'interpretation:generator-version',
      label: 'WHOISleuth interpretation version',
      kind: 'interpretation_difference',
      left: left.generatorVersion ?? 'not recorded',
      right: right.generatorVersion ?? 'not recorded',
      explanation: 'The exports were produced by different application versions, so derived or normalised output may reflect an interpretation change.',
    });
  }
  const retained = rows.slice(0, MAX_DIFF_ROWS);
  return Object.freeze({
    version: LOOKUP_EVIDENCE_REPLAY_DIFF_VERSION,
    target: left.target,
    left: Object.freeze({ exportedAt: left.exportedAt, digestSha256: left.digestSha256 }),
    right: Object.freeze({ exportedAt: right.exportedAt, digestSha256: right.digestSha256 }),
    rows: Object.freeze(retained),
    counts: Object.freeze({
      observedChanges: retained.filter((item) => item.kind === 'observed_change').length,
      collectionDifferences: retained.filter((item) => item.kind === 'collection_quality_difference').length,
      interpretationDifferences: retained.filter((item) => item.kind === 'interpretation_difference').length,
      unchanged: retained.filter((item) => item.kind === 'unchanged').length,
    }),
    truncated: rows.length > retained.length,
    limitations: Object.freeze([
      'This offline comparison uses only two selected evidence exports and makes no network request.',
      'Observed differences can reflect target change, publication lag, or collection conditions and require analyst review.',
      'Collection-quality and interpretation differences are kept separate from observed evidence changes.',
    ]),
  });
}
