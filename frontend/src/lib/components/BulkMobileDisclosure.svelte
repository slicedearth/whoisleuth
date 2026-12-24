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
  }: {
    title: string;
    description: string;
    children: Snippet;
    onopen?: () => void | Promise<void>;
    onpreload?: () => void;
    id?: string;
    initiallyExpanded?: boolean;
  } = $props();

  let expanded = $state(untrack(() => initiallyExpanded));
  function toggle(){
    expanded=!expanded;
    if(expanded)void onopen?.();
  }
</script>

<section class="mobile-disclosure" {id}>
  <button
    class="mobile-disclosure-toggle"
    data-console-action={id === 'result-filters' ? 'filters' : undefined}
    type="button"
    aria-expanded={expanded}
    id={id ? `${id}-toggle` : undefined}
    onpointerenter={onpreload}
    onfocus={onpreload}
    onclick={toggle}
  >
    <span><strong>{title}</strong><small>{description}</small></span>
    <span aria-hidden="true"><DisclosureToggleIcon {expanded} /></span>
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
  @media(max-width:700px){
    :global(.result-tools) .mobile-disclosure-toggle{min-height:44px;gap:6px;padding:8px}
    :global(.result-tools) .mobile-disclosure-toggle strong{font-size:var(--text-xs)}
    :global(.result-tools) .mobile-disclosure-toggle[aria-expanded="false"] small{display:none}
  }
  .mobile-disclosure-content{min-width:0}
</style>
