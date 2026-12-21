<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { displayKeyFact } from '#lib/analysis/display-key-fact.ts';
  import {
    lookupKeyFactProvenance,
    type LookupKeyFact,
    type LookupKeyFactSection,
  } from '../../../../lib/lookup-key-facts.mts';

  let { facts, selected, toggle }: {
    facts: readonly LookupKeyFact[];
    selected: readonly string[];
    toggle: (id: string) => void;
  } = $props();

  const GROUPS: readonly Readonly<{ section: LookupKeyFactSection; label: string; link: string }>[] = [
    { section: 'registry', label: 'Registration facts', link: 'Registration sources' },
    { section: 'web-evidence', label: 'Web and DNS facts', link: 'Web and DNS evidence' },
  ];
  const groups = $derived(GROUPS
    .map((group) => ({ ...group, facts: facts.filter((item) => item.section === group.section) }))
    .filter((group) => group.facts.length));

</script>

{#if groups.length}
  <section class="key-facts" aria-labelledby="lookup-key-facts-title">
    <div class="facts-heading">
      <h4 id="lookup-key-facts-title">Key facts</h4>
      <span role="status">{selected.length ? selected.length + ' on comparison shelf' : 'Select facts to compare or present'}</span>
    </div>
    <div class="groups">
      {#each groups as group (group.section)}
        <div class="group">
          <div class="group-heading"><h5>{group.label}</h5><a href={`#${group.section}`}>{group.link}</a></div>
          <dl>
            {#each group.facts as item (item.id)}
              <div data-fact-id={item.id} class:missing={item.value === null}>
                <dt>
                  <label>
                    <input type="checkbox" checked={selected.includes(item.id)} onchange={() => toggle(item.id)}>
                    <span><span class="sr-only">Keep on comparison shelf: </span>{item.label}</span>
                  </label>
                </dt>
                <dd>
                  <span class="value">{displayKeyFact(item)}</span>
                  <small>{lookupKeyFactProvenance(item)}{item.observedAt ? ' · ' : ''}{#if item.observedAt}<time datetime={item.observedAt}>{formatEvidenceDate(item.observedAt)}</time>{/if}</small>
                </dd>
              </div>
            {/each}
          </dl>
        </div>
      {/each}
    </div>
  </section>
{/if}

<style>
  .key-facts{container-type:inline-size;display:grid;gap:12px;min-width:0;margin-block:16px;padding:4px 0}
  h4{margin:0;font:700 var(--text-md)/1.3 var(--font-heading)}
  .groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px;align-items:start}
  .group{min-width:0}
  .group-heading{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;padding-bottom:6px;border-bottom:1px solid var(--border)}
  h5{margin:0;color:var(--muted);font:650 var(--text-xs) var(--font-heading)}
  .group-heading a{color:var(--accent);font-size:var(--text-xs)}
  dl{display:grid;margin:0}
  dl>div{display:grid;grid-template-columns:minmax(7.5rem,.42fr) minmax(0,1fr);gap:2px 12px;padding:7px 8px;border-bottom:1px solid var(--border)}
  dl>div:last-child{border-bottom:0}
  .facts-heading{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap;justify-content:space-between;color:var(--muted);font-size:var(--text-xs)}
  h4{color:var(--text)}
  dt{color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  label{display:flex;align-items:center;gap:8px;min-height:36px;cursor:pointer;overflow-wrap:anywhere}
  input{margin:0;flex:none;inline-size:16px;block-size:16px}
  dl>div:has(input:checked){background:var(--selection-surface)}
  @media print{input,.facts-heading span{display:none}}
  dd{display:grid;gap:2px;min-width:0;margin:0}
  .value{color:var(--text);font:600 var(--text-sm)/1.45 var(--font-sans);overflow-wrap:anywhere}
  .missing .value{color:var(--muted);font-weight:500}
  small{color:var(--muted);font-size:var(--text-2xs);line-height:1.4;overflow-wrap:anywhere}
  @container (max-width:760px){.groups{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:520px){dl>div{grid-template-columns:minmax(0,1fr)}dd{padding-inline-start:24px}}
</style>
