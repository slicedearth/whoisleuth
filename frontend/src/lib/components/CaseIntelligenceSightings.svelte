<script lang="ts">
  import { CASE_PRIOR_SIGHTING_SOURCE_LABELS, reviewCaseIndicatorSightings } from '../../../../packages/cases/case-prior-sightings.mts';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { ExternalIntelligencePreview } from '#lib/analysis/external-intelligence-import.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import CaseSightingRegistrationContext from './CaseSightingRegistrationContext.svelte';

  let { cases, file, excluded }: { cases: readonly CaseRecord[]; file: ExternalIntelligencePreview; excluded: readonly number[] } = $props();
  let open = $state(false), selectedKey = $state('');
  const review = $derived(open ? reviewCaseIndicatorSightings(cases, {
    format: file.format, sourceDigestSha256: file.sourceDigestSha256,
    items: file.items.filter((_, index) => !excluded.includes(index)),
  }) : null);
  const matches = $derived(review?.indicators.filter(row => row.cases.length) ?? []);
  const keyFor = (row: (typeof matches)[number]) => `${row.type}:${row.value}`;
  const selected = $derived(matches.find(row => keyFor(row) === selectedKey) ?? matches[0]);
</script>

<details class="sightings" bind:open>
  <summary>Check selected claims against saved Cases</summary>
  {#if review}
    <div class="results" role="region" aria-label="Saved Case indicator matches">
      <p>Exact hostnames and certificate fingerprints only. A listed match is retained context, not corroboration. This does not import the file or change a Case.</p>
      <p role="status">{matches.length} of {review.indicators.length} distinct supported selections matched.{#if review.unsupported} {review.unsupported} selected claims have unsupported types or values.{/if}{#if file.truncated || review.omitted} Some file entries were not included in this review.{/if}</p>
      {#if selected}
        <label>Matched value
          <select value={keyFor(selected)} onchange={event => selectedKey = event.currentTarget.value}>
            {#each matches as row (keyFor(row))}<option value={keyFor(row)}>{row.value} · {row.cases.length + row.omittedCases} {(row.cases.length + row.omittedCases) === 1 ? 'Case' : 'Cases'}</option>{/each}
          </select>
        </label>
        <ul>
          {#each selected.cases as sighting (sighting.caseId)}
            {const record = $derived(selected.type === 'hostname' ? cases.find(item => item.id === sighting.caseId) : undefined)}
            <li>
              <a href={caseWorkspaceHref(sighting.caseId, 'evidence')}>{sighting.caseTitle ?? sighting.caseDomain}</a>
              <p>{sighting.sources.map(source => CASE_PRIOR_SIGHTING_SOURCE_LABELS[source]).join(' · ')}</p>
              {#if sighting.latestObservedAt}<p>Latest dated evidence: <time datetime={sighting.latestObservedAt}>{formatEvidenceDate(sighting.latestObservedAt)}</time></p>
              {:else}<p>Observation time not recorded.</p>{/if}
              {#if record}<CaseSightingRegistrationContext {record} hostname={selected.value} observedAt={sighting.latestObservedAt} />{/if}
            </li>
          {/each}
        </ul>
        {#if selected.omittedCases}<p>{selected.omittedCases} other matching Cases not shown.</p>{/if}
      {:else}
        <p>No match in the retained Case records reviewed here. This is not a claim about earlier activity.</p>
      {/if}
    </div>
  {/if}
</details>

<style>
  .sightings{border-top:1px solid var(--border);padding-top:.75rem;min-width:0}
  summary{cursor:pointer}
  .results,label{display:grid;gap:.5rem;min-width:0;overflow-wrap:anywhere}
  .results{padding-block:.6rem;font-size:var(--text-xs)}
  p,ul{margin:0}
  ul{padding-inline-start:1.35rem}
  li+li{margin-top:.5rem}
  select{width:100%;max-width:32rem;min-width:0}
</style>
