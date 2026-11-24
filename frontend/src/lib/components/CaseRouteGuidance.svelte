<script lang="ts">
  import type { CaseRouteGuidance } from '../../../../packages/cases/case-route-guidance.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  // Lookup shows catalogue guidance before any route is recorded on a Case.
  let { guidance, recorded = true }: { guidance: CaseRouteGuidance; recorded?: boolean } = $props();
  const sourceHost = $derived(new URL(guidance.sourceUrl).host);
</script>

<details class="route-guidance">
  <summary>{recorded ? 'Recorded reporting guidance' : 'Reporting guidance'}</summary>
  <ul>{#each guidance.notes as note}<li>{note}</li>{/each}</ul>
  <p>{recorded ? 'Recorded source' : 'Guidance source'}: <a href={guidance.sourceUrl} target="_blank" rel="noopener noreferrer">{sourceHost}</a>{#if guidance.reviewAfter}{' · '}Recheck guidance by <time datetime={guidance.reviewAfter}>{formatEvidenceDate(guidance.reviewAfter.slice(0, 10))}</time>{/if}</p>
</details>

<style>
  .route-guidance { margin-top: 6px; min-width: 0; }
  .route-guidance > summary { cursor: pointer; font: 650 var(--text-xs) var(--font-heading); }
  .route-guidance ul { display: grid; gap: 4px; margin: 6px 0 0; padding-left: 18px; color: var(--muted); font-size: var(--text-xs); line-height: 1.45; }
  .route-guidance p { margin: 6px 0 0; font-size: var(--text-xs); overflow-wrap: anywhere; }
</style>
