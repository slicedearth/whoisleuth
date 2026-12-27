<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import { monitorViewNavigation } from '#lib/workspaces.ts';
  type View = 'inbox' | 'timeline' | 'watchlists' | 'cases' | 'campaigns' | 'relationships' | 'rules' | 'certificates';
  type Counts = Record<View, number | null>;
  type CountStates = Record<View, 'loading' | 'ready' | 'unavailable'>;


  let {
    view,
    counts,
    countStates,
    preloadView,
    setView,
  }: {
    view: View;
    counts: Counts;
    countStates: CountStates;
    preloadView: (view: View) => void;
    setView: (view: View) => void;
  } = $props();

  function countLabel(view: View): string {
    const single = counts[view] === 1;
    switch (view) {
      case 'inbox':
      case 'certificates': return single ? 'review item' : 'review items';
      case 'timeline': return single ? 'timeline entry' : 'timeline entries';
      case 'relationships': return single ? 'relationship group' : 'relationship groups';
      case 'rules': return single ? 'custom rule' : 'custom rules';
      default: return 'saved';
    }
  }

  const group = $derived(monitorViewNavigation.find(group => group.views.some(tab => tab.view === view)) ?? monitorViewNavigation[0]);
  const tabs = $derived(group.views);

  function tabKeydown(event: KeyboardEvent) {
    const current = tabs.findIndex((tab) => event.currentTarget === document.getElementById(`tab-${tab.view}`));
    let index = -1;
    if (event.key === 'ArrowRight') index = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') index = (current + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = tabs.length - 1;
    const next = tabs[index];
    if (!next) return;
    event.preventDefault();
    setView(next.view);
    const tablist = (event.currentTarget as HTMLButtonElement).closest('[role="tablist"]');
    requestAnimationFrame(() => tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus());
  }

</script>

<div class="workspace-view-nav monitor-views section-strip" {@attach sectionStrip} role="tablist" aria-label="Monitor views">
  {#each tabs as tab (tab.view)}
    <button role="tab" id={`tab-${tab.view}`} aria-selected={view === tab.view} aria-controls="monitor-view-panel"
      tabindex={view === tab.view ? 0 : -1} onpointerenter={() => preloadView(tab.view)} onfocus={() => preloadView(tab.view)}
      onclick={() => setView(tab.view)} onkeydown={tabKeydown}>
      <span class="tab-label">{tab.label}</span>
      {#if counts[tab.view] !== null}
        {const label = $derived(countLabel(tab.view))}
        <span class="tab-count" title={label} aria-hidden="true">{counts[tab.view]}</span>
        <span class="sr-only">{counts[tab.view]} {label}</span>
      {:else if countStates[tab.view] === 'unavailable'}
        <span class="tab-count" aria-hidden="true">N/A</span>
        <span class="sr-only">count unavailable</span>
      {:else if tab.view === view && countStates[tab.view] === 'loading'}
        <span class="tab-count" aria-hidden="true"><span class="count-pending" title="Loading count"></span></span>
        <span class="sr-only">count loading</span>
      {/if}
    </button>
  {/each}
</div>

<style>
  .monitor-views{margin-block:0 16px;padding-inline:2px}
  .monitor-views button{position:relative;max-inline-size:100%;text-align:start}
  .tab-label{min-width:0;white-space:normal;overflow-wrap:anywhere}
  .count-pending{display:inline-block;vertical-align:middle;width:1em;height:1em;border:2px dotted currentColor;border-radius:50%}
  @media(prefers-reduced-motion:no-preference){:global(:root:not([data-effects="minimal"])) .count-pending{animation:pending 1.2s ease-in-out infinite alternate}}
  @keyframes pending{to{opacity:.55}}
  .tab-count{min-inline-size:1.6em;padding-inline:4px;border-radius:var(--radius-sm);background:var(--panel-raised);color:var(--muted);font-size:var(--text-xs);font-variant-numeric:tabular-nums;text-align:center;line-height:1.55}
  @media(max-width:700px){
    .monitor-views button{gap:6px;padding-inline:8px}
    .tab-count{font-size:var(--text-2xs)}
  }
</style>
