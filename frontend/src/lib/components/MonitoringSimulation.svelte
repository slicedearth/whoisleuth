<script lang="ts">
  import { simulateMonitoring, simulationDays, tickMinutes } from '#lib/analysis/monitoring-simulation.ts';
  import type { buildMonitoringPlan } from '../../../../packages/monitoring/monitoring-plan.mts';
  import { SCHEDULED_MONITOR_CYCLE_BUDGET } from '../../../../packages/contracts/scheduled-monitor-bounds.mts';
  import { LOCAL_MONITOR_STALE_RUN_MS } from '../../../../packages/contracts/monitoring-plan.mts';
  import { SCHEDULED_MONITOR_RETRY_DELAY_MS } from '../../../../packages/monitoring/scheduled-monitor-model.mts';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import Pagination from './Pagination.svelte';

  let { plan }: { plan: ReturnType<typeof buildMonitoringPlan> } = $props();
  let open = $state(false), days = $state(7), everyMinutes = $state(60);
  let outageDay = $state(2), outageHours = $state(0);
  const latestStart = $derived(days + 1 - Math.max(1, Math.ceil(outageHours / 24)));
  const start = $derived(Math.min(latestStart, outageDay));
  const report = $derived(simulateMonitoring(plan, { days, everyMinutes, outageDay: start, outageHours }));
  const ordered = $derived([...report.targets].sort((a, b) => b.missed - a.missed || a.domain.localeCompare(b.domain)));
  const pageSize = 10;
  let byDomain = $state(false), page = $state(1);
  const pageCount = $derived(Math.ceil((byDomain ? ordered.length : days) / pageSize));
  const currentPage = $derived(Math.min(pageCount, page));
  const offset = $derived((currentPage - 1) * pageSize);
  function duration(minutes: number) {
    return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
  }
</script>

<details bind:open class="simulation">
  <summary>Simulate local checks</summary>
  {#if open}
    <section aria-label="Local monitoring simulation">
      <p>Try a fresh local plan starting at midnight UTC. No checks run and no schedule changes.</p>
      <div class="controls">
        <label>Simulation window
          <select bind:value={days} onchange={() => page = 1}>
            {#each simulationDays as value}<option {value}>{value} days</option>{/each}
          </select>
        </label>
        <label>Simulated cycle frequency
          <select bind:value={everyMinutes}>
            {#each tickMinutes as value}<option {value}>Every {duration(value)}</option>{/each}
          </select>
        </label>
        <label>Downtime
          <select bind:value={outageHours}>
            <option value={0}>No interruption</option>
            {#each [6, 24, 48, 72, 168] as value}<option {value}>{value} hours</option>{/each}
          </select>
        </label>
        {#if outageHours}
          <label>Offline from midnight
            <select value={start} onchange={event => outageDay = Number(event.currentTarget.value)}>
              {#each Array(latestStart) as _, i}<option value={i + 1}>Day {i + 1}</option>{/each}
            </select>
          </label>
        {/if}
      </div>
      <p>{plan.counts.watchlistMemberships} {plan.counts.watchlistMemberships === 1 ? 'membership' : 'memberships'}, {plan.counts.distinctTargets} distinct {plan.counts.distinctTargets === 1 ? 'target' : 'targets'}. Overlapping memberships: {plan.counts.sharedMemberships}.</p>
      <div role="status">
        <dl>
          <div><dt>Attempts</dt><dd>{report.attempts.toLocaleString()}</dd></div>
          <div><dt>Checks in finished groups</dt><dd>{report.completed.toLocaleString()} of {report.expected.toLocaleString()}</dd></div>
          <div><dt>Missed intervals</dt><dd>{report.missed.toLocaleString()}</dd></div>
        </dl>
        {#if report.openSlots}<p>{report.openSlots} empty weekly intervals still open at the end, not counted as missed.</p>{/if}
        {#if report.expiredAttempts || report.pendingAttempts}
          <p>Attempts in expired groups: {report.expiredAttempts}. In unfinished groups: {report.pendingAttempts}.</p>
        {/if}
        <p>Days when due work had to wait: {report.quotaDays} for the daily quota, {report.cycleDays} for another cycle. These can overlap.</p>
        {#if outageHours}
          <p>{report.offlineTicks} skipped cycles. Groups due on return: {report.interruptedGroups}.
            {#if report.interruptedGroups}
              <strong>Catch-up: {report.recoveryMinutes === null ? 'unfinished at the end' : report.recoveryMinutes === 0 ? 'first cycle back' : duration(report.recoveryMinutes) + ' after return'}.</strong>
            {/if}
          </p>
        {/if}
      </div>
      <details>
        <summary>Daily limits and missed checks</summary>
        <div class="switch" role="group" aria-label="Simulation breakdown">
          <button type="button" class="btn small" aria-pressed={!byDomain} onclick={() => { byDomain = false; page = 1; }}>By day</button>
          <button type="button" class="btn small" aria-pressed={byDomain} onclick={() => { byDomain = true; page = 1; }}>By domain</button>
        </div>
        {#if byDomain}
          <ol start={offset + 1} aria-label="Targets by missed intervals">
            {#each ordered.slice(offset, offset + pageSize) as row (row.domain)}
              <li><strong>{row.domain}</strong> · {row.priority.toUpperCase()} · {tokenLabel(row.mode)} · {row.intervalHours} h
                <small>{row.memberships} {row.memberships === 1 ? 'list' : 'lists'} · first attempt: {row.firstMinute === null ? 'none' : duration(row.firstMinute) + ' from start'}</small>
                <span>{row.attempts} attempts · {row.completed} in finished groups · {row.missed} missed</span>
              </li>
            {/each}
          </ol>
        {:else}
          <ul aria-label="Daily workload">
            {#each report.daily.slice(offset, offset + pageSize) as row (row.day)}
              <li><strong>Day {row.day}</strong> · {row.attempts} attempts · {row.missed} missed
                {#if row.offlineTicks || row.cycleHeld || row.quotaHeld}
                  <small>{[row.offlineTicks ? row.offlineTicks + ' skipped cycles' : '', row.cycleHeld ? 'Cycle limit' : '', row.quotaHeld ? 'Daily quota' : ''].filter(Boolean).join(' · ')}</small>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
        <Pagination {currentPage} {pageCount} setPage={value => page = value} ariaLabel="Simulation pages" />
      </details>
      <details>
        <summary>How this estimate works</summary>
        <p>Each invocation allows up to {SCHEDULED_MONITOR_CYCLE_BUDGET.maxLookups} attempts. All are assumed to finish within the time limit. No network delays, source failures or storage problems are modelled.</p>
        <p>Targets with the same mode and interval run together. The oldest due group goes first. Priority breaks ties and orders members within each group. An unfinished group resumes first, but after {LOCAL_MONITOR_STALE_RUN_MS / 3_600_000} hours without progress it expires and waits {duration(SCHEDULED_MONITOR_RETRY_DELAY_MS / 60_000)} to restart.</p>
        <p>Each target has one slot per interval from the start. A slot is missed on the day it closes if no attempt in that slot belongs to a group finished by the end of the simulation. The next run is due one interval after the group finishes.</p>
        <p>Catch-up ends when every group due on return has finished once. It does not recreate missed observations.</p>
      </details>
    </section>
  {/if}
</details>

<style>
  .simulation { border-block: 1px solid var(--border); padding-block: 12px; margin-top: 14px; min-width: 0; }
  section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding-top: 10px; font-size: var(--text-sm); overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: 600; }
  p { color: var(--muted); line-height: 1.5; margin: 0; }
  details p + p, details summary + p, dl + p { margin-top: 6px; }
  .controls, dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: 10px; margin: 0; }
  label { display: grid; gap: 5px; min-width: 0; }
  select { min-width: 0; width: 100%; }
  dt, small { color: var(--muted); font-size: var(--text-xs); }
  dd { margin: 2px 0; font-weight: 650; font-variant-numeric: tabular-nums; }
  small { display: block; }
  .switch { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  button[aria-pressed=true] { border-color: currentColor; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  li { padding: 8px 0; border-bottom: 1px solid var(--border); }
</style>
