import { observedObjectAtHorizon } from '../../../../packages/cases/case-response-outcomes.mts';
import { isCaseDeliveryEvent } from '../../../../packages/cases/case-packet-correction.mts';
import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
import type { CaseResponseObject } from '../../../../packages/cases/case-response-object.mts';

export function followUpCohort(records:readonly CaseRecord[], window:{startTime:number|null;endTime:number}, hours:number) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 8760) throw new TypeError('Select 1 to 8760 hours.');
  const counts = {pending:0, missing:0, early:0, unobservable:0, notReproduced:0, observed:0, returned:0};
  let eligible = 0, unscoped = 0;
  for (const record of records) {
    const objects = new Map<string,{object:CaseResponseObject; start:number; limited:boolean}>();
    for (const action of record.actions) for (const event of action.history) {
      if (!event.applied || !isCaseDeliveryEvent(event)) continue;
      const start = Date.parse(event.occurredAt);
      if (!Number.isFinite(start) || start > window.endTime || window.startTime !== null && start < window.startTime) continue;
      // The action's objects can change after a submission, so they never stand in for a scope it did not record.
      const selected = (event.responseObjects ?? []).filter(item => !!item.incidentTargetId);
      if (!selected.length) unscoped++;
      for (const object of selected) {
        const id = JSON.stringify([object.kind,object.identifier,object.incidentTargetId]);
        const previous = objects.get(id);
        objects.set(id,{object, start:Math.min(previous?.start ?? start,start), limited:action.historyOmitted > 0 || !!previous?.limited});
      }
    }
    eligible += objects.size;
    for (const {object,start,limited} of objects.values()) {
      const due = start + hours*3600000;
      const status = limited && due <= window.endTime ? 'unobservable' : observedObjectAtHorizon(record,object,start,due,window.endTime);
      counts[status]++;
    }
  }
  return {eligible, due:eligible-counts.pending, unscoped, counts,
    unresolved:counts.missing+counts.early+counts.unobservable};
}
