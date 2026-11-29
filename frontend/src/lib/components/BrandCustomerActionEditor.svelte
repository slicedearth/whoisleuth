<script lang="ts">
  import { MAX_CUSTOMER_ACTION_REFERENCES } from '../../../../packages/contracts/workspace-portability.mts';
  import { CUSTOMER_ACTIONS, CUSTOMER_ACTION_SCENARIOS, type CustomerActionReference } from '../../../../packages/workspace/brand-customer-actions.mts';
  let { references, disabled, onchange }: {
    references: readonly CustomerActionReference[]; disabled: boolean; onchange: (value: CustomerActionReference[]) => void;
  } = $props();
  function update(index: number, patch: Partial<CustomerActionReference>) {
    onchange(references.map((item, current) => current === index ? { ...item, ...patch } : item));
  }
</script>

<fieldset class="customer-action-editor" {disabled}>
  <legend>What the Brand asks customers to do</legend>
  <p>Add one sourced expectation for an exact scenario and market. Use a public documentation URL without a query or fragment. These references do not change collection, matching or Risk.</p>
  {#each references as item, index}
    <fieldset class="reference">
      <legend>Reference {index + 1}</legend>
      <label>Scenario<select value={item.scenario} onchange={event => update(index, { scenario: event.currentTarget.value as CustomerActionReference['scenario'] })}>
        {#each Object.entries(CUSTOMER_ACTION_SCENARIOS) as [value, label]}<option {value}>{label}</option>{/each}
      </select></label>
      <label>Market<input value={item.market} maxlength="20" placeholder="AU or GLOBAL" oninput={event => update(index, { market: event.currentTarget.value })} /></label>
      <label>Expected action<select value={item.action} onchange={event => update(index, { action: event.currentTarget.value as CustomerActionReference['action'] })}>
        {#each Object.entries(CUSTOMER_ACTIONS) as [value, label]}<option {value}>{label}</option>{/each}
      </select></label>
      <label>Last reviewed<input type="date" value={item.reviewedAt.slice(0, 10)} onchange={event => update(index, { reviewedAt: event.currentTarget.value ? event.currentTarget.value + 'T00:00:00Z' : '' })} /></label>
      <label class="reference-source">Public reference URL<input type="url" maxlength="2048" value={item.sourceUrl} oninput={event => update(index, { sourceUrl: event.currentTarget.value })} /></label>
      <button class="btn small" type="button" onclick={() => onchange(references.filter((_, current) => current !== index))}>Remove reference {index + 1}</button>
    </fieldset>
  {/each}
  <button class="btn" type="button" disabled={references.length >= MAX_CUSTOMER_ACTION_REFERENCES}
    onclick={() => onchange([...references, { scenario: 'support', market: '', action: 'contact_support', sourceUrl: '', reviewedAt: '' }])}>Add customer-action reference</button>
</fieldset>

<style>
  fieldset{min-width:0}legend{font-weight:700}p{margin:0;font-size:var(--text-xs);color:var(--muted);overflow-wrap:anywhere}
  .customer-action-editor,.reference{display:grid;gap:10px;padding:12px;min-inline-size:0;border:1px solid var(--border);border-radius:var(--radius-sm)}
  .reference{grid-template-columns:repeat(2,minmax(0,1fr))}
  label{display:grid;gap:4px;min-width:0}input,select{width:100%;min-width:0;min-height:44px}
  .reference-source{grid-column:1/-1}button{justify-self:start}
  @media(max-width:570px){.reference{grid-template-columns:1fr}}
</style>
