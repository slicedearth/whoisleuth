<script lang="ts">
  import DeferredSurface from './DeferredSurface.svelte';

  const load = () => import('./LookupEvidenceReplayForm.svelte');
  let opened = $state(false);
</script>

<details class="replay card" ontoggle={(event) => { if (event.currentTarget.open) opened = true; }}>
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
  .replay{margin-top:12px;padding:0;overflow:clip}
  summary{padding:13px var(--card-pad);cursor:pointer}
  summary span{display:inline-grid;width:calc(100% - 24px);gap:3px;vertical-align:top}
  summary strong{font:700 var(--text-sm) var(--font-sans)}
  summary small{color:var(--muted);font-size:var(--text-xs);line-height:1.45}
</style>
