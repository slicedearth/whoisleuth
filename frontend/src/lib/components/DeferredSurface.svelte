<script lang="ts" generics="Properties extends object">
  import { onDestroy, onMount, tick, type Component } from 'svelte';
  import {
    DEFERRED_MODULE_RECOVERY_DETAIL,
    loadDeferredModule,
    reloadDeferredModulePage,
  } from '#lib/deferred-module.ts';

  type DeferredModule = Readonly<{ default: Component<Properties> }>;

  let {
    load,
    props,
    loadingLabel,
    unavailableLabel,
    onready,
    placeholder = 'none',
  }: {
    load: () => Promise<DeferredModule>;
    props: NoInfer<Properties>;
    loadingLabel: string;
    unavailableLabel: string;
    onready?: () => void | Promise<void>;
    placeholder?: 'none' | 'panel' | 'workspace';
  } = $props();

  let View = $state<Component<Properties> | null>(null);
  let loadState = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let showLoadingState = $state(false);
  let readyActionFailed = $state(false);
  let resolvedProps = $state.raw<Properties>();
  let generation = 0;
  let active = true;
  let firstLoadingFrame = 0;
  let secondLoadingFrame = 0;
  let loadController: AbortController | null = null;

  $effect.pre(() => {
    resolvedProps = { ...props };
  });

  function cancelLoadingState(): void {
    if (firstLoadingFrame) cancelAnimationFrame(firstLoadingFrame);
    if (secondLoadingFrame) cancelAnimationFrame(secondLoadingFrame);
    firstLoadingFrame = 0;
    secondLoadingFrame = 0;
    showLoadingState = false;
  }

  function scheduleLoadingState(request: number): void {
    cancelLoadingState();
    firstLoadingFrame = requestAnimationFrame(() => {
      firstLoadingFrame = 0;
      secondLoadingFrame = requestAnimationFrame(() => {
        secondLoadingFrame = 0;
        if (active && request === generation && loadState === 'loading') showLoadingState = true;
      });
    });
  }

  async function open(): Promise<void> {
    const request = ++generation;
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    loadState = 'loading';
    readyActionFailed = false;
    scheduleLoadingState(request);
    try {
      const module = await loadDeferredModule(load, { signal: controller.signal });
      if (!active || request !== generation) return;
      cancelLoadingState();
      View = module.default;
      loadState = 'ready';
    } catch {
      if (!active || request !== generation) return;
      cancelLoadingState();
      View = null;
      loadState = 'unavailable';
    } finally {
      if (loadController === controller) loadController = null;
    }
    if (loadState !== 'ready') return;
    await tick();
    if (!active || request !== generation) return;
    try {
      await onready?.();
    } catch {
      // A post-load action can fail after the view is usable. Do not discard
      // its state or repeat an action whose effects may already have occurred.
      if (active && request === generation) readyActionFailed = true;
    }
  }

  onMount(() => {
    void open();
  });

  onDestroy(() => {
    active = false;
    generation += 1;
    loadController?.abort();
    loadController = null;
    cancelLoadingState();
  });
</script>

<div
  class={['deferred-surface', {
    reserved: loadState === 'loading' && placeholder !== 'none',
    'workspace-placeholder': loadState === 'loading' && placeholder === 'workspace',
  }]}
  data-deferred-state={loadState}
  data-deferred-placeholder={loadState === 'loading' ? placeholder : undefined}
  aria-busy={loadState === 'loading'}
>
  {#if loadState === 'loading'}
    {#if placeholder !== 'none'}
      <div class="placeholder-shape" aria-hidden="true"><span></span><span></span><span></span></div>
    {/if}
    {#if showLoadingState}<p class="deferred-state" role="status" aria-live="polite">{loadingLabel}</p>{/if}
  {:else if loadState === 'unavailable'}
    <div class="deferred-state unavailable" role="alert">
      <p>{unavailableLabel}</p>
      <small>{DEFERRED_MODULE_RECOVERY_DETAIL}</small>
      <button class="btn" type="button" data-deferred-recovery="reload" onclick={reloadDeferredModulePage}>Reload page</button>
    </div>
  {:else if View && resolvedProps}
    {#if readyActionFailed}
      <p class="deferred-state" role="status">This section loaded, but its opening action could not finish. Its controls remain available.</p>
    {/if}
    <View {...resolvedProps} />
  {/if}
</div>

<style>
  .deferred-surface{min-width:0;max-width:100%;overflow-wrap:anywhere}
  .deferred-surface.reserved{position:relative;min-block-size:132px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel);overflow:hidden}
  .deferred-surface.reserved.workspace-placeholder{min-block-size:220px}
  .placeholder-shape{display:grid;gap:12px;padding:20px}
  .placeholder-shape span{display:block;width:min(100%,560px);height:12px;border-radius:4px;background:color-mix(in srgb,var(--border) 68%,transparent)}
  .placeholder-shape span:nth-child(2){width:min(72%,420px)}
  .placeholder-shape span:nth-child(3){width:min(44%,260px)}
  .workspace-placeholder .placeholder-shape { grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;padding:16px }
  .workspace-placeholder .placeholder-shape span:first-child { grid-column:1/-1;width:min(52%,18rem);height:1.25rem }
  .workspace-placeholder .placeholder-shape span:not(:first-child) {
    width:100%;height:5rem;border:1px solid var(--border);border-radius:var(--radius-sm);
    background:linear-gradient(var(--border),var(--border)) 12px 16px / 46% 8px no-repeat,
               linear-gradient(var(--border),var(--border)) 12px 40px / 70% 12px no-repeat;
  }
  @media (max-width:480px) { .workspace-placeholder .placeholder-shape { grid-template-columns:minmax(0,1fr) } }
  .reserved>.deferred-state{position:absolute;right:12px;bottom:12px;left:12px}
  .deferred-state{margin:0;padding:12px;border-radius:var(--radius-sm);background:var(--panel-raised);color:var(--muted);font-size:var(--type-supporting-size);line-height:1.5}
  .deferred-state.unavailable{display:grid;min-width:0;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:3px 12px;border:1px dashed var(--border-strong)}
  .deferred-state.unavailable p{min-width:0;margin:0;color:var(--text);font-weight:650}
  @media(prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects="minimal"])) .placeholder-shape{animation:arrive .2s var(--ease-out)}
  }
  @keyframes arrive{from{opacity:.4}to{opacity:1}}
  .deferred-state.unavailable small{min-width:0;grid-column:1;color:var(--muted);overflow-wrap:anywhere}
  .deferred-state.unavailable button{grid-column:2;grid-row:1/3}
  .deferred-state button{flex:0 0 auto}
  @media(max-width:560px){.deferred-state.unavailable{grid-template-columns:minmax(0,1fr);align-items:stretch}.deferred-state.unavailable button{width:100%;grid-column:1;grid-row:auto}}
</style>
