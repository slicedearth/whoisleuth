<script lang="ts">
  import { timelinePeriods, type TimelinePeriod } from '../analysis/timeline-periods.ts';
  let { times, selected, choose, clock, partial = false }: {
    times: readonly (string | null)[];
    selected: TimelinePeriod | null;
    choose: (value: TimelinePeriod | null) => void;
    clock: string;
    partial?: boolean;
  } = $props();
  const overview = $derived(timelinePeriods(times));
  const peak = $derived(Math.max(1, ...overview.bars.map(bar => bar.count)));
</script>

{#if times.length >= 8 || selected !== null}
  <div class="overview" role="group" aria-label="Timeline periods">
    <div class="caption">
      <strong>{partial ? 'Partial overview' : 'Period overview'} · UTC</strong>
      <div>
        {#if overview.undated}
          <button type="button" aria-pressed={selected === 'undated'} onclick={() => choose(selected === 'undated' ? null : 'undated')}>Undated ({overview.undated})</button>
        {/if}
        <button type="button" aria-pressed={!selected} onclick={() => choose(null)}>All periods</button>
      </div>
    </div>
    {#if overview.bars.length}
      <div class={['bars', { four: overview.bars.length === 4 }]}>
        {#each overview.bars as { period, count } (period.start)}
          {const active = $derived(!!selected && selected !== 'undated' && period.start === selected.start && period.end === selected.end)}
          <button type="button" aria-pressed={active} disabled={count === 0 && !active}
            aria-label={period.label + ' ' + count + (count === 1 ? ' record' : ' records') + ' · UTC'}
            onclick={() => choose(active ? null : period)}>
            <span class="range">{period.label}</span>
            <strong>{count}</strong>
            <span class="track" aria-hidden="true"><span style:height={count ? Math.max(5, 100 * count / peak) + '%' : '0'}></span></span>
          </button>
        {/each}
      </div>
    {/if}
    <p>{clock} {overview.bars.length ? 'An empty period means no matching records, not an absence of activity.' : 'No dated records in this view.'}</p>
    <p role="status">{selected === 'undated' ? 'Showing undated records' : selected ? 'Showing ' + selected.label + ' UTC' : ''}</p>
  </div>
{/if}

<style>
  .overview{container-type:inline-size;min-width:0;padding-block:4px 10px;border-block:1px solid var(--border);margin-bottom:6px;font-size:var(--text-xs);font-variant-numeric:tabular-nums}
  .caption,.caption>div{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px}
  .caption{margin-bottom:5px}
  .caption>strong{padding-block:6px}
  button{min-height:44px;padding:5px 8px;border:1px solid transparent;border-radius:var(--radius-sm);font:600 var(--text-xs)/1.4 var(--font-sans);color:var(--text);background:transparent;cursor:pointer}
  button:hover:not(:disabled),button[aria-pressed=true]{background:rgb(var(--interface-accent-rgb)/.09)}
  button[aria-pressed=true]{border-color:var(--interface-accent);color:var(--interface-accent)}
  button:disabled{cursor:default;opacity:1;color:var(--muted)}
  button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .bars{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,6rem),1fr));gap:6px}
  .bars button{display:grid;grid-template-rows:auto 30px 1fr;align-items:start;min-width:0;gap:4px;padding:4px 2px 8px;font-size:var(--text-2xs);overflow-wrap:anywhere}
  .bars strong{font-size:var(--text-sm)}
  .range{grid-row:3}
  .track{display:flex;justify-content:center;align-items:end;height:100%;border-bottom:1px solid var(--border-strong)}
  .track span{width:min(90%,8rem);background:rgb(var(--interface-accent-rgb)/.48);border-radius:3px 3px 0 0}
  button[aria-pressed=true] .track span{background:var(--interface-accent)}
  p{margin:7px 0 0;line-height:1.5;color:var(--muted)}
  p[role=status]{color:var(--text);font-weight:600}
  p:empty{margin:0}
  @container(max-width:39rem){
    .bars{grid-template-columns:repeat(auto-fit,minmax(min(100%,26%),1fr))}
    .bars.four{grid-template-columns:repeat(2,minmax(0,1fr))}
  }
  @media(forced-colors:active){.track span{background:ButtonText;forced-color-adjust:none}button[aria-pressed=true]{outline:2px solid Highlight}}
</style>
