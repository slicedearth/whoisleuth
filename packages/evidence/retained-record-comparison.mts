import { canonicalArtifactJsonV2 } from './artifact-integrity.mts';

export type RetainedRecordChange = 'unchanged' | 'changed' | 'baseline_only' | 'comparison_only';
export type RetainedRecordChangeRow = Readonly<{
  key: string;
  field: string;
  recordId: string | null;
  order: boolean;
  state: RetainedRecordChange;
  baseline: unknown;
  comparison: unknown;
}>;

function identifiedRecords(value: unknown, identity: string): Map<string, unknown> | null {
  if (!Array.isArray(value)) return null;
  const records = new Map<string, unknown>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const id = (item as Record<string, unknown>)[identity];
    if (typeof id !== 'string' || !id || records.has(id)) return null;
    records.set(id, item);
  }
  return records;
}

/** Compare records already admitted and bounded by their respective owners. */
export function compareRetainedRecordFields(
  baseline: Readonly<Record<string, unknown>> | null,
  comparison: Readonly<Record<string, unknown>> | null,
  identityFor: (field: string) => string = () => 'id',
) {
  const rows: RetainedRecordChangeRow[] = [];
  const counts: Record<RetainedRecordChange, number> = { unchanged: 0, changed: 0, baseline_only: 0, comparison_only: 0 };
  if (!baseline && !comparison) return { state: 'unavailable' as const, rows, counts };
  const add = (field: string, recordId: string | null, left: unknown, right: unknown, order = false) => {
    const state = left === undefined ? 'comparison_only' : right === undefined ? 'baseline_only'
      : canonicalArtifactJsonV2(left) === canonicalArtifactJsonV2(right) ? 'unchanged' : 'changed';
    counts[state]++;
    rows.push({ key: JSON.stringify([field, order ? 'order' : 'value', recordId]), field, recordId, order,
      state, baseline: left, comparison: right });
  };
  for (const field of new Set([...Object.keys(baseline ?? {}), ...Object.keys(comparison ?? {})])) {
    const left = baseline?.[field], right = comparison?.[field];
    const identity = identityFor(field);
    const earlier = identifiedRecords(baseline ? left : [], identity);
    const later = identifiedRecords(comparison ? right : [], identity);
    if (earlier && later && (earlier.size || later.size)) {
      for (const id of new Set([...earlier.keys(), ...later.keys()])) add(field, id, earlier.get(id), later.get(id));
      const earlierOrder = [...earlier.keys()].filter(id => later.has(id));
      const laterOrder = [...later.keys()].filter(id => earlier.has(id));
      if (canonicalArtifactJsonV2(earlierOrder) !== canonicalArtifactJsonV2(laterOrder)) {
        add(field, null, earlierOrder, laterOrder, true);
      }
    } else add(field, null, left, right);
  }
  return { state: 'ready' as const, rows, counts };
}
