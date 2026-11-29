import type { CaseRecord } from './case-record-contracts.mts';
import { caseEvidenceSharedContext } from './case-evidence-links.mts';

// "If this source is wrong, what still stands?" A read-only exercise for one
// evidence pin in one Case. It follows only explicit references: assertion and
// decision citations, and the Case's own derived-from and shared-source links.
// It never deletes evidence, rewrites a decision or recalculates risk, and a
// citation classified as unresolved stays unresolved.

export type CaseSetAsideStance = 'supports' | 'contradicts' | 'unresolved' | 'cited';
/**
 * Other evidence that remains is never called independent: no recorded relationship
 * is not proof of an independent observation, and a decision citation does not
 * declare support.
 */
export type CaseSetAsideStanding =
  | 'other_support_remains' | 'other_citation_remains'
  | 'dependent_support_only' | 'shared_context_only'
  | 'no_support_remains' | 'not_supporting';

export type CaseSetAsideStatement = Readonly<{
  kind: 'assertion' | 'decision';
  id: string;
  statement: string;
  /** How the statement cited the set-aside pin. Decisions cite without a stance. */
  stance: CaseSetAsideStance;
  standing: CaseSetAsideStanding;
  /** Remaining citations, without the set-aside pin. */
  remaining: Readonly<Record<CaseSetAsideStance, readonly string[]>>;
  /** Remaining supporting or cited pins explicitly recorded as depending on the set-aside pin. */
  dependentPinIds: readonly string[];
  /** Remaining supporting or cited pins that share a checkpoint, import or declared source with it. */
  sharedContextPinIds: readonly string[];
}>;

export type CaseEvidenceSetAside = Readonly<{
  pinId: string;
  /** Pins recorded as derived from, or sharing a source with, the set-aside pin. */
  dependentPinIds: readonly string[];
  /** Shared collection or source context the set-aside pin has with other pins. */
  sharedContext: readonly Readonly<{ label: string; pinIds: readonly string[] }>[];
  statements: readonly CaseSetAsideStatement[];
  /** Sightings that reference the set-aside pin; their own records are unchanged. */
  sightingIds: readonly string[];
}>;

/** Active derived-from and shared-source links, followed transitively from the pin. */
function dependentPins(record: CaseRecord, pinId: string): Set<string> {
  const links = (record.evidenceLinks ?? []).filter((link) => !link.withdrawal);
  const dependent = new Set<string>();
  const reached = new Set([pinId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const link of links) {
      const derived = link.kind === 'derived_from' && reached.has(link.toPinId) ? [link.fromPinId] : [];
      const shared = link.kind === 'shared_source'
        ? [reached.has(link.fromPinId) ? link.toPinId : null, reached.has(link.toPinId) ? link.fromPinId : null].filter((id): id is string => Boolean(id))
        : [];
      for (const id of [...derived, ...shared]) {
        if (id === pinId || reached.has(id)) continue;
        reached.add(id); dependent.add(id); grew = true;
      }
    }
  }
  return dependent;
}

function standing(stance: CaseSetAsideStance, support: readonly string[], dependent: ReadonlySet<string>, shared: ReadonlySet<string>): CaseSetAsideStanding {
  if (stance !== 'supports' && stance !== 'cited') return 'not_supporting';
  if (support.some((id) => !dependent.has(id) && !shared.has(id))) return stance === 'cited' ? 'other_citation_remains' : 'other_support_remains';
  if (support.some((id) => dependent.has(id))) return 'dependent_support_only';
  return support.length ? 'shared_context_only' : 'no_support_remains';
}

export function caseEvidenceSetAside(record: CaseRecord, pinId: string): CaseEvidenceSetAside | null {
  if (!record.evidencePins.some((pin) => pin.id === pinId)) return null;
  const dependent = dependentPins(record, pinId);
  // Reuse the Case's shared-context owner: matching context is not independent corroboration.
  const sharedContext = caseEvidenceSharedContext(record.evidencePins).filter((group) => group.pinIds.includes(pinId))
    .map((group) => Object.freeze({ label: group.label, pinIds: Object.freeze(group.pinIds.filter((id) => id !== pinId)) }));
  const shared = new Set(sharedContext.flatMap((group) => group.pinIds));
  const empty = (): Record<CaseSetAsideStance, string[]> => ({ supports: [], contradicts: [], unresolved: [], cited: [] });
  const statements: CaseSetAsideStatement[] = [];
  for (const assertion of record.assertions) {
    // Matches the Case model: citations stored without a stance are read as support.
    const relations = assertion.evidenceRelations?.length
      ? assertion.evidenceRelations
      : assertion.evidencePinIds.map((id) => ({ evidencePinId: id, stance: 'supports' as const }));
    const own = relations.find((relation) => relation.evidencePinId === pinId);
    if (!own) continue;
    const remaining = empty();
    for (const relation of relations) if (relation.evidencePinId !== pinId) remaining[relation.stance].push(relation.evidencePinId);
    statements.push(Object.freeze({
      kind: 'assertion', id: assertion.id, statement: assertion.statement, stance: own.stance,
      standing: standing(own.stance, remaining.supports, dependent, shared), remaining,
      dependentPinIds: remaining.supports.filter((id) => dependent.has(id)),
      sharedContextPinIds: remaining.supports.filter((id) => shared.has(id) && !dependent.has(id)),
    }));
  }
  for (const decision of record.decisions) {
    if (!decision.evidencePinIds.includes(pinId)) continue;
    const remaining = empty();
    remaining.cited = decision.evidencePinIds.filter((id) => id !== pinId);
    statements.push(Object.freeze({
      kind: 'decision', id: decision.id, statement: decision.summary, stance: 'cited',
      standing: standing('cited', remaining.cited, dependent, shared), remaining,
      dependentPinIds: remaining.cited.filter((id) => dependent.has(id)),
      sharedContextPinIds: remaining.cited.filter((id) => shared.has(id) && !dependent.has(id)),
    }));
  }
  return Object.freeze({
    pinId,
    dependentPinIds: Object.freeze([...dependent].sort()),
    sharedContext: Object.freeze(sharedContext),
    statements: Object.freeze(statements),
    sightingIds: Object.freeze(record.sightings.filter((sighting) => sighting.evidencePinId === pinId).map((sighting) => sighting.id)),
  });
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * One statement's finding in words. Every relationship category among its other
 * evidence is named, so a statement citing both a derived pin and a pin that only
 * shares context shows both, and none of it is described as independent.
 */
export function caseSetAsideExplanation(item: CaseSetAsideStatement, label: (pinId: string) => string): string {
  const support = item.kind === 'decision' ? item.remaining.cited : item.remaining.supports;
  const noun = item.kind === 'decision' ? 'cited' : 'supporting';
  const Noun = item.kind === 'decision' ? 'Cited' : 'Supporting';
  const others = support.filter((id) => !item.dependentPinIds.includes(id) && !item.sharedContextPinIds.includes(id));
  const related = [
    item.dependentPinIds.length ? `${Noun} evidence recorded as derived from or sharing a source with the set-aside pin: ${item.dependentPinIds.map(label).join(', ')}.` : '',
    item.sharedContextPinIds.length ? `${Noun} evidence that shares collection or source context with it: ${item.sharedContextPinIds.map(label).join(', ')}.` : '',
  ].filter(Boolean);
  const withRelated = (lead: string) => [lead, ...related].join(' ');
  if (item.standing === 'other_support_remains') return withRelated(`Other supporting evidence remains: ${plural(others.length, 'pin')}. Whether it is independent of the set-aside pin is not recorded.`);
  if (item.standing === 'other_citation_remains') return withRelated(`Other cited evidence remains: ${plural(others.length, 'pin')}. A decision citation does not state support, and independence is not recorded.`);
  if (item.standing === 'dependent_support_only' || item.standing === 'shared_context_only') return withRelated(`None of its other ${noun} evidence stands apart from the set-aside pin.`);
  if (item.standing === 'no_support_remains') return `No other ${noun} evidence remains.`;
  // A contradicting or unresolved citation keeps its own wording, and the remaining
  // support is still described by its relationships to the set-aside pin.
  return withRelated(item.stance === 'contradicts'
    ? `The set-aside pin contradicted it; ${plural(item.remaining.supports.length, 'supporting pin')} remain.`
    : 'Its relationship to the set-aside pin was recorded as unresolved; that is unchanged.');
}
