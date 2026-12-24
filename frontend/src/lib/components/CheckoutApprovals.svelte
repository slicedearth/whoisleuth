<script lang="ts">
  import { checkScriptApprovals } from '#lib/analysis/checkout-approvals.ts';
  import type { CaptureManifestContext } from '../../../../packages/interchange/web-capture-import.mts';
  import LocalInventory from './LocalInventory.svelte';
  import Pagination from './Pagination.svelte';
  import './decision-review.css';
  let { captures }: { captures:readonly CaptureManifestContext[] } = $props();
  const sample = {checkoutOrigin:'https://shop.example', approvals:[
    {release:'2.0', state:'basket', from:'2026-01-01T00:00:00Z', until:'2026-06-30T00:00:00Z',
      origin:'https://cdn.example',sha256:'a'.repeat(64)},
  ]};
  let index = $state(0), release = $state(''), checkout = $state(''), page = $state(1);
  let result = $state.raw<ReturnType<typeof checkScriptApprovals> | null>(null);
</script>

<details>
  <summary>Were these checkout scripts approved?</summary>
  <div class="decision-review">
    <label>Capture<select bind:value={index} onchange={() => { result=null; }}>{#each captures as item,i}
      <option value={i}>{i+1} · {item.finalOrigin ?? 'Unknown origin'} · {item.observedAt}</option>
    {/each}</select></label>
    <p>Identify the release and checkout state from your own records. Use origin null in the approval list for inline scripts.</p>
    <label>Release<input bind:value={release} oninput={() => { result=null; }} maxlength="64" /></label>
    <label>Checkout state<input bind:value={checkout} oninput={() => { result=null; }} maxlength="64" /></label>
    {#key JSON.stringify([index,release,checkout])}
      <LocalInventory allowExample={false} label="Dated script approvals" {sample} filename="script-approvals.json"
        accept={input => { result = checkScriptApprovals(input,captures[index]!,release,checkout); page = 1; }}
        clear={() => { result = null; }} />
    {/key}
    {#if result}
      <p role="status">{result.matched} of {result.bytes} captured script digests listed for this release and state.{result.partial ? ' Capture incomplete.' : ''}</p>
      {#each result.rows.slice((page-1)*10,page*10) as row}
        <article><strong>{row.label} · {row.outcome}</strong>
          {#if row.origin}<p>{row.origin}</p>{/if}
          {#if row.digest}<small>SHA-256 · {row.digest}</small>{/if}
        </article>
      {/each}
      <Pagination currentPage={page} pageCount={Math.ceil(result.rows.length/10)} setPage={next => page=next}
        ariaLabel="Script approval pages" pageInputLabel="Script approval page" />
      <p>Compare unlisted bytes with your deployment manifest. A captured response cannot show which element used it or whether it ran.</p>
    {/if}
  </div>
</details>
