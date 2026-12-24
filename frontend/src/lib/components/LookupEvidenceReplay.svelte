<script lang="ts">
  import DeferredSurface from './DeferredSurface.svelte';

  const load = () => import('./LookupEvidenceReplayForm.svelte');
  let opened = $state(false);
</script>

<details class="replay" ontoggle={(event) => { if (event.currentTarget.open) opened = true; }}>
  <summary>
    <span>
      <strong>Replay exported evidence</strong>
      <small>Open a browser replay file from the console or CLI export. No source is contacted.</small>
    </span>
  </summary>
  {#if opened}
    <DeferredSurface {load} props={{}} loadingLabel="Opening evidence replay…" unavailableLabel="Evidence replay could not be opened." />
  {/if}
</details>

<style>
  .replay{min-width:0}
  summary{min-height:32px;padding-block:4px;cursor:pointer;line-height:1.5}
  summary span{display:inline-grid;width:calc(100% - 24px);gap:3px;vertical-align:top}
  summary strong{font:inherit}
  summary small{color:var(--muted);font:400 var(--text-xs)/1.45 var(--font-sans)}
</style>
