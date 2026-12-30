<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import DisclosureToggleIcon from './DisclosureToggleIcon.svelte';

  let {
    title,
    description,
    children,
    onopen,
    onpreload,
    id,
    initiallyExpanded = false,
    inline = false,
  }: {
    title: string;
    description: string;
    children: Snippet;
    onopen?: () => void | Promise<void>;
    onpreload?: () => void;
    id?: string;
    initiallyExpanded?: boolean;
    /** Sits in a row of controls, with its content below the whole row. */
    inline?: boolean;
  } = $props();

  let expanded = $state(untrack(() => initiallyExpanded));
  function toggle(){
    expanded=!expanded;
    if(expanded)void onopen?.();
  }
</script>

<section class={['mobile-disclosure', { inline }]} {id}>
  <button
    class={['mobile-disclosure-toggle', { 'utility-action': inline }]}
    type="button"
    aria-expanded={expanded}
    id={id ? `${id}-toggle` : undefined}
    onpointerenter={onpreload}
    onfocus={onpreload}
    onclick={toggle}
  >
    <span><strong>{title}</strong>{#if !inline}<small>{description}</small>{/if}</span>
    {#if !inline}<span aria-hidden="true"><DisclosureToggleIcon {expanded} /></span>{/if}
  </button>
  {#if expanded}<div class="mobile-disclosure-content">{@render children()}</div>{/if}
</section>

<style>
  .mobile-disclosure{display:block;margin-top:10px}
  .mobile-disclosure-toggle{display:flex;width:100%;min-width:0;align-items:center;justify-content:space-between;gap:12px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised);color:var(--text);text-align:left}
  .mobile-disclosure-toggle span:first-child{display:grid;min-width:0;gap:3px}
  .mobile-disclosure-toggle strong{overflow-wrap:anywhere;font:650 var(--text-sm) var(--font-sans)}
  .mobile-disclosure-toggle small{color:var(--muted);font-size:var(--text-xs);font-weight:400;line-height:1.4}
  .mobile-disclosure-toggle span:last-child{flex:0 0 auto;color:var(--accent)}
  .inline{display:contents}
  .inline .mobile-disclosure-toggle{width:auto;min-height:44px;gap:6px;padding:0;border:0;background:none}
  .inline .mobile-disclosure-toggle strong{color:var(--interface-accent)}
  .inline .mobile-disclosure-content{flex:1 0 100%}
  .mobile-disclosure-content{min-width:0}
</style>
