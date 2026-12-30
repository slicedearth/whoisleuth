<script lang="ts">
  import { onDestroy } from 'svelte';
  import { browserLocalDataProvider } from '#lib/browser-local-data-service.ts';
  import type { WorkspaceCollectionFootprint } from '#lib/browser-local-data.ts';

  let open = $state(false), busy = $state(false), unavailable = $state(false);
  let rows = $state.raw<readonly WorkspaceCollectionFootprint[] | null>(null);
  let turn = 0;
  const formatted = (bytes: number) => `${bytes.toLocaleString('en-AU')} bytes`;
  function clear() { turn++; rows = null; busy = false; unavailable = false; }
  onDestroy(clear);

  async function measure() {
    if (busy || !open) return;
    const revision = ++turn;
    busy = true; rows = null; unavailable = false;
    try {
      const measured = await (await browserLocalDataProvider()).readFootprint();
      if (revision === turn) rows = [...measured].sort((a, b) => (b.recorded?.bytes ?? -1) - (a.recorded?.bytes ?? -1));
    } catch { if (revision === turn) unavailable = true; }
    finally { if (revision === turn) busy = false; }
  }
</script>

<svelte:window onpagehide={clear} />
<details class="footprint" ontoggle={event => { open = event.currentTarget.open; if (open) void measure(); else clear(); }}>
  <summary>Space used by this workspace</summary>
  {#if open}<section aria-label="Workspace storage breakdown">
    <p>These are recorded collection sizes and file references in this workspace. They do not measure disk overhead, browser quota or whether original bytes are available.</p>
    <button class="btn" type="button" disabled={busy} onclick={() => void measure()}>Refresh workspace sizes</button>
    {#if busy}<p role="status">Reading workspace sizes…</p>{/if}
    {#if unavailable}<p role="alert">Workspace size details are unavailable.</p>{/if}
    {#if rows}<p role="status">{rows.length} collection {rows.length === 1 ? 'size' : 'sizes'} reviewed.</p>
      <dl>
        {#each rows as row (row.id)}
          <div>
            <dt>{row.label}</dt>
            <dd>{row.recorded ? `${row.recorded.count} ${row.recorded.count === 1 ? 'record' : 'records'} · ${formatted(row.recorded.bytes)}${row.newerVersion === undefined ? ` of ${formatted(row.limitBytes)}` : `, saved by a newer version in format ${row.newerVersion}. Its records are closed here`}` : 'Recorded size unavailable'}
              {#if row.referencedOriginals !== undefined}<span>{row.referencedOriginals ? `${row.referencedOriginals.count} distinct ${row.referencedOriginals.count === 1 ? 'original' : 'originals'} referenced · ${formatted(row.referencedOriginals.bytes)}` : 'Original references unavailable'}</span>{/if}</dd>
          </div>
        {/each}
      </dl>
    {/if}
  </section>{/if}
</details>

<style>
  .footprint { margin-block: .75rem; min-width: 0; }
  summary { cursor: pointer; font-weight: 650; }
  section { display: grid; gap: .5rem; margin-block-start: .5rem; font-size: var(--text-xs); overflow-wrap: anywhere; }
  p, dl, dd { margin: 0; }
  dl > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: .35rem .75rem; border-top: 1px solid var(--border); padding-block: .5rem; }
  dt { font-weight: 650; }
  dd span { display: block; color: var(--muted); }
  button { justify-self: start; max-width: 100%; white-space: normal; }
  @media(max-width: 480px) { dl > div { grid-template-columns: minmax(0, 1fr); } }
</style>
