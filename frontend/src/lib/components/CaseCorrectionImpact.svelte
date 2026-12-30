<script lang="ts">
  import CasePacketCopySelection from './CasePacketCopySelection.svelte';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { CaseActionRecord } from '../../../../packages/cases/case-response-records.mts';
  import { caseCorrectionImpact, type CaseCorrectionDelivery } from '../../../../packages/cases/case-correction-impact.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { caseEvidenceChoiceName } from '#lib/analysis/case-evidence-presentation.ts';

  // Read-only until the analyst chooses one delivery, and then it only opens the existing correction form.
  let { record, disabled = false, onprepare }: {
    record: CaseRecord; disabled?: boolean;
    onprepare: (actionId: string, eventId: string) => void | Promise<void>;
  } = $props();
  const SHOWN = 20;
  let claimId = $state(''), expanded = $state(false), shown = $state(SHOWN);
  let verified = $state.raw<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  let root = $state<HTMLDetailsElement>(), select = $state<HTMLSelectElement>();
  const impact = $derived(expanded && claimId ? caseCorrectionImpact(record, claimId, verified) : null);
  const included = $derived(impact?.deliveries.filter(item => item.includedPinIds?.length).length ?? 0);
  const unknown = $derived(impact?.deliveries.filter(item => item.includedPinIds === null).length ?? 0);

  const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const label = (id: string) => { const index = record.evidencePins.findIndex(pin => pin.id === id); return index < 0 ? id : caseEvidenceChoiceName(record.evidencePins[index]!, index); };
  const contents = (item: CaseCorrectionDelivery) => item.includedPinIds === null ? 'Unknown. No verified copy of this packet.'
    : item.includedPinIds.length ? `Listed in the verified packet: ${item.includedPinIds.map(label).join(', ')}.` : 'The verified packet lists none of the linked pins.';
  const status = (action: CaseActionRecord) => {
    const sent = action.history.findLast(event => event.applied && event.nextState === 'submitted');
    const name = action.correction?.purpose === 'retraction_request' ? 'Retraction request' : 'Correction';
    return `${name}: ${action.state.replaceAll('_', ' ')}${sent ? `, recorded as sent ${formatEvidenceDate(sent.occurredAt)}` : ', not sent'}`;
  };

  export async function trace(id: string) {
    if (!root) return;
    root.open = true; expanded = true; claimId = id; shown = SHOWN;
    root.scrollIntoView({ block: 'start' });
    select?.focus({ preventScroll: true });
  }
</script>

{#if record.assertions.length}
  <details class="impact" bind:this={root} bind:open={expanded} ontoggle={event => { if (!event.currentTarget.open) verified = new Map(); }}>
    <summary>Trace the impact of a correction</summary>
    <section aria-label="Impact of a correction">
      <p>Choose a claim that was wrong or changed. This lists what cites the same evidence and which recorded deliveries contained it. Nothing is sent, closed or changed.</p>
      <label>Claim <select bind:this={select} bind:value={claimId} onchange={() => { shown = SHOWN; }}>
        <option value="">Select a claim</option>
        {#each record.assertions as claim (claim.id)}<option value={claim.id}>{claim.statement}</option>{/each}
      </select></label>
      {#if impact}
        <h3>Linked evidence ({impact.pins.length})</h3>
        {#if impact.pins.length}
          <ul>{#each impact.pins as { pin, stance } (pin.id)}<li><strong>{label(pin.id)}</strong><span>{stance === 'supports' ? 'Supports the claim' : stance === 'contradicts' ? 'Contradicts the claim' : 'Relationship unresolved'} · {pin.source} · {formatEvidenceDate(pin.observedAt)}</span></li>{/each}</ul>
        {:else}<p>No retained pin is linked to this claim, so decisions and deliveries cannot be connected to it.</p>{/if}
        {#if impact.missingPins}<p>{plural(impact.missingPins, 'linked pin is', 'linked pins are')} no longer in this Case.</p>{/if}
        {#if impact.decisions.length || impact.otherClaims.length}
          <h3>Also citing this evidence ({impact.decisions.length + impact.otherClaims.length})</h3>
          <ul>
            {#each impact.decisions as { decision, pinIds } (decision.id)}<li><strong>Decision: {decision.summary}</strong><span>{formatEvidenceDate(decision.createdAt)} · cites {pinIds.map(label).join(', ')}{decision.evidencePinIds.length > pinIds.length ? ` and ${plural(decision.evidencePinIds.length - pinIds.length, 'other pin')}` : ''}</span></li>{/each}
            {#each impact.otherClaims as { claim, pinIds } (claim.id)}<li><strong>Claim: {claim.statement}</strong><span>Cites {pinIds.map(label).join(', ')}</span></li>{/each}
          </ul>
          <p class="note">Sharing a pin does not show that a decision relied on this claim, or that a recipient was told about the decision.</p>
        {/if}
        {#if impact.deliveries.length}
          <h3>Recorded deliveries ({impact.deliveries.length})</h3>
          <CasePacketCopySelection deliveries={impact.deliveries} onverified={(inventories) => { verified = inventories; }} />
          <p role="status">{included} contained linked evidence, {impact.deliveries.length - included - unknown} did not, {unknown} unknown.</p>
          <ol>
            {#each impact.deliveries.slice(0, shown) as item (item.key)}
              <li class={{ found: item.includedPinIds?.length }}>
                <strong>{item.receipt.recipient}</strong>
                <span>Recorded as sent {formatEvidenceDate(item.event.occurredAt)} · packet …{item.receipt.packetDigestSha256.slice(-8)}</span>
                <span>{contents(item)}</span>
                <span>{#each item.corrections as action (action.id)}{status(action)}. {:else}No correction recorded for this delivery.{/each}</span>
                {#if item.includedPinIds?.length}
                  {#if item.unavailable}<span>{item.unavailable}</span>
                  {:else}<button class="btn small" type="button" {disabled} aria-label={`Prepare a correction for ${item.receipt.recipient}, sent ${formatEvidenceDate(item.event.occurredAt)}`} onclick={() => void onprepare(item.action.id, item.event.id)}>Prepare a correction</button>{/if}
                {/if}
              </li>
            {/each}
          </ol>
          {#if impact.deliveries.length > shown}<button class="btn small" type="button" onclick={() => { shown += SHOWN; }}>Show {Math.min(SHOWN, impact.deliveries.length - shown)} more deliveries</button>{/if}
          <p class="note">The copy confirms which evidence was included, not that the recipient received it. Enter the original wording from the packet when preparing a correction.</p>
        {/if}
        {#if impact.submissionsWithoutReceipts}<p>{plural(impact.submissionsWithoutReceipts, 'recorded submission has', 'recorded submissions have')} no packet receipt. {impact.submissionsWithoutReceipts === 1 ? 'Its contents are' : 'Their contents are'} unknown.</p>{/if}
      {/if}
    </section>
  </details>
{/if}

<style>
  .impact{margin-top:12px;min-width:0;overflow-wrap:anywhere;scroll-margin-top:76px}
  .impact>summary{cursor:pointer;font-weight:650}
  section{display:grid;gap:10px;min-width:0;margin-top:10px}
  label{display:grid;gap:5px;min-width:0;font-size:var(--text-xs)}
  select{box-sizing:border-box;width:100%;max-width:100%;min-width:0}
  h3,p,ul,ol{margin:0}
  h3{font-size:var(--text-sm)}
  p,span{font-size:var(--text-xs);line-height:1.5}
  ul,ol{display:grid;min-width:0;padding:0;list-style:none}
  li{display:grid;justify-items:start;gap:3px;min-width:0;padding:8px 0;border-top:1px solid var(--border)}
  li.found{padding-left:10px;border-left:3px solid var(--amber)}
  li strong{font-size:var(--text-sm)}
  li span,.note{color:var(--muted)}
  section>.btn{justify-self:start}
  @media print{.impact{display:none}}
</style>
