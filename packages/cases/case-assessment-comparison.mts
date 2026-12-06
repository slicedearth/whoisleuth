import type { CaseAssertionRecord, CaseEvidencePin, CaseEvidenceRelationStance } from './case-response-records.mts';
import { caseEvidenceSharedContext } from './case-evidence-links.mts';

export type ComparedEvidenceRelationship = CaseEvidenceRelationStance | 'not_linked' | 'unspecified';
type ComparisonCheck = Readonly<{ kind: 'recover' | 'check_scope' | 'classify' | 'separate_sources' | 'add_evidence' | 'distinguish'; pinId: string | null }>;

/** A view of retained analyst relationships, not another assessment or vote. */
export function compareCaseAssertions(
  pins: readonly CaseEvidencePin[],
  left: CaseAssertionRecord,
  right: CaseAssertionRecord,
) {
  const references = (assertion: CaseAssertionRecord) => new Set([
    ...assertion.evidencePinIds,
    ...(assertion.evidenceRelations ?? []).map(relation => relation.evidencePinId),
  ]);
  const leftIds = references(left);
  const rightIds = references(right);
  const selected = new Set([...leftIds, ...rightIds]);
  const byId = new Map(pins.map(pin => [pin.id, pin]));
  const orderedIds = [...pins.filter(pin => selected.has(pin.id)).map(pin => pin.id), ...[...selected].filter(id => !byId.has(id))];
  const relationship = (assertion: CaseAssertionRecord, ids: Set<string>, id: string): ComparedEvidenceRelationship => {
    if (!ids.has(id)) return 'not_linked';
    return assertion.evidenceRelations?.find(relation => relation.evidencePinId === id)?.stance ?? 'unspecified';
  };
  const rows = orderedIds.map(id => ({
    id,
    pin: byId.get(id) ?? null,
    left: relationship(left, leftIds, id),
    right: relationship(right, rightIds, id),
  }));
  const sharedContext = caseEvidenceSharedContext(rows.flatMap(row => row.pin ? [row.pin] : []));
  const missing = rows.find(row => !row.pin);
  const opposing = rows.find(row => row.left === 'supports' && row.right === 'contradicts' || row.right === 'supports' && row.left === 'contradicts');
  const unresolved = rows.find(row => [row.left, row.right].some(stance => stance === 'unresolved' || stance === 'unspecified'));
  const samePin = rows.find(row => row.left === 'supports' && row.right === 'supports');
  const sharedSupport = sharedContext.some(group => rows.some(row => row.left === 'supports' && group.pinIds.includes(row.id))
    && rows.some(row => row.right === 'supports' && group.pinIds.includes(row.id)));
  // One small review prompt, not an evidence score or an instruction to collect.
  const nextCheck: ComparisonCheck = missing ? { kind: 'recover', pinId: missing.id }
    : opposing ? { kind: 'check_scope', pinId: opposing.id }
    : unresolved ? { kind: 'classify', pinId: unresolved.id }
    : samePin || sharedSupport ? { kind: 'separate_sources', pinId: samePin?.id ?? null }
    : !rows.length ? { kind: 'add_evidence', pinId: null }
    : { kind: 'distinguish', pinId: null };
  return {
    rows,
    sharedContext,
    nextCheck,
  };
}
