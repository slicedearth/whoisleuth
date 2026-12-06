<script lang="ts">
  import type { casePacketReadingSummary } from '../../../../packages/cases/case-response-packet-render.mts';

  let { summary }: { summary: ReturnType<typeof casePacketReadingSummary> } = $props();
  const unavailable = 'Not recorded in this format';
</script>

<section class="packet-overview" aria-label="Packet at a glance">
  <dl>
    <div><dt>Requested action</dt><dd>{summary.action?.label ?? (summary.hasActionBinding ? 'No action selected' : unavailable)}</dd></div>
    {#if summary.action}<div><dt>Selected recipient</dt><dd>{summary.action.recipient}</dd></div>{/if}
    <div><dt>Selected evidence</dt><dd>{summary.selectedEvidence === null ? unavailable : `${summary.selectedEvidence} selected`}</dd></div>
    <div><dt>Required checks needing review</dt><dd>{summary.checks === null ? unavailable : summary.checks.length}</dd></div>
    <div><dt>Open contradictions</dt><dd>{summary.contradictions === null ? unavailable : summary.contradictions.length}</dd></div>
  </dl>
  {#if summary.action}
    {#if summary.action.objects?.length}
      <details><summary>Exact objects named in the request · {summary.action.objects.length}</summary>
        <ul>{#each summary.action.objects as object}<li>{object.kind.replaceAll('_', ' ')} · {object.identifier}</li>{/each}</ul>
      </details>
    {:else if summary.action.objects === null}<p>Exact object scope is not recorded in this packet.</p>
    {:else}<p>No exact objects were selected for this action.</p>{/if}
  {/if}
  {#if summary.checks?.length || summary.contradictions?.length}
    <details><summary>See what needs review</summary>
      {#if summary.checks?.length}<ul aria-label="Required checks needing review">
        {#each summary.checks as check (check.id)}<li><strong>{check.label}</strong> · {check.state.replaceAll('_', ' ')}. {check.detail}</li>{/each}
      </ul>{/if}
      {#if summary.contradictions?.length}<ul aria-label="Open contradictions">
        {#each summary.contradictions as contradiction (contradiction.id)}<li>{contradiction.statement}</li>{/each}
      </ul>{/if}
    </details>
  {/if}
</section>

<style>
  .packet-overview { container-type: inline-size; display: grid; gap: .55rem; padding: .7rem 0; border-block: 1px solid var(--border); min-width: 0; overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: .5rem 1rem; }
  dl, dd, p, ul { margin: 0; font-size: var(--text-sm); }
  dt { font-size: var(--text-xs); font-weight: 650; }
  dd { min-width: 0; }
  ul { padding-inline-start: 1.2rem; }
  summary { min-height: 2rem; align-content: center; font-size: var(--text-sm); cursor: pointer; }
  @container (max-width: 28rem) {
    dl { grid-template-columns: minmax(0, 1fr); gap: .4rem; }
    dl > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: baseline; gap: .5rem; }
  }
</style>
