import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { buildMonitoringPlan, reviewMonitoringCapacity } from '../packages/monitoring/monitoring-plan.mts';
import { LOCAL_MONITOR_STATE_VERSION, MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_VERSION } from '../packages/contracts/monitoring-plan.mts';
import { normalizeWatchlistEntry, watchlistOutstanding } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview } from '../packages/workspace/watchlist-outstanding.mts';
import { conditionEvidence, reviewWatchConditions } from '../packages/workspace/watch-condition-review.mts';
import { applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistStore, packWatchlistStore, planWatchlistUpdate, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { runCli } from '../cli/runner.mts';
import { parseCliArguments } from '../cli/arguments.mts';
import { CliUsageError } from '../cli/errors.mts';
import { readdirSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { cliInvocationNetworkEffect } from '../cli/command-reference.mts';
import { deferred } from './deferred.mts';

const AT = '2026-11-01T00:00:00.000Z';
const selection = (watchlists: unknown, overrides = {}) => ({ schema: MONITORING_PLAN_INPUT_SCHEMA,
  version: MONITORING_PLAN_VERSION, watchlists, purpose: 'registration', intervalHours: 24, ...overrides });
function entry(domains: string[], priority = 'p3') {
  return normalizeWatchlistEntry({ results: domains.map(domain => ({ domain, scanDepth: 'fast', availability: 'registered' })),
    domainMetadata: domains.map(domain => ({ domain, contexts: [{ brandProfileId: null, priority,
      changedAt: AT, reviewDueAt: null, reason: 'Private analyst reason must not enter a planning report' }] })) });
}

test('plans exact active membership and compatible overlaps without copying private context', () => {
  const source = buildWatchlistExport({ First: entry(['alpha.example', 'beta.example']), Second: entry(['beta.example'], 'p1') }, AT);
  const original = structuredClone(source);
  const result = buildMonitoringPlan(selection(source), AT);
  assert.deepEqual(result.targets.map(target => target.domain), ['alpha.example', 'beta.example']);
  assert.equal(result.counts.watchlistMemberships, 3);
  assert.equal(result.counts.sharedMemberships, 1);
  assert.equal(result.counts.plannedLookupsPerWeek, 14);
  assert.deepEqual(result.targets[1]?.priorities, ['p1', 'p3']);
  assert.deepEqual(result.sources, ['rdap', 'domain_evidence']);
  assert.deepEqual(result.estimates, { networkRequests: null, storageBytes: null, cost: null });
  assert.equal(JSON.stringify(result).includes('Private analyst reason'), false);
  assert.equal(result.networkRequestsMade, false);
  assert.equal(result.changesSchedules, false);
  assert.deepEqual(source, original);
});

test('keeps requested purpose, cadence and review priority independent', () => {
  const ordinary = buildMonitoringPlan(selection({ One: entry(['alpha.example'], 'p4') }), AT);
  const urgent = buildMonitoringPlan(selection({ One: entry(['alpha.example'], 'p1') }), AT);
  assert.equal(ordinary.mode, urgent.mode);
  assert.equal(ordinary.intervalHours, urgent.intervalHours);
  assert.equal(ordinary.counts.plannedLookupsPerWeek, urgent.counts.plannedLookupsPerWeek);
  const deeper = buildMonitoringPlan(selection({ One: entry(['alpha.example']) }, { purpose: 'configuration', intervalHours: 6 }), AT);
  assert.equal(deeper.mode, 'deep');
  assert.ok(deeper.sources.includes('whois'));
  assert.equal(deeper.counts.plannedLookupsPerWeek, 28);
  assert.equal(deeper.execution.hosted.collectionModeCompatible, false);
  assert.equal(deeper.execution.hosted.enabledByPlan, false);
});

test('includes selected candidates without inventing observations and excludes historical-only targets', () => {
  const value = entry(['alpha.example']);
  value.baseline.push(...entry(['historical.example']).results);
  value.domainMetadata.push({ domain: 'candidate.example', candidate: null, contexts: [] });
  const result = buildMonitoringPlan(selection({ One: value }), AT);
  assert.deepEqual(result.targets.map(target => target.domain), ['alpha.example', 'candidate.example']);
  assert.equal(result.counts.withoutRetainedObservation, 1);
  assert.equal(result.targets[1]?.hasRetainedObservation, false);
  assert.equal(result.execution.hosted.targetCountWithinCapacity, true);
});

test('rejects unsupported planning inputs rather than enabling a schedule', () => {
  assert.throws(() => buildMonitoringPlan(selection({}, { version: 99 }), AT), TypeError);
  assert.throws(() => buildMonitoringPlan(selection({}, { intervalHours: 1 }), AT), TypeError);
  assert.throws(() => buildMonitoringPlan(selection({}, { purpose: 'paid-provider' }), AT), TypeError);
  assert.throws(() => buildMonitoringPlan(selection({ schema: 'whoisleuth.watchlists', version: 99, watchlists: {} }), AT), /unsupported/iu);
  assert.equal(buildMonitoringPlan(selection({}), AT).counts.plannedLookupsPerWeek, 0);
});

test('the production CLI reviews the same local plan with valid JSON and quiet output', async () => {
  const source = JSON.stringify(selection(buildWatchlistExport({ One: entry(['alpha.example']) }, AT)));
  let stdout = '', stderr = '', requests = 0;
  const dependencies = { readArtifactInput: () => source, now: () => AT,
    stdout: { write: (value: string) => { stdout += value; } }, stderr: { write: (value: string) => { stderr += value; } },
    runUnifiedLookup: async () => { requests++; throw new Error('No collection is permitted'); } };
  assert.equal(await runCli(['review-evidence', 'plan.json', '--json'], dependencies), 0);
  const report = JSON.parse(stdout);
  assert.equal(report.kind, 'monitoring_plan');
  assert.equal(report.result.counts.plannedLookupsPerWeek, 7);
  assert.equal(report.result.networkRequestsMade, false);
  assert.equal(requests, 0);
  assert.equal(stderr, '');
  stdout = '';
  assert.equal(await runCli(['review-evidence', 'plan.json'], dependencies), 0);
  assert.match(stdout, /Nominal recurring attempts per day: 1.*Weekly checks: 0/u);
  assert.doesNotMatch(stdout, /shortfall/u);
  stdout = '';
  assert.equal(await runCli(['review-evidence', 'plan.json', '--quiet'], dependencies), 0);
  assert.equal(stdout, '');
  assert.equal(requests, 0);
});

test('nominal capacity distinguishes recurring shortfall from a weekly alignment peak', () => {
  const watchlists = { One: entry(['regular.example', 'weekly.example']), Two: entry(['weekly.example']) };
  const targetPolicies = [{ domain: 'weekly.example', purpose: 'registration', intervalHours: 168, priority: 'p3' }];
  const mixed = buildMonitoringPlan(selection(watchlists, { intervalHours: 6, maxLookupsPerDay: 4, targetPolicies }), AT);
  assert.equal(mixed.counts.plannedLookupsPerWeek, 29);
  const review = reviewMonitoringCapacity(mixed);
  assert.equal(review.recurringDaily, 4);
  assert.equal(review.weeklyTargets, 1);
  assert.equal(review.weeklyShortfall, 1);
  assert.equal(review.alignedDayShortfall, 1);

  const adequateWeek = buildMonitoringPlan(selection(watchlists, { intervalHours: 12, maxLookupsPerDay: 3, targetPolicies: [
    ...targetPolicies, { domain: 'regular.example', purpose: 'registration', intervalHours: 24, priority: 'p3' },
  ] }), AT);
  assert.equal(reviewMonitoringCapacity(adequateWeek).weeklyShortfall, 0);
  const weeklyOnly = buildMonitoringPlan(selection(watchlists, { intervalHours: 168, maxLookupsPerDay: 1 }), AT);
  assert.equal(reviewMonitoringCapacity(weeklyOnly).weeklyShortfall, 0);
  assert.equal(reviewMonitoringCapacity(weeklyOnly).alignedDayShortfall, 1);
});

test('per-domain purpose, cadence and priority remain independent and version-1 plans keep their defaults', () => {
  const source = { One: entry(['alpha.example', 'beta.example']) };
  const plan = buildMonitoringPlan(selection(source, { targetPolicies: [{ domain: 'beta.example', purpose: 'configuration', intervalHours: 6, priority: 'p1' }] }), AT);
  assert.deepEqual(plan.targets.map(({ domain, mode, intervalHours, priority }) => ({ domain, mode, intervalHours, priority })), [
    { domain: 'alpha.example', mode: 'fast', intervalHours: 24, priority: 'p3' },
    { domain: 'beta.example', mode: 'deep', intervalHours: 6, priority: 'p1' },
  ]);
  assert.equal(plan.counts.plannedLookupsPerWeek, 35);
  assert.equal(plan.counts.checksPerTargetPerWeek, null);
  const historical = buildMonitoringPlan({ ...selection(source), version: 1 }, AT);
  assert.ok(historical.targets.every(target => target.mode === 'fast' && target.intervalHours === 24));
  assert.throws(() => buildMonitoringPlan(selection(source, { targetPolicies: [{ domain: 'absent.example', purpose: 'registration', intervalHours: 24, priority: 'p1' }] }), AT));
  assert.throws(() => buildMonitoringPlan({ ...selection(source), version: 1, targetPolicies: [] }, AT));
});

async function localHarness(t: TestContext, input: unknown, initialTime = AT) {
  const root = await mkdtemp(join(tmpdir(), 'whoisleuth-local-monitor-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plan = join(root, 'plan.json'), state = join(root, 'state.json');
  await writeFile(plan, JSON.stringify(input), { mode: 0o600 });
  let now = initialTime, stdout = '', stderr = '';
  const calls: Array<{ domain: string; fast: boolean | undefined }> = [];
  const healthy = async () => ({ availability: { state: 'registered', nameservers: ['ns.example'], hasMx: true, hasSpf: false, hasDmarc: true,
    activityStatus: 'active', pageTitle: 'Selected website', hasPasswordField: true, hasExternalPasswordForm: false,
    webCollectionQuality: capturedWebCollectionQuality('complete', 'complete'), ignoredPrivateField: 'not retained' }, diagnostics: { rdap: { status: 'success' } } });
  let collect: (domain: string) => Promise<unknown> = healthy;
  return { plan, state, root, calls, healthy, now: () => now, stderr: () => stderr, advance: (hours: number) => { now = new Date(Date.parse(now) + hours * 3_600_000).toISOString(); },
    setCollect: (callback: typeof collect) => { collect = callback; },
    async run(extra: string[] = [], signal?: AbortSignal, statePath = state) {
      stdout = ''; stderr = '';
      const code = await runCli(['monitor-tick', plan, '--state', statePath, '--json', ...extra], { now: () => now,
        ...(signal ? { signal } : {}), stdout: { write: value => { stdout += value; } }, stderr: { write: value => { stderr += value; } },
        runUnifiedLookup: async (target, options) => { calls.push({ domain: target.value, fast: options?.fast }); return collect(target.value) as never; } });
      return { code, stdout, stderr };
    },
    async review(extra: string[] = []) {
      stdout = ''; stderr = '';
      const code = await runCli(['monitor-review', state, ...extra], { now: () => now,
        stdout: { write: value => { stdout += value; } }, stderr: { write: value => { stderr += value; } },
        runUnifiedLookup: async () => { throw new Error('A review makes no request'); } });
      return { code, stdout, stderr };
    }, readState: async () => JSON.parse(await readFile(state, 'utf8')) };
}

test('a large list with many waiting changes is planned from its saved form, within the same limits', async t => {
  const saved = (count: number) => {
    let lists: WatchlistCollection = {};
    for (let hour = 0; hour < 3; hour++) {
      const present = hour % 2 === 1, checkedAt = `2026-10-01T0${hour}:00:00.000Z`;
      const rows = Array.from({ length: count }, (_, index) => ({ domain: `d${index}.example`, scanDepth: 'deep', availability: 'registered',
        observedAt: checkedAt, hasMx: present, hasSpf: present, hasDmarc: present, mutationTypes: [] } as const));
      lists = applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, 'Review', rows, 'deep', 'merge'), checkedAt).watchlists;
    }
    return lists;
  };
  const large = saved(2_000);
  assert.throws(() => buildMonitoringPlan(selection(large), AT), /node ceiling/u, 'the reader does not accept more records than before');
  const plan = selection(packWatchlistStore(large));
  assert.equal(buildMonitoringPlan(plan, AT).counts.distinctTargets, 2_000);
  const refused = await localHarness(t, plan);
  const result = await refused.run(['--approve-network']);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /1–100 active targets/u);
  assert.deepEqual(refused.calls, []);

  const h = await localHarness(t, selection(packWatchlistStore(saved(100))));
  const preview = await h.run();
  assert.equal(preview.code, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout).counts.distinctTargets, 100);
});

test('plans and approved ticks reject lossy membership without disabling local recovery', async t => {
  const first = entry(['alpha.example']), last = entry(['beta.example']);
  const hundred = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`Watch ${i}`, first]));
  assert.equal(buildMonitoringPlan(selection(hundred), AT).counts.watchlistMemberships, 100);
  for (const watchlists of [
    { ...hundred, Extra: last },
    { Review: first, ' Review ': last },
    { Review: first, review: last },
    { Review: first, Invalid: { results: null } },
    { Review: first, Other: { results: [{ domain: 'invalid' }] } },
    { Review: first, Other: { results: [...last.results, ...last.results] } },
    { Review: first, Other: { results: [], domainMetadata: [{ domain: 'invalid' }] } },
  ]) {
    const source = { schema: 'whoisleuth.watchlists', version: 6, watchlists };
    assert.ok(Object.keys(normalizeWatchlistStore(source).watchlists).length);
    const input = selection(source);
    assert.throws(() => buildMonitoringPlan(input, AT), /watchlist/i);
    const h = await localHarness(t, input);
    const result = await h.run(['--approve-network']);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /watchlist/i);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(await readdir(h.root), ['plan.json']);
  }
});

test('the real command previews without requests and executes resumable priority-ordered compact evidence', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example', 'gamma.example']) }, { purpose: 'configuration',
    targetPolicies: [{ domain: 'gamma.example', purpose: 'configuration', intervalHours: 24, priority: 'p1' }] }));
  assert.equal((await h.run()).code, 0);
  const planBytes = await readFile(h.plan);
  assert.equal((await h.run(['--output', h.plan, '--force'])).code, 2);
  assert.deepEqual(await readFile(h.plan), planBytes);
  assert.deepEqual(await readdir(h.root), ['plan.json']);
  assert.equal(h.calls.length, 0);
  assert.equal(cliInvocationNetworkEffect('monitor-tick', [h.plan]), 'offline');
  assert.equal(cliInvocationNetworkEffect('monitor-tick', [h.plan, '--approve-network']), 'network');
  const first = await h.run(['--approve-network']);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(h.calls, [{ domain: 'gamma.example', fast: false }, { domain: 'alpha.example', fast: false }]);
  assert.equal((await h.readState()).scheduler.activeRun.cursor, 2);
  assert.equal((await h.readState()).quota.attempts, 2);
  h.advance(24);
  const second = await h.run(['--approve-network']);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(h.calls.at(-1)?.domain, 'beta.example');
  const stored = await h.readState(), exported = JSON.parse(second.stdout);
  assert.equal(stored.scheduler.activeRun, null);
  assert.equal(stored.scheduler.watchlists[0].entry.history.at(-1).mode, 'deep');
  assert.equal(stored.quota.attempts, 1);
  assert.equal(stored.scheduler.watchlists[0].entry.results[0].hasPasswordField, true);
  assert.equal(stored.scheduler.watchlists[0].entry.results[0].hasExternalPasswordForm, undefined);
  assert.equal(stored.scheduler.watchlists[0].entry.results[0].riskScore, null);
  assert.equal(Object.values(normalizeWatchlistStore(exported).watchlists)[0]!.results.length, 3);
  assert.equal(JSON.stringify(stored).includes('not retained'), false);
  assert.equal((await h.run(['--approve-network', '--quiet'])).stdout, '');
  assert.equal(h.calls.length, 3);
  assert.deepEqual((await readdir(h.root)).sort(), ['plan.json', 'state.json']);
  assert.notEqual((await h.run(['--approve-network', '--output', h.state, '--force'])).code, 0);
  assert.equal(h.calls.length, 3);
});

test('state preview uses dispatch and quota rules without touching the saved file or collecting', async t => {
  const h = await localHarness(t, selection({ Private: entry(['alpha.example', 'beta.example', 'gamma.example']) }, { maxLookupsPerDay: 3 }));
  const preview = async () => {
    const before = await readFile(h.state, 'utf8'), attempts = h.calls.length;
    const run = await h.run(['--preview-state']);
    assert.equal(run.code, 0, run.stderr);
    assert.doesNotMatch(run.stdout, /alpha\.example|beta\.example|gamma\.example|example-lease|Private/u);
    assert.equal(h.calls.length, attempts);
    assert.equal(await readFile(h.state, 'utf8'), before);
    assert.deepEqual((await readdir(h.root)).sort(), ['plan.json', 'state.json']);
    return JSON.parse(run.stdout);
  };
  assert.notEqual((await h.run(['--preview-state'])).code, 0, 'the preview must not initialise a missing file');
  assert.deepEqual(await readdir(h.root), ['plan.json']);
  assert.throws(() => parseCliArguments(['monitor-tick', h.plan, '--preview-state']), CliUsageError);
  assert.throws(() => parseCliArguments(['monitor-tick', h.plan, '--preview-state', '--state', h.state, '--approve-network']), CliUsageError);
  assert.throws(() => parseCliArguments(['monitor-tick', h.plan, '--preview-state', '--state', h.state, '--output', h.state]), CliUsageError);
  assert.equal((await h.run(['--approve-network'])).code, 0);

  const incomplete = await readFile(h.state, 'utf8');
  const result = await preview();
  assert.equal(result.next.action, 'resume');
  assert.equal(result.groups[0].remainingInRun, 1);
  assert.equal(result.quota.remaining, 1);
  const leased = JSON.parse(incomplete);
  const leaseId = 'example-lease-cursor';
  leased.scheduler.activeRun.lease = { token: leaseId, cursor: 2, expiresAt: '2026-11-01T00:01:15.000Z' };
  leased.scheduler.watchlists[0].status = 'running';
  await writeFile(h.state, JSON.stringify(leased));
  assert.equal((await preview()).next.action, 'active_lease');
  h.advance(1);
  assert.equal((await preview()).next.action, 'resume');

  assert.equal((await h.run(['--approve-network'])).code, 0);
  assert.equal(h.calls.at(-1)?.domain, 'gamma.example');
  assert.equal((await preview()).next.action, 'daily_quota');
  h.advance(24);
  assert.equal((await preview()).next.action, 'start');

  await writeFile(h.state, incomplete);
  h.advance(24);
  const expired = await preview();
  assert.equal(expired.next.action, 'nothing_due');
  assert.equal(expired.groups[0].status, 'would_back_off');
  const execution = await h.run(['--approve-network']);
  assert.equal(execution.code, 0, execution.stderr);
  assert.equal((await h.readState()).scheduler.watchlists[0].nextRunAt, expired.groups[0].nextEligibleAt);
  assert.equal((await preview()).groups[0].status, 'backoff');
  const legacy = await h.readState();
  legacy.scheduler.watchlists[0].nextRunAt = null;
  await writeFile(h.state, JSON.stringify(legacy));
  const pending = await preview();
  assert.equal(pending.next.action, 'nothing_due');
  assert.equal(pending.groups[0].nextEligibleAt, expired.groups[0].nextEligibleAt);
  h.advance(1);
  assert.equal((await preview()).next.action, 'start');
  assert.equal(h.calls.length, 3);
});

test('monitor-tick events stream attempt outcomes on stderr without domains or evidence', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example']) }));
  for (const first of ['unknown', 'rejected']) {
    const outcomes = [first, 'registered'];
    h.setCollect((async () => {
      const state = outcomes.shift();
      if (state === 'rejected') throw new Error('collector unavailable for beta.example');
      return { availability: { state }, diagnostics: {} };
    }) as never);
    const run = await h.run(['--approve-network', '--events']);
    const events = run.stderr.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => event.event), ['started', 'item_settled', 'item_settled', 'completed']);
    assert.deepEqual(events.filter(event => event.event === 'item_settled').map(({ index, ok }) => ({ index, ok })),
      [{ index: 0, ok: false }, { index: 1, ok: true }]);
    assert.equal((await h.readState()).scheduler.watchlists[0].status, 'partial');
    assert.ok(events.every(event => event.schema === 'whoisleuth.cli.progress' && event.command === 'monitor-tick'));
    assert.equal(events.at(-1).exitCode, run.code);
    assert.doesNotMatch(run.stderr, /alpha\.example|beta\.example|collector unavailable/u, 'events carry no target or error text');
    assert.ok(JSON.parse(run.stdout).watchlists, 'stdout keeps the Watchlist export');
    h.advance(24);
  }
  assert.throws(() => parseCliArguments(['monitor-tick', h.plan, '--events']), CliUsageError);
});

test('monitor-tick reports admission errors as one private event sequence before any lookup', async t => {
  for (const failure of ['checkpoint', 'plan', 'state']) {
    const h = await localHarness(t, failure === 'plan' ? { invalid: 'private.example' } : selection({ One: entry(['private.example']) }));
    const path = failure === 'checkpoint' ? join(h.root, 'private.workflow.lock') : h.state;
    if (failure === 'state') await writeFile(path, '{"invalid":"private.example"}');
    const plain = await h.run(['--approve-network'], undefined, path);
    assert.notEqual(plain.code, 0);
    assert.match(plain.stderr, /Usage error|Local monitoring failed/u);
    const run = await h.run(['--approve-network', '--events'], undefined, path);
    assert.equal(run.code, plain.code);
    assert.equal(run.stdout, '');
    assert.doesNotMatch(run.stderr, /private|\.json|workflow\.lock|whoisleuth-local-monitor/u);
    const events = run.stderr.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => [event.sequence, event.event]), [[0, 'started'], [1, 'failed']]);
    assert.ok(events.every(event => event.command === 'monitor-tick' && event.schema === 'whoisleuth.cli.progress'));
    assert.equal(events[1].exitCode, run.code);
    assert.deepEqual(h.calls, []);
    assert.deepEqual((await readdir(h.root)).sort(), failure === 'state' ? ['plan.json', 'state.json'] : ['plan.json']);
  }
});

test('monitor-tick cancellation ends the event stream even if an active lookup finishes later', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }));
  const controller = new AbortController();
  const entered = deferred<void>();
  const release = deferred<void>();
  h.setCollect(async () => {
    entered.resolve();
    await release.promise;
    throw new Error('A delayed lookup failed after cancellation');
  });
  const pending = h.run(['--approve-network', '--events'], controller.signal);
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail('The lookup never started.'))]);
    controller.abort();
    const result = await pending;
    assert.equal(result.code, 130);
    assert.deepEqual(result.stderr.trim().split('\n').map(line => JSON.parse(line).event), ['started', 'cancelled']);
    release.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.stderr(), result.stderr);
  } finally {
    release.resolve();
    await pending;
  }
});

test('a monitor completion event is a safe boundary for the next state reader', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }));
  const releases: string[][] = [];
  const code = await runCli(['monitor-tick', h.plan, '--state', h.state, '--approve-network', '--events'], {
    now: () => AT,
    stdout: { write() {} },
    stderr: { write(line) {
      if (JSON.parse(line).event === 'completed') releases.push(readdirSync(h.root).sort());
    } },
    runUnifiedLookup: h.healthy,
  });
  assert.equal(code, 0);
  assert.deepEqual(releases, [['plan.json', 'state.json']]);
});

test('daily attempts, cancellation and exact configuration binding survive real file resumes', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }, { intervalHours: 6, maxLookupsPerDay: 1 }));
  assert.equal((await h.run(['--approve-network'])).code, 0);
  h.advance(6);
  const held = await h.run(['--approve-network']);
  assert.equal(held.code, 0);
  assert.match(held.stderr, /daily_quota/u);
  assert.equal(h.calls.length, 1);
  h.advance(18);
  const controller = new AbortController();
  h.setCollect(async () => { controller.abort(); throw new DOMException('Cancelled', 'AbortError'); });
  assert.equal((await h.run(['--approve-network'], controller.signal)).code, 130);
  assert.equal((await h.readState()).quota.attempts, 1);
  assert.equal((await h.readState()).scheduler.activeRun.cursor, 0);
  await writeFile(h.plan, JSON.stringify(selection({ One: entry(['alpha.example']) }, { purpose: 'configuration' })));
  assert.notEqual((await h.run(['--approve-network'])).code, 0);
  assert.equal(h.calls.length, 2);
});

test('a tick bills each lookup to its own UTC day without refreshing the invocation limit', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example']) }, { intervalHours: 6, maxLookupsPerDay: 2 }),
    '2026-11-01T23:59:59.000Z');
  h.setCollect(async () => {
    if (h.calls.length === 1) h.advance(2 / 3600);
    return h.healthy();
  });
  assert.equal((await h.run(['--approve-network'])).code, 0);
  assert.equal(h.calls.length, 2);
  assert.deepEqual((await h.readState()).quota, { day: '2026-11-02', attempts: 1 });
  h.advance(6);
  assert.equal((await h.run(['--approve-network'])).code, 0);
  assert.equal(h.calls.length, 3);
  assert.deepEqual((await h.readState()).quota, { day: '2026-11-02', attempts: 2 });
});

test('a successful monitor group cannot hide another group’s partial result in either order', async t => {
  for (const failedAttempt of [1, 2]) {
    const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example']) }, {
      targetPolicies: [{ domain: 'alpha.example', purpose: 'configuration', intervalHours: 6, priority: 'p1' }],
    }));
    h.setCollect(async () => {
      if (h.calls.length === failedAttempt) throw new Error('Fixture source did not complete');
      return h.healthy();
    });
    const run = await h.run(['--approve-network', '--events']);
    assert.equal(run.code, 4);
    assert.equal(h.calls.length, 2);
    const events = run.stderr.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.filter(event => event.event === 'item_settled').map(event => event.ok), failedAttempt === 1 ? [false, true] : [true, false]);
    assert.equal(events.at(-1).exitCode, 4);
    assert.equal(events.at(-1).state, 'partial');
    assert.deepEqual((await h.readState()).scheduler.watchlists.map((group: { status: string }) => group.status).sort(), ['complete', 'partial']);
    assert.ok(JSON.parse(run.stdout).watchlists);
  }
});

test('unsupported exact hosts and incomplete web collection never become retargeting or conclusive drift', async t => {
  const child = await localHarness(t, selection({ One: entry(['child.alpha.example']) }));
  assert.notEqual((await child.run(['--approve-network'])).code, 0);
  assert.equal(child.calls.length, 0);
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }, { purpose: 'configuration', intervalHours: 6 }));
  assert.equal((await h.run(['--approve-network'])).code, 0);
  h.advance(6);
  h.setCollect(async () => ({ availability: { state: 'registered', nameservers: ['ns.example'], hasMx: true, hasSpf: false, hasDmarc: true,
    activityStatus: 'active', pageTitle: 'Selected website', hasPasswordField: false, hasExternalPasswordForm: false,
    webCollectionQuality: capturedWebCollectionQuality('unavailable', 'unavailable'), ignoredPrivateField: 'not retained' }, diagnostics: { rdap: { status: 'success' } } }));
  const result = await h.run(['--approve-network']);
  assert.equal(result.code, 4, result.stderr);
  const group = (await h.readState()).scheduler.watchlists[0];
  assert.equal(group.entry.baseline[0].hasPasswordField, true);
  assert.equal(group.entry.results[0].webCollectionQuality.page, 'unavailable');
  assert.equal(group.entry.history.at(-1).changes.some((change: { field: string }) => change.field === 'hasPasswordField'), false);
});

test('a fulfilled constituent-source failure remains partial without discarding valid current evidence', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }, { purpose: 'configuration' }));
  h.setCollect(async () => ({ availability: { state: 'registered', nameservers: ['ns.example'], hasMx: true, hasSpf: false, hasDmarc: true,
    activityStatus: 'active', pageTitle: 'Selected website', hasPasswordField: true, hasExternalPasswordForm: false,
    webCollectionQuality: capturedWebCollectionQuality('complete', 'complete'), ignoredPrivateField: 'not retained' }, diagnostics: { rdap: { status: 'partial' } } }));
  assert.equal((await h.run(['--approve-network'])).code, 4);
  const group = (await h.readState()).scheduler.watchlists[0];
  assert.equal(group.status, 'partial');
  assert.equal(group.entry.results[0].availability, 'registered');
});

test('a change found on the second cycle is still listed after its history event has rolled over, in both modes', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example']) }, { purpose: 'registration',
    targetPolicies: [{ domain: 'alpha.example', purpose: 'configuration', intervalHours: 24, priority: 'p3' }] }));
  let cycle = 0;
  h.setCollect(async domain => {
    const base = await h.healthy();
    return { ...base, availability: { ...base.availability, dns: { status: 'success' }, source: 'rdap', registrar: { name: cycle >= 2 && domain === 'beta.example' ? 'Second Registrar' : 'First Registrar' },
      hasMx: cycle >= 2, pageTitle: cycle >= 2 ? 'Sign in' : 'Parked' } };
  });
  const waiting = (lists: Record<string, unknown>) => Object.values(lists).flatMap(raw => {
    const list = normalizeWatchlistEntry(raw);
    return watchlistOutstanding(list).members.map(member => [member.domain, outstandingForReview(member, null)!.changes.map(change => [change.field, change.before, change.steps[0]!.value, change.steps[0]!.at])]);
  }).sort();
  let expected: unknown, last = { stdout: '' };
  for (cycle = 1; cycle <= 10; cycle++) {
    last = await h.run(['--approve-network']);
    const state = await h.readState();
    assert.equal(state.scheduler.activeRun, null);
    if (cycle === 1) assert.deepEqual(waiting(normalizeWatchlistStore(JSON.parse(last.stdout)).watchlists), []);
    if (cycle >= 2) {
      const exported = waiting(normalizeWatchlistStore(JSON.parse(last.stdout)).watchlists);
      expected ??= exported;
      assert.deepEqual(exported, expected, `the Watchlist export after cycle ${cycle}`);
      assert.deepEqual(waiting(Object.fromEntries(state.scheduler.watchlists.map((list: { name: string; entry: unknown }) => [list.name, list.entry]))), expected, `the saved state after cycle ${cycle}`);
    }
    h.advance(24);
  }
  const at = new Date(Date.parse(AT) + 24 * 3_600_000).toISOString();
  assert.deepEqual(expected, [
    ['alpha.example', [['hasMx', false, true, at], ['pageTitle', 'Parked', 'Sign in', at]]],
    ['beta.example', [['registrarName', 'First Registrar', 'Second Registrar', at]]],
  ]);
  const state = await h.readState();
  // The event rolled over by count. Nothing was pruned for space, so that counter cannot be used to notice the loss.
  assert.ok(state.scheduler.watchlists.every((list: { prunedHistoryEvents: number; entry: { history: { changeCount: number }[] } }) =>
    list.prunedHistoryEvents === 0 && list.entry.history.every(event => event.changeCount === 0)));
  assert.deepEqual(waiting(mergeWatchlistStores({}, JSON.parse(last.stdout)).watchlists), expected, 'the browser imports the same work');

  // Conditions saved in a browser are compared with the imported checks. The state file itself never holds them.
  const [list, imported] = Object.entries(mergeWatchlistStores({}, JSON.parse(last.stdout)).watchlists).find(([, entry]) => entry.results.some(row => row.domain === 'alpha.example'))!;
  const saved = { [list]: normalizeWatchlistEntry({ ...imported, updatedAt: AT, outstanding: undefined, history: [], results: [], baseline: [], domainMetadata: [{ domain: 'alpha.example', candidate: null,
    contexts: [{ brandProfileId: null, priority: 'p2', reason: 'No mail expected', changedAt: AT, reviewDueAt: null, conditions: [{ id: 'no_mail', confirmedAt: AT }, { id: 'registered', confirmedAt: AT }] }] }] }) };
  const joined = mergeWatchlistStores(saved, JSON.parse(last.stdout)).watchlists[list]!, member = watchlistOutstanding(joined).members.find(row => row.domain === 'alpha.example')!;
  const context = joined.domainMetadata.find(row => row.domain === 'alpha.example')!.contexts.find(row => row.brandProfileId === null)!;
  assert.deepEqual(reviewWatchConditions(context, conditionEvidence(joined)('alpha.example'), outstandingForReview(member, null), null).map(item => [item.condition.id, item.state, item.waiting]),
    [['registered', 'holds', false], ['no_mail', 'broken', true]]);
  assert.equal(JSON.stringify(state).includes('conditions'), false);
});

test('an offline review records exactly the changes that were printed, and a later change invalidates its code', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example']) }, { purpose: 'configuration' }));
  let mail = false, title = 'Parked';
  h.setCollect(async () => { const base = await h.healthy(); return { ...base, availability: { ...base.availability, dns: { status: 'success' }, hasMx: mail, pageTitle: title } }; });
  const tick = async () => { assert.equal((await h.run(['--approve-network'])).code, 0); h.advance(24); };
  await tick();
  const quiet = await h.review();
  assert.equal(quiet.code, 0, quiet.stderr);
  assert.match(quiet.stdout, /No changes are waiting/u);
  assert.doesNotMatch(quiet.stdout, /--acknowledge/u);
  mail = true; title = 'Sign in \u202eexample';
  await tick();
  const bytes = await readFile(h.state, 'utf8');
  const shown = await h.review();
  assert.match(shown.stdout, /2 domains with 4 changes/u);
  assert.match(shown.stdout, /MX: No → Yes/u);
  assert.doesNotMatch(shown.stdout, /\u202e/u);
  const report = JSON.parse((await h.review(['--json'])).stdout);
  assert.deepEqual([report.waitingDomains, report.stateChanged, report.networkRequestsMade], [2, false, false]);
  assert.equal(await readFile(h.state, 'utf8'), bytes, 'showing changes writes nothing');

  mail = false;
  await tick();
  const stale = await h.review(['--acknowledge', report.reviewCode]);
  assert.notEqual(stale.code, 0);
  assert.match(stale.stderr, /no review was recorded/u);
  const one = JSON.parse((await h.review(['--select', 'alpha.example', '--json'])).stdout);
  assert.deepEqual(one.items.map((item: { domain: string }) => item.domain), ['alpha.example']);
  assert.notEqual((await h.review(['--acknowledge', one.reviewCode])).code, 0, 'a code covers only the selection that printed it');
  const recorded = await h.review(['--select', 'alpha.example', '--acknowledge', one.reviewCode, '--json']);
  assert.equal(recorded.code, 0, recorded.stderr);
  assert.deepEqual([JSON.parse(recorded.stdout).reviewedDomains, JSON.parse(recorded.stdout).waitingDomains], [1, 0]);
  assert.deepEqual(JSON.parse((await h.review(['--json'])).stdout).items.map((item: { domain: string }) => item.domain), ['beta.example']);
  assert.notEqual((await h.review(['--select', 'alpha.example', '--acknowledge', one.reviewCode])).code, 0, 'a repeated command records nothing');
  assert.notEqual((await h.review(['--select', 'absent.example'])).code, 0);

  mail = true;
  await tick();
  const again = JSON.parse((await h.review(['--json'])).stdout);
  assert.deepEqual(again.items.map((item: { domain: string; changes: number }) => [item.domain, item.changes]), [['alpha.example', 1], ['beta.example', 4]]);
});

test('an offline review names the risk model of each score and joins no two of them', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }, { purpose: 'configuration' }));
  let title = 'Parked';
  h.setCollect(async () => { const base = await h.healthy(); return { ...base, availability: { ...base.availability, pageTitle: title } }; });
  assert.equal((await h.run(['--approve-network'])).code, 0);
  h.advance(24); title = 'Sign in';
  assert.equal((await h.run(['--approve-network'])).code, 0);
  // Local checks give no score, so a state with scores comes from a record that already held them.
  const state = await h.readState(), member = state.scheduler.watchlists[0].entry.outstanding.members[0], step = member.changes[0].steps[0];
  for (const version of [{ riskModelVersion: 1 }, { riskModelVersion: 2 }, {}]) {
    member.changes.push({ field: 'riskScore', source: null, ...version, before: 10, steps: [80, 10].map(value => ({ ...step, n: ++member.n, value })) });
  }
  await writeFile(h.state, JSON.stringify(state));
  const text = await h.review();
  assert.equal(text.code, 0, text.stderr);
  for (const model of ['v1', 'v2']) assert.ok(text.stdout.includes(`Risk score (model ${model}): 10 → 80 → 10 (back to the earlier value)`), text.stdout);
  assert.match(text.stdout, /Risk score \(model not recorded\): 10 → 80 → 10$/mu);
  const report = JSON.parse((await h.review(['--json'])).stdout);
  const fields = report.items[0].fields as Array<{ label: string; riskModelVersion?: number | null; reversed: boolean }>;
  assert.deepEqual(fields.filter(field => field.riskModelVersion !== undefined).map(field => [field.riskModelVersion, field.reversed]), [[1, true], [2, true], [null, false]]);
  assert.equal(report.items[0].latestCheck.state, 'unconfirmed');
  const recorded = await h.review(['--acknowledge', report.reviewCode, '--json']);
  assert.equal(recorded.code, 0, recorded.stderr);
  assert.equal(JSON.parse(recorded.stdout).waitingDomains, 0);
});

test('a review that cannot own the state file leaves it unchanged', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }, { purpose: 'configuration' }));
  let mail = false;
  h.setCollect(async () => { const base = await h.healthy(); return { ...base, availability: { ...base.availability, dns: { status: 'success' }, hasMx: mail } }; });
  await h.run(['--approve-network']);
  h.advance(24); mail = true;
  await h.run(['--approve-network']);
  const code = JSON.parse((await h.review(['--json'])).stdout).reviewCode as string, bytes = await readFile(h.state, 'utf8');
  const lock = join(h.root, `.${basename(h.state)}.workflow.lock`);
  await writeFile(lock, '{"pid":1}\n', { mode: 0o600 });
  const locked = await h.review(['--acknowledge', code]);
  assert.notEqual(locked.code, 0);
  assert.match(locked.stderr, /already locked/u);
  assert.equal(await readFile(h.state, 'utf8'), bytes);
  await rm(lock);
  assert.equal((await h.review(['--acknowledge', code])).code, 0);
  assert.deepEqual((await readdir(h.root)).sort(), ['plan.json', 'state.json'], 'the released lock leaves no file behind');
});

test('a version 1 state resumes, keeps the changes its history still holds and is saved as version 2', async t => {
  const h = await localHarness(t, selection({ One: entry(['alpha.example']) }, { purpose: 'configuration' }));
  let mail = false;
  h.setCollect(async () => { const base = await h.healthy(); return { ...base, availability: { ...base.availability, dns: { status: 'success' }, hasMx: mail } }; });
  await h.run(['--approve-network']);
  h.advance(24); mail = true;
  await h.run(['--approve-network']);
  const state = await h.readState();
  assert.equal(state.version, LOCAL_MONITOR_STATE_VERSION);
  const earlier = structuredClone(state);
  earlier.version = 1; earlier.scheduler.version = 1;
  for (const list of earlier.scheduler.watchlists) delete list.entry.outstanding;
  await writeFile(h.state, JSON.stringify(earlier), { mode: 0o600 });
  const shown = JSON.parse((await h.review(['--json'])).stdout);
  assert.deepEqual([shown.waitingChanges, shown.lists[0].earlierCoverage], [1, 'unknown']);
  h.advance(24);
  assert.equal((await h.run(['--approve-network'])).code, 0);
  const upgraded = await h.readState();
  assert.deepEqual([upgraded.version, upgraded.scheduler.version, upgraded.scheduler.watchlists[0].entry.outstanding.earlier], [2, 2, 'unknown']);
  for (const invalid of [{ ...state, version: 3 }, { ...state, version: 1 }, { ...earlier, version: 2 },
    { ...earlier, scheduler: { ...state.scheduler, version: 1 } }]) {
    await writeFile(h.state, JSON.stringify(invalid), { mode: 0o600 });
    const calls = h.calls.length;
    assert.notEqual((await h.run(['--approve-network'])).code, 0);
    assert.notEqual((await h.review()).code, 0);
    assert.equal(h.calls.length, calls);
    assert.equal(await readFile(h.state, 'utf8'), JSON.stringify(invalid));
  }
});

test('a review names the check time of each domain itself, in both modes and after every reread', async t => {
  for (const purpose of ['registration', 'configuration'] as const) {
    const h = await localHarness(t, selection({ One: entry(['alpha.example', 'beta.example']) }, { purpose, intervalHours: 24 }));
    let nameservers = ['ns.example'], failing = false;
    // Each lookup takes some seconds here, so the list's check ends later than the first domain's own observation.
    h.setCollect(async domain => {
      const { availability } = await h.healthy(), observedAt = h.now();
      h.advance(5 / 3_600);
      if (failing) throw new Error('A fictional outage.');
      return { observedAt, availability: { ...availability, source: 'rdap', ...(domain === 'alpha.example' ? { nameservers } : {}) }, diagnostics: { rdap: { status: 'success' } } };
    });
    const tick = async () => { const result = await h.run(['--approve-network']); assert.equal(result.code, 0, result.stderr); h.advance(24); };
    const reviewed = async () => JSON.parse((await h.review(['--json'])).stdout);
    await tick();
    nameservers = ['ns.other.example'];
    await tick();
    const entryState = async () => (await h.readState()).scheduler.watchlists[0].entry;
    const saved = await entryState(), own = saved.results.find((row: { domain: string }) => row.domain === 'alpha.example').observedAt;
    const listCheck = saved.history.at(-1).checkedAt;
    assert.ok(own && listCheck && own < listCheck, 'the fixture must separate the two times');
    const first = await reviewed();
    assert.deepEqual(first.items.map((item: { domain: string }) => item.domain), ['alpha.example']);
    assert.deepEqual([first.items[0].firstAt, first.items[0].lastAt, first.items[0].undated, first.items[0].fields[0].steps[0].at], [own, own, false, own]);
    assert.equal(first.items[0].latestCheck.state, 'latest');
    assert.equal(saved.history.at(-1).changes[0].observedAt, own);
    assert.deepEqual(await reviewed(), first, 'reading the state again changes nothing');
    const text = (await h.review()).stdout;
    assert.ok(text.includes(own) && text.includes('Found by the latest check.'));
    await tick();
    const later = await reviewed();
    assert.deepEqual([later.items[0].lastAt, later.items[0].latestCheck.state], [own, 'confirmed']);
    // A failed check neither confirms the value nor moves its time.
    failing = true;
    await h.run(['--approve-network']);
    const failed = await reviewed();
    assert.deepEqual([failed.items[0].lastAt, failed.items[0].latestCheck.state], [own, 'unconfirmed']);
    assert.match(failed.items[0].latestCheck.text, /1 later check could not confirm this/u);
  }
});
