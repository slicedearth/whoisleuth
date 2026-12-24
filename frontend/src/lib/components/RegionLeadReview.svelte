<script lang="ts">
  import { rankRegionCandidates, type LocalRegionSearchResult, type RegionCandidate } from '#lib/image-region-search.ts';

  let { result, names }: {
    result: Extract<LocalRegionSearchResult, { state: 'searched' }>;
    names: string[];
  } = $props();
  let judgements = $state<string[]>([]);
  function panel(label: string, candidates: readonly RegionCandidate[]) {
    const leads = rankRegionCandidates({ state: 'searched', candidates, reference: result.reference })
      .filter(row => row.match.state === 'lead').slice(0, 5);
    const abstained = candidates.filter(row => row.state === 'ambiguous' || row.state === 'undersampled').length;
    const unavailable = candidates.filter(row => row.state === 'unavailable').length;
    const count = (value: string) => leads.filter(({ index }) => judgements[index] === value).length;
    return { label, leads, abstained, unavailable, useful: count('useful'), falseLeads: count('false'),
      reviewed: leads.filter(({ index }) => judgements[index]).length };
  }
  const panels = $derived([panel('Full crop', result.candidates), ...(result.masked ? [panel('Masked', result.masked)] : [])]);
  const files = $derived([...new Set(panels.flatMap(row => row.leads.map(item => item.index)))].sort((a,b) => a - b));
</script>

<details>
  <summary>Review the first five suggestions per search</summary>
  <p>Judge the usefulness of each file once. The same assessment applies wherever that file appears. Choices are cleared when the search changes.</p>
  {#each files as index}
    <label>{index + 1}. {names[index]}
      <select bind:value={judgements[index]}>
        <option value="">Not reviewed</option><option value="useful">Useful lead</option>
        <option value="false">False lead or shared template</option><option value="unknown">Uncertain</option>
      </select>
    </label>
  {/each}
  <div role="status">
    {#each panels as row}
      <p><strong>{row.label}</strong> · {row.reviewed} of {row.leads.length} reviewed · {row.useful} useful · {row.falseLeads} false leads.
        Across all files: {row.abstained} ambiguous or undersampled · {row.unavailable} unavailable.</p>
    {/each}
  </div>
</details>
<style>
  label{display:grid;gap:6px;margin-block:8px}
  select{min-width:0;max-width:100%}
</style>
