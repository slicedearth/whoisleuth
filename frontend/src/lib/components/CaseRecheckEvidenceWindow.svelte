<script lang="ts">
  import type { caseRecheckEvidenceWindow } from '../../../../packages/cases/case-response-outcomes.mts';
  import { CASE_RECHECK_CONDITIONS } from '../../../../packages/cases/case-recheck-model.mts';
  import CaseLinkedEvidence from './CaseLinkedEvidence.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';

  let { window, returned = false }: {
    window: NonNullable<ReturnType<typeof caseRecheckEvidenceWindow>>;
    returned?: boolean;
  } = $props();
  const observations = $derived([window.before, window.after]);
</script>

<div class="window">
  <strong>Evidence window</strong>
  <div class="endpoints">
    <section aria-label={returned ? 'Earlier recheck evidence' : 'Baseline evidence'}>
      <strong>{returned ? 'Earlier recheck · not reproduced' : 'Saved baseline'}</strong>
      <p><EvidenceTimestamp value={window.start} copyable={false} /> · {window.before.source}</p>
      <CaseLinkedEvidence pins={observations} ids={[window.before.id]} />
    </section>
    <section aria-label="Later recheck evidence">
      <strong>Later comparable recheck · {returned ? 'still observed' : 'not reproduced'}</strong>
      <p><EvidenceTimestamp value={window.end} copyable={false} /> · {window.after.source}</p>
      <CaseLinkedEvidence pins={observations} ids={[window.after.id]} />
    </section>
  </div>
  {#if window.between.length}
    <details>
      <summary>Checks between observations ({window.between.length})</summary>
      <ul>
        {#each window.between as check (check.id)}
          <li><EvidenceTimestamp value={check.observedAt} copyable={false} /> · {check.state.replaceAll('_', ' ')} · {check.completeness}
            <small>{check.source} · {CASE_RECHECK_CONDITIONS[check.recheck!.conditionsMatch]}</small>
          </li>
        {/each}
      </ul>
    </details>
  {:else}
    <p>No intervening check for this question is retained.</p>
  {/if}
  <p>{window.historyOmitted ? 'Earlier review records were omitted by retention limits. ' : ''}These observations do not date a change, show what held between checks, or establish what caused the difference.</p>
</div>

<style>
  .window { display: grid; gap: .45rem; margin-block: .6rem; min-width: 0; overflow-wrap: anywhere; }
  .endpoints { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: .5rem; }
  section { min-width: 0; padding: .6rem; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  p, small { margin: .15rem 0; color: var(--muted); font-size: var(--text-xs); }
  small { display: block; }
  summary { cursor: pointer; }
</style>
