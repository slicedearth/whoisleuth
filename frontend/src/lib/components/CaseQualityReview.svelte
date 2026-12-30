<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { caseOriginalFileState, inspectRetainedCaseOriginals } from '#lib/case-review-package.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { caseQualityReview, type OriginalCheck } from '../../../../packages/investigation/case-quality-review.mts';
  import Pagination from './Pagination.svelte';

  let { record, context, included }: {
    record: CaseRecord;
    context: 'sharing' | 'closing' | 'report export' | 'packet review';
    /** Only the checked handoff knows which references have matching original bytes in that copy. */
    included?: ReadonlySet<string> | undefined;
  } = $props();
  let open = $state(false), busy = $state(false), error = $state('');
  let inspection = $state.raw<Awaited<ReturnType<typeof inspectRetainedCaseOriginals>> | null>(null);
  let controller: AbortController | null = null;
  let pages = $state<Record<number, number>>({});
  const pageSize = 6;
  const fileStates = $derived.by(() => {
    const states = new Map<string, OriginalCheck>();
    if (open) for (const file of record.attachments ?? []) {
      states.set(file.id, included ? (included.has(file.id) ? 'verified' : 'omitted') : caseOriginalFileState(inspection, file));
    }
    return states;
  });
  const groups = $derived(open ? caseQualityReview(record, new Date($reviewClock).toISOString(),
    id => fileStates.get(id) ?? 'not_checked') : []);
  const total = $derived(groups.reduce((sum, group) => sum + group.items.length, 0));

  function reset() {
    controller?.abort(); controller = null;
    busy = false; error = ''; inspection = null; pages = {};
  }
  $effect(() => { void record; void included; void open; reset(); });
  onDestroy(reset);

  async function check() {
    if (!open || busy || included || context === 'sharing') return;
    reset();
    const current = new AbortController();
    controller = current;
    busy = true;
    try {
      const checked = await inspectRetainedCaseOriginals(record, current.signal);
      if (!current.signal.aborted) inspection = checked;
    } catch {
      if (!current.signal.aborted) error = 'Could not check the current Case files. Review the saved Case and workspace access, then try again.';
    } finally {
      if (controller === current) { controller = null; busy = false; }
    }
  }
</script>

<details class="case-quality" bind:open>
  <summary>Case quality before {context}</summary>
  {#if open}
    <div class="quality-body">
      <p>Whole saved Case · {total} review {total === 1 ? 'prompt' : 'prompts'}. These checks do not decide accuracy, readiness to share or closure. They do not change the Case or the export.</p>
      {#if context === 'packet review'}<p>These private prompts can refer to evidence outside the selected packet. Check the packet’s own scope and disclosure separately.</p>{/if}
      {#if !record.evidencePins.length}<p>No evidence pins are retained. Check what supports this Case before relying on it.</p>{/if}
      {#if !record.attachments?.length}
        <p>No original files are referenced. This does not establish that none exist.</p>
      {:else if context === 'sharing'}
        <p>{included ? `Matching bytes in this handoff: ${included.size} of ${fileStates.size} file ${fileStates.size === 1 ? 'reference' : 'references'}.` : 'Choose Check handoff contents below to verify the selected originals. A Case-only copy includes no file bodies.'}</p>
      {:else}
        <button type="button" class="btn small" disabled={busy} onclick={() => void check()}>Check local originals before {context}</button>
        <p role="status">{#if busy}Checking the current workspace…{:else if inspection}{inspection.verified} of {inspection.expected} distinct local {inspection.expected === 1 ? 'file' : 'files'} matched by size and SHA-256. This does not verify the source or include files in an export.{:else}Original-file availability has not been checked here.{/if}</p>
        {#if error}<p role="alert">{error}</p>{/if}
      {/if}
      {#each groups as group, index (group.label)}
        {#if group.items.length}
          {const count = $derived(Math.ceil(group.items.length / pageSize))}
          {const page = $derived(Math.min(count, pages[index] ?? 1))}
          <section>
            <strong>{group.label} · {group.items.length}</strong>
            <ul>{#each group.items.slice((page - 1) * pageSize, page * pageSize) as item}
              <li>{item.subject}<p>{item.reason}</p></li>
            {/each}</ul>
            <Pagination currentPage={page} pageCount={count} setPage={value => pages[index] = value}
              ariaLabel={`${group.label} before ${context}`} />
          </section>
        {/if}
      {/each}
      {#if !total}<p>No matching prompts in the retained records. Uncollected or omitted evidence remains unknown.</p>{/if}
    </div>
  {/if}
</details>

<style>
  .case-quality,.quality-body,section,ul,li { min-width:0; overflow-wrap:anywhere }
  .case-quality { font:400 var(--text-xs)/1.6 var(--font-sans); border-block:1px solid var(--border) }
  summary { min-height:44px; font-weight:650; align-content:center; cursor:pointer }
  .quality-body { display:grid; gap:12px; padding-bottom:12px }
  p,ul { margin:0 } p { max-width:80ch; color:var(--muted) }
  ul { padding-left:18px } li { margin-top:6px }
  button { justify-self:start; white-space:normal; max-width:100%; min-height:44px }
  [role=alert] { color:var(--danger) }
</style>
