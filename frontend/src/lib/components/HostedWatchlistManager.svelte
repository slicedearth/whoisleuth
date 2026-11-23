<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    fetchScheduledMonitoring,
    mutateScheduledMonitoring,
    type ScheduledMonitoringCommand,
    type ScheduledMonitoringResponse,
    type ScheduledWatchlist,
  } from '#lib/scheduled-monitoring.ts';
  import type { Capability } from '#lib/capabilities.ts';
  import { planHostedWatchlistRestore, type HostedWatchlistRestorePreview, type Watchlists } from '#lib/watchlists.ts';

  let {
    capability,
    localWatchlists,
    localNames,
    localSourceState,
    restoreHosted,
    formatDate,
  }: {
    capability: Capability | null;
    localWatchlists: Watchlists;
    localNames: string[];
    localSourceState: 'loading' | 'ready' | 'unavailable';
    restoreHosted: (reviewed: HostedWatchlistRestorePreview) => Promise<string | void>;
    formatDate: (value: string) => string;
  } = $props();

  let response = $state<ScheduledMonitoringResponse | null>(null);
  let selectedLocal = $state('');
  let intervalHours = $state(24);
  let loading = $state(false);
  let busy = $state(false);
  let loaded = $state(false);
  let mounted = $state(false);
  let autoRequested = $state(false);
  let requestGeneration = 0;
  let message = $state('');
  let error = $state('');
  let restorePreview = $state<HostedWatchlistRestorePreview | null>(null);
  let restoreHeading = $state<HTMLHeadingElement>();
  let restoreTrigger: HTMLButtonElement | null = null;
  const hosted = $derived(response?.state.watchlists || []);
  const selectedEntry = $derived(selectedLocal ? localWatchlists[selectedLocal] || null : null);
  const selectedHosted = $derived(selectedLocal
    ? hosted.find((item) => item.name.toLowerCase() === selectedLocal.toLowerCase()) || null
    : null);
  const recoveryMessage = $derived(response?.recovery
    ? `${response.recovery.recoveredItems} hosted-monitoring recovery correction${response.recovery.recoveredItems === 1 ? '' : 's'} ${response.recovery.recoveredItems === 1 ? 'was' : 'were'} applied to the canonical view: ${[
        [response.recovery.categories.invalidWatchlists, 'invalid watchlist'],
        [response.recovery.categories.duplicateIdentifiers, 'duplicate identifier'],
        [response.recovery.categories.duplicateNames, 'duplicate name'],
        [response.recovery.categories.truncatedInputs, 'truncated input'],
        [response.recovery.categories.normalisedWatchlists, 'normalised watchlist'],
        [response.recovery.categories.invalidActiveRuns, 'invalid active run'],
        [response.recovery.categories.releasedMalformedLeases, 'released malformed lease'],
        [response.recovery.categories.resetInconsistentStatuses, 'reset inconsistent status'],
      ].filter(([count]) => Number(count) > 0).map(([count, label]) => `${count} ${label}${Number(count) === 1 ? '' : 's'}`).join(', ')}. ${response.action && response.action !== 'unchanged'
        ? `${response.recovery.recoveredItems === 1 ? 'This correction was' : 'These corrections were'} saved with the successful hosted change.`
        : `${response.recovery.recoveredItems === 1 ? 'This correction remains' : 'These corrections remain'} view-only until the next successful hosted change.`}`
    : '');

  onMount(() => {
    mounted = true;
    return () => { requestGeneration += 1; mounted = false; };
  });
  $effect(() => {
    if (mounted && capability?.status === 'supported' && !autoRequested) {
      autoRequested = true;
      void refresh();
    }
  });
  $effect(() => {
    if (selectedHosted) intervalHours = selectedHosted.intervalHours;
  });

  function localNameFor(name: string) {
    return localNames.find((candidate) => candidate.toLowerCase() === name.toLowerCase()) || null;
  }

  function localEntryFor(name: string) {
    const localName = localNameFor(name);
    return localName ? localWatchlists[localName] || null : null;
  }

  async function refresh() {
    if (capability?.status !== 'supported' || loading || busy) return;
    const generation = ++requestGeneration;
    loading = true;
    error = '';
    try {
      const next = await fetchScheduledMonitoring();
      if (generation !== requestGeneration) return;
      response = next;
      loaded = true;
    } catch (cause) {
      if (generation !== requestGeneration) return;
      error = cause instanceof Error ? cause.message : 'Could not load hosted monitoring.';
    } finally {
      if (generation === requestGeneration) loading = false;
    }
  }

  async function execute(command: ScheduledMonitoringCommand, success: string) {
    if (busy || loading) return;
    const generation = ++requestGeneration;
    busy = true;
    error = '';
    message = '';
    try {
      const next = await mutateScheduledMonitoring(command);
      if (generation !== requestGeneration) return;
      response = next;
      loaded = true;
      message = success;
    } catch (cause) {
      if (generation !== requestGeneration) return;
      error = cause instanceof Error ? cause.message : 'Could not update hosted monitoring.';
    } finally {
      if (generation === requestGeneration) busy = false;
    }
  }

  async function scheduleSelected() {
    if (!selectedLocal || !selectedEntry) {
      error = 'Choose a saved watchlist to schedule.';
      return;
    }
    if (selectedHosted) {
      if (!confirm(`Replace the hosted snapshot for "${selectedHosted.name}" with the current saved watchlist?`)) return;
      await execute({
        action: 'update',
        id: selectedHosted.id,
        entry: selectedEntry,
        intervalHours,
      }, `Updated the hosted snapshot for "${selectedHosted.name}".`);
      return;
    }
    await execute({
      action: 'create',
      name: selectedLocal,
      entry: selectedEntry,
      intervalHours,
    }, `Scheduled "${selectedLocal}" for hosted monitoring.`);
  }

  async function toggle(item: ScheduledWatchlist) {
    await execute({ action: 'update', id: item.id, enabled: !item.enabled },
      `${item.enabled ? 'Paused' : 'Resumed'} hosted monitoring for "${item.name}".`);
  }

  async function replace(item: ScheduledWatchlist) {
    const local = localEntryFor(item.name);
    if (!local) return;
    if (!confirm(`Replace the hosted snapshot for "${item.name}" with the current saved watchlist?`)) return;
    await execute({ action: 'update', id: item.id, entry: local },
      `Updated the hosted snapshot for "${item.name}".`);
  }

  async function restore(item: ScheduledWatchlist, trigger: HTMLButtonElement) {
    if (busy || loading) return;
    error = '';
    message = '';
    try {
      restorePreview = planHostedWatchlistRestore(localWatchlists, item.name, item.entry);
      restoreTrigger = trigger;
      await tick();
      restoreHeading?.focus();
    }
    catch (cause) { restorePreview = null; error = cause instanceof Error ? cause.message : 'Could not preview the hosted snapshot.'; }
  }

  function cancelRestore() {
    restorePreview = null;
    restoreTrigger?.focus();
  }

  async function confirmRestore() {
    if (busy || loading || !restorePreview) return;
    const reviewed = restorePreview;
    const generation = ++requestGeneration;
    busy = true;
    message = '';
    error = '';
    try {
      const saved = await restoreHosted(reviewed);
      if (generation !== requestGeneration) return;
      restorePreview = null;
      message = saved || `Restored evidence for "${reviewed.name}"; ${reviewed.retained.length + reviewed.added.length} active domains retained.`;
    } catch (cause) {
      if (generation !== requestGeneration) return;
      error = cause instanceof Error ? cause.message : 'Could not restore the hosted snapshot.';
    } finally {
      if (generation === requestGeneration) {
        busy = false;
        await tick();
        if (!restorePreview) restoreTrigger?.focus();
      }
    }
  }

  async function remove(item: ScheduledWatchlist) {
    if (!confirm(`Delete the hosted copy of "${item.name}" and its hosted history? The saved watchlist is not deleted.`)) return;
    await execute({ action: 'delete', id: item.id }, `Deleted the hosted copy of "${item.name}".`);
  }

  function statusLabel(value: string) {
    const label = value.replace(/_/gu, ' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
</script>

<section class="hosted card" aria-labelledby="hosted-monitoring-title">
  <header class="section-head">
    <div>
      <p class="eyebrow">Optional hosted monitoring</p>
      <h2 id="hosted-monitoring-title">Scheduled watchlists</h2>
      <p>Ordinary watchlists stay in this workspace. Only a watchlist you schedule here is copied as compact encrypted evidence to the hosted store. Scheduled runs use Fast compact collection: registration-led RDAP and the bounded authoritative DNS fallback where required, without WHOIS, HTTP, TLS, page, or optional intelligence collection.</p>
    </div>
    {#if capability?.status === 'supported'}
      <button class="btn" onclick={refresh} disabled={loading || busy}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    {/if}
  </header>

  {#if capability?.status !== 'supported'}
    <div class="state-row muted-state">
      <strong>{capability?.status === 'disabled' ? 'Disabled' : 'Unavailable'}</strong>
      <span>{capability?.reason || 'Hosted monitoring is not available in this deployment.'}</span>
    </div>
  {:else}
    {#if restorePreview}
      <section class="restore-preview" aria-labelledby="restore-preview-title">
        <h3 id="restore-preview-title" bind:this={restoreHeading} tabindex="-1">Review hosted restore: {restorePreview.name}</h3>
        <p>The hosted snapshot replaces current evidence and history. All local active domains, candidate records and Brand contexts remain. Restoring does not run a scan.</p>
        <p>{restorePreview.retained.length} retained · {restorePreview.added.length} added · {restorePreview.removed.length} removed. The next Bulk queue contains {restorePreview.retained.length + restorePreview.added.length} of {restorePreview.capacity} permitted domains.</p>
        {#each [{label:'Retained domains',domains:restorePreview.retained},{label:'Added domains',domains:restorePreview.added}] as group}
          <details><summary>{group.label} ({group.domains.length})</summary><ul>{#each group.domains as domain}<li>{domain}</li>{/each}</ul></details>
        {/each}
        <div class="toolbar"><button class="btn primary" onclick={confirmRestore} disabled={busy || loading || localSourceState !== 'ready'}>Restore reviewed evidence</button><button class="btn" onclick={cancelRestore} disabled={busy}>Cancel restore</button></div>
      </section>
    {/if}
    {#if response}
      <div class="capacity" role="group" aria-label="Hosted monitoring capacity">
        <div><strong>{response.capacity.projectedLookupsPerWeek.toLocaleString()}</strong> of {response.capacity.admittedLookupsPerWeek.toLocaleString()} admitted lookups per week</div>
        <progress max={response.capacity.admittedLookupsPerWeek} value={Math.min(response.capacity.projectedLookupsPerWeek, response.capacity.admittedLookupsPerWeek)}></progress>
        <small>{response.capacity.reservePercent}% of capacity is kept free for delayed and resumed work.</small>
      </div>
    {/if}

    <p class="hint" id="hosted-watchlist-audience">Anyone signed in to this deployment can view and manage hosted watchlists and their retained evidence.</p>
    <div class="schedule-form">
      <label>Saved watchlist
        <select bind:value={selectedLocal} disabled={loading || busy || localSourceState !== 'ready' || !localNames.length}>
          <option value="">Choose a watchlist</option>
          {#each localNames as name}<option value={name}>{name} ({localWatchlists[name]?.results.length ?? 0})</option>{/each}
        </select>
      </label>
      <label>Interval
        <select bind:value={intervalHours} disabled={loading || busy}>
          <option value={6}>Every 6 hours</option>
          <option value={12}>Every 12 hours</option>
          <option value={24}>Daily</option>
          <option value={168}>Weekly</option>
        </select>
      </label>
      <button class="primary" aria-describedby="hosted-watchlist-audience" onclick={scheduleSelected} disabled={loading || busy || localSourceState !== 'ready' || !selectedEntry || Boolean(selectedEntry.membershipRecovery)}>
        {selectedHosted ? 'Replace hosted snapshot' : 'Schedule watchlist'}
      </button>
    </div>
    <p class="hint">If the operator enables alerts, the destination receives a generated ID and a change summary, not the watchlist name or its domains.</p>
    {#if localSourceState === 'unavailable'}<p class="hint">Saved watchlists are unavailable. Hosted status, pause, resume, and deletion remain available; scheduling, replacement, and restore are disabled.</p>
    {:else if localSourceState === 'loading'}<p class="hint">Saved watchlists are still loading. Hosted status remains available.</p>
    {:else if !localNames.length}<p class="hint">Save a Bulk result as a watchlist before scheduling it.</p>{/if}

    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if recoveryMessage}<p class="recovery" role="status" aria-live="polite">{recoveryMessage} No malformed values were included in this status or displayed.</p>{/if}
    {#if message}<p class="message" role="status" aria-live="polite">{message}</p>{/if}

    {#if hosted.length}
      <div class="hosted-list">
        {#each hosted as item (item.id)}
          <article>
            <div class="hosted-summary">
              <div><strong>{item.name}</strong><small>{item.domainCount} domain{item.domainCount === 1 ? '' : 's'} · {item.intervalHours === 168 ? 'Weekly' : item.intervalHours === 24 ? 'Daily' : `Every ${item.intervalHours} hours`}</small></div>
              <span class:paused={!item.enabled}>{statusLabel(item.status)}</span>
            </div>
            <dl>
              <div><dt>Next run</dt><dd>{item.nextRunAt ? formatDate(item.nextRunAt) : 'Paused'}</dd></div>
              <div><dt>Last run</dt><dd>{item.lastRunAt ? formatDate(item.lastRunAt) : 'Not run yet'}</dd></div>
              <div><dt>Progress</dt><dd>{item.progress ? `${item.progress.completed}/${item.progress.total}` : 'No active scan'}</dd></div>
            </dl>
            {#if item.lastError}<p class="item-error">{item.lastError}</p>{/if}
            {#if item.prunedHistoryEvents}<p class="hint">{item.prunedHistoryEvents} older hosted history event{item.prunedHistoryEvents === 1 ? '' : 's'} pruned.</p>{/if}
            <div class="toolbar actions">
              <button class="btn small" onclick={() => toggle(item)} disabled={loading || busy}>{item.enabled ? 'Pause' : 'Resume'}</button>
              <button class="btn small" aria-describedby="hosted-watchlist-audience" onclick={() => replace(item)} disabled={loading || busy || localSourceState !== 'ready' || !localEntryFor(item.name) || Boolean(localEntryFor(item.name)?.membershipRecovery)}>Replace from browser</button>
              <button class="btn small" onclick={event => restore(item, event.currentTarget)} disabled={loading || busy || localSourceState !== 'ready'}>Restore to browser</button>
              <button class="btn small danger" onclick={() => remove(item)} disabled={loading || busy}>Delete hosted copy</button>
            </div>
          </article>
        {/each}
      </div>
    {:else if loaded && !loading}
      <p class="empty">No watchlists are scheduled. Saved monitoring is unchanged.</p>
    {/if}
  {/if}
</section>

<style>
  .hosted{margin-top:16px;padding:var(--card-pad)}
  .restore-preview{margin-block:16px;padding:var(--card-pad);border:1px solid var(--border);border-radius:var(--radius-md);overflow-wrap:anywhere}
  .restore-preview ul{max-height:16rem;overflow:auto}
  .restore-preview .toolbar{margin-top:12px;flex-wrap:wrap}
  .hosted h2{margin:0}
  .hosted .section-head p:not(.eyebrow){max-width:760px;margin:6px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .state-row{display:flex;gap:12px;align-items:flex-start;margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md)}
  .state-row strong{flex-shrink:0}
  .state-row span{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .capacity{display:grid;gap:7px;margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .capacity div{font-size:var(--text-xs)}
  .capacity progress{width:100%;height:8px;accent-color:var(--accent)}
  .capacity small,.hint,.empty{color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .schedule-form{display:grid;grid-template-columns:minmax(220px,1fr) minmax(150px,220px) auto;gap:12px;align-items:end;margin-top:16px}
  .schedule-form label{display:grid;gap:6px;font-size:var(--text-xs);font-weight:700}
  .schedule-form select{width:100%}
  .schedule-form .primary{min-height:42px;white-space:nowrap}
  .message{color:var(--accent);font-size:var(--text-xs)}
  .recovery{padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel);color:var(--text);font-size:var(--text-xs);line-height:1.5}
  .error,.item-error{color:var(--danger);font-size:var(--text-xs)}
  .hosted-list{display:grid;gap:10px;margin-top:18px}
  .hosted-list article{padding:15px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .hosted-summary{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
  .hosted-summary>div{display:grid;gap:4px;min-width:0}
  .hosted-summary strong{overflow-wrap:anywhere}
  .hosted-summary small{color:var(--muted);font-size:var(--text-2xs)}
  .hosted-summary>span{flex:none;padding:4px 9px;border:1px solid color-mix(in srgb,var(--accent) 45%,var(--border));border-radius:99px;color:var(--accent);font:600 var(--text-2xs) var(--mono)}
  .hosted-summary>span.paused{border-color:var(--border);color:var(--muted)}
  dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:14px 0}
  dl div{min-width:0}
  dt{color:var(--muted);font-size:var(--text-2xs)}
  dd{margin:3px 0 0;font-size:var(--text-xs);overflow-wrap:anywhere}
  .actions{flex-wrap:wrap}
  @media(max-width:760px){
    .hosted .section-head{display:grid;gap:12px}
    .hosted .section-head .btn{justify-self:start}
    .schedule-form{grid-template-columns:1fr}
    .schedule-form .primary{width:100%}
    dl{grid-template-columns:1fr}
    .actions .btn{flex:1 1 145px}
  }
</style>
