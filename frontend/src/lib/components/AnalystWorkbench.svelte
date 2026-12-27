<script lang="ts">
  import { getContext, onDestroy, tick, type Snippet } from 'svelte';
  import { restoreSubmittedFocus } from '../controllers/submitted-draft.ts';
  import { activateRetainedControl } from '../controllers/retained-peek-key.ts';
  import { CONSOLE_PRESENTATION_CONTEXT, type ConsolePresentationContext } from '../appearance.ts';

  let {
    label,
    selected,
    detailTitle,
    queue,
    children,
    inspector,
    onclose,
    narrow = $bindable(false),
    paired = false,
  }: {
    label: string;
    selected: string | null;
    detailTitle: string;
    queue: Snippet;
    children: Snippet;
    inspector?: Snippet;
    onclose: () => void;
    /** Whether the queue and the detail take turns, because there is no room for both. */
    narrow?: boolean;
    /** The detail always belongs beside its queue, so returning is only offered where they take turns. */
    paired?: boolean;
  } = $props();
  const NARROW = 700;
  let width = $state(0);
  $effect(() => { narrow = width > 0 && width <= NARROW; });
  let root = $state<HTMLElement>(), queuePane = $state<HTMLElement>(), readingPane = $state<HTMLElement>(), heading = $state<HTMLHeadingElement>();
  let previous: string | null = null;
  let origin: HTMLElement | null = null;
  let disposed = false;
  const presentation = getContext<ConsolePresentationContext | undefined>(CONSOLE_PRESENTATION_CONTEXT);
  $effect.pre(() => {
    const current = selected;
    if (current === previous) return;
    const wasSelected = previous !== null;
    previous = current;
    const focused = document.activeElement;
    if (current === null) {
      const destination = origin;
      origin = null;
      if (wasSelected && focused instanceof HTMLElement && readingPane?.contains(focused)) {
        void tick().then(() => {
          if (!disposed && selected === null) restoreSubmittedFocus(focused, destination?.isConnected ? destination : queuePane, root);
        });
      }
      return;
    }
    if (!(focused instanceof HTMLElement) || !queuePane?.contains(focused)) return;
    origin = focused;
    void tick().then(() => {
      if (!disposed && selected === current) restoreSubmittedFocus(focused, heading, root);
    });
  });
  onDestroy(() => { disposed = true; origin = null; });
  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || !selected
      || !(event.target instanceof HTMLElement) || !root?.contains(event.target)
      || event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
    event.preventDefault();
    onclose();
  }
  let split=$state(33);
</script>

<svelte:window onkeydown={keydown} />
<section class="workbench" aria-label={label} bind:this={root} bind:clientWidth={width}>
  <div style:--split={split+'%'} class={['workbench-layout', { inspecting: selected !== null }]}>
    <div class="workbench-queue" bind:this={queuePane} tabindex="-1" aria-label={`${label} queue`}>
      {@render queue()}
      {#if selected!==null}<input class="divider" type="range" min="25" max="52" bind:value={split} aria-label={label+' queue width'} title="Adjust queue width"/>{/if}
    </div>
    <div class="workbench-reading" hidden={selected === null} data-presentation={presentation?.current ?? 'desk'} bind:this={readingPane}>
      {#if selected !== null}
        <header class={{ paired }}>
          <button class="btn" type="button" onclick={event => activateRetainedControl(event.currentTarget, onclose)} aria-keyshortcuts="Escape">Back to queue</button>
          <h3 bind:this={heading} tabindex="-1">{detailTitle}</h3>
        </header>
      {/if}
      <div class="workbench-detail" hidden={selected === null}>{@render children()}</div>
      {#if inspector}<aside aria-label="Retained evidence inspector" hidden={selected === null}>{@render inspector()}</aside>{/if}
    </div>
  </div>
</section>

<style>
  .workbench { container: workbench / inline-size; min-width: 0; }
  .workbench-layout { display: grid; grid-template-columns: minmax(13rem, 1fr) minmax(0, 2fr); gap: 1.25rem; align-items: start; }
  .workbench-layout:not(.inspecting) { grid-template-columns: minmax(0, 1fr); }
  .workbench-queue, .workbench-reading, .workbench-detail, aside { min-width: 0; overflow-wrap: anywhere; }
  .workbench-queue { max-height: 42rem; overflow: auto; scrollbar-gutter: stable; }
  .workbench-queue :global(.inspected) { background: color-mix(in srgb, var(--accent) 6%, var(--panel)); box-shadow: inset 3px 0 var(--interface-accent); }
  .workbench-queue :global(.inspected .btn[aria-pressed='true']) { color: var(--text); border-color: var(--border-strong); background: var(--panel-raised); }
  .workbench-reading { border-inline-start: 1px solid var(--border); padding-inline-start: 1.25rem; }
  header { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; margin-bottom: .5rem; grid-column: 1 / -1; }
  header h3 { flex: 1 1 7rem; margin: 0; font-size: var(--text-lg); overflow-wrap: anywhere; }
  header button { min-height: 44px; }
  header.paired { margin-bottom: .25rem; }
  header.paired h3 { color: var(--muted); font: 400 var(--text-xs)/1.5 var(--font-sans); font-variant-numeric: tabular-nums; }
  @container workbench (min-width: 701px) { header.paired button { display: none; } }
  aside { margin-top: 1.25rem; border-top: 1px solid var(--border); padding-top: 1rem; }
  @container workbench (min-width: 1100px) {
    .workbench-layout { grid-template-columns: minmax(15rem, 1fr) minmax(0, 3fr); }
    .workbench-reading:not([hidden]):has(aside) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 1.5rem; }
    .workbench-reading[data-presentation='bench']:has(aside) { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); }
    .workbench-reading[data-presentation='journal']:has(aside) { grid-template-columns: minmax(0, 1fr); }
    aside { margin: 0; padding: 0; border: 0; }
  }
  @container workbench (max-width: 700px) {
    .workbench-layout { display: block; }
    .workbench-layout.inspecting .workbench-queue { display: none; }
    .workbench-queue { max-height: none; }
    .workbench-reading { border: 0; padding: 0; }
  }
  @media print { header button { display: none; } .workbench-queue { max-height: none; } }
  @media (forced-colors: active) { .workbench-queue :global(.inspected) { outline: 1px solid CanvasText; outline-offset: -1px; } }
  .divider{display:none}
  @container workbench (min-width:701px){
    .workbench-layout.inspecting{grid-template-columns:minmax(13rem,var(--split, 33%)) minmax(0,1fr)}
    .workbench-layout .divider{display:block;max-width:100%;width:100%;height:12px;opacity:.65;margin:8px auto 0;accent-color:var(--interface-accent)}
    .workbench-layout .divider:is(:hover,:focus){opacity:1}
  }
</style>
