<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { CaseRecordedDelivery } from '../../../../packages/cases/case-delivery-comparison.mts';
  import type { CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { REGISTRY_AUTHORITY_EDITIONS, type SelectedRegistryEdition } from '../../../../packages/investigation/registry-authority-edition.mts';
  import { caseEscalationMaterial, selectedGenericScope } from '#lib/analysis/case-escalation-review.ts';
  import { inspectRegistryEditionOffThread } from '#lib/registry-authority-edition-worker.ts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import LocalFileInput from './LocalFileInput.svelte';

  let { domain, delivery, sent }: { domain: string; delivery: CaseRecordedDelivery; sent: CaseHandoffCopy | null } = $props();
  const material = $derived(caseEscalationMaterial(domain, delivery, sent));
  const root = REGISTRY_AUTHORITY_EDITIONS.root;
  const guide = 'https://www.icann.org/en/system/files/files/submitting-dns-abuse-complaints-icann-guide-17nov25-en.pdf';
  let open = $state(false), busy = $state(false), error = $state('');
  let file = $state.raw<File | null>(null), selected = $state.raw<SelectedRegistryEdition | null>(null);
  let basis = $state(''), confirmedScope = $state(false), checkedEvidence = $state(false), checkedFollowUp = $state(false);
  let job: AbortController | null = null;
  const scope = $derived(material.state === 'review' ? selectedGenericScope(material.tld, selected) : 'unknown');
  const edition = $derived(selected?.edition.kind === 'root' ? selected.edition : null);

  function clear() {
    job?.abort(); job = null; selected = null; busy = false; error = '';
    basis = ''; confirmedScope = false; checkedEvidence = false; checkedFollowUp = false;
  }
  function discard() { clear(); file = null; }
  onDestroy(discard);
  async function read(file: File | null) {
    clear();
    if (!file || material.state !== 'review') return;
    const current = job = new AbortController();
    busy = true;
    try {
      const review = await inspectRegistryEditionOffThread({ selection: { kind: 'root', tld: material.tld }, file }, current.signal);
      if (job === current) selected = review;
    } catch {
      if (job === current) error = 'The selected root edition could not be read.';
    } finally {
      if (job === current) { job = null; busy = false; }
    }
  }
</script>

<svelte:window onpagehide={discard} />
<details class="escalation-review" ontoggle={event => { open = event.currentTarget.open; if (!open) discard(); }}>
  <summary>Review DNS-abuse escalation</summary>
  {#if open}
    <section aria-label="DNS-abuse escalation worksheet">
      <p>For manual review only. Nothing here confirms a compliance breach, decides whether to escalate or submits a report.</p>
      {#if material.state !== 'review'}
        <p>{material.reason}</p>
      {:else}
        <dl>
          <div><dt>Recorded domain</dt><dd><code>{material.target}</code></dd></div>
          <div><dt>Prior {material.route} recipient</dt><dd>{delivery.receipt.recipient}</dd></div>
          <div><dt>Analyst-recorded delivery</dt><dd><EvidenceTimestamp value={delivery.event.occurredAt} label="delivery time" /></dd></div>
          <div><dt>Abuse category stated in the matching packet</dt><dd>{material.category}</dd></div>
        </dl>
        <details>
          <summary>Complete dated pins at this scope ({material.pins.length})</summary>
          <ul>{#each material.pins as pin (pin.id)}<li>{pin.label} · {pin.source} · <EvidenceTimestamp value={pin.observedAt} label="reported observation time" /></li>{/each}</ul>
        </details>
        {#if material.later.length}
          <details>
            <summary>Later provider entries on this action ({material.later.length})</summary>
            <ul>{#each material.later as entry (entry.id)}
              <li><EvidenceTimestamp value={entry.occurredAt} label="recorded event time" /> · {(entry.providerOutcome ?? entry.nextState).replaceAll('_', ' ')}</li>
            {/each}</ul>
            <p>These are later Case entries on the action, not confirmed responses to this packet.</p>
          </details>
        {:else}<p>No later provider entry is retained for this action. That does not establish that nobody replied.</p>{/if}
        <p>Check .{material.tld} against an <a href={root.url} target="_blank" rel="noopener noreferrer">IANA root edition (external JSON)</a>. A selected file is not a live verification.</p>
        <LocalFileInput label="Select a root edition" accept=".json,application/json" maximumBytes={root.maxBytes} bind:file onselect={read} />
        {#if busy}<p role="status">Reviewing the selected edition…</p>{/if}
        {#if error}<p role="alert">{error}</p>{/if}
        {#if edition}
          <p role="status">
            {#if scope === 'reported_generic'}The selected edition reports an active generic .{material.tld} record.
            {:else if scope === 'country_code'}The selected edition classifies .{material.tld} as country-code. This generic-domain route does not apply.
            {:else}The selected edition does not establish an active generic .{material.tld} record.{/if}
            <EvidenceTimestamp value={edition.generatedAt} label="edition time" />
          </p>
        {/if}
        {#if scope === 'reported_generic'}
          <fieldset>
            <legend>Checks for manual review</legend>
            <label class="basis">Basis for review
              <select bind:value={basis} onchange={() => { checkedEvidence = false; }}>
                <option value="">Select the issue reported before</option>
                <option>Phishing</option><option>Malware</option><option>Botnets</option><option>Pharming</option>
                <option>Spam delivering one of these forms of abuse</option>
              </select>
            </label>
            <label><input type="checkbox" bind:checked={confirmedScope}>I checked current contractual scope and the appropriate registrar or registry.</label>
            <label><input type="checkbox" bind:checked={checkedEvidence}>The prior report addressed the same issue; I reviewed the supporting evidence and any authority needed to act.</label>
            <label><input type="checkbox" bind:checked={checkedFollowUp}>I have evidence of the earlier report, reviewed subsequent correspondence and allowed reasonable time for investigation. This is not a same-day escalation.</label>
          </fieldset>
          {#if basis && confirmedScope && checkedEvidence && checkedFollowUp}
            <p role="status">Checks marked for manual review. Decide whether to escalate using the current guidance; the Case has not changed.</p>
          {:else}<p>Review the open checks before deciding whether to escalate.</p>{/if}
        {/if}
      {/if}
      <p><a href={guide} target="_blank" rel="noopener noreferrer">Read the ICANN DNS-abuse complaint guide (external PDF)</a></p>
    </section>
  {/if}
</details>

<style>
  section,fieldset { display: grid; gap: 10px; min-width: 0; }
  section { margin-top: 10px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  fieldset { margin: 0; padding: 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  dl { display: grid; gap: 6px; }
  dl div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 6px; }
  p,dl,dd { margin: 0; }
  p,dt,dd,label,legend,li { font-size: var(--text-xs); line-height: 1.55; overflow-wrap: anywhere; }
  dt { color: var(--muted); }
  label { display: flex; align-items: start; gap: 8px; }
  label.basis { display: grid; }
  input { flex: 0 0 auto; }
  select { min-width: 0; width: 100%; }
  summary { cursor: pointer; min-height: 32px; align-content: center; }
  @media (max-width: 480px) { dl div { grid-template-columns: 1fr; gap: 0; } }
  @media print { .escalation-review { display: none; } }
</style>
