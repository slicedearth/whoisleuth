<script lang="ts">
  import LocalInventory from './LocalInventory.svelte';
  import { preflightCustomerAction } from '#lib/analysis/customer-preflight.ts';
  import { preflightExample } from '#lib/analysis/customer-preflight-example.ts';
  import './decision-review.css';
  let review = $state.raw<ReturnType<typeof preflightCustomerAction> | null>(null);
  const steps = ['Approved', 'Draft', 'Received'];
</script>

<div class="decision-review">
  <h3>Did the customer receive the approved instructions?</h3>
  <p>Copy the approved route, draft and received test details into the template. Use aliases for senders, international numbers, and hostnames only. Use null for a field you could not check. Include a tracking host even when its destination is hidden.</p>
  <LocalInventory label="Customer communication preflight" sample={preflightExample} filename="customer-preflight.json"
    accept={(value, at) => { review = preflightCustomerAction(value, at); }} clear={() => { review = null; }} />
  {#if review}
    <h4>{review.channel} · {review.market} · {review.when}</h4>
    <p>Market exception at delivery: {review.exception}</p>
    {#if review.calls.some(value => value !== 'Not supplied')}
      <article><strong>Displayed number versus call target</strong>
        {#each review.calls as call, i}<p>{steps[i]} · {call}</p>{/each}
        <small>National numbers need a confirmed country code. Sender labels do not verify callbacks.</small>
      </article>
    {/if}
    {#each review.rows as row (row.field)}
      <article><strong>{row.field} · received versus approved: {row.result}</strong>
        {#each row.values as value, i}<p>{steps[i]} · {value ?? 'Not supplied'}</p>{/each}
        <small>Draft versus approved: {row.draft} · received versus draft: {row.transit}</small>
      </article>
    {/each}
  {/if}
</div>
