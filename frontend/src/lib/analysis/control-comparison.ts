import { CONTAINMENT_CANNOT_TEST_REASONS, type ContainmentRehearsal } from '../../../../packages/cases/case-containment-rehearsal.mts';

export const changeNames = {
  collateral:'Newly matched legitimate reference', lost:'Lost incident coverage',
  unknown:'Not testable under both rules', gained:'New incident coverage',
  released:'Legitimate reference no longer matched', same:'Still matched', miss:'Still unmatched',
};
type Input = ContainmentRehearsal['inputs'][number];
function category(a: Input, b: Input): keyof typeof changeNames {
  if (a.outcome === 'cannot_test' || b.outcome === 'cannot_test') return 'unknown';
  if (a.outcome === b.outcome) return a.outcome === 'matches' ? 'same' : 'miss';
  if (a.role === 'reported') return b.outcome === 'matches' ? 'gained' : 'lost';
  return b.outcome === 'matches' ? 'collateral' : 'released';
}
function explain(report: ContainmentRehearsal, row: Input) {
  const rule = report.control;
  return [rule.layer, rule.scope, row.outcome].map(value => value?.replaceAll('_',' ') ?? 'unknown').join(' · ') +
    (row.reason ? ': ' + CONTAINMENT_CANNOT_TEST_REASONS[row.reason] : '');
}

/** Both reports are freshly evaluated from one selection, never imported verdicts. */
export function compareControls(first: ContainmentRehearsal, next: ContainmentRehearsal) {
  const groups = new Map<keyof typeof changeNames,{id:string; before:string; after:string}[]>();
  if (first.inputs.length !== next.inputs.length) throw new TypeError('Keep the same rehearsal inputs.');
  first.inputs.forEach((a,i) => {
    const b = next.inputs[i]!;
    if (a.id !== b.id || a.role !== b.role || a.host !== b.host || a.port !== b.port || a.scheme !== b.scheme ||
      a.pathDigest !== b.pathDigest || a.objectDigest !== b.objectDigest) throw new TypeError('Keep the same rehearsal inputs.');
    const key = category(a,b), rows = groups.get(key) ?? [];
    rows.push({id:a.id, before:explain(first,a), after:explain(next,b)});
    groups.set(key, rows);
  });
  return (Object.keys(changeNames) as (keyof typeof changeNames)[]).map(key => ({
    key,label:changeNames[key],examples:groups.get(key) ?? [],
  }));
}
