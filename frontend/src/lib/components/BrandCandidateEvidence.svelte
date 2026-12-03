<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { projectBrandCandidateReview } from '../../../../packages/monitoring/brand-candidate-review.mts';
  import type { CandidateSourceObservation } from '../../../../packages/workspace/brand-candidate-workflow.mts';
  import CasePriorSightings from './CasePriorSightings.svelte';
  import CopyButton from './CopyButton.svelte';
  let { row, cases }: { row: ReturnType<typeof projectBrandCandidateReview>[number]; cases: readonly CaseRecord[] | null } = $props();
  const group = $props.id();
  let reviewedSource = $state.raw<CandidateSourceObservation | null>(null);
</script>

<section aria-label="Candidate source provenance">
  <h4>Retained source evidence</h4>
  <p>These are nominations, not collected Lookup results.</p>
  {#each row.candidate.sources as source (source)}
    <div class="candidate-source">
      <dl>
        <div><dt>Observed hostname</dt><dd><code>{source.observedHostname}</code> <CopyButton value={source.observedHostname} label="Copy" description={`Copy observed hostname ${source.observedHostname}`} /></dd></div>
        <div><dt>Source / revision</dt><dd>{source.source} · {source.revision || 'Revision unknown'}</dd></div>
        <div><dt>Source-reported interval</dt><dd>{formatEvidenceDate(source.sourceFirstObservedAt, 'Start unknown')} to {formatEvidenceDate(source.sourceLastObservedAt, 'End unknown')}</dd></div>
        <div><dt>First retained locally</dt><dd>{formatEvidenceDate(source.firstLocalObservedAt, 'Unknown')}</dd></div>
        <div><dt>Coverage</dt><dd>{source.completeness}; {source.gap || 'No continuous coverage claim'}</dd></div>
      </dl>
      <details name={group} open={reviewedSource === source} ontoggle={event => {
        if (!event.currentTarget.isConnected) return;
        if (event.currentTarget.open) reviewedSource = source;
        else if (reviewedSource === source) reviewedSource = null;
      }}>
        <summary aria-label={`Review retained sightings for ${source.observedHostname}`}>Review retained sightings</summary>
        {#if reviewedSource === source}
          {#if cases}
            <CasePriorSightings records={cases} hostname={source.observedHostname} includeCaseDomain showEmpty />
          {:else}
            <p role="status">Saved Cases are not available for comparison.</p>
          {/if}
        {/if}
      </details>
    </div>
  {/each}
  <details><summary>Exact matching rules ({row.matches.length})</summary><ul>{#each row.matches as match}<li>{match.term || 'Term not retained'} — {match.reason}<br /><code>{match.ruleKey}</code></li>{/each}</ul></details>
  {#each row.exceptionStates as state}
    <p>{state.exception.purpose.replaceAll('_', ' ')} · {state.state}: {state.exception.reason} · expires {formatEvidenceDate(state.exception.expiresAt)} · revision {state.exception.revision}</p>
    <details><summary>Retained exception revisions ({state.exception.history.length})</summary><ul>{#each state.exception.history as revision}<li>{formatEvidenceDate(revision.reviewedAt)}: {revision.reason} · {revision.enabled ? 'enabled' : 'disabled'} · expiry {formatEvidenceDate(revision.expiresAt)}</li>{/each}</ul><p>{state.exception.historyOmitted} older revisions omitted by the bound.</p></details>
  {/each}
</section>

<style>
  h4 { margin: 0 0 .5rem; }
  .candidate-source { display: grid; gap: .75rem; padding-block: .75rem; border-bottom: 1px solid var(--border); }
  dl { display: grid; gap: .75rem; margin: 0; }
  .candidate-source summary { min-height: 28px; align-content: center; }
  dt { color: var(--muted); font-size: var(--text-xs); }
  dd { margin: .25rem 0 0; overflow-wrap: anywhere; }
  code { white-space: normal; overflow-wrap: anywhere; }
  summary { cursor: pointer; }
</style>
