<script lang="ts">
  import { glossaryTerms, type InvestigationTerm } from '#lib/glossary.ts';

  let { terms }: { terms: readonly InvestigationTerm[] } = $props();
  const entries = $derived(glossaryTerms.filter(({ term }) => terms.includes(term)));
</script>

<details class="field-guide">
  <summary>Terms used here <span>{terms.join(' · ')}</span></summary>
  <dl>
    {#each entries as item (item.term)}
      <div><dt>{item.term}</dt><dd>{item.definition}</dd></div>
    {/each}
  </dl>
  <a href="/resources#glossary">Browse the full glossary</a>
</details>

<style>
  .field-guide { min-width:0; padding-block:4px; border-block-start:1px solid var(--border); font-size:var(--text-sm); }
  summary { min-height:44px; align-content:center; cursor:pointer; font-weight:650; }
  summary span { display:inline; margin-inline-start:.5em; color:var(--muted); font-size:var(--text-xs); font-weight:500; }
  dl { display:grid; gap:14px; margin:6px 0 8px; }
  dt { color:var(--text); font-weight:650; }
  dd { max-width:65ch; margin:2px 0 0; line-height:1.55; }
  a { display:inline-flex; align-items:center; min-height:44px; }
  @media (width < 38rem) { summary span { display:block; margin:3px 0 0; } }
</style>
