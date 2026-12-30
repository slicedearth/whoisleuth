<script lang="ts">
  import { study, trayLimit, copyValue, type Observation } from '#lib/investigation.svelte.ts';
  let { closeParent }: { closeParent: () => void } = $props();
  let review: HTMLDialogElement;
  let show: HTMLDialogElement;
  let visible = $state<Observation[]>([]);
  let status = $state('');
  let current = $state(0);
  const item = $derived(visible[current]);
  function remove(index: number) {
    const removed = study.tray[index];
    study.tray.splice(index, 1);
    visible = visible.filter((other) => other !== removed);
    status = 'Removed from tray';
  }
  function hide() {
    show.close();
    visible = [];
  }
  function onVisibility() {
    if (document.hidden && show.open) hide();
  }
  $effect(() => {
    if (study.tray.length === 0) {
      if (show?.open) hide();
      visible = [];
    }
  });
</script>
<svelte:document onvisibilitychange={onVisibility} />
<button
  type="button"
  class="btn"
  onclick={() => {
    status = '';
    visible = [];
    review.showModal();
  }}>Investigation tray ({study.tray.length})</button
>
<dialog
  class="tray"
  bind:this={review}
  aria-label="Investigation tray"
  onclose={() => (visible = [])}
>
  <header
    ><h2>Investigation tray</h2><button class="btn" type="button" onclick={() => review.close()}
      >Close</button
    ></header
  >
  <p
    >{study.tray.length} of {trayLimit} · This tab only. Clear references or close this tab to discard.</p
  >
  {#if study.tray.length}
    <div class="controls">
      <button
        type="button"
        class="btn primary"
        disabled={!visible.length}
        onclick={() => {
          current = 0;
          show.showModal();
        }}>Present selected ({visible.length})</button
      >
      <button
        type="button"
        class="text-link"
        onclick={() => {
          study.tray = [];
          status = 'Tray cleared';
        }}>Clear tray</button
      >
    </div>
    <p role="status">{status}</p>
    {#each study.tray as entry, i (entry)}
      <article>
        <label
          ><input type="checkbox" bind:group={visible} value={entry} /><span
            >{entry.subject} · {entry.field}</span
          ></label
        >
        {@render fact(entry)}
        <div class="controls">
          <button
            type="button"
            class="text-link"
            onclick={async () => (status = await copyValue(entry.value))}>Copy value</button
          >
          <button type="button" class="text-link" onclick={() => remove(i)}>Remove</button>
        </div>
      </article>
    {/each}
    <a
      href="/cases"
      onclick={() => {
        review.close();
        closeParent();
      }}>Review in Cases</a
    >
    <p>Open the tray from Workspace while recording a finding. Nothing is attached automatically.</p
    >
  {:else}
    <p
      >Open a fact in Lookup, or use the actions beside a Bulk, Discover or Monitor result to keep
      it here.</p
    >
  {/if}
</dialog>
{#snippet fact(f: Observation)}
  <bdi>{f.value}</bdi>
  <p>{f.tool} · {f.source} · {f.time ?? 'Observation time unknown'}</p>
  {#if f.note}<p>{f.note}</p>{/if}
{/snippet}
<dialog
  bind:this={show}
  aria-label="Selected observations"
  class="present"
  onclose={() => (visible = [])}
>
  {#if item}
    <header
      ><span>{current + 1} of {visible.length}</span><button
        type="button"
        class="btn"
        onclick={hide}>End presentation</button
      ></header
    >
    <div aria-live="polite"><h2>{item.subject}</h2><h3>{item.field}</h3>{@render fact(item)}</div>
    <footer
      ><button type="button" class="btn" disabled={!current} onclick={() => current--}
        >Previous</button
      ><button
        type="button"
        class="btn"
        disabled={current === visible.length - 1}
        onclick={() => current++}>Next</button
      ></footer
    >
  {/if}
</dialog>
<style>
  dialog {
    margin: auto;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--panel);
    color: var(--text);
    width: min(46rem, calc(100% - 24px));
    padding: 8px 18px 18px;
    overflow-wrap: anywhere;
    overscroll-behavior: contain;
  }
  header,
  .controls,
  label,
  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    justify-content: space-between;
  }
  label {
    justify-content: start;
    margin-block: 6px;
    min-height: 44px;
    font-weight: 620;
    flex-wrap: nowrap;
    cursor: pointer;
  }
  article {
    border-top: 1px solid var(--border);
  }
  h2 {
    font-size: var(--text-lg);
  }
  header {
    position: sticky;
    top: -8px;
    background: var(--panel);
    padding-block: 8px;
  }
  p {
    font-size: var(--text-sm);
    color: var(--muted);
    margin-block: 6px;
  }
  bdi {
    display: block;
    font: 550 1rem/1.5 var(--mono);
    user-select: all;
  }
  button,
  a {
    min-height: 44px;
  }
  .present {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100dvh;
    max-height: none;
    max-width: none;
    border: 0;
    border-radius: 0;
    padding: clamp(18px, 5vw, 80px);
  }
  .present[open] {
    display: grid;
    grid-template-rows: auto 1fr auto;
    align-items: center;
  }
  .present::backdrop {
    background: var(--panel);
  }
  .present bdi {
    font-size: clamp(1.1rem, 4vw, 2.4rem);
    margin-block: 16px;
  }
  .present h3 {
    color: var(--muted);
    font-size: 1rem;
  }
  @media print {
    :global(body:has(.present[open])) {
      visibility: hidden;
    }
  }
</style>
