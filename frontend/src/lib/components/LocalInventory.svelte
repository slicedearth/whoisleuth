<script lang="ts">
  import { onDestroy } from 'svelte';
  import { parseBoundedJsonObject } from '../../../../packages/analysis/bounded-json.mts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  let { label, sample, filename, limit = 128 * 1024, allowExample = true, accept, clear }: {
    label: string;
    sample: Record<string, unknown>;
    filename: string;
    limit?: number;
    allowExample?: boolean;
    accept: (input: Record<string, unknown>, at: string, fictional: boolean) => void;
    clear: () => void;
  } = $props();
  const example = $derived(JSON.stringify(sample, null, 2));
  let sequence = 0;
  let status = $state(''), error = $state('');
  onDestroy(() => { sequence++; });
  function reset() {
    sequence++;
    status = '';
    error = '';
    clear();
  }
  async function read(file: File | null) {
    reset();
    const request = sequence;
    try {
      if (file && (!file.size || file.size > limit)) throw new TypeError(`Choose a non-empty JSON file up to ${limit / 1024} KiB.`);
      status = 'Reading on this device…';
      const raw = file ? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) : example;
      if (request !== sequence) return;
      const input = parseBoundedJsonObject(raw, { label, maximumBytes: limit });
      const at = file ? new Date().toISOString() : '2026-06-01T00:00:00.000Z';
      accept(input, at, !file);
      status = file ? `Local review at ${at}` : 'Fictional example · reviewed on 1 June 2026';
    } catch (cause) {
      if (request !== sequence) return;
      clear();
      status = '';
      error = cause instanceof TypeError ? cause.message : 'Check the file format and values.';
    }
  }
</script>
<div class="inventory">
  <label>{label} · JSON, up to {limit / 1024} KiB
    <input type="file" accept=".json,application/json" onchange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void read(file);
    }} />
  </label>
  <div class="actions">
    {#if allowExample}<button type="button" class="btn" onclick={() => void read(null)}>Try a fictional example</button>{/if}
    <button type="button" class="btn" onclick={() => downloadLocalFile(new Blob([example], { type: 'application/json' }), filename)}>Download example JSON</button>
    {#if status || error}<button type="button" class="btn" onclick={reset}>Clear review</button>{/if}
  </div>
  {#if status}<p role="status">{status}</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>
<style>
  .inventory,label{display:grid;gap:10px;min-width:0}
  .actions{display:flex;gap:8px;flex-wrap:wrap}
  label{font-weight:600}
  input{max-width:100%;min-width:0}
  p{margin:0;color:var(--muted);font-size:var(--text-sm);overflow-wrap:anywhere}
</style>
