import {caseRecheckQuestions} from '../../../../packages/cases/case-recheck-model.mts';
import type { CaseRecord } from './case-model.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { deriveTimeline, evidenceSourceLabel, scanDepthLabel } from './evidence-display.ts';
import { evidenceTime } from './evidence-time.ts';

export const CASE_ACTIVITY_TYPES = ['Evidence', 'Notes', 'Decisions', 'Response', 'Assertions', 'Manual steps'] as const;
export type CaseActivityType = typeof CASE_ACTIVITY_TYPES[number];

type ActivityRow = Readonly<{
  type: CaseActivityType;
  title: string;
  detail: string;
  clock: string;
  at: string | null;
  followup?:boolean;
  snapshotId?: string;
  noteId?: string;
}>;

// Only short excerpts of authored prose belong on a summary surface. Keep
// paths, URLs, destination fields, recipient details and raw pin values out.
export function caseExcerpt(value: string): string {
  if (/[/\\@#%=]|\?\S/u.test(value)) return 'Text available in the full record.';
  return value.length > 140 ? `${value.slice(0, 140)}…` : value;
}

const words = (value: string) => value.replaceAll('_', ' ');
const observed = (value: string | null) => evidenceTime(value)?.readable ?? 'time unavailable';

/** One admitted, bounded Case only. This is a reading view, not a mutation log. */
export function caseActivity(record: CaseRecord) {
  const events: ActivityRow[] = [];
  const limitations: string[] = [];
  for (const entry of deriveTimeline(record.evidenceHistory)) {
    const { snapshot } = entry;
    const scope = [evidenceSourceLabel(snapshot.source), scanDepthLabel(snapshot.scanDepth)];
    if (entry.hasRepeatedObservation) scope.push(`first observed: ${observed(snapshot.firstCapturedAt)}`);
    if (entry.changes) scope.push(`${entry.changes.length} comparable change${entry.changes.length === 1 ? '' : 's'}`);
    if (entry.hasIncomparableChange) scope.push(entry.orderingLimitation ?? 'Comparison limited');
    if (entry.collectionContextChanged) scope.push('Collection context differs');
    events.push({ type: 'Evidence', title: `Snapshot #${entry.displayIndex}`, detail: scope.join(' · '),
      clock: entry.hasRepeatedObservation ? 'Last observed' : 'Captured',
      at: normalizeExplicitIsoTimestamp(snapshot.capturedAt), snapshotId: snapshot.id });
  }
  for (const [index, pin] of record.evidencePins.entries()) {
    events.push({ type: 'Evidence', title: `Pin ${index + 1} · ${caseExcerpt(pin.label)}`,
      detail: `${caseExcerpt(pin.source)} · source state: ${caseExcerpt(pin.sourceState ?? 'unknown')} · ${pin.completeness}${pin.truncated ? ' · truncated' : ''} · observed: ${observed(pin.observedAt)}`,
      clock: 'Pinned', at: normalizeExplicitIsoTimestamp(pin.createdAt) });
  }
  for (const item of record.sightings) {
    events.push({ type: 'Evidence', title: `${words(item.state)} · ${item.category}`,
      detail: `${item.sourceClass} · ${item.completeness} · observed: ${observed(item.observedAt)}`,
      clock: 'Sighting recorded', at: normalizeExplicitIsoTimestamp(item.createdAt) });
  }
  for (const file of record.attachments ?? []) {
    events.push({ type: 'Evidence', title: file.derivation ? 'Derived file reference' : 'File reference',
      detail: `${file.mediaType} · bytes not checked here · observed: ${observed(file.observedAt)}`,
      clock: 'Retained', at: normalizeExplicitIsoTimestamp(file.retainedAt) });
  }
  for (const note of record.notes) {
    events.push({ type: 'Notes', title: 'Analyst note', detail: `Note: ${caseExcerpt(note.body)}`,
      clock: 'Note time', at: normalizeExplicitIsoTimestamp(note.createdAt), noteId: note.id });
  }
  for (const item of record.decisions) {
    events.push({ type: 'Decisions', title: `Analyst decision · ${caseExcerpt(item.summary)}`,
      detail: `Analyst confidence: ${item.confidence} · ${item.evidencePinIds.length} pin references`,
      clock: 'Recorded', at: normalizeExplicitIsoTimestamp(item.createdAt) });
  }
  for (const item of record.assertions) {
    events.push({ type: 'Assertions', followup:caseRecheckQuestions([item]).length>0, title: `${item.provenance ? 'Imported' : 'Analyst'} assertion · ${words(item.kind)} · ${item.state}`,
      detail: caseExcerpt(item.statement), clock: 'Last edited', at: normalizeExplicitIsoTimestamp(item.updatedAt) });
  }
  for (const item of record.manualTrail) {
    events.push({ type: 'Manual steps', title: `Manual ${words(item.kind)}`, detail: caseExcerpt(item.summary),
      clock: 'Recorded', at: normalizeExplicitIsoTimestamp(item.createdAt) });
  }

  // Never assign the action's current state, metadata edit time, scheduled
  // follow-up or provider outcome to each historical event.
  for (const [index, action] of record.actions.entries()) {
    const label = `Action ${index + 1}`;
    if (!action.history.length) limitations.push(`${label}: no transition history available.`);
    if (action.historyOmitted) limitations.push(`${label}: ${action.historyOmitted} omitted events.`);
    if (action.historyLimitations.length) limitations.push(`${label}: review history limitations in Response.`);
    for (const event of action.history) {
      const migrated = event.sourceClass === 'migration';
      const recovered = event.provenance === 'case_v13_history_recovery';
      const outcome = event.providerOutcome ? ` · provider report: ${words(event.providerOutcome)}` : '';
      const state = event.applied ? words(event.nextState) : `not applied (${words(event.nextState)})`;
      const detail = [words(event.sourceClass), state + outcome];
      if (migrated || recovered) detail.push('Earlier history unavailable');
      if (event.limitations.length) detail.push('Event limitations in Response');
      events.push({ type: 'Response', title: `${label} · ${words(action.type)}`, detail: detail.join(' · '),
        clock: migrated ? 'Legacy state' : recovered ? 'Recovered state' : 'Event time',
        at: normalizeExplicitIsoTimestamp(event.occurredAt) });
    }
  }
  for (const item of record.observedEffects.reviews) {
    events.push({ type: 'Response', followup:true, title: `Independent review · ${words(item.state)}`,
      detail: `${item.sourceClass} · ${item.completeness} · observed: ${observed(item.observedAt)}`,
      clock: 'Review recorded', at: normalizeExplicitIsoTimestamp(item.createdAt) });
  }
  for (const item of record.closures.records) {
    events.push({ type: 'Response', title: item.responseObject ? 'Object closure' : 'Case closure',
      detail: `Reason: ${words(item.reason)}`, clock: 'Recorded', at: normalizeExplicitIsoTimestamp(item.createdAt) });
  }
  for (const [label, history] of [['Effect reviews', record.observedEffects], ['Closures', record.closures]] as const) {
    if (history.preV13HistoryUnavailable) limitations.push(`${label}: earlier history unavailable.`);
    if (history.omitted) limitations.push(`${label}: ${history.omitted} omitted.`);
  }
  return { events, limitations };
}

export function orderedCaseActivity(events: readonly ActivityRow[], type: CaseActivityType | 'All', oldestFirst: boolean) {
  // Stable source order is for display only when times tie. Undated records
  // always follow dated records, including when the direction changes.
  return events.filter(event => type === 'All' || event.type === type)
    .sort((a, b) => a.at === b.at ? 0 : !a.at ? 1 : !b.at ? -1 :
      (oldestFirst ? 1 : -1) * (Date.parse(a.at) - Date.parse(b.at)));
}
