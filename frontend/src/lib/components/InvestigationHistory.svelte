<script lang="ts">
  import InvestigationSketch from './InvestigationSketch.svelte';
  import { tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { InvestigationHistory, InvestigationHistoryFilters } from '#lib/analysis/investigation-search.ts';
  import { investigationStoreLabels, investigationObservationLabels } from '#lib/analysis/investigation-search-labels.ts';
  import type { InvestigationSearchSession } from '#lib/investigation-search-session.ts';
  import type { SavedInvestigationHistory } from '#lib/investigation-search-worker-model.ts';
  import { captureConsoleReferenceScope, rememberConsoleCaseSourcePin, type ConsoleReferenceScope } from '#lib/console-workflow-state.ts';
  import { caseSourcePinAnchor, caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import type { InfrastructureSourcePin } from '#lib/analysis/investigation-projection.ts';
  import Pagination from './Pagination.svelte';

  let { session, entityId, onopen, onsettled, selectedFile = false, page = $bindable(1), filters = $bindable({}) }: {
    session: InvestigationSearchSession | null;
    entityId: string;
    onopen: (event: MouseEvent, href: string) => void;
    onsettled?: (result: InvestigationHistory | null) => void;
    selectedFile?: boolean;
    page?: number;
    filters?: InvestigationHistoryFilters;
  } = $props();
  const historyId = $props.id();
  let response = $state.raw<SavedInvestigationHistory | null>(null);
  let responseScope: ConsoleReferenceScope | null = null;
  let error = $state('');
  let sourceError = $state('');
  let pending = $state(false);
  let heading = $state<HTMLHeadingElement>();
  let focusPage = false;
  const emptyFilters = { since: '', until: '', store: '', kind: '', source: '' } as const;
  let draft = $state<{ -readonly [K in keyof InvestigationHistoryFilters]: InvestigationHistoryFilters[K] }>(untrack(() => ({ ...emptyFilters, ...filters })));
  let filtering = $state(untrack(() => Object.values(filters).some(Boolean)));

  function applyFilters(event: SubmitEvent) {
    event.preventDefault();
    filters = { ...draft, source: draft.source?.trim() ?? '' };
    page = 1;
  }

  function openSourcePin(event: MouseEvent, source: InfrastructureSourcePin) {
    const navigationId = responseScope && rememberConsoleCaseSourcePin(source, responseScope);
    if (navigationId === null) {
      sourceError = 'This source reference is no longer available in the current tab. Reopen saved history to review the current evidence.';
      return;
    }
    sourceError = '';
    const href = `${caseWorkspaceHref(source.caseId, 'evidence')}#${caseSourcePinAnchor(navigationId)}`;
    onopen(event, href);
    if (!event.defaultPrevented) void goto(href).catch(() => { sourceError = 'The source Case could not be opened. Saved evidence is unchanged.'; });
  }

  $effect(() => {
    const current = session;
    const selected = entityId;
    const requestedPage = page;
    const scope = { ...filters };
    if (!current) return;
    let active = true;
    const workspaceScope = selectedFile ? null : untrack(captureConsoleReferenceScope);
    pending = true;
    response = null;
    responseScope = null;
    error = ''; sourceError = '';
    void current.history(selected, requestedPage, scope).then(async value => {
      if (!active) return;
      response = value;
      responseScope = workspaceScope;
      pending = false;
      onsettled?.(value);
      if (focusPage) {
        focusPage = false;
        await tick();
        if (active) heading?.focus({ preventScroll: true });
      }
    }).catch(() => {
      if (!active) return;
      pending = false;
      error = 'Saved history could not be read. Close and reopen this section to retry.';
      onsettled?.(null);
    });
    return () => { active = false; };
  });
</script>

<section class="saved-history" aria-label="Retained observation history" aria-busy={pending}>
  <details bind:open={filtering}>
    <summary>Filter history</summary>
    <form class="history-filters" onsubmit={applyFilters}>
      <label>From date (UTC)<input type="date" bind:value={draft.since} /></label>
      <label>Through date (UTC)<input type="date" bind:value={draft.until} /></label>
      {#if !selectedFile}
        <label>Saved collection<select bind:value={draft.store}><option value="">All collections</option>{#each Object.entries(investigationStoreLabels) as [store, label]}<option value={store}>{label}</option>{/each}</select></label>
      {/if}
      <label>Record role<select bind:value={draft.kind}><option value="">All roles</option>{#each Object.entries(investigationObservationLabels) as [kind, label]}<option value={kind}>{label}</option>{/each}</select></label>
      <label>Exact source label<input maxlength="40" bind:value={draft.source} autocomplete="off" /></label>
      <div class="actions"><button type="submit" class="btn small" disabled={pending}>Apply history filters</button><button type="button" class="btn small" disabled={pending} onclick={() => { draft = { ...emptyFilters }; filters = {}; page = 1; }}>Clear filters</button></div>
    </form>
  </details>
  {#if error}<p role="alert">{error}</p>
  {:else if pending || !response}<p role="status">Reading saved history…</p>
  {:else if response.state === 'invalid_filter'}<p role="alert">{response.limitations[0]}</p>
  {:else if response.state !== 'ready'}<p role="status">This item is no longer available in saved work.</p>
  {:else}
    <h4 tabindex="-1" bind:this={heading}>{response.total} retained observation{response.total === 1 ? '' : 's'}</h4>
    {#if response.total !== response.availableTotal}<p>Showing {response.total} of {response.availableTotal} admitted records for this identity.</p>{/if}
    {#if response.total}<p class="interval">{formatEvidenceDate(response.firstObservedAt, 'Unknown first observation')} – {formatEvidenceDate(response.lastObservedAt, 'Unknown last observation')}</p>
    {:else}<div class="empty-state inline"><InvestigationSketch scene="timeline" /><p>No saved observations match this view. Clear the filters to see all available history.</p></div>{/if}
    {#if response.partial}<p>Some saved evidence or source coverage is incomplete.</p>{/if}
    {#if sourceError}<p role="alert">{sourceError}</p>{/if}
    <ol>
      {#each response.entries as entry, index (entry.id)}
        {const row = $derived(`${historyId}-observation-${index}`)}
        <li>
          <div class="entry-heading"><time id={`${row}-time`} datetime={entry.observedAt}>{formatEvidenceDate(entry.observedAt)}</time><span>{entry.complete === true && entry.truncated !== true ? 'Complete' : entry.complete === null && entry.truncated !== true ? 'Completeness unknown' : 'Partial'}</span></div>
          <p>{investigationObservationLabels[entry.kind]} · <span id={`${row}-source`}>{entry.source}</span> · {entry.recordId}</p>
          {#if selectedFile}<p>From the selected Case export. No workspace source was opened.</p>
          {:else if entry.sourcePin}
            <button type="button" class="btn small" id={`${row}-open`} aria-labelledby={`${row}-open ${row}-source ${row}-time ${row}-position`}
              onclick={event => { if (entry.sourcePin) openSourcePin(event, entry.sourcePin); }}>Open source pin</button>
            <span id={`${row}-position`} hidden>Row {index + 1}</span>
          {:else if entry.href}<a href={entry.href} onclick={event => onopen(event, entry.href)}>{entry.action}</a>
          {:else}<p>{entry.action}; the retained observation is shown here without starting a new check.</p>{/if}
          {#if entry.limitations.length}<details><summary>Source limitations</summary><ul>{#each entry.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>{/if}
        </li>
      {/each}
    </ol>
    <Pagination currentPage={response.page} pageCount={response.pageCount} setPage={value => { focusPage = true; page = value; }} ariaLabel="Retained history pages" />
    <details><summary>History scope</summary><ul>{#each response.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>
  {/if}
</section>

<style>
  .saved-history{min-width:0;margin-top:12px;font-size:var(--text-xs);line-height:1.55}
  h4{margin:0;font:700 var(--text-sm) var(--mono)}
  p{margin:6px 0;overflow-wrap:anywhere}.interval{color:var(--muted)}
  ol{list-style:none;margin:12px 0;padding:0;display:grid;gap:12px}
  ol>li{min-width:0;border-top:1px solid var(--border);padding-top:10px}
  .entry-heading{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;color:var(--muted)}
  a{display:inline-block;padding-block:4px;color:var(--accent);overflow-wrap:anywhere}
  details{margin-top:8px}summary{cursor:pointer}ul{padding-left:20px;overflow-wrap:anywhere}
  .history-filters { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin-block:8px 12px; }
  label { display:grid; gap:4px; min-width:0; } input,select{min-width:0;width:100%;max-width:100%}
  .actions { display:flex; flex-wrap:wrap; gap:8px; grid-column:1 / -1; }
  @media(max-width:550px){.history-filters{grid-template-columns:minmax(0,1fr)}}
</style>
