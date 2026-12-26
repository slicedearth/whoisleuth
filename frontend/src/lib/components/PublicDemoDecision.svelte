<script lang="ts">
  import type { Snippet } from 'svelte';

  let { question, choices, suggestion, revealed, onreveal, children }: {
    question: string;
    choices: readonly { label: string; context?: string }[];
    suggestion: string;
    revealed: boolean;
    onreveal: (value: boolean) => void;
    children?: Snippet;
  } = $props();
  const id = $props.id();
  let choice = $state('');
</script>

<section aria-labelledby={id} class="decision">
  <h3 {id}>{question}</h3>
  {#if children}{@render children()}{/if}
  <fieldset disabled={revealed}>
    <legend class="sr-only">Your choice</legend>
    {#each choices as option}
      <label class={{ selected: choice === option.label }}>
        <input type="radio" name={id} value={option.label} bind:group={choice} autocomplete="off" />
        <span>{option.label}{#if option.context}<small>{option.context}</small>{/if}</span>
      </label>
    {/each}
  </fieldset>
  <button type="button" class="btn" aria-expanded={revealed} aria-controls={`${id}-reading`}
    disabled={!choice} onclick={() => onreveal(!revealed)}>
    {revealed ? 'Reconsider your choice' : 'Reveal suggested interpretation'}
  </button>
  <div id={`${id}-reading`} role="status">
    {#if revealed}<p><strong>Suggested interpretation</strong>{suggestion}</p>{/if}
  </div>
</section>

<style>
  .decision{margin-block:18px;padding:clamp(12px,2.5vw,22px);border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel);overflow-wrap:anywhere}
  h3{margin:0 0 12px;font:700 var(--text-lg)/1.3 var(--font-heading)}
  fieldset{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:8px;min-width:0;border:none;padding:0;margin:0 0 14px}
  label{display:flex;align-items:flex-start;gap:10px;min-width:0;min-height:44px;padding:12px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);cursor:pointer;font:600 var(--text-sm)/1.5 var(--font-sans)}
  fieldset[disabled] label{cursor:default}
  label.selected{background:var(--selection-surface);box-shadow:inset 3px 0 var(--interface-accent)}
  input{flex:none;margin:3px 0;width:1rem;height:1rem;accent-color:var(--interface-accent)}
  small{display:block;margin-top:6px;font:400 var(--text-xs)/1.6 var(--font-sans);color:var(--muted)}
  button{max-width:100%;white-space:normal;min-height:44px}
  p{max-width:74ch;line-height:1.6;font-size:var(--text-sm);margin:14px 0 0}
  strong{display:block;margin-bottom:4px}
</style>
