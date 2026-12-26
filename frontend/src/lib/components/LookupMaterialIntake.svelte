<script lang="ts">
  import LookupEvidenceReplay from './LookupEvidenceReplay.svelte';
  import MessageIntake from './MessageIntake.svelte';
  import DeferredSurface from './DeferredSurface.svelte';

  let { onselect, disabled }: { onselect: (target: string) => void | Promise<void>; disabled: boolean } = $props();
  const loadSvg = () => import('./SvgIntake.svelte'), loadReported = () => import('./ReportedMessageComparison.svelte');
  let svgOpen = $state(false), reportedOpen = $state(false);
</script>

<section class="intake-tools" aria-labelledby="lookup-material-intake">
  <h2 id="lookup-material-intake">Review supplied material</h2>
  <p>Choose a local review. Use extracted hostnames to prepare a Lookup, or reopen a browser replay without collecting again.</p>
  <MessageIntake {onselect} {disabled} headingLevel={3} />
  <details id="reported-messages" bind:open={reportedOpen}>
    <summary>Compare a set of reported messages</summary>
    {#if reportedOpen}
      <DeferredSurface load={loadReported} props={{ onselect, disabled }} loadingLabel="Opening the comparison…" unavailableLabel="The comparison could not be opened." />
    {/if}
  </details>
  <details bind:open={svgOpen}>
    <summary>Review an SVG without rendering it</summary>
    {#if svgOpen}
      <DeferredSurface load={loadSvg} props={{ onselect, disabled }} loadingLabel="Opening SVG review…" unavailableLabel="SVG review could not be opened." />
    {/if}
  </details>
  <LookupEvidenceReplay />
</section>

<style>
  .intake-tools{min-width:0;margin-top:var(--section-gap);border-block:1px solid var(--border);padding-block:12px;display:grid;gap:8px}
  h2,p{margin:0}h2{font-size:var(--text-md)}p{font-size:var(--text-xs);color:var(--muted)}
  summary{cursor:pointer;min-height:32px;padding-block:4px;line-height:1.5}
  summary:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
</style>
