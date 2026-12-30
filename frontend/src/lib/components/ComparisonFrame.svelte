<script lang="ts">
  import type { Snippet } from 'svelte';
  let side = $state('both');
  let { header, left, right, context, children }: {
    header: Snippet;
    left: Snippet;
    right: Snippet;
    context?: Snippet;
    children: Snippet;
  } = $props();
</script>

<div class="comparison-frame">
  <header>{@render header()}</header>
  <div class="compare-choice" role="group" aria-label="Observation to display">
    {#each ['Earlier','Later','Both'] as label}
      <button type="button" aria-pressed={side===label.toLowerCase()} onclick={()=>side=label.toLowerCase()}>{label}</button>
    {/each}
  </div>
  <div class="comparison-sides" data-side={side}>
    <div>{@render left()}</div>
    <div>{@render right()}</div>
  </div>
  {#if context}<div class="comparison-context">{@render context()}</div>{/if}
  <div class="comparison-result">{@render children()}</div>
</div>

<style>
  .comparison-frame{container:comparison-frame/inline-size}.comparison-frame,.comparison-result{min-width:0}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .comparison-sides{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-top:14px}
  .comparison-sides::before{content:"";position:absolute;inset:2px auto 2px 50%;border-left:1px solid var(--border)}
  .comparison-sides>div{min-width:0;overflow-wrap:anywhere}
  .comparison-context{min-width:0;margin-top:16px}
  .comparison-result{margin-top:16px}
  @container comparison-frame (max-width:700px){.comparison-sides::before{display:none}.comparison-sides{grid-template-columns:1fr;gap:14px}.comparison-sides>div+div{border-top:1px solid var(--border);padding-top:14px}}
  .compare-choice{display:none}
  @container comparison-frame (max-width:700px) {
    .compare-choice{display:flex;margin-top:10px}
    button{flex:1;background:none;min-height:44px;font-size:var(--text-sm);border:none;border-bottom:3px solid transparent;color:var(--muted)}
    button[aria-pressed=true]{color:var(--interface-accent);border-color:currentColor}
    [data-side=earlier]>div:last-child,[data-side=later]>div:first-child{display:none}
  }
</style>
