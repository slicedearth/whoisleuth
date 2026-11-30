<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { compareCaseHandoffCopies, CaseHandoffChange } from '../../../../packages/cases/case-handoff-comparison.mts';
  import ArtifactPreview from './ArtifactPreview.svelte';

  let {
    comparison, labels = ['Baseline export', 'Comparison export'], sides = ['baseline', 'comparison'],
    name = 'Case export comparison', valuesName = 'Selected comparison values', emptyMessage = 'No differences in compared Case content.',
  }: {
    comparison: ReturnType<typeof compareCaseHandoffCopies>;
    labels?: readonly [string, string];
    /** Short names for each side in the status line. */
    sides?: readonly [string, string];
    /** Distinguishes several views on one page for assistive technology. */
    name?: string;
    valuesName?: string;
    emptyMessage?: string;
  } = $props();
  type Row = ReturnType<typeof compareCaseHandoffCopies>['rows'][number];
  const id = $props.id();
  const panelId = `${id}-comparison-values`;
  const pageSize = 10;
  let page = $state(1), showUnchanged = $state(false), selected = $state(''), query = $state('');
  let inlineValues = $state(false);
  let panel = $state<HTMLElement>();
  let heading = $state<HTMLHeadingElement>();
  let trigger: HTMLButtonElement | null = null;
  const states = $derived<Record<CaseHandoffChange, string>>({
    unchanged: 'Unchanged', changed: 'Changed content',
    baseline_only: `Only in ${labels[0].toLowerCase()}`, comparison_only: `Only in ${labels[1].toLowerCase()}`,
  });
  const fieldLabel = (field: string) => field.replace(/([a-z])([A-Z])/gu, '$1 $2').replace(/^./u, letter => letter.toUpperCase());
  const eligible = $derived(comparison.rows.filter(row => showUnchanged || row.state !== 'unchanged'));
  const search = $derived(query.trim().toLowerCase());
  const rows = $derived(search ? eligible.filter(row => row.field.toLowerCase().includes(search)
    || fieldLabel(row.field).toLowerCase().includes(search) || row.recordId?.toLowerCase().includes(search)) : eligible);
  const pages = $derived(Math.max(1, Math.ceil(rows.length / pageSize)));
  const visible = $derived(rows.slice((page - 1) * pageSize, page * pageSize));
  const active = $derived(visible.find(row => row.key === selected));
  const values = $derived(active ? [active.baseline, active.comparison].map(value => value === undefined
    ? null : new Blob([JSON.stringify(value)], { type: 'application/json' })) : []);
  function clearSelection() { selected = ''; trigger = null; }
  function resetPage() { page = 1; clearSelection(); }
  $effect(() => { comparison; query = ''; resetPage(); });

  onMount(() => {
    const narrow = matchMedia('(max-width: 700px)');
    inlineValues = narrow.matches;
    function relocate(event: MediaQueryListEvent) {
      const focused = panel?.contains(document.activeElement);
      const key = selected;
      inlineValues = event.matches;
      if (focused) void tick().then(() => {
        if (selected === key && document.activeElement === document.body) heading?.focus();
      });
    }
    narrow.addEventListener('change', relocate);
    return () => narrow.removeEventListener('change', relocate);
  });

  async function closeValues() {
    const returnTo = trigger;
    clearSelection();
    await tick();
    if (!selected && returnTo?.isConnected) returnTo.focus();
  }

  async function inspect(key: string, button: HTMLButtonElement) {
    if (selected === key) return closeValues();
    const current = comparison;
    const previousFocus = document.activeElement;
    trigger = button;
    selected = key;
    await tick();
    if (current === comparison && selected === key
      && (document.activeElement === button || document.activeElement === previousFocus)) heading?.focus();
  }
</script>

{#snippet detail(row: Row)}
  <section class="selected-values" id={panelId} bind:this={panel} aria-label={valuesName}>
    <div class="values-heading">
      <h4 bind:this={heading} tabindex="-1">{fieldLabel(row.field)}{row.order ? ' · order of shared records' : ''}{row.recordId ? ` · ${row.recordId}` : ''}</h4>
      <button class="btn" type="button" onclick={() => void closeValues()}>Close values</button>
    </div>
    <div class="values">{#each labels as label, side}<section aria-label={`${label} value`}>
      <h5>{label}</h5>
      {#if values[side]}<ArtifactPreview file={values[side]!} mediaType="application/json" {label} focusOnReady={false} />
      {:else}<p>Not present in this selected copy.</p>{/if}
    </section>{/each}</div>
  </section>
{/snippet}

<div class="comparison-view">
  <p role="status" aria-label={`${name} status`}>{comparison.state === 'unavailable'
    ? 'Comparison unavailable — select both a baseline and a comparison export.'
    : `${comparison.counts.changed} changed · ${comparison.counts.comparison_only} only in ${sides[1]} · ${comparison.counts.baseline_only} only in ${sides[0]} · ${comparison.counts.unchanged} unchanged`}
    {#if comparison.state === 'ready' && search}<br>Filter matches {rows.length} of {eligible.length} rows.{/if}</p>
  {#if comparison.state === 'ready'}
    <div class="filters">
      <label class="filter"><input type="checkbox" bind:checked={showUnchanged} onchange={resetPage}> Show unchanged content</label>
      {#if eligible.length > pageSize || query}<label class="find-row">Filter fields or record IDs <span class="sr-only">in {name}</span>
        <input type="search" bind:value={query} maxlength="160" autocomplete="off" spellcheck="false" oninput={resetPage}>
      </label>{/if}
    </div>
    {#if !rows.length}<p>{search ? 'No displayed fields or record IDs match this filter.' : emptyMessage}</p>{/if}
    <ul class="records">
      {#each visible as row (row.key)}<li>
        <strong>{fieldLabel(row.field)}{row.order ? ' · order of shared records' : ''}</strong>
        {#if row.recordId}<code>{row.recordId}</code>{/if}
        <span>{states[row.state]}</span>
        <button class="btn" type="button" aria-expanded={row.key === selected} aria-controls={row.key === selected ? panelId : undefined} onclick={event => void inspect(row.key, event.currentTarget)}>Inspect values<span class="sr-only"> for {fieldLabel(row.field)}{row.recordId ? ` ${row.recordId}` : row.order ? ' record order' : ''}</span></button>
        {#if inlineValues && active?.key === row.key}{@render detail(row)}{/if}
      </li>{/each}
    </ul>
    {#if pages > 1}<nav aria-label={`${name} pages`}>
      <button class="btn" disabled={page <= 1} onclick={() => { page--; clearSelection(); }}>Previous differences</button>
      <span>Page {page} of {pages}</span>
      <button class="btn" disabled={page >= pages} onclick={() => { page++; clearSelection(); }}>Next differences</button>
    </nav>{/if}
    {#if !inlineValues && active}{@render detail(active)}{/if}
  {/if}
</div>

<style>
  .comparison-view, .selected-values { display: grid; gap: 12px; min-width: 0; }
  .selected-values { padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  .values-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  p, h4, h5 { margin: 0; overflow-wrap: anywhere; }
  p { max-width: 85ch; color: var(--muted); font-size: var(--text-xs); line-height: 1.6; }
  .values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .values > section { min-width: 0; }
  .filters { display: flex; align-items: end; flex-wrap: wrap; gap: .25rem 1rem; }
  .filter, nav { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .filter { min-height: var(--control-h); cursor: pointer; }
  .find-row { display: grid; flex: 0 1 23rem; min-width: 0; gap: 4px; font-size: var(--text-sm); }
  .find-row input { min-width: 0; width: 100%; }
  .records { list-style: none; padding: 0; margin: 0; }
  .records > li { display: grid; gap: 6px; padding: 12px 0; border-bottom: 1px solid var(--border); }
  code { overflow-wrap: anywhere; }
  button { justify-self: start; }
  h4 { scroll-margin-top: 9rem; }
  @media (max-width: 700px) { .values { grid-template-columns: minmax(0, 1fr); } }
</style>
