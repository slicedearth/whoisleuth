import { buildCaseIncidentCoverage } from './case-object-coverage.mts';
import { latestObservationCohort } from '../evidence/latest-observations.mts';
import type { IncidentStage } from '../investigation/incident-sequence-review.mts';

type CoverageRow = ReturnType<typeof buildCaseIncidentCoverage>[number];

export function caseExposureObjectKey(row: CoverageRow): string {
  const object = row.responseObject;
  return JSON.stringify([object.kind, object.identifier, object.incidentTargetId]);
}

/** Temporary analyst-selected joins. Stage order, host similarity, and provider
 * acknowledgements cannot establish navigation or current customer exposure. */
export function buildCaseExposureRows(
  stages: readonly IncidentStage[],
  objects: readonly CoverageRow[],
  selections: ReadonlyMap<string, string>,
) {
  const byKey = new Map(objects.map(object => [caseExposureObjectKey(object), object]));
  return stages.map(stage => {
    const key = selections.get(stage.id);
    const object = key ? byKey.get(key) ?? null : null;
    const rechecks = latestObservationCohort(object?.reviews ?? [], row => row.observedAt);
    const responses = latestObservationCohort(object?.providerEvents ?? [], row => row.occurredAt);
    return {
      stage, object, selectionUnavailable: Boolean(key && !object),
      rechecks: rechecks.latest, recheckedAt: rechecks.observedAt,
      responseEvents: responses.latest, respondedAt: responses.observedAt,
    };
  });
}
