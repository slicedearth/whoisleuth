import {
  MAX_MONITOR_BENCHMARK_ACTION_MS, MONITOR_BENCHMARK_TARGET_MS, nearestRank,
  type MonitorBenchmarkSample,
} from './monitor-performance-benchmark.mts';

/** Each visit starts with a fresh profile. These are local review budgets, not CI assertions. */
export const MAX_VISITS = 20;
export const DEFAULT_VISIT_MS = 180_000;
export const MAX_VISIT_SECONDS = 360;
const interaction = MONITOR_BENCHMARK_TARGET_MS;
const budgets = {
  preview: { label: 'Unlock backup to review', ms: 3_000, input: true },
  merge: { label: 'Add selected data', ms: 5_000, input: true },
  open: { label: 'Open locked workspace', ms: 1_000, input: false },
  unlock: { label: 'Unlock to populated Cases', ms: 2_000, input: true },
  importVerified: { label: 'Import through readback', ms: 12_000, input: false },
  firstCase: { label: 'Open first Case', ms: interaction, input: true },
  switchCase: { label: 'Switch to another Case', ms: interaction, input: true },
  save: { label: 'Save encrypted Case edit', ms: 1_500, input: true },
  saveVerified: { label: 'Save through readback', ms: 6_000, input: false },
  lookup: { label: 'Render populated Lookup', ms: interaction, input: true },
} as const;

type Phase = keyof typeof budgets;
const phases = Object.keys(budgets) as Phase[];
type Draw = Pick<MonitorBenchmarkSample, 'result' | 'acknowledged' | 'settled' | 'offScreen' | 'longestGap'>;
export type WorkspaceVisit = {
  [K in Phase]: typeof budgets[K]['input'] extends true ? Draw : number;
};

const positive = (ms: number, limit = MAX_MONITOR_BENCHMARK_ACTION_MS) => Number.isFinite(ms) && ms > 0 && ms <= limit;
function validDraw(value: Draw | number): boolean {
  return typeof value === 'object' && value !== null && positive(value.result) && typeof value.offScreen === 'boolean'
    && positive(value.settled) && value.settled >= value.result
    && Number.isFinite(value.longestGap) && value.longestGap >= 0 && value.longestGap <= MAX_MONITOR_BENCHMARK_ACTION_MS
    && (value.acknowledged === null || (positive(value.acknowledged) && value.acknowledged <= value.settled));
}

/** Never substitute acknowledgement, a neighbouring phase or an earlier visit for an absent result. */
export function checkWorkspaceVisit(visit: WorkspaceVisit, visitLimitMs = DEFAULT_VISIT_MS): void {
  for (const phase of phases) {
    const value = visit[phase];
    const valid = budgets[phase].input ? validDraw(value) : typeof value === 'number' && positive(value, visitLimitMs);
    if (!valid) throw new Error(`Missing or inconsistent time for ${budgets[phase].label}.`);
  }
  if (visit.importVerified < visit.preview.result + visit.merge.result + visit.open + visit.unlock.result
    || visit.saveVerified < visit.save.result) throw new Error('Readback ended before its actions completed.');
}

/** Each review budget is per visit. A median or a fast acknowledgement must not hide an outlier. */
export function workspaceSummary(requested: number, visits: readonly WorkspaceVisit[], pageErrors: number,
  stopped: string | null, visitLimitMs = DEFAULT_VISIT_MS) {
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > MAX_VISITS || visits.length > requested) {
    throw new Error('Invalid number of workspace visits.');
  }
  for (const visit of visits) checkWorkspaceVisit(visit, visitLimitMs);
  const complete = requested === visits.length && pageErrors === 0 && stopped === null;
  const rows = phases.map(phase => {
    const { label, ms } = budgets[phase];
    const values = visits.map(visit => visit[phase]);
    const times = values.map(value => typeof value === 'number' ? value : value.result);
    const draws = values.filter((value): value is Draw => typeof value !== 'number');
    return {
      phase, label, budgetMs: ms, overBudget: times.length ? times.filter(value => value > ms).length : null,
      offScreen: draws.length ? draws.filter(value => value.offScreen).length : null,
      interactionMisses: draws.length ? draws.filter(value => value.offScreen || value.result > interaction).length : null,
      p50: times.length ? nearestRank(times, 0.5) : null, p95: times.length ? nearestRank(times, 0.95) : null,
      max: times.length ? Math.max(...times) : null,
    };
  });
  return { complete, requested, completed: visits.length, pageErrors, stopped, visitLimitMs, interactionMs: interaction, rows };
}
