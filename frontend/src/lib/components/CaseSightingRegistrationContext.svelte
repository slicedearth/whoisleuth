<script lang="ts">
  import { onDestroy } from 'svelte';
  import { DOMAIN_HISTORY_REVIEW_TITLE, MAX_CONTEXT_INPUT_BYTES } from '../../../../packages/contracts/context-review.mts';
  import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { compareSavedRegistrationBoundaries } from '../../../../packages/investigation/domain-history-review.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  let { record, hostname, observedAt }: { record: CaseRecord; hostname: string; observedAt: string | null } = $props();
  const files = $derived(canonicalRegistrableDomain(hostname) === record.domain ? (record.attachments ?? []).filter(file =>
    file.fileName === 'domain_history-review.json' && file.source === DOMAIN_HISTORY_REVIEW_TITLE && file.byteLength <= MAX_CONTEXT_INPUT_BYTES) : []);
  let selectedId = $state(''), busy = $state(false), open = $state(false);
  let result = $state.raw<{ key: string; context: ReturnType<typeof compareSavedRegistrationBoundaries> | null } | null>(null);
  let generation = 0;
  const selected = $derived(files.find(file => file.id === selectedId) ?? (files.length === 1 ? files[0] : undefined));
  const key = $derived(selected ? JSON.stringify([record.id, record.domain, hostname, observedAt, selected.id, selected.digestSha256, selected.byteLength]) : '');
  const current = $derived(result?.key === key ? result : null);
  onDestroy(() => { generation++; });

  function clear() { generation++; result = null; busy = false; }

  async function compare() {
    const file = selected, date = observedAt, domain = record.domain, expected = key;
    if (!file || !date || busy) return;
    const token = ++generation;
    result = null; busy = true;
    let bytes: Uint8Array | undefined;
    try {
      const [{ readRetainedCaseFile }, { readVerifiedRetainedFileBytes }, { compareSavedRegistrationBoundaries }] = await Promise.all([
        import('#lib/case-attachments.ts'), import('../../../../packages/evidence/retained-file.mts'),
        import('../../../../packages/investigation/domain-history-review.mts'),
      ]);
      if (token !== generation || expected !== key || !open) return;
      const retained = await readRetainedCaseFile(file);
      if (token !== generation || expected !== key || !open) return;
      bytes = await readVerifiedRetainedFileBytes({ digestSha256: file.digestSha256, byteLength: file.byteLength }, retained);
      if (token !== generation || expected !== key || !open) return;
      result = { key: expected, context: compareSavedRegistrationBoundaries(new TextDecoder('utf-8', { fatal: true }).decode(bytes), domain, date) };
    } catch {
      if (token === generation && expected === key && open) result = { key: expected, context: null };
    } finally {
      bytes?.fill(0);
      if (token === generation) busy = false;
    }
  }
</script>

{#if files.length && observedAt}
  <details class="registration-context" bind:open ontoggle={event => { if (!event.currentTarget.open) clear(); }}>
    <summary>Registration context from saved evidence</summary>
    {#if open}
      <div role="region" aria-label="Saved registration context">
        <p>Compare the latest dated evidence here with declarations in one saved domain history report. The file stays in this workspace.</p>
        {#if files.length > 1}
          <label>Saved domain history report
            <select bind:value={selectedId} onchange={clear}>
              <option value="">Choose a report</option>
              {#each files as file (file.id)}<option value={file.id}>{formatEvidenceDate(file.retainedAt)} · file …{file.digestSha256.slice(-8)}</option>{/each}
            </select>
          </label>
        {/if}
        <button class="btn small" type="button" disabled={!selected || busy} onclick={() => void compare()}>{busy ? 'Checking saved report…' : 'Compare with saved registration boundaries'}</button>
        {#if current?.context}
          {const context = $derived(current.context)}
          <p role="status">{!context.dateKnown ? 'This sighting’s evidence time is unknown.' : context.laterBoundaries.length
            ? `The latest dated evidence predates ${context.laterBoundaries.length === 1 ? 'a declared registration boundary' : `${context.laterBoundaries.length} declared registration boundaries`}.`
            : context.boundaryCount ? 'No later declared boundary was found in this selected report.' : 'No registration boundary was declared in this selected report.'}</p>
          {#if context.laterBoundaries.length}
            <ul aria-label="Later declared registration boundaries">
              {#each context.laterBoundaries as boundary}<li>{boundary.kind.replaceAll('_', ' ')} · <time datetime={boundary.occurredAt}>{formatEvidenceDate(boundary.occurredAt)}</time></li>{/each}
            </ul>
          {/if}
          <p>Reported review time: {formatEvidenceDate(context.reviewedAt)}. A declared date does not verify deletion, re-registration or ownership.</p>
        {:else if current}
          <p role="alert">The selected file is missing, has changed, or is not a supported domain history report for this Case. No date comparison is available.</p>
        {/if}
      </div>
    {/if}
  </details>
{/if}

<style>
  .registration-context, div, label { min-width: 0; overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: 650; }
  div, label { display: grid; gap: .4rem; padding-block: .25rem; }
  select { width: 100%; max-width: 24rem; }
  button { justify-self: start; white-space: normal; }
  p, ul { margin: 0; }
  ul { padding-inline-start: 1.35rem; }
</style>
