<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { ArcHeaderIssue, ArcHeaderStructure, ArcSetState } from '../../../../packages/investigation/arc-header-structure.mts';
  import { runArcStructureWorker } from '#lib/message-intake-worker.ts';

  /** The selected original EML; only the derived structure is kept, and only while this disclosure is open. */
  let { message, disabled = false }: { message: File; disabled?: boolean } = $props();
  let structure = $state.raw<ArcHeaderStructure | null>(null), busy = $state(false), error = $state('');
  let operation: AbortController | null = null;
  const stateLabel: Readonly<Record<ArcSetState, string>> = { complete: 'One of each ARC header', incomplete: 'Incomplete set', duplicate: 'Duplicate headers' };
  const issueLabel: Readonly<Record<ArcHeaderIssue, string>> = {
    missing_instance: 'No readable instance number', unreadable_tags: 'Tags could not be read',
    instance_out_of_range: 'Instance outside 1–50', unsupported_algorithm: 'Algorithm other than rsa-sha256',
    unreadable_results: 'Some result clauses were malformed or beyond the reading limit and are not reported',
  };
  const headerLabel = { seal: 'ARC-Seal', message_signature: 'ARC-Message-Signature', authentication_results: 'ARC-Authentication-Results' } as const;
  function cancel() { operation?.abort(); operation = null; busy = false; }
  onDestroy(cancel);
  async function preview() {
    if (disabled || busy) return;
    cancel(); structure = null; error = '';
    const controller = new AbortController();
    operation = controller; busy = true;
    try {
      const next = await runArcStructureWorker({ kind: 'arc-structure', message, reviewedAt: new Date().toISOString() }, controller.signal);
      if (operation === controller) structure = next;
    } catch (cause) {
      if (operation === controller) error = cause instanceof Error ? cause.message : 'Preview unavailable.';
    } finally { if (operation === controller) cancel(); }
  }
</script>

<details class="arc-structure" ontoggle={event => { if (!event.currentTarget.open) { cancel(); structure = null; error = ''; } }}>
  <summary>Preview ARC header structure</summary>
  <p>Groups the selected EML's ARC headers by instance within each message part. Signatures are not verified, no key is looked up, no sealer is trusted and forwarding is not inferred. Header text is not kept.</p>
  <div class="actions">
    <button type="button" class="btn" onclick={() => void preview()} disabled={disabled || busy}>Preview ARC structure</button>
    {#if busy}<button type="button" class="btn" onclick={cancel}>Cancel preview</button><span role="status">Reading locally…</span>{/if}
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if structure}
    {#if !structure.parts.length}
      <p role="status">{structure.coverage === 'partial'
        ? 'No ARC headers retained in this partial review.'
        : `No ARC headers in the ${structure.messageParts} message part${structure.messageParts === 1 ? '' : 's'} reviewed.`}</p>
    {:else}
      <p role="status">ARC headers in {structure.parts.length} of {structure.messageParts} message part{structure.messageParts === 1 ? '' : 's'}{structure.coverage === 'partial' ? ' · review was partial' : ''}.</p>
      {#each structure.parts as part (part.part)}
        <section class="part" aria-label={`ARC structure in message part ${part.part}`}>
          <h5>Message part {part.part}</h5>
          {#if part.sets.length}
            <ul class="sets">
              {#each part.sets as set (set.instance)}
                <li data-state={set.state}>
                  <strong>Instance {set.instance} · {stateLabel[set.state]}</strong>
                  <span>Seal {set.counts.seal} · Message signature {set.counts.messageSignature} · Authentication results {set.counts.authenticationResults}</span>
                </li>
              {/each}
            </ul>
          {/if}
          {#if part.missingInstances.length}<p>Instances missing from the sequence: {part.missingInstances.join(', ')}.</p>{/if}
          {#if part.issues.length}
            <p class="issues-heading">Structure that could not be grouped or is unsupported:</p>
            <ul>{#each part.issues as issue, index (index)}<li>{headerLabel[issue.header]} · {issueLabel[issue.issue]}</li>{/each}</ul>
          {/if}
          {#if part.bounded}<p>More ARC headers than the preview reads; later headers were not grouped.</p>{/if}
          {#if part.sets.some(set => set.reportedChainValidation || set.reportedResults.length || set.reportedResultsPartial)}
            <details><summary>What these headers report (not verified)</summary>
              <ul>
                {#each part.sets as set (set.instance)}
                  {#if set.reportedChainValidation || set.reportedResults.length || set.reportedResultsPartial}
                    <li>Instance {set.instance}: {set.reportedChainValidation ? `seal reports cv=${set.reportedChainValidation}` : 'no single seal'}{#if set.reportedResults.length}{' · results '}{set.reportedResults.map(item => `${item.method}=${item.result}`).join(', ')}{/if}{#if set.reportedResultsPartial}{set.reportedResults.length ? ' · partial: some reported results are not shown' : ' · reported results are not shown'}{/if}</li>
                  {/if}
                {/each}
              </ul>
            </details>
          {/if}
        </section>
      {/each}
    {/if}
  {/if}
</details>

<style>
  .arc-structure,.part{display:grid;gap:8px;min-width:0;overflow-wrap:anywhere}
  .arc-structure p,.arc-structure li{margin:0;font-size:var(--text-xs);line-height:1.6}
  .actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .part{border-top:1px solid var(--border);padding-top:8px}.part h5{margin:0}
  .sets{display:grid;gap:6px;margin:0;padding-inline-start:1.1rem}.sets li{display:grid;gap:2px;min-width:0}
  summary{min-height:44px;align-content:center;cursor:pointer}
</style>
