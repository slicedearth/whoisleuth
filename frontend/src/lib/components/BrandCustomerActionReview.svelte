<script lang="ts">
  import { onDestroy } from 'svelte';
  import { activeProfile } from '#lib/brand-profiles.ts';
  import { CUSTOMER_ACTIONS, CUSTOMER_ACTION_SCENARIOS, compareCustomerAction, type CustomerActionReference } from '../../../../packages/workspace/brand-customer-actions.mts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  let { disabled = false }: { disabled?: boolean } = $props();
  let scenario = $state<CustomerActionReference['scenario']>('support');
  let action = $state<CustomerActionReference['action'] | ''>('');
  let market = $state('');
  let check = $state.raw<{ brand: string; comparison: ReturnType<typeof compareCustomerAction> } | null>(null);
  let busy = $state(false), message = $state('');
  let generation = 0;
  function clear() { generation++; check = null; busy = false; message = ''; }
  onDestroy(() => { generation++; });
  async function review(event: SubmitEvent) {
    event.preventDefault();
    if (disabled || busy || !action) return;
    clear();
    const current = generation;
    const requested = { scenario, market, action };
    busy = true;
    try {
      const profile = await activeProfile();
      if (current !== generation) return;
      if (!profile) { message = 'No active Brand Profile is selected. The request was not compared.'; return; }
      check = { brand: profile.name, comparison: compareCustomerAction(profile.customerActionReferences ?? [], requested, new Date().toISOString()) };
    } catch (cause) {
      if (current === generation) message = cause instanceof TypeError ? cause.message : 'The active Brand reference could not be read.';
    } finally { if (current === generation) busy = false; }
  }
</script>

<details>
  <summary>Compare the requested action with Brand guidance</summary>
  <p>Describe the action in this selected material. The comparison uses the current active Brand, the exact market and scenario. It does not authenticate the message or decide whether it is phishing.</p>
  <form onsubmit={review}>
    <label>Scenario<select bind:value={scenario} onchange={clear}>{#each Object.entries(CUSTOMER_ACTION_SCENARIOS) as [value, label]}<option {value}>{label}</option>{/each}</select></label>
    <label>Market<input bind:value={market} required maxlength="20" placeholder="AU or GLOBAL" oninput={clear} /></label>
    <label>Action requested<select bind:value={action} onchange={clear} required><option value="">Choose the action shown</option>{#each Object.entries(CUSTOMER_ACTIONS) as [value, label]}<option {value}>{label}</option>{/each}</select></label>
    <button class="btn" type="submit" disabled={disabled || busy || !action}>Compare with active Brand</button>
  </form>
  {#if message}<p role="status">{message}</p>{/if}
  {#if check}
    <div role="status" class="action-result">
      <strong>{check.comparison.state === 'consistent' ? 'Consistent with this reference' : check.comparison.state === 'different' ? 'Different from this reference' : 'Not covered'} · {check.brand} · {check.comparison.market}</strong>
      {#if check.comparison.reference}
        <p>Expected: {CUSTOMER_ACTIONS[check.comparison.reference.action]} · <EvidenceTimestamp value={check.comparison.reference.reviewedAt} label="reference review time" unavailable="Review date unknown" /></p>
        <p>Source: <code>{check.comparison.reference.sourceUrl}</code></p>
      {:else}<p>No dated reference applies to these declared conditions. Other markets are not substituted.</p>{/if}
    </div>
  {/if}
</details>

<style>
  details,form,.action-result,label{min-width:0}form{display:grid;gap:8px;margin-block:8px}summary{cursor:pointer;min-height:44px;align-content:center}
  label{display:grid;gap:4px}input,select{width:100%;min-width:0;min-height:44px}
  p,strong{font-size:var(--text-xs);overflow-wrap:anywhere}p{margin:6px 0;color:var(--muted)}
  button{justify-self:start}.action-result{padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm)}
</style>
