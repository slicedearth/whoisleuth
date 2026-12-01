<script lang="ts">
  import { onDestroy } from 'svelte';
  import { DNS_CHANGE_ROW_LABELS, MAX_DNS_CHANGE_PLAN_BYTES, readDnsChangePlan, verifyDnsChange,
    type DnsChangeObservation, type DnsChangeVerification } from '../../../../packages/investigation/dns-change-verification.mts';

  let { observation }: { observation: DnsChangeObservation } = $props();
  let result = $state.raw<DnsChangeVerification | null>(null);
  let status = $state('');
  let generation = 0;
  let picker: HTMLInputElement;
  onDestroy(() => { generation++; });

  async function read(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const request = ++generation;
    result = null;
    status = 'Reading the selected plan locally…';
    try {
      if (!file.size || file.size > MAX_DNS_CHANGE_PLAN_BYTES) throw new RangeError('Choose a non-empty rehearsal export of up to 128 KiB.');
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (request !== generation) return;
      result = verifyDnsChange(readDnsChangePlan(raw), observation);
      status = 'Comparison ready.';
    } catch (error) {
      if (request === generation) status = error instanceof TypeError || error instanceof RangeError
        ? error.message : 'Could not read the selected rehearsal.';
    }
  }
</script>

<section aria-label="DNS change verification">
  <p>Compare a saved rehearsal with this Lookup for <strong>{observation.domain}</strong>. Only NS and DS are reviewed here. No source is refreshed.</p>
  <label>Choose a saved DNS change rehearsal <input bind:this={picker} type="file" accept=".json,application/json" onchange={read} /></label>
  <p role="status">{status}</p>
  {#if result}
    <p>Plan prepared <time datetime={result.planGeneratedAt}>{result.planGeneratedAt}</time>. {result.gate.pass ? 'The required supplied observations match.' : 'Some required observations differ or are not verified.'}</p>
    {#if !result.baselineComplete}<p>The rehearsal records an incomplete baseline.</p>{/if}
    <ul class="rows" aria-label="DNS change comparison">
      {#each result.rows as row (`${row.source}:${row.record}`)}
        <li>
          <div class="row-heading"><strong>{row.source} · {row.record}</strong><span>{DNS_CHANGE_ROW_LABELS[row.state]}</span></div>
          <dl>
            <div><dt>Before</dt><dd>{row.before?.join(' · ') || 'Not retained'}</dd></div>
            <div><dt>Planned</dt><dd>{row.planned ? row.planned.join(' · ') || 'No DS records intended' : 'Not specified'}</dd></div>
            <div><dt>Observed</dt><dd>{row.observed ? row.observed.join(' · ') || (row.state === 'matches' || row.state === 'differs' ? 'Published unsigned' : 'No values retained') : 'Not retained'}</dd></div>
          </dl>
          {#if row.observedAt}<p>Observed <time datetime={row.observedAt}>{row.observedAt}</time>.</p>{/if}
          {#if row.detail}<p>{row.detail}</p>{/if}
        </li>
      {/each}
    </ul>
    <details class="disclosure"><summary>Comparison scope</summary><ul>{#each result.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>
    <button type="button" class="btn" onclick={() => { generation++; result = null; status = 'Comparison cleared.'; picker?.focus(); }}>Clear comparison</button>
  {/if}
</section>

<style>
  section,.rows{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;padding:8px;overflow-wrap:anywhere}
  .rows{padding:0;list-style:none;margin:0}
  .rows>li{padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm)}
  .row-heading{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px}
  dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:8px 0}
  label{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
  input{inline-size:100%;min-inline-size:0;max-inline-size:100%}
  p,dt{margin:0;color:var(--muted)}dd{margin:0}button{justify-self:start}
  @media (max-width:540px){dl{grid-template-columns:1fr}}
</style>
