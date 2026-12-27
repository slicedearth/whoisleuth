<script lang="ts">
  import {
    collect,
    copyValue,
    study,
    sameValue,
    type Observation,
  } from '#lib/investigation.svelte.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  let {
    item,
    inspect,
    text = '',
    lookup = false,
  }: {
    item: Observation;
    inspect?: (() => void) | undefined;
    text?: string;
    lookup?: boolean;
  } = $props();
  let menu: HTMLDialogElement;
  let grouped = $state(false);
  let status = $state('');
  const kept = $derived(study.tray.some((other) => sameValue(item, other)));
  const canGroup = $derived(/^[a-f0-9]{32,}$/i.test(item.value));
</script>
<button
  class="value-actions"
  type="button"
  aria-label={(text || 'Actions') + ' for ' + item.field + ' · ' + item.subject}
  aria-haspopup="dialog"
  onclick={() => {
    grouped = false;
    status = '';
    menu.showModal();
  }}
>
  {#if text}{text}{:else}<svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="currentColor"
      >{#each [4, 10, 16] as x}<circle cx={x} cy="10" r="1.65" />{/each}</svg
    >{/if}
</button>
<dialog bind:this={menu} aria-label={item.field + ' actions'} class="value-dialog">
  <header
    ><strong>{item.field}</strong><button
      type="button"
      class="close"
      aria-label="Close actions"
      onclick={() => menu.close()}><IntelligenceIcon name="close" size={18} /></button
    ></header
  >
  <p>{item.subject}</p>
  <bdi>{grouped ? item.value.match(/.{1,4}/g)?.join(' ') : item.value}</bdi>
  <p>{item.tool} · {item.source} · {item.time ?? 'Observation time unknown'}</p>
  {#if item.note}<p>{item.note}</p>{/if}
  {#if canGroup}<button type="button" aria-pressed={grouped} onclick={() => (grouped = !grouped)}
      >Group characters</button
    >{/if}
  <button type="button" onclick={async () => (status = await copyValue(item.value))}
    >Copy value</button
  >
  {#if inspect}<button
      type="button"
      onclick={() => {
        menu.close();
        inspect?.();
      }}>Inspect source</button
    >{/if}
  {#if lookup && item.target}<a href={'/lookup?q=' + encodeURIComponent(item.target)}
      >Open in Lookup</a
    >{/if}
  <button
    type="button"
    disabled={kept}
    onclick={() => {
      menu.close();
      collect(item);
    }}>{kept ? 'In investigation tray' : 'Add to investigation tray'}</button
  >
  <div role="status">{status}</div>
</dialog>
<style>
  .value-actions,
  .close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    min-width: 44px;
    font: 580 var(--text-sm)/1.3 var(--font-sans);
    background: transparent;
    border: 0;
    color: var(--interface-accent);
    padding: 0;
  }
  .value-actions:hover,
  .close:hover {
    background: var(--selection-surface);
  }
  .value-dialog {
    width: min(calc(100% - 24px), 27rem);
    color: var(--text);
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 12px 18px;
    overflow-wrap: anywhere;
    text-align: left;
    font: 400 var(--text-sm)/1.5 var(--font-sans);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  p {
    margin: 2px 0 10px;
    color: var(--muted);
    font-size: var(--text-xs);
  }
  bdi {
    display: block;
    font: 540 1rem/1.5 var(--mono);
    padding-bottom: 8px;
  }
  dialog > button,
  dialog > a {
    display: flex;
    width: 100%;
    text-align: left;
    align-items: center;
    padding: 6px 0;
    color: var(--interface-accent);
    border: 0;
    border-top: 1px solid var(--border);
    min-height: 46px;
    background: none;
    font-size: inherit;
  }
  @media (max-width: 600px) {
    .value-dialog {
      margin: auto auto max(10px, env(safe-area-inset-bottom));
    }
  }
</style>
