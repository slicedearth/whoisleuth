import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareLocalMonitorState, runLocalMonitorTick } from '../cli/local-monitor.mts';
import { simulateMonitoring, simulationBlocker } from '../frontend/src/lib/analysis/monitoring-simulation.ts';
import { MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_VERSION } from '../packages/contracts/monitoring-plan.mts';
import { buildMonitoringPlan } from '../packages/monitoring/monitoring-plan.mts';

const start = '2026-11-01T00:00:00.000Z';
const scenario = { days: 7, everyMinutes: 60, outageDay: 2, outageHours: 0 };
const entry = (...names: string[]) => ({ results: names.map(domain => ({ domain, availability: 'registered', observedAt: start })) });
const plan = (lists: unknown, changes = {}) => buildMonitoringPlan({
  schema: MONITORING_PLAN_INPUT_SCHEMA, version: MONITORING_PLAN_VERSION,
  purpose: 'registration', intervalHours: 24, watchlists: lists, ...changes,
}, start);

test('one active target in two lists occupies one slot; a UTC quota can prevent three checks per day', () => {
  const selected = { First: entry('one.test'), Second: entry('one.test') };
  const normal = simulateMonitoring(plan(selected), scenario);
  assert.deepEqual([normal.expected, normal.completed, normal.missed, normal.targets[0]?.memberships], [7, 7, 0, 2]);
  const limited = simulateMonitoring(plan(selected, { intervalHours: 6, maxLookupsPerDay: 1 }), scenario);
  assert.deepEqual([limited.expected, limited.completed, limited.quotaDays, limited.cycleDays, limited.missed], [28, 7, 7, 0, 21]);
  assert.ok(limited.daily.every(row => row.attempts === 1 && row.missed === 3));
});

test('no retrospective checks are invented during downtime; observed recovery waits for an invocation', () => {
  const selected = plan({ First: entry('one.test') });
  const after = simulateMonitoring(selected, { ...scenario, everyMinutes: 720, outageHours: 6 });
  assert.deepEqual([after.interruptedGroups, after.recoveryMinutes, after.offlineTicks], [1, 360, 1]);
  const outage = simulateMonitoring(selected, { ...scenario, outageHours: 48 });
  assert.deepEqual([outage.missed, outage.completed, outage.attempts, outage.recoveryMinutes], [2, 5, 5, 0]);
  const stillDown = simulateMonitoring(selected, { ...scenario, outageDay: 1, outageHours: 168 });
  assert.deepEqual([stillDown.missed, stillDown.completed, stillDown.recoveryMinutes], [7, 0, null]);
  const weekly = plan({ First: entry('weekly.test') }, { intervalHours: 168 });
  const open = simulateMonitoring(weekly, { ...scenario, days: 30, outageDay: 29, outageHours: 48 });
  assert.deepEqual([open.expected, open.completed, open.openSlots, open.missed], [5, 4, 1, 0]);
  assert.equal(simulateMonitoring(weekly, { ...scenario, days: 90 }).completed, 13);
});

test('the same fixture in the real local scheduler and the projection resumes, expires and orders due groups alike', async () => {
  const configuration = plan({ First: entry('first.test', 'second.test', 'third.test', 'fourth.test') }, { targetPolicies: [
    { domain: 'second.test', purpose: 'registration', intervalHours: 24, priority: 'p1' },
    { domain: 'third.test', purpose: 'registration', intervalHours: 24, priority: 'p2' },
    { domain: 'fourth.test', purpose: 'configuration', intervalHours: 168, priority: 'p4' },
  ] });
  const original = structuredClone(configuration);
  const forecast = simulateMonitoring(configuration, { ...scenario, everyMinutes: 1440, outageHours: 24 });
  assert.deepEqual(configuration, original);
  assert.deepEqual([forecast.expiredAttempts, forecast.pendingAttempts, forecast.interruptedGroups, forecast.recoveryMinutes], [2, 0, 2, 2880]);
  const calls: string[] = [];
  let state = await prepareLocalMonitorState(configuration, null, start);
  for (let day = 0; day < 7; day++) {
    if (day === 1) continue;
    const time = new Date(Date.parse(start) + day * 86_400_000).toISOString();
    const before = calls.length;
    const tick = await runLocalMonitorTick({
      plan: configuration, state, now: () => time, persist: async () => {},
      lookup: async query => {
        calls.push(query.value);
        return { observedAt: time, availability: { state: 'registered' }, diagnostics: { rdap: { status: 'success' } } };
      },
    });
    state = tick.state;
    assert.equal(forecast.daily[day]!.attempts, calls.length - before);
  }
  assert.deepEqual(calls, ['second.test', 'third.test', 'fourth.test', 'second.test', 'third.test',
    'first.test', 'second.test', 'third.test', 'first.test']);
  assert.equal(forecast.attempts, calls.length);
  for (const row of forecast.targets) {
    assert.equal(row.attempts, calls.filter(domain => domain === row.domain).length);
    const list = state.scheduler.watchlists.find(item => item.sources.some(source => source.domain === row.domain))!;
    // The undated seed event marks membership, not a completed check.
    assert.equal(row.completed, list.entry.history.filter(event => event.checkedAt !== null).length);
  }
  assert.deepEqual([forecast.targets.find(item => item.domain === 'first.test')!.firstMinute,
    forecast.targets.find(item => item.domain === 'third.test')!.firstMinute], [4 * 1440, 0]);
});

test('the projection withholds invalid plans and distinguishes unfinished attempts from published checks', () => {
  const two = { Team: entry('one.test', 'two.test') };
  for (const rejected of [plan({}), plan(two, { maxLookupsPerDay: 1 }), plan({ Host: entry('child.one.test') }),
    plan({ Large: entry(...Array.from({ length: 101 }, (_, i) => 'item-' + i + '.test')) })]) {
    assert.ok(simulationBlocker(rejected));
    assert.throws(() => simulateMonitoring(rejected, scenario), RangeError);
  }
  for (const invalid of [{ days: 365 }, { everyMinutes: 0 }, { outageHours: NaN }, { outageDay: 0 }, { outageDay: 7, outageHours: 25 }]) {
    assert.throws(() => simulateMonitoring(plan(two), { ...scenario, ...invalid }), RangeError);
  }
  const busy = simulateMonitoring(plan({ Team: entry('one.test', 'two.test', 'three.test') }), { ...scenario, everyMinutes: 1440 });
  assert.deepEqual([busy.completed, busy.pendingAttempts, busy.missed, busy.attempts], [9, 2, 12, 11]);
  assert.equal(busy.cycleDays, 4);
});

test('at capacity, each slot and attempt is accounted for across all eight cadence and mode groups', () => {
  const domains = Array.from({ length: 100 }, (_, i) => 'member-' + i + '.test');
  const selected = plan({ First: entry(...domains), Overlap: entry(...domains) }, {
    maxLookupsPerDay: 170,
    targetPolicies: domains.map((domain, i) => ({ domain, purpose: i % 8 < 4 ? 'registration' : 'configuration',
      intervalHours: [6, 12, 24, 168][i % 4], priority: i % 3 === 0 ? 'p1' : 'p4' })),
  });
  const result = simulateMonitoring(selected, { days: 90, everyMinutes: 15, outageDay: 40, outageHours: 72 });
  assert.equal(result.expected, 25 * (360 + 180 + 90 + 13));
  assert.equal(result.expected, result.completed + result.missed + result.openSlots);
  assert.equal(result.attempts, result.completed + result.pendingAttempts + result.expiredAttempts);
  assert.equal(result.offlineTicks, 288);
  assert.ok(result.daily.every(row => row.attempts <= 170));
  assert.equal(result.daily.filter(row => row.attempts === 0).length, 3);
});
