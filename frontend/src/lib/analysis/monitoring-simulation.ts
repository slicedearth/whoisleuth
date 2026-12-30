import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import { LOCAL_MONITOR_STALE_RUN_MS } from '../../../../packages/contracts/monitoring-plan.mts';
import { SCHEDULED_MONITOR_CYCLE_BUDGET } from '../../../../packages/contracts/scheduled-monitor-bounds.mts';
import { initialScheduler, type buildMonitoringPlan } from '../../../../packages/monitoring/monitoring-plan.mts';
import { selectScheduledMonitorTick, SCHEDULED_MONITOR_RETRY_DELAY_MS } from '../../../../packages/monitoring/scheduled-monitor-dispatcher.mts';
import { MAX_SCHEDULED_DOMAINS, type ScheduledMonitorState } from '../../../../packages/monitoring/scheduled-monitor-model.mts';

type Plan = ReturnType<typeof buildMonitoringPlan>;
export const simulationDays = [7, 30, 90] as const;
export const tickMinutes = [15, 30, 60, 360, 720, 1440] as const;
export type Scenario = Readonly<{ days: number; everyMinutes: number; outageDay: number; outageHours: number }>;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = HOUR * 24;
const { maxLookups, maxProcessedDeliveries } = SCHEDULED_MONITOR_CYCLE_BUDGET;
const at = (ms: number) => new Date(ms).toISOString();

export function simulationBlocker(plan: Plan): string | null {
  if (plan.pausedWatchlists.length) return 'Recover paused memberships before planning a local run.';
  if (!plan.targets.length || plan.targets.length > MAX_SCHEDULED_DOMAINS) return `Local runs need 1 to ${MAX_SCHEDULED_DOMAINS} distinct targets.`;
  if (plan.localLimits.maxLookupsPerDay < plan.targets.length) return 'Allow at least one daily attempt per distinct target.';
  const invalid = plan.targets.filter(item => canonicalRegistrableDomain(item.domain) !== item.domain);
  if (invalid.length) return `Local runs require exact registrable domains. Check ${invalid[0]!.domain}${invalid.length > 1 ? ' and ' + (invalid.length - 1) + ' others' : ''}.`;
  return null;
}

function validate({ days, everyMinutes, outageDay, outageHours }: Scenario) {
  if (!simulationDays.some(value => value === days) || !tickMinutes.some(value => value === everyMinutes)
    || !Number.isInteger(outageDay) || outageDay < 1 || outageDay > days
    || !Number.isInteger(outageHours) || outageHours < 0 || outageHours > (days - outageDay + 1) * 24) {
    throw new RangeError('Choose a supported interval and an interruption within the simulation window.');
  }
}

/** Only cursor movement is simulated. There are no requests, leases, results, evidence or durable state. */
function dispatch(state: ScheduledMonitorState, now: number) {
  const { run, expired, due } = selectScheduledMonitorTick(state, now, LOCAL_MONITOR_STALE_RUN_MS);
  if (expired) {
    state.watchlists.find(group => group.id === expired.watchlistId)!.nextRunAt = at(now + SCHEDULED_MONITOR_RETRY_DELAY_MS);
    state.activeRun = null;
  }
  const next = due[0];
  if (!run && next) {
    state.activeRun = {
      id: 'simulation', watchlistId: next.id, watchlistRevision: next.revision, cursor: 0,
      sources: next.sources, results: [], errorCount: 0, startedAt: at(now), updatedAt: at(now), lease: null,
    };
  }
  return expired;
}

/** A fresh local plan, due at UTC midnight. One attempt per member per cadence window is the comparison baseline. */
export function simulateMonitoring(plan: Plan, scenario: Scenario) {
  validate(scenario);
  const blocked = simulationBlocker(plan);
  if (blocked) throw new RangeError(blocked);
  const { days, everyMinutes, outageDay, outageHours } = scenario;
  const stop = days * DAY, outage = (outageDay - 1) * DAY, resume = outage + outageHours * HOUR;
  const state = initialScheduler(plan, at(0));
  const quota = plan.localLimits.maxLookupsPerDay;
  const daily = Array.from({ length: days }, (_, day) => ({
    day: day + 1, attempts: 0, offlineTicks: 0, quotaHeld: false, cycleHeld: false, missed: 0,
  }));
  const targets = plan.targets.map(({ domain, mode, intervalHours, priority, watchlists }) => ({
    domain, mode, intervalHours, priority, memberships: watchlists.length, attempts: 0, completed: 0,
    firstMinute: null as number | null, missed: 0, pending: false,
  }));
  const byName = new Map(targets.map(target => [target.domain, target]));
  const pending = new Map<string, number>();
  const covered = new Map(targets.map(target => [target.domain, new Set<number>()]));
  const recovering = new Set<string>();
  let interruptedGroups: number | null = null, recoveryMinutes: number | null = null, expiredAttempts = 0;
  for (let now = 0; now < stop; now += everyMinutes * MINUTE) {
    const day = daily[Math.floor(now / DAY)]!;
    if (now >= outage && now < resume) { day.offlineTicks++; continue; }
    if (outageHours && now >= resume && interruptedGroups === null) {
      for (const group of state.watchlists) if (Date.parse(group.nextRunAt!) <= resume) recovering.add(group.id);
      interruptedGroups = recovering.size;
      if (!interruptedGroups) recoveryMinutes = 0;
    }
    const limit = Math.min(quota - day.attempts, maxLookups);
    // Each invocation begins with a tick. A completed group enqueues another tick, even after the last attempt.
    let attempts = 0, tick = true;
    for (let delivery = 0; limit > 0 && delivery < maxProcessedDeliveries; delivery++) {
      if (tick) {
        if (dispatch(state, now)) { expiredAttempts += pending.size; pending.clear(); }
        tick = false;
        if (!state.activeRun) break;
        continue;
      }
      if (attempts >= limit) break;
      const run = state.activeRun!, source = run.sources[run.cursor]!, target = byName.get(source.domain)!;
      target.firstMinute ??= now / MINUTE;
      target.attempts++;
      attempts++;
      day.attempts++;
      pending.set(target.domain, Math.floor(now / (target.intervalHours * HOUR)));
      run.cursor++;
      run.updatedAt = at(now);
      if (run.cursor === run.sources.length) {
        const group = state.watchlists.find(item => item.id === run.watchlistId)!;
        for (const [domain, slot] of pending) {
          covered.get(domain)!.add(slot);
          byName.get(domain)!.completed++;
        }
        pending.clear();
        group.nextRunAt = at(now + group.intervalHours * HOUR);
        if (recovering.delete(group.id) && !recovering.size) recoveryMinutes = (now - resume) / MINUTE;
        state.activeRun = null;
        tick = true;
      }
    }
    if (state.watchlists.some(group => Date.parse(group.nextRunAt!) <= now)) {
      if (day.attempts === quota) day.quotaHeld = true;
      else day.cycleHeld = true;
    }
  }
  if (outageHours && interruptedGroups === null) {
    interruptedGroups = state.watchlists.filter(group => Date.parse(group.nextRunAt!) <= resume).length;
    if (!interruptedGroups) recoveryMinutes = 0;
  }
  let expected = 0, openSlots = 0;
  for (const target of targets) {
    const interval = target.intervalHours * HOUR;
    target.pending = pending.has(target.domain);
    for (let start = 0; start < stop; start += interval) {
      expected++;
      if (covered.get(target.domain)!.has(start / interval)) continue;
      if (start + interval > stop) { openSlots++; continue; }
      target.missed++;
      daily[Math.floor((start + interval - 1) / DAY)]!.missed++;
    }
  }
  return {
    expected, openSlots, daily, targets,
    missed: daily.reduce((count, day) => count + day.missed, 0),
    attempts: daily.reduce((count, day) => count + day.attempts, 0),
    completed: targets.reduce((count, target) => count + target.completed, 0),
    expiredAttempts, pendingAttempts: pending.size,
    interruptedGroups, recoveryMinutes,
    quotaDays: daily.filter(day => day.quotaHeld).length,
    cycleDays: daily.filter(day => day.cycleHeld).length,
    offlineTicks: daily.reduce((count, day) => count + day.offlineTicks, 0),
  };
}
