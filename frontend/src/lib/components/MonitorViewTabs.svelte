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
      <span class="tab-count" aria-hidden="true">{counts[tab.view] ?? '—'}</span>
      <span class="sr-only">{counts[tab.view] === null ? countStates[tab.view] === 'loading' ? 'count loading' : 'count unavailable' : `${counts[tab.view]} saved`}</span>
    </button>
  {/each}
</div>

<style>
  .monitor-views{margin-block:0 16px}
  button{position:relative;max-inline-size:100%;text-align:start}
  .tab-label{min-width:0;overflow-wrap:anywhere}
  .tab-count{flex:none;min-inline-size:calc(4ch + 14px);padding:1px 7px;border-radius:99px;background:var(--border);color:var(--text);font-size:var(--text-2xs);font-variant-numeric:tabular-nums;text-align:center}
  @media(max-width:760px){button{padding-inline:10px}}
</style>
