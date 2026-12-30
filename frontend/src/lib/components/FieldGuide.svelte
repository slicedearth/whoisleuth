<script lang="ts">
  import { onMount } from 'svelte';
  import { glossaryTerms, type InvestigationTerm } from '#lib/glossary.ts';

  let { terms, expanded=false }: { expanded?:boolean; terms: readonly InvestigationTerm[] } = $props();
  const entries = $derived(glossaryTerms.filter(({ term }) => terms.includes(term)));
  let ready = $state(false);
  let opened = $state(false);
  let glossary: HTMLDialogElement;
  onMount(() => { ready = true; });
  let search = $state('');
  const matches = $derived(glossaryTerms.filter(({ term, definition }) =>
    `${term} ${definition}`.toLowerCase().includes(search.trim().toLowerCase())));
</script>

<details class="field-guide" open={expanded}>
  <summary>Terms used here <span>{terms.join(' · ')}</span></summary>
  <dl>
    {#each entries as item (item.term)}
      <div><dt>{item.term}</dt><dd>{item.definition}</dd></div>
    {/each}
  </dl>
  {#if ready}
    <button class="browse" type="button" aria-haspopup="dialog" onclick={() => {
      opened = true;
      glossary.showModal();
    }}>Browse the full glossary</button>
  {:else}
    <a class="browse" href="/resources#glossary">Browse the full glossary</a>
  {/if}
</details>

<dialog bind:this={glossary} aria-label="Glossary" onclose={() => { opened = false; search = ''; }}>
  <header>
    <strong>Glossary</strong>
    <button class="btn" type="button" onclick={() => glossary.close()}>Close</button>
  </header>
  <label>Find a term or definition<input type="search" maxlength="80" bind:value={search}
    onkeydown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        glossary.close();
      }
    }}></label>
  {#if opened}
    <div class="definitions">
      {#if matches.length}
        <dl>
          {#each matches as item (item.term)}
            <div><dt>{item.term}</dt><dd>{item.definition}</dd></div>
          {/each}
        </dl>
      {:else}
        <p role="status">No terms match. Try a shorter phrase.</p>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .field-guide { min-width:0; padding-block:4px; border-block-start:1px solid var(--border); font-size:var(--text-sm); }
  summary { min-height:44px; align-content:center; cursor:pointer; font-weight:650; }
  summary span { display:inline; margin-inline-start:.5em; color:var(--muted); font-size:var(--text-xs); font-weight:500; }
  dl { display:grid; gap:14px; margin:6px 0 8px; }
  dt { color:var(--text); font-weight:650; }
  dd { max-width:65ch; margin:2px 0 0; line-height:1.55; }
  .browse { display:inline-flex; align-items:center; min-height:44px; padding:0; background:none; border:0; color:var(--interface-accent); text-decoration:underline; text-underline-offset:.2em; cursor:pointer; }
  dialog { width:min(38rem,calc(100% - 24px)); max-height:85dvh; padding:18px; color:var(--text); background:var(--panel); border:1px solid var(--border); border-radius:var(--radius-md); }
  dialog[open] { display:flex; flex-direction:column; gap:12px; }
  dialog::backdrop { background:rgb(8 20 32 / .52); }
  header { display:flex; align-items:center; justify-content:space-between; gap:10px; }
  label { display:grid; gap:6px; color:var(--muted); font-size:var(--text-xs); }
  .definitions { overflow:auto; overscroll-behavior:contain; min-height:0; font-size:var(--text-sm); padding-inline-end:6px; }
  @media (width < 38rem) { summary span { display:block; margin:3px 0 0; } }
</style>
