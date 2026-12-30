<script lang="ts">
  import type { Snippet } from 'svelte';

  let { depth = $bindable(), disabled = false, field, action }: {
    depth: 'fast' | 'deep';
    disabled?: boolean;
    field: Snippet;
    action: Snippet;
  } = $props();
</script>

<div class="entry">
  <div class="entry-row">
    <div class="target">{@render field()}</div>
    <fieldset {disabled}>
      <legend class="sr-only">Lookup depth</legend>
      <label><input type="radio" name="lookup-depth" value="fast" bind:group={depth}>Fast</label>
      <label><input type="radio" name="lookup-depth" value="deep" bind:group={depth}>Deep</label>
    </fieldset>
    {@render action()}
  </div>
</div>

<style>
  .entry{container:entry / inline-size;min-width:0;max-width:70rem}
  .entry-row{display:grid;gap:10px;grid-template-columns:minmax(0,45rem) max-content auto;align-items:start;justify-content:start}
  .target{min-width:0}
  .target :global(:is(input,textarea)){display:block;width:100%;min-height:52px;font:450 1rem/1.45 var(--mono)}
  .entry-row :global(.primary){min-height:52px;max-width:100%}
  fieldset{box-sizing:border-box;display:flex;align-items:stretch;min-width:0;min-height:52px;gap:3px;margin:0;padding:3px;border:1px solid var(--border);border-radius:var(--radius-lg);background:var(--bg)}
  label{display:flex;flex:1 0 auto;align-items:center;justify-content:center;gap:7px;min-height:44px;cursor:pointer;padding:0 10px;border:1px solid transparent;border-radius:var(--radius-sm);font:650 var(--text-xs) var(--font-sans);color:var(--muted)}
  label:has(:checked){color:var(--text);background:var(--selection-surface);border-color:var(--interface-accent)}
  label:has(:disabled){cursor:not-allowed}
  @container entry (max-width:44rem){
    .entry-row{grid-template-columns:minmax(0,1fr) auto;gap:8px}
    .target{grid-column:1/-1}
    label{padding-inline:6px}
  }
  @container entry (max-width:21rem){
    .entry-row{grid-template-columns:minmax(0,1fr)}
  }
 @container entry (min-width:44rem){
   fieldset label{position:relative;min-width:4.25rem;font-weight:550}
   fieldset input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer}
   label:has(:focus-visible){outline:2px solid var(--interface-accent);outline-offset:3px}
 }
</style>
