<script lang="ts">
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import { CASE_PRIOR_SIGHTING_SOURCE_LABELS, casePriorFileSightings, casePriorHostnameSightings } from '../../../../packages/cases/case-prior-sightings.mts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import CaseSightingRegistrationContext from './CaseSightingRegistrationContext.svelte';

  // Exact retained values only; nothing is linked.
  let { records, hostname = '', fileDigest = null, includeCaseDomain = false, showEmpty = false }: {
    records: readonly CaseRecord[]; hostname?: string; fileDigest?: string | null; includeCaseDomain?: boolean; showEmpty?: boolean;
  } = $props();
  const sightings = $derived(fileDigest === null ? casePriorHostnameSightings(records, hostname, { includeCaseDomain }) : casePriorFileSightings(records, fileDigest));
  const total = $derived(sightings.cases.length + sightings.omittedCases);
</script>

{#if total}
  <section class="prior-sightings" aria-label={fileDigest === null ? `Earlier sightings of ${hostname}` : 'Matching file references in saved Cases'}>
    <h4>Seen before in {total === 1 ? '1 saved Case' : `${total} saved Cases`}</h4>
    <ul>
      {#each sightings.cases as sighting (sighting.caseId)}
        {const record = $derived(records.find(item => item.id === sighting.caseId))}
        <li>
          <a href={caseWorkspaceHref(sighting.caseId)}>{sighting.caseTitle ?? sighting.caseDomain}</a>
          <span>{sighting.caseDomain} · as {sighting.sources.map((source) => CASE_PRIOR_SIGHTING_SOURCE_LABELS[source]).join(', ')} · {sighting.latestObservedAt ? `last observed ${formatEvidenceDate(sighting.latestObservedAt)}` : 'observation time not recorded'}</span>
          {#if record && fileDigest === null}<CaseSightingRegistrationContext {record} {hostname} observedAt={sighting.latestObservedAt} />{/if}
        </li>
      {/each}
    </ul>
    {#if sightings.omittedCases}<p>{sightings.omittedCases} more not listed.</p>{/if}
    <p>{fileDigest === null ? 'Exact hostname matches only.' : 'Exact whole-file SHA-256 references only; saved original bytes were not checked.'} They do not establish that the Cases are related.</p>
  </section>
{:else if showEmpty}
  <p role="status">No exact match in the saved Cases reviewed.</p>
{/if}

<style>
  .prior-sightings { display: grid; gap: 6px; min-width: 0; padding: 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel); }
  h4 { margin: 0; font: 650 var(--text-xs) var(--font-heading); }
  ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
  li { display: grid; gap: 2px; min-width: 0; }
  li a, li span, p { overflow-wrap: anywhere; }
  li span, p { color: var(--muted); font-size: var(--text-2xs); line-height: 1.45; }
  p { margin: 0; }
</style>
