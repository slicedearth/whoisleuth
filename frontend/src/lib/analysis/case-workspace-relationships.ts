import type { CaseRecord } from './case-model.ts';
import { currentCaseEvidence } from '../../../../packages/cases/case-evidence-model.mts';
import { buildCaseRelationships } from '../../../../packages/relationships/case-relationships.mts';

/** The compact comparison takes one snapshot per domain. Do not let input
 * order choose an incident or break a tie between latest observations. */
export function caseWorkspaceRelationships(records: readonly CaseRecord[], selectedId: string) {
  const counts = new Map<string, number>();
  for (const item of records) counts.set(item.domain, (counts.get(item.domain) ?? 0) + 1);
  let incomplete = false;
  const eligible = records.flatMap(item => {
    if (!item.evidenceHistory.length) return [];
    const { snapshot } = currentCaseEvidence(item);
    if (!snapshot || (item.id !== selectedId && counts.get(item.domain) !== 1)) {
      incomplete = true;
      return [];
    }
    return [{ id: item.id, domain: item.domain, evidenceHistory: [snapshot] }];
  });
  const summary = buildCaseRelationships(eligible);
  if (incomplete) {
    summary.truncated = true;
    summary.limitations.push('Some Cases had no unique latest capture or shared a domain with another incident. Only the selected incident can represent its own domain.');
  }
  return summary;
}
