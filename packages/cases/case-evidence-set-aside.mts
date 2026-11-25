import type { CaseRecord } from './case-record-contracts.mts';

// "If this source is wrong, what still stands?" A read-only exercise for one
// evidence pin in one Case. It follows only explicit references: assertion and
// decision citations, and the Case's own derived-from and shared-source links.
// It never deletes evidence, rewrites a decision or recalculates risk, and a
// citation classified as unresolved stays unresolved.

export type CaseSetAsideStance = 'supports' | 'contradicts' | 'unresolved' | 'cited';
export type CaseSetAsideStanding = 'independent_support_remains' | 'dependent_support_only' | 'no_support_remains' | 'not_supporting';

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
}>;

export type CaseEvidenceSetAside = Readonly<{
  pinId: string;
  /** Pins recorded as derived from, or sharing a source with, the set-aside pin. */
  dependentPinIds: readonly string[];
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

function standing(stance: CaseSetAsideStance, support: readonly string[], dependent: ReadonlySet<string>): CaseSetAsideStanding {
  if (stance !== 'supports' && stance !== 'cited') return 'not_supporting';
  if (support.some((id) => !dependent.has(id))) return 'independent_support_remains';
  return support.length ? 'dependent_support_only' : 'no_support_remains';
}

export function caseEvidenceSetAside(record: CaseRecord, pinId: string): CaseEvidenceSetAside | null {
  if (!record.evidencePins.some((pin) => pin.id === pinId)) return null;
  const dependent = dependentPins(record, pinId);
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
      standing: standing(own.stance, remaining.supports, dependent), remaining,
      dependentPinIds: remaining.supports.filter((id) => dependent.has(id)),
    }));
  }
  for (const decision of record.decisions) {
    if (!decision.evidencePinIds.includes(pinId)) continue;
    const remaining = empty();
    remaining.cited = decision.evidencePinIds.filter((id) => id !== pinId);
    statements.push(Object.freeze({
      kind: 'decision', id: decision.id, statement: decision.summary, stance: 'cited',
      standing: standing('cited', remaining.cited, dependent), remaining,
      dependentPinIds: remaining.cited.filter((id) => dependent.has(id)),
    }));
  }
  return Object.freeze({
    pinId,
    dependentPinIds: Object.freeze([...dependent].sort()),
    statements: Object.freeze(statements),
    sightingIds: Object.freeze(record.sightings.filter((sighting) => sighting.evidencePinId === pinId).map((sighting) => sighting.id)),
  });
}
