<script lang="ts">
  import type {
    LookupTiming,
    LookupTimingSource,
  } from '#lib/analysis/lookup-response.ts';
  import { formatCollectionDuration } from '#lib/analysis/lookup-display-shared.ts';
  import { horizontalKeyboardScroll } from '#lib/horizontal-keyboard-scroll.ts';
  import { projectCollectionTiming } from '#lib/analysis/visualization-models.ts';
  import { LOOKUP_SOURCE_LABELS as sourceLabels } from '#lib/analysis/lookup-source-labels.ts';

  let { timing, embedded = false }: { timing: LookupTiming; embedded?: boolean } = $props();

  const chart = $derived(projectCollectionTiming(timing.sources, timing.totalMs));

  function displaySourceLabel(source: string): string {
    return sourceLabels[source as LookupTimingSource] ?? source;
  }

  function mobileBarStyle(source: (typeof chart.sources)[number]): string {
    const total = chart.totalMs;
    const start = Math.max(0, source.completedAfterMs - source.durationMs);
    const startPercent = Math.min(100, (start / total) * 100);
    const widthPercent = Math.max(2, Math.min(100 - startPercent, (source.durationMs / total) * 100));
    return `--timing-start:${startPercent}%;--timing-width:${widthPercent}%`;
  }
  const chartId = $props.id();
</script>

<section class={['collection-timing', { card: !embedded, embedded }]} aria-labelledby="collection-timing-title">
  <header>
    <div>
      {#if !embedded}<p class="eyebrow">Request diagnostics</p>{/if}
      {#if embedded}
        <h5 id="collection-timing-title">Collection timing</h5>
      {:else}
        <h4 id="collection-timing-title">Collection timing</h4>
      {/if}
    </div>
    <span class="chip info">{formatCollectionDuration(timing.totalMs)} total</span>
  </header>

  <p class="timing-note">
    Durations overlap and do not add up to the total. + times are measured from the start of this Lookup,
    not the source’s observation time. A finished branch may still return partial, unavailable or not-found evidence.
  </p>

  {#if chart.longestSource && chart.lastSettledSource}
    <dl class="timing-summary" aria-label="Collection timing summary">
      <div>
        <dt>Longest-running branch</dt>
        <dd>
          {displaySourceLabel(chart.longestSource.label)}
          <strong>{formatCollectionDuration(chart.longestSource.durationMs)}</strong>
        </dd>
      </div>
      <div>
        <dt>Last branch finished</dt>
        <dd>
          {displaySourceLabel(chart.lastSettledSource.label)}
          <strong>+{formatCollectionDuration(chart.lastSettledSource.completedAfterMs)}</strong>
        </dd>
      </div>
      <div>
        <dt>Request errors</dt>
        <dd>
          {chart.requestErrorCount ? `${chart.requestErrorCount} ${chart.requestErrorCount === 1 ? 'branch' : 'branches'}` : 'None observed'}
        </dd>
      </div>
    </dl>
  {/if}

  {#if chart.sources.length}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -- scrollable diagnostic chart must be keyboard reachable -->
    <div class="timing-chart" role="img" tabindex="0" aria-label={`Overlapping collection timing for ${chart.sources.length} source branches`} {@attach horizontalKeyboardScroll}>
      <svg class="data-chart" width={chart.width} height={chart.height} viewBox={`0 0 ${chart.width} ${chart.height}`} aria-hidden="true">
        <defs>
          <linearGradient id={`${chartId}-bar`}><stop offset="0" class="bar-stop-start" /><stop offset="1" class="bar-stop-end" /></linearGradient>
          <linearGradient id={`${chartId}-bar-rejected`} class="rejected"><stop offset="0" class="bar-stop-start" /><stop offset="1" class="bar-stop-end" /></linearGradient>
        </defs>
        {#each chart.ticks as tick}
          <line x1={tick.x} x2={tick.x} y1="18" y2={chart.height - 10} class="tick-line chart-grid-line" />
          <text x={tick.x} y="13" text-anchor="middle" class="tick-label chart-axis-text">{formatCollectionDuration(tick.value)}</text>
        {/each}
        {#each chart.sources as source, sourceIndex}
          <g class={['timing-source', { rejected: source.outcome === 'rejected' }]}>
            <text x="8" y={source.y + 13}>{displaySourceLabel(source.label)}</text>
            <!-- Bars grow from their exact start and rest at their exact measured width. -->
            <rect class="chart-grow" style={`--chart-index:${sourceIndex}`} fill={`url(#${chartId}-${source.outcome === 'rejected' ? 'bar-rejected' : 'bar'})`} x={source.x} y={source.y} width={source.width} height="17" rx="4">
              <title>{formatCollectionDuration(source.durationMs)} duration, finished at +{formatCollectionDuration(source.completedAfterMs)}</title>
            </rect>
            <circle class="chart-fade" style={`--chart-index:${sourceIndex + 6}`} cx={source.x + source.width} cy={source.y + 8.5} r="4" />
          </g>
        {/each}
      </svg>
      <div class="mobile-timing" aria-hidden="true">
        {#each chart.sources as source}
          <div class={['mobile-timing-source', { rejected: source.outcome === 'rejected' }]}>
            <span>{displaySourceLabel(source.label)}</span>
            <strong>{formatCollectionDuration(source.durationMs)} · +{formatCollectionDuration(source.completedAfterMs)}</strong>
            <i style={mobileBarStyle(source)}><b class="chart-grow"></b></i>
          </div>
        {/each}
      </div>
    </div>
    {#if chart.truncated}<p class="timing-limit">The visual is capped at {chart.sources.length} branches. The complete timing list remains available to assistive technology.</p>{/if}
  {/if}

  <ul class="timing-data" aria-label="Exact collection timing data">
    {#each timing.sources as source}
      <li>
        <span class="source">{sourceLabels[source.source]}</span>
        <span class={['outcome', { rejected: source.outcome === 'rejected' }]}>
          {source.outcome === 'rejected' ? 'request error' : 'finished'}
        </span>
        <span class="duration">{formatCollectionDuration(source.durationMs)}</span>
        <span class="settled">at +{formatCollectionDuration(source.completedAfterMs)}</span>
      </li>
    {/each}
  </ul>
</section>

<style>
  .collection-timing{min-width:0;padding:var(--card-pad)}
  .collection-timing.embedded{padding:4px 0 0}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
  header :is(h4,h5){margin:2px 0 0;font:700 var(--text-lg) var(--mono)}
  .embedded header h5{font-size:var(--text-sm)}
  header .chip{flex:0 0 auto}
  .timing-note{max-width:78ch;margin:10px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .timing-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0 0}
  .timing-summary>div{min-width:0;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .timing-summary dt{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase;letter-spacing:.04em}
  .timing-summary dd{display:flex;justify-content:space-between;gap:8px;min-width:0;margin:4px 0 0;color:var(--text);font-size:var(--text-xs);overflow-wrap:anywhere}
  .timing-summary strong{flex:none;color:var(--accent);font:650 var(--text-2xs) var(--mono);font-variant-numeric:tabular-nums}
  .timing-chart{max-width:100%;margin-top:14px;overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised);overscroll-behavior-x:contain}
  .timing-chart:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .timing-chart svg{min-width:680px}
  .mobile-timing{display:none}
  .timing-source text{fill:var(--muted);font-family:var(--mono);font-size:12px}
  .timing-source rect{stroke:var(--accent)}
  .bar-stop-start{stop-color:var(--accent);stop-opacity:.12}
  .bar-stop-end{stop-color:var(--accent);stop-opacity:.36}
  .rejected .bar-stop-start,.rejected .bar-stop-end{stop-color:var(--danger)}
  .timing-source circle{fill:var(--accent);stroke:var(--panel);stroke-width:var(--chart-line)}
  .timing-source.rejected rect{stroke:var(--danger)}
  .timing-source.rejected circle{fill:var(--danger)}
  .timing-limit{margin:7px 0 0;color:var(--muted);font-size:var(--text-2xs)}
  .timing-data{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0;list-style:none}
  @media(max-width:760px){
    .timing-summary{grid-template-columns:1fr}
    .timing-chart{overflow:visible}
    .timing-chart svg{display:none}
    .mobile-timing{display:grid;gap:11px;padding:12px}
    .mobile-timing-source{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 8px}
    .mobile-timing-source>span{min-width:0;color:var(--text);font:650 var(--text-2xs) var(--mono);overflow-wrap:anywhere}
    .mobile-timing-source>strong{color:var(--muted);font:600 var(--text-2xs) var(--mono);font-variant-numeric:tabular-nums;text-align:right}
    .mobile-timing-source>i{position:relative;grid-column:1/-1;height:10px;border:1px solid var(--border);border-radius:999px;background:rgb(var(--bg-rgb) / .5);overflow:hidden}
    .mobile-timing-source>i b{position:absolute;inset-block:1px;left:var(--timing-start);width:var(--timing-width);border-radius:999px;background:rgb(var(--accent-rgb) / .42);box-shadow:inset 0 0 0 1px var(--accent)}
    .mobile-timing-source.rejected>i b{background:rgb(var(--danger-rgb) / .22);box-shadow:inset 0 0 0 1px var(--danger)}
  }
</style>
