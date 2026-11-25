<script lang="ts">
  import type { CaseRecord } from '#lib/cases.ts';
  import { caseEvidenceSetAside, type CaseSetAsideStatement } from '../../../../packages/cases/case-evidence-set-aside.mts';
  import { caseEvidenceChoiceName } from '#lib/analysis/case-evidence-presentation.ts';

  // Read-only: nothing is removed, and no decision, assertion or score changes.
  let { record }: { record: CaseRecord } = $props();
  const id = $props.id();
  const cited = $derived(record.evidencePins.map((pin, index) => ({ pin, index })).filter(({ pin }) =>
    record.assertions.some((assertion) => assertion.evidencePinIds.includes(pin.id)) || record.decisions.some((decision) => decision.evidencePinIds.includes(pin.id))));
  let pinId = $state('');
  $effect(() => { if (pinId && !cited.some(({ pin }) => pin.id === pinId)) pinId = ''; });
  const result = $derived(pinId ? caseEvidenceSetAside(record, pinId) : null);
  const label = (pin: string) => {
    const index = record.evidencePins.findIndex((item) => item.id === pin);
    return index < 0 ? pin : `Pin ${index + 1}: ${record.evidencePins[index]!.label}`;
  };
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  function finding(item: CaseSetAsideStatement): string {
    const support = item.kind === 'decision' ? item.remaining.cited : item.remaining.supports;
    const noun = item.kind === 'decision' ? 'cited' : 'supporting';
    const others = support.filter((id) => !item.dependentPinIds.includes(id) && !item.sharedContextPinIds.includes(id));
    if (item.standing === 'other_support_remains') return `Other supporting evidence remains: ${plural(others.length, 'pin')}. Whether it is independent of the set-aside pin is not recorded.`;
    if (item.standing === 'other_citation_remains') return `Other cited evidence remains: ${plural(others.length, 'pin')}. A decision citation does not state support, and independence is not recorded.`;
    if (item.standing === 'dependent_support_only') return `Its other ${noun} evidence is recorded as derived from or sharing a source with the set-aside pin: ${item.dependentPinIds.map(label).join(', ')}.`;
    if (item.standing === 'shared_context_only') return `Its other ${noun} evidence shares collection or source context with the set-aside pin: ${item.sharedContextPinIds.map(label).join(', ')}.`;
    if (item.standing === 'no_support_remains') return `No other ${noun} evidence remains.`;
    return item.stance === 'contradicts' ? `The set-aside pin contradicted it; ${plural(item.remaining.supports.length, 'supporting pin')} remain.` : 'Its relationship to the set-aside pin was recorded as unresolved; that is unchanged.';
  }
</script>

{#if cited.length}
  <details class="set-aside">
    <summary>What still stands if one pin is set aside?</summary>
    <label class="field" for={`${id}-pin`}>Pin to set aside</label>
    <select id={`${id}-pin`} bind:value={pinId}>
      <option value="">Select a cited pin</option>
      {#each cited as { pin, index } (pin.id)}<option value={pin.id}>{caseEvidenceChoiceName(pin, index)}</option>{/each}
    </select>
    {#if result}
      <section aria-label="Statements that cite the set-aside pin">
        {#if result.dependentPinIds.length}<p>Recorded as derived from or sharing its source: {result.dependentPinIds.map(label).join(', ')}.</p>{/if}
        {#each result.sharedContext as group (group.label)}<p>{group.label}: {group.pinIds.map(label).join(', ')}.</p>{/each}
        <ul>
          {#each result.statements as item (`${item.kind}-${item.id}`)}
            <li class:attention={item.standing === 'dependent_support_only' || item.standing === 'shared_context_only' || item.standing === 'no_support_remains'}>
              <strong>{item.kind === 'decision' ? 'Decision' : 'Assertion'}: {item.statement}</strong>
              <span>{finding(item)}{item.remaining.contradicts.length ? ` ${plural(item.remaining.contradicts.length, 'contradicting pin')} remain.` : ''}{item.remaining.unresolved.length ? ` ${plural(item.remaining.unresolved.length, 'unclassified citation')} remain.` : ''}</span>
            </li>
          {/each}
        </ul>
        {#if result.sightingIds.length}<p>{plural(result.sightingIds.length, 'sighting')} also reference{result.sightingIds.length === 1 ? 's' : ''} this pin.</p>{/if}
      </section>
    {/if}
    <p class="note">Only recorded citations and evidence relationships are followed; an unlinked relationship stays unknown. Nothing is removed, and no decision or score changes.</p>
  </details>
{/if}

<style>
  .set-aside { display: grid; gap: 8px; min-width: 0; margin-top: 12px; }
  .set-aside > summary { cursor: pointer; font-weight: 650; }
  select { width: 100%; max-width: 100%; }
  section, ul, li { display: grid; gap: 6px; min-width: 0; }
  ul { margin: 8px 0 0; padding: 0; list-style: none; }
  li { padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  li.attention { border-color: color-mix(in srgb, var(--amber) 45%, var(--border)); }
  li span, p { overflow-wrap: anywhere; color: var(--muted); font-size: var(--text-xs); line-height: 1.5; }
  li strong { overflow-wrap: anywhere; font-size: var(--text-sm); }
  p { margin: 0; }
</style>
