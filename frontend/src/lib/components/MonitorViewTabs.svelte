<script lang="ts">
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

<div class="workspace-view-nav monitor-views" role="tablist" aria-label="Monitor views">
  {#each tabs as tab (tab.view)}
    <button role="tab" id={`tab-${tab.view}`} aria-selected={view === tab.view} aria-controls="monitor-view-panel"
      tabindex={view === tab.view ? 0 : -1} onpointerenter={() => preloadView(tab.view)} onfocus={() => preloadView(tab.view)}
      onclick={() => setView(tab.view)} onkeydown={tabKeydown}>
      <span class="tab-label">{tab.label}</span>
      {#if counts[tab.view] !== null}
        <span class="tab-count" aria-hidden="true">{counts[tab.view]}</span>
        <span class="sr-only">{counts[tab.view]} saved</span>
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
  .monitor-views{margin-block:0 16px}
  .monitor-views button{max-inline-size:100%;text-align:start}
  .tab-label{min-width:0;overflow-wrap:anywhere}
  .count-pending{display:inline-block;vertical-align:middle;width:1em;height:1em;border:2px dotted currentColor;border-radius:50%}
  @media(prefers-reduced-motion:no-preference){:global(:root:not([data-effects="minimal"])) .count-pending{animation:pending 1.2s ease-in-out infinite alternate}}
  @keyframes pending{to{opacity:.55}}
  .tab-count{min-inline-size:1.6em;padding-inline:4px;border-radius:var(--radius-sm);background:var(--panel-raised);color:var(--muted);font-size:var(--text-xs);font-variant-numeric:tabular-nums;text-align:center;line-height:1.55}
  @media(max-width:700px){
    .monitor-views{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px}
    .monitor-views button{justify-content:flex-start;gap:6px;padding:7px 6px;font-size:var(--text-xs)}
    .tab-count{font-size:var(--text-2xs)}
    .monitor-views:has(> :nth-child(3):last-child){grid-template-columns:repeat(3,minmax(0,1fr))}
    .monitor-views:has(> :nth-child(3):last-child) button{
      flex-direction:column;
      align-items:center;
      justify-content:center;
      gap:3px;
      padding:7px 3px;
      text-align:center;
    }
  }
</style>
