<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { LookupEvidenceReplay } from '#lib/analysis/lookup-evidence-replay.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import type { ZeekDnsPreview } from '../../../../packages/interchange/zeek-dns-preview.mts';

  let { replay, hostname }: { replay: LookupEvidenceReplay; hostname: string } = $props();
  const dns = $derived(replay.sources.find(source => source.id === 'dns'));
  const addresses = $derived(replay.facts.filter(fact => fact.id === 'dns.a' || fact.id === 'dns.aaaa'));
  let fileInput: HTMLInputElement;
  let file = $state.raw<File | null>(null);
  let start = $state(''), end = $state('');
  let result = $state.raw<ZeekDnsPreview | null>(null);
  let message = $state('');
  let busy = $state(false);
  let pending: AbortController | null = null;

  function invalidate() {
    pending?.abort();
    pending = null;
    busy = false;
    result = null;
    message = '';
  }

  function clear() {
    invalidate();
    file = null;
    if (fileInput) fileInput.value = '';
  }

  async function review() {
    if (!file || busy) return;
    invalidate();
    const request = pending = new AbortController();
    busy = true;
    try {
      const next = await runLookupEvidenceReplayWorker({
        kind: 'zeek', file: file.slice(), selection: { hostname, start: start.trim(), end: end.trim() },
      }, request.signal);
      if (pending === request) result = next;
    } catch (error) {
      if (pending === request) message = error instanceof Error ? error.message : 'The selected Zeek excerpt could not be read.';
    } finally {
      if (pending === request) { pending = null; busy = false; }
    }
  }

  onDestroy(invalidate);
</script>

<details class="zeek-preview">
  <summary>Compare a Zeek DNS excerpt</summary>
  <div class="body">
    <p>Review local sensor rows for <strong>{hostname}</strong> alongside this saved Lookup. Choose up to 500 JSON Lines rows (384 KiB). Nothing is imported, downloaded or sent.</p>
    <form onsubmit={event => { event.preventDefault(); void review(); }}>
      <label>Zeek DNS JSONL excerpt<input type="file" accept=".log,.jsonl,.ndjson,application/x-ndjson,text/plain" bind:this={fileInput}
        onchange={event => { invalidate(); file = event.currentTarget.files?.[0] ?? null; }} /></label>
      <details><summary>Limit sensor event times (optional)</summary>
        <div class="window">
          <label>From (ISO time with offset)<input type="text" maxlength="40" placeholder="2026-01-01T00:00:00Z" bind:value={start} oninput={invalidate} /></label>
          <label>Through (ISO time with offset)<input type="text" maxlength="40" placeholder="2026-01-01T23:59:59Z" bind:value={end} oninput={invalidate} /></label>
        </div>
      </details>
      <div class="actions">
        <button class="btn" type="submit" disabled={!file || busy}>{busy ? 'Reading excerpt…' : 'Preview sensor rows'}</button>
        {#if file}<button class="btn" type="button" onclick={clear}>Clear Zeek excerpt</button>{/if}
      </div>
    </form>
    {#if message}<p role="alert">{message}</p>{/if}
    {#if result}
      <p role="status">{result.rows.length} displayed · {result.counts.read} file rows · {result.counts.outOfScope} outside scope · {result.counts.unreadable} unreadable{#if result.counts.omitted} · {result.counts.omitted} matching rows beyond the display limit{/if}</p>
      <div class="sides">
        <section aria-label="Saved Lookup DNS">
          <h4>Saved Lookup DNS</h4>
          <p>{dns?.state ?? 'DNS state not retained'}{dns?.observedAt ? ` · ${dns.observedAt}` : ' · observation time not retained'}</p>
          {#if addresses.length}
            <dl>{#each addresses as fact (fact.id)}<div><dt>{fact.label}</dt><dd>{fact.value} · {fact.sourceState}</dd></div>{/each}</dl>
          {:else}
            <p>No A or AAAA result in this replay file.</p>
          {/if}
        </section>
        <section aria-label="Supplied Zeek sensor rows">
          <h4>Supplied Zeek sensor rows</h4>
          {#if result.rows.length}
            <ul>
              {#each result.rows as row (row.line)}
                <li><strong>{row.eventAt}</strong><br />
                  {row.questionType ?? 'Query type not recorded'} · {row.responseCode ?? 'Response code not recorded'} ·
                  {row.answerCount === null ? 'Answer list not recorded' : row.answerCount === 0 ? 'Empty recorded answer list' : `${row.answerCount} recorded answer ${row.answerCount === 1 ? 'entry' : 'entries'}`}
                  {row.truncated ? ' · Truncation flagged' : ''}
                </li>
              {/each}
            </ul>
          {:else}
            <p>No readable rows matched this hostname and time selection. This does not establish that no DNS activity occurred.</p>
          {/if}
        </section>
      </div>
      <p>Sensor and Lookup observations keep separate clocks and collection points. Answer strings, endpoint addresses and identifiers are not shown. A supplied response is not a current public DNS or registration verdict.</p>
    {/if}
  </div>
</details>

<style>
  .zeek-preview{border-top:1px solid var(--border);padding-top:12px;min-width:0}
  .body,form,.sides section{display:grid;gap:10px;min-width:0}
  .body{padding-top:10px;font-size:var(--text-xs);overflow-wrap:anywhere}
  p,h4,dl,dd{margin:0}p{color:var(--muted)}p[role=alert]{color:var(--amber)}
  label{display:grid;gap:6px;min-width:0}input{max-width:100%;min-width:0}
  .actions{display:flex;gap:8px;flex-wrap:wrap}
  .sides,.window{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .window{margin-top:8px}.sides section{padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);align-content:start}
  ul{list-style:none;display:grid;gap:6px;margin:0;padding:0}li{border-top:1px solid var(--border);padding-top:6px}
  @media(max-width:640px){.sides,.window{grid-template-columns:minmax(0,1fr)}}
</style>
