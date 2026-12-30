import type { CaseRecord } from '../cases.ts';
import { caseEvidenceReferenceResolver } from '../../../../packages/cases/case-evidence-references.mts';
import { traceCaseEvidenceSources } from '../../../../packages/cases/case-evidence-links.mts';

type Entry = { kind: string; id: string; at: string; detail: string };

// A reference is a citation, not evidence that an action was applied, a file
// was sent or the value in another record was derived from the selected pin.
export function caseEvidenceTrail(record: CaseRecord, id: string) {
  const resolve = caseEvidenceReferenceResolver(record.evidencePins);
  const pin = resolve([id])[0]?.pin;
  if (!pin) return null;
  const links = record.evidenceLinks ?? [];
  const trace = traceCaseEvidenceSources(links, [id]);
  const sources = new Set(trace.linkIds);
  const entries: Entry[] = [];
  const add = (kind: string, id: string, at: string, detail: string) =>
    entries.push({ kind, id, at, detail });

  for (const link of links) {
    if (!sources.has(link.id) && link.fromPinId !== id && link.toPinId !== id) continue;
    const path = link.fromPinId + (link.kind === 'derived_from' ? ' derived from ' : ' shares a source with ') + link.toPinId;
    add(link.withdrawal ? 'Withdrawn relationship' : 'Relationship', link.id, link.createdAt,
      path + ': ' + link.basis + (link.withdrawal ? ' · withdrawn ' + link.withdrawal.at : ''));
  }
  for (const item of record.assertions) {
    const relation = item.evidenceRelations?.find(row => row.evidencePinId === id);
    if (item.evidencePinIds.includes(id) || relation) {
      add('Claim', item.id, item.createdAt, (relation?.stance ?? 'supports') + ' · ' + item.statement);
    }
    if (item.recheck?.baselinePinId === id) add('Recheck baseline', item.id, item.createdAt, item.statement);
  }
  for (const item of record.decisions) {
    if (item.evidencePinIds.includes(id)) add('Decision', item.id, item.createdAt, item.summary);
  }
  for (const item of record.branches ?? []) {
    if (item.evidencePinIds.includes(id)) add('Branch', item.id, item.createdAt, item.name);
    else if (pin.checkpointId && item.checkpointIds.includes(pin.checkpointId)) {
      add('Branch · checkpoint only', item.id, item.createdAt, item.name);
    }
  }
  for (const item of record.sightings) {
    if (item.evidencePinId === id) add('Sighting', item.id, item.createdAt, item.state);
  }
  for (const item of record.observedEffects.reviews) {
    if (item.evidencePinId === id) add('Effect review', item.id, item.createdAt, item.state);
    if (item.recheck?.baselinePinId === id) add('Effect review · baseline', item.id, item.createdAt, item.state);
  }
  for (const action of record.actions) {
    if (action.correction?.evidencePinIds.includes(id)) {
      add('Correction', action.id, action.createdAt, action.correction.purpose);
    }
    for (const event of action.history) {
      const detail = action.type + ' · ' + (event.applied ? event.nextState : 'not applied');
      if (event.evidencePinId === id) add('Action event', event.id, event.occurredAt, detail);
      if (event.evidenceRequest?.evidencePinIds.includes(id)) {
        add('Evidence request', event.id, event.occurredAt, detail);
      }
    }
  }
  const unresolved = resolve(trace.pinIds).filter(item => !item.pin).length;
  entries.sort((a, b) => a.at.localeCompare(b.at));
  return { entries, unresolved };
}
