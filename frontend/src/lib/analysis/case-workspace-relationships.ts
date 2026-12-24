import type { CaseRecord } from './case-model.ts';
import { buildCaseRelationships } from '../../../../packages/relationships/case-relationships.mts';

/** The compact comparison takes one snapshot per domain. Do not let input
 * order choose an incident or break a tie between latest observations. */
export function caseWorkspaceRelationships(records: readonly CaseRecord[], selectedId: string) {
  return buildCaseRelationships(records, selectedId);
}
