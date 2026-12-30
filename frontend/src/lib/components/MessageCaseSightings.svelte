<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { closedBrowserLocalCollection } from '#lib/browser-local-data-service.ts';
  import { loadCases } from '#lib/cases.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';
  import CasePriorSightings from './CasePriorSightings.svelte';

  let { hostnames, originalDigest }: { hostnames: readonly string[]; originalDigest: string | null } = $props();
  let open = $state(false), selected = $state(''), busy = $state(false), failed = $state(false);
  let cases = $state.raw<CaseRecord[] | null>(null);
  let revision = 0;
  const closed = closedBrowserLocalCollection('cases');
  function clear() { revision++; cases = null; busy = false; failed = false; }
  onDestroy(clear);

  async function check() {
    if (!selected || !open || busy) return;
    clear();
    const current = revision;
    busy = true;
    try {
      const records = await loadCases();
      if (revision === current) cases = records;
    } catch { if (revision === current) failed = true; }
    finally { if (revision === current) busy = false; }
  }
</script>

<svelte:window onpagehide={clear} />
<details ontoggle={event => { open = event.currentTarget.open; if (!open) { selected = ''; clear(); } }}>
  <summary>Check earlier sightings in saved Cases</summary>
  {#if open}<section aria-label="Local sightings check">
    <p>Compare one extracted destination hostname or the exact selected file with saved Cases in this workspace. A match does not verify an observation or connect Cases.</p>
    <label>Value to check
      <select value={selected} onchange={event => { clear(); selected = event.currentTarget.value; }}>
        <option value="">Choose a value</option>
        {#each hostnames as hostname (hostname)}<option value={`host:${hostname}`}>Destination · {hostname}</option>{/each}
        {#if originalDigest}<option value="original">Identical selected file</option>{/if}
      </select>
    </label>
    {#if !closed}<button class="btn small" type="button" disabled={!selected || busy} onclick={() => void check()}>Check saved Cases</button>{/if}
    {#if busy}<p role="status">Checking saved Cases…</p>{/if}
    {#if failed || closed}<p role="alert">Saved Cases could not be read. {unavailableNextStep(['cases'], () => '')}</p>{/if}
    {#if cases}<CasePriorSightings records={cases} hostname={selected.startsWith('host:') ? selected.slice(5) : ''}
      fileDigest={selected === 'original' ? originalDigest : null} includeCaseDomain showEmpty />{/if}
  </section>{/if}
</details>

<style>
  summary { min-height: 32px; padding-block: 4px; cursor: pointer; line-height: 1.5; }
  section, label { display: grid; gap: .55rem; min-width: 0; }
  section { padding-block: .5rem; }
  p { margin: 0; overflow-wrap: anywhere; color: var(--muted); font-size: var(--text-xs); }
  select { width: min(100%, 32rem); }
  button { justify-self: start; max-width: 100%; white-space: normal; }
</style>
