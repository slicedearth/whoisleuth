<script lang="ts">
  import CasePacketCopySelection from './CasePacketCopySelection.svelte';
  import Pagination from './Pagination.svelte';
  import { caseDeliveryCopyKey } from '../../../../packages/cases/case-delivery-comparison.mts';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import type { ExternalIntelligenceFormat } from '#lib/analysis/external-intelligence-import.ts';
  import { matchCaseWithdrawals, reviewCaseWithdrawal } from '#lib/analysis/case-withdrawal-review.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  let { cases, format, withdrawnIds }: { cases: readonly CaseRecord[]; format: ExternalIntelligenceFormat; withdrawnIds: readonly string[] } = $props();
  const matches = $derived(matchCaseWithdrawals(cases, format, withdrawnIds));
  let caseId = $state(''), page = $state(1), expanded = $state(false);
  let inventories = $state.raw<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const match = $derived(matches.find(item => item.record.id === caseId));
  const review = $derived(match ? reviewCaseWithdrawal(match) : null);
  const pageSize = 10;
</script>

<details class="withdrawal-review" bind:open={expanded} ontoggle={event => { if (!event.currentTarget.open) inventories = new Map(); }}>
  <summary>Review reported withdrawals · {matches.length} {matches.length === 1 ? 'matching Case' : 'matching Cases'}</summary>
  <div class="review" aria-label="Reported withdrawal review" role="region">
    <p>Matches use the source format and record ID, not just the domain. This file’s publisher is not verified. Nothing in a Case or delivery record is changed.</p>
    {#if matches.length}
      <label>Matching Case to review
        <select bind:value={caseId} onchange={() => { page = 1; inventories = new Map(); }}>
          <option value="">Choose a Case</option>
          {#each matches as entry (entry.record.id)}
            <option value={entry.record.id}>{entry.record.title || entry.record.domain} · {entry.record.domain} · {caseNumber(entry.record.id)}</option>
          {/each}
        </select>
      </label>
    {:else}
      <p>No retained assertions match a record ID marked withdrawn in this file.</p>
    {/if}
    {#if match && review}
      {const selected = $derived(review)}
      <h4>Matched assertions ({match.assertions.length})</h4>
      <ul>{#each match.assertions as assertion (assertion.id)}
        <li>{assertion.statement}<br><small>{assertion.provenance?.externalId} · {assertion.evidencePinIds.length} linked {assertion.evidencePinIds.length === 1 ? 'pin' : 'pins'}</small></li>
      {/each}</ul>
      <p><a href={caseWorkspaceHref(match.record.id, 'assessment')}>Open Case assessment</a></p>
      {#if selected.pins.length}
        <details>
          <summary>Linked pins ({selected.pins.length}) and decisions sharing them ({selected.decisions.length})</summary>
          <ul>{#each selected.pins as pin (pin.id)}
            <li>{pin.label} · {pin.source} · {formatEvidenceDate(pin.observedAt)}</li>
          {/each}</ul>
          {#if selected.decisions.length}
            <p>These decisions cite at least one of the same pins. That does not mean the decision depended on the withdrawn assertion.</p>
            <ul>{#each selected.decisions as decision (decision.id)}<li>{decision.summary} · {formatEvidenceDate(decision.createdAt)}</li>{/each}</ul>
          {/if}
        </details>
        {#if selected.deliveries.length || selected.withoutReceipts}
          <h4>Recorded deliveries</h4>
          {#if selected.deliveries.length}
            <p>Verify copies against recorded receipts to check for the linked pin IDs. A match does not show that the recipient received anything.</p>
            {#if expanded}{#key caseId}
              <CasePacketCopySelection deliveries={selected.deliveries} onverified={(found) => { inventories = found; page = 1; }} />
            {/key}{/if}
            <ol start={(page - 1) * pageSize + 1}>
              {#each selected.deliveries.slice((page - 1) * pageSize, page * pageSize) as delivery (delivery.key)}
                {const inventory = $derived(inventories.get(caseDeliveryCopyKey(delivery.receipt)))}
                {const count = $derived(inventory ? [...selected.pinIds].filter(id => inventory.has(id)).length : null)}
                <li><strong>{delivery.receipt.recipient}</strong> · {formatEvidenceDate(delivery.event.occurredAt)} · Packet …{delivery.receipt.packetDigestSha256.slice(-8)}<br>
                  {count === null ? 'Unknown · no verified copy' : count === 0 ? 'No linked pin IDs in this verified copy' : `${count} linked ${count === 1 ? 'pin ID' : 'pin IDs'} in this verified copy`}</li>
              {/each}
            </ol>
            <Pagination currentPage={page} pageCount={Math.ceil(selected.deliveries.length / pageSize)} setPage={(next) => { page = next; }} ariaLabel="Withdrawal delivery pages" />
          {/if}
          {#if selected.withoutReceipts}<p>Recorded submissions without receipts: {selected.withoutReceipts}. Their contents are unknown.</p>{/if}
        {/if}
      {:else}
        <p>There are no retained pins linked to these assertions. Decisions and deliveries cannot be connected through them.</p>
      {/if}
    {/if}
  </div>
</details>

<style>
  .withdrawal-review { border-top: 1px solid var(--border); padding-top: .75rem; min-width: 0; }
  .review { display: grid; gap: .6rem; min-width: 0; padding-block: .6rem; overflow-wrap: anywhere; }
  label { display: grid; gap: .3rem; min-width: 0; }
  select { width: 100%; max-width: 32rem; min-width: 0; }
  p, h4, ul, ol { margin: 0; }
  ul, ol { padding-inline-start: 1.4rem; }
  li + li { margin-top: .35rem; }
  small { color: var(--muted); }
  summary { cursor: pointer; }
</style>
