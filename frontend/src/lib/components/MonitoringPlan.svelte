<script lang="ts">
  import { watchlistActiveDomains, type WatchlistEntry, type Watchlists } from '#lib/watchlists.ts';
  import { simulationBlocker } from '#lib/analysis/monitoring-simulation.ts';
  import MonitoringSimulation from './MonitoringSimulation.svelte';
  import { buildMonitoringPlan, reviewMonitoringCapacity, type MonitoringTargetPolicy } from '../../../../packages/monitoring/monitoring-plan.mts';
  import { MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_VERSION, MONITORING_PURPOSES, type MonitoringPurpose } from '../../../../packages/contracts/monitoring-plan.mts';
  import { ALLOWED_SCHEDULE_INTERVAL_HOURS, MAX_SCHEDULED_DOMAINS } from '../../../../packages/monitoring/scheduled-monitor-model.mts';
  import { packWatchlistExchange } from '../../../../packages/workspace/watchlist-store.mts';
  import { MAX_WATCHLIST_IMPORT_BYTES } from '../../../../packages/contracts/workspace-portability.mts';
  import { WATCH_PRIORITIES } from '../../../../packages/workspace/brand-candidate-workflow.mts';
  import { downloadLocalFile } from '../download-local-file';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import { LOOKUP_SOURCE_LABELS } from '../../../../packages/evidence/lookup-collection-review.mts';

  let { name, entry, lists }: { name: string; entry: WatchlistEntry; lists: Watchlists } = $props();
  let purpose = $state<MonitoringPurpose>('registration');
  let intervalHours = $state(24);
  let policies = $state<Record<string, MonitoringTargetPolicy>>({});
  let selectedDomain = $state('');
  let maxLookupsPerDay = $state(MAX_SCHEDULED_DOMAINS);
  let open = $state(false);
  let extras = $state<string[]>([]);
  const others = $derived(Object.keys(lists).filter(key => key !== name && !lists[key]!.membershipRecovery));
  const chosen = $derived(others.filter(key => extras.includes(key)));
  const included = $derived({ [name]: entry, ...Object.fromEntries(chosen.map(key => [key, lists[key]!])) });
  const domains = $derived(new Set(Object.values(included).flatMap(watchlistActiveDomains)));
  const conflictingNames = $derived(new Set(Object.keys(included).map(key => key.toLowerCase())).size !== chosen.length + 1);
  const overLimit = $derived(chosen.length > 0 && domains.size > MAX_SCHEDULED_DOMAINS);
  // The plan reader accepts a large list only in its packed form. The download holds the same document, in the version that files use.
  const watchlists = $derived(packWatchlistExchange(included));
  const input = $derived({ schema: MONITORING_PLAN_INPUT_SCHEMA, version: MONITORING_PLAN_VERSION, watchlists, purpose, intervalHours,
    targetPolicies: Object.values(policies).filter(policy => domains.has(policy.domain)), maxLookupsPerDay });
  const plan = $derived(buildMonitoringPlan(input));
  const capacity = $derived(reviewMonitoringCapacity(plan));
  const selected = $derived(plan.targets.find(target => target.domain === selectedDomain) ?? plan.targets[0]);
  const dailyOptions = $derived([...new Set([Math.min(MAX_SCHEDULED_DOMAINS, Math.max(1, plan.targets.length)), MAX_SCHEDULED_DOMAINS, maxLookupsPerDay,
    MAX_SCHEDULED_DOMAINS * 24 / Math.min(...ALLOWED_SCHEDULE_INTERVAL_HOURS)])].sort((a, b) => a - b));
  const blocked = $derived(simulationBlocker(plan));
  const file = $derived(new Blob([`${JSON.stringify(input)}\n`], { type: 'application/json' }));
  function updatePolicy(patch: Partial<Omit<MonitoringTargetPolicy, 'domain'>>) {
    if (selected) policies = { ...policies, [selected.domain]: { domain: selected.domain, purpose: selected.purpose,
      intervalHours: selected.intervalHours, priority: selected.priority, ...patch } };
  }
</script>

<details class="monitoring-plan card" bind:open>
  <summary>Plan monitoring workload</summary>
  {#if open}
  <p>Preview a collection purpose and cadence for {name}. Nothing is scheduled or collected.</p>
  {#if others.length && !entry.membershipRecovery}
    <details><summary>Combine active Watchlists ({chosen.length} added)</summary>
      <p>Shared domains count once, with the highest saved priority unless overridden. Added lists are included in the download.</p>
      <div class="choices">{#each others as key (key)}
        <label><input type="checkbox" value={key} bind:group={extras}>{key}</label>
      {/each}</div>
    </details>
  {/if}
  {#if conflictingNames}
    <p role="status">Selected names differ only in letter case. Remove a conflicting Watchlist to continue.</p>
  {:else if overLimit}
    <p role="status">{domains.size} distinct targets selected. Remove lists to stay within {MAX_SCHEDULED_DOMAINS} for a combined local plan.</p>
  {:else}
  <div class="controls">
    <label>Collection purpose<select bind:value={purpose}>{#each MONITORING_PURPOSES as option}<option value={option.value}>{option.label} ({tokenLabel(option.mode)})</option>{/each}</select></label>
    <label>Check interval<select bind:value={intervalHours}>{#each ALLOWED_SCHEDULE_INTERVAL_HOURS as hours}<option value={hours}>{hours === 168 ? 'Weekly' : `Every ${hours} hours`}</option>{/each}</select></label>
  </div>
  {#if selected}<details><summary>Per-domain collection settings</summary>
    <p>Override one domain without changing its saved watchlist. Priority sets the order of due work.</p>
    <div class="controls">
      <label>Domain<select value={selected.domain} onchange={event => selectedDomain = event.currentTarget.value}>{#each plan.targets as target (target.domain)}<option value={target.domain}>{target.domain}</option>{/each}</select></label>
      <label>Domain collection purpose<select value={selected.purpose} onchange={event => updatePolicy({ purpose: event.currentTarget.value as MonitoringPurpose })}>{#each MONITORING_PURPOSES as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
      <label>Domain check interval<select value={selected.intervalHours} onchange={event => updatePolicy({ intervalHours: Number(event.currentTarget.value) })}>{#each ALLOWED_SCHEDULE_INTERVAL_HOURS as hours}<option value={hours}>{hours === 168 ? 'Weekly' : `Every ${hours} hours`}</option>{/each}</select></label>
      <label>Domain review priority<select value={selected.priority} onchange={event => updatePolicy({ priority: event.currentTarget.value as MonitoringTargetPolicy['priority'] })}>{#each WATCH_PRIORITIES as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
    </div>
    <button class="btn" type="button" onclick={() => { const { [selected.domain]: _removed, ...rest } = policies; policies = rest; }}>Use defaults for this domain</button>
  </details>{/if}
  <dl aria-live="polite">
    <div><dt>Distinct targets</dt><dd>{plan.counts.distinctTargets}</dd></div>
    <div><dt>Planned Lookups per week</dt><dd>{plan.counts.plannedLookupsPerWeek}</dd></div>
    <div><dt>Targets without retained observations</dt><dd>{plan.counts.withoutRetainedObservation}</dd></div>
    <div><dt>Requests, storage and cost</dt><dd>Not estimated</dd></div>
  </dl>
  <p>Source families: {plan.sources.map(source => LOOKUP_SOURCE_LABELS[source]).join(', ')}. Enabled capabilities, caching and source responses determine the actual request count.</p>
  <label class="quota">Local daily attempt quota<select bind:value={maxLookupsPerDay}>{#each dailyOptions as attempts}<option value={attempts}>{attempts} Lookup attempts</option>{/each}</select></label>
  {#if plan.targets.length}<section class="capacity" aria-label="Local monitoring capacity" aria-live="polite">
    <p><strong>Nominal quota:</strong> {capacity.weeklyQuota} attempts per week at {capacity.dailyQuota} per UTC day.</p>
    <p><strong>Cadence:</strong> {capacity.recurringDaily} recurring attempts per day. {#if capacity.weeklyTargets}If all {capacity.weeklyTargets} weekly checks fall on the same day, that day needs {capacity.alignedDay} attempts.{/if}</p>
    {#if capacity.weeklyShortfall}<p>Nominal weekly shortfall: <strong>{capacity.weeklyShortfall}</strong>.</p>{/if}
    {#if capacity.alignedDayShortfall}<p>{capacity.weeklyTargets ? 'Aligned day shortfall' : 'Recurring daily shortfall'}: <strong>{capacity.alignedDayShortfall}</strong>.</p>{/if}
    <p>These totals assume every check starts on time.</p>
  </section>{/if}
  {#if blocked}<p role="status">{blocked}</p>{:else}
    <MonitoringSimulation {plan} />
  {/if}
  <p>The download includes the selected lists, their saved history and private context. Simulation settings stay here.</p>
  {#if !blocked && file.size > MAX_WATCHLIST_IMPORT_BYTES}<p role="status">The plan exceeds the local file limit. Select fewer lists.</p>{/if}
  <button class="btn" type="button" disabled={!!blocked || file.size > MAX_WATCHLIST_IMPORT_BYTES} onclick={() => downloadLocalFile(file, 'monitoring-plan.json')}>Download local monitoring plan</button>
  <p>Run <code>whoisleuth monitor-tick monitoring-plan.json</code> to preview it offline. Collection requires a separate explicit approval and private state file.</p>
  <details><summary>Targets and execution requirements</summary>
    <p>{plan.execution.browser} {plan.execution.local}</p>
    <p>Hosted monitoring supports Fast collection for up to {plan.execution.hosted.capacity} domains.</p>
    {#if !plan.execution.hosted.collectionModeCompatible}<p>Deep collection is not available in hosted monitoring.</p>{/if}
    {#if !plan.execution.hosted.targetCountWithinCapacity}<p>This selection exceeds the current hosted target capacity.</p>{/if}
    {#if plan.pausedWatchlists.length}<p>Membership recovery is required before this watchlist can supply active targets.</p>{/if}
    <ul>{#each plan.targets.slice(0, 50) as target}<li>{target.domain} · {tokenLabel(target.mode)} · {target.intervalHours === 168 ? 'weekly' : `${target.intervalHours} hours`} · {target.priority.toUpperCase()}</li>{/each}</ul>
    {#if plan.targets.length > 50}<p>{plan.targets.length - 50} additional targets are included in the totals.</p>{/if}
  </details>
  {/if}
  {/if}
</details>

<style>
  .monitoring-plan{padding:var(--card-pad);margin-top:16px;min-width:0}
  summary{cursor:pointer;font-weight:600}
  p{color:var(--muted);font-size:var(--text-sm);line-height:1.55;overflow-wrap:anywhere}
  .choices{display:grid;gap:8px;max-height:14rem;overflow:auto;margin-block:12px}
  .choices label{display:flex;align-items:center;overflow-wrap:anywhere;min-height:32px}
  .controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:16px 0}
  label{display:grid;gap:6px;font-size:var(--text-sm);min-width:0}
  select{width:100%;min-width:0}
  .quota{max-width:26rem;margin:14px 0}code{overflow-wrap:anywhere}
  .capacity{border-inline-start:2px solid var(--border);padding-inline-start:.75rem;margin-block:.75rem}.capacity p{margin-block:.25rem}
  dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  dl div{min-width:0}dt{color:var(--muted);font-size:var(--text-xs)}dd{margin:4px 0 0;font-weight:600;overflow-wrap:anywhere}
  li{overflow-wrap:anywhere}details details{margin-top:12px}
  @media(max-width:600px){.controls,dl{grid-template-columns:1fr}}
</style>
