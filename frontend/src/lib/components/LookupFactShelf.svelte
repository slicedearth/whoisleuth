<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { desk, panel } from '#lib/investigation.svelte.ts';
  import type { LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';
  import LookupFactValue from './LookupFactValue.svelte';

  let { items, clear, remove, jump }: {
    items: readonly LookupKeyFact[];
    clear: (id?: string) => void;
    remove: (id: string) => void;
    jump: (id: string) => void;
  } = $props();
  let compact = $state(true);
  let short = $state(false);
  const usePanel = $derived(!compact && !!desk.current);
  const inPanel = $derived(usePanel && desk.open && desk.page === 'Selection');
  let reviewing = $state(false);
  let trigger: HTMLButtonElement;
  let review: HTMLDialogElement;
  let display: HTMLDialogElement;
  let presenter: HTMLButtonElement;
  let hideAll: HTMLButtonElement;
  let stay = $state<HTMLButtonElement>();
  let revealed = $state<string[]>([]);
  let confirming = $state(false);
  let single = $state(false);
  let index = $state(0);
  const shown = $derived(single ? items.slice(index, index + 1) : items);

  onMount(() => {
    const viewport = window.visualViewport;
    const resize = () => {
      const height = viewport?.height ?? window.innerHeight;
      short = height < 480;
      compact = (viewport?.width ?? window.innerWidth) <= 1000 || height < 640;
      if (compact && document.activeElement?.matches('.shelf .clear, .shelf .side-by-side')) trigger.focus();
    };
    resize();
    window.addEventListener('resize', resize);
    viewport?.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      viewport?.removeEventListener('resize', resize);
    };
  });

  function toggleSelection() {
    if (!usePanel) openReview();
    else if (inPanel) desk.open = false;
    else panel('Selection');
  }

  function openReview() {
    reviewing = true;
    review.showModal();
  }

  export async function reviewAt(id: string) {
    const item = items.find(entry => entry.id === id);
    if (!item) return;
    if (usePanel) {
      panel('Selection');
      await tick();
      document.getElementById('selected-fact-'+id)?.focus();
      return;
    }
    openReview();
    await tick();
    if (!items.includes(item)) return;
    const button = [...review.querySelectorAll<HTMLButtonElement>('[data-field-jump]')]
      .find(node => node.dataset.fieldJump === id);
    button?.focus();
    button?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  function goToField(id: string) {
    if (review.open) review.close();
    jump(id);
  }

  function clearSelection(id?: string) {
    if (review.open) review.close();
    clear(id);
  }

  async function discard(item: LookupKeyFact) {
    if (items.length === 1) {
      clearSelection(item.id);
      return;
    }
    const current = items.indexOf(item);
    const next = items[current + 1] ?? items[current - 1];
    remove(item.id);
    await tick();
    if (!next || !review.open || !items.includes(next)) return;
    const button = [...review.querySelectorAll<HTMLButtonElement>('[data-remove]')]
      .find(node => node.dataset.remove === next.id);
    button?.focus();
  }

  function conceal() {
    revealed = [];
  }

  function resume() {
    conceal();
    confirming = false;
    hideAll.focus();
  }

  async function present() {
    if (review.open) review.close();
    conceal();
    confirming = false;
    index = 0;
    single = false;
    presenter.focus({ preventScroll: true });
    await tick();
    if (!display?.isConnected) return;
    display.showModal();
    display.scrollTop = 0;
  }

  function setMode(one: boolean) {
    conceal();
    single = one;
    index = 0;
  }

  function step(delta: number) {
    if (index + delta < 0 || index + delta >= items.length) return;
    conceal();
    index += delta;
  }

  function toggle(id: string) {
    revealed = revealed.includes(id) ? revealed.filter(value => value !== id) : [...revealed, id];
  }

  async function requestExit() {
    revealed = [];
    confirming = true;
    await tick();
    stay?.focus();
  }
</script>

<svelte:window onblur={conceal} />
<svelte:document onvisibilitychange={() => { if (document.hidden) conceal(); }} />

{#snippet selection()}
  <dl class="selected">
    {#each items as item (item.id)}
      <div>
        <dt>{item.label}</dt>
        <dd>
          <LookupFactValue {item} />
          <div class="tools">
            <button type="button" class="text-link" data-field-jump={item.id} aria-label={'Go to field: ' + item.label} onclick={() => goToField(item.id)}>Go to field</button>
            <button type="button" class="text-link" data-remove={item.id} aria-label={'Remove ' + item.label + ' from shelf'} onclick={() => void discard(item)}>Remove</button>
          </div>
        </dd>
      </div>
    {/each}
  </dl>
{/snippet}

<section class={['shelf', { compact, short }]} aria-label="Comparison shelf">
  <div class="tools">
    <button type="button" class="text-link" bind:this={trigger} aria-haspopup={usePanel ? undefined : 'dialog'}
      aria-expanded={usePanel ? inPanel : undefined} aria-controls={inPanel ? 'selection-panel' : usePanel ? undefined : 'review-facts'}
      onclick={toggleSelection}>
      {usePanel ? (inPanel ? 'Hide shelf' : 'Show shelf') : 'Review'} ({items.length})
    </button>
    {#if usePanel}<button class="text-link side-by-side" type="button" aria-haspopup="dialog" onclick={openReview}>Review side by side</button>{/if}
    <button type="button" class="text-link" bind:this={presenter} aria-haspopup="dialog" onclick={present}>Present facts</button>
    {#if !compact}<button type="button" class="text-link clear" onclick={() => clearSelection()}>Clear shelf</button>{/if}
  </div>
</section>

<dialog id="review-facts" class="review" bind:this={review} aria-labelledby="review-facts-title" onclose={() => reviewing = false}>
  <header>
    <h2 id="review-facts-title">Review selected facts ({items.length})</h2>
    <button class="btn" type="button" onclick={() => review.close()}>Close review</button>
  </header>
  {#if reviewing}{@render selection()}{/if}
  <div class="tools">
    <button type="button" class="btn" onclick={present}>Present facts</button>
    <button type="button" class="text-link" onclick={() => clearSelection()}>Clear shelf</button>
  </div>
</dialog>

<dialog class="fact-presentation" bind:this={display} aria-labelledby="present-facts-title"
  oncancel={event => { event.preventDefault(); void requestExit(); }}
  onclose={conceal}>
  <div class="sheet">
    <header>
      <h2 id="present-facts-title">Selected Lookup facts</h2>
      <div class="tools">
        <button class="btn" type="button" bind:this={hideAll} onclick={conceal}>Hide all</button>
        <button class="btn" type="button" onclick={requestExit}>End presentation</button>
      </div>
    </header>
    {#if confirming}
      <p role="alert">Stop sharing your screen before returning. The full Lookup will be visible.</p>
      <div class="tools">
        <button type="button" class="primary" bind:this={stay} onclick={resume}>Stay in presentation</button>
        <button type="button" class="btn" onclick={() => display.close()}>Return to full Lookup</button>
      </div>
    {:else}
      <p>Only the labels appear until you reveal a value and its source. Share the tab, not your whole screen. Saved records and exports are unchanged.</p>
      {#if items.length > 1}
        <div class="modes" role="group" aria-label="Presentation layout">
          <button type="button" aria-pressed={!single} onclick={() => setMode(false)}>All selected</button>
          <button type="button" aria-pressed={single} onclick={() => setMode(true)}>One at a time</button>
        </div>
      {/if}
      {#if single}
        <div class="tools steps">
          <button type="button" class="btn" aria-disabled={index === 0} onclick={() => step(-1)}>Previous</button>
          <span role="status" aria-atomic="true">{index + 1} of {items.length}<span class="sr-only"> · {items[index]?.label}</span></span>
          <button type="button" class="btn" aria-disabled={index === items.length - 1} onclick={() => step(1)}>Next</button>
        </div>
      {/if}
      <dl class={{ single, spacious: shown.length <= 2 }}>
        {#each shown as item (item.id)}
          {const visible = $derived(revealed.includes(item.id))}
          <div>
            <dt>{item.label}</dt>
            <dd>
              {#if visible}
                <LookupFactValue {item} />
              {:else}
                <span>Concealed</span>
              {/if}
            </dd>
            <button type="button" class="btn" onclick={() => toggle(item.id)}>{visible ? 'Hide' : 'Reveal'}<span class="sr-only"> {item.label}</span></button>
          </div>
        {/each}
      </dl>
    {/if}
  </div>
</dialog>

<style>
  .shelf{grid-column:1/-1;min-width:0;padding:0 10px 4px;background:var(--panel);border-top:1px solid var(--border)}
  .tools,header,.modes{display:flex;align-items:center;gap:4px 14px;flex-wrap:wrap;min-width:0}
  .tools button,.modes button,.review button{min-height:44px;font:620 var(--text-xs)/1.4 var(--font-sans);white-space:normal}
  .compact{padding-bottom:0}
  .compact>.tools{justify-content:space-between}
  .selected{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:6px 16px}
  .selected>div{min-width:0;border-top:1px solid var(--border);padding:9px 4px 0}
  .selected .tools{gap:0 12px}
  dl,dd,h2{margin:0}
  dt,p,.fact-presentation dd>span{color:var(--muted)}
  dt{font:650 var(--text-xs)/1.45 var(--font-sans);margin-bottom:3px}
  dd,dt{min-width:0;overflow-wrap:anywhere}
  dialog{color:var(--text);background:var(--panel);overscroll-behavior:contain;overflow:auto}
  header{justify-content:space-between;gap:8px;margin-bottom:12px}
  .review{width:min(94vw,42rem);max-width:100%;max-height:90dvh;padding:var(--card-pad);border:1px solid var(--border);border-radius:var(--radius-md)}
  .review h2{font-size:var(--text-lg)}
  .review>.tools{border-top:1px solid var(--border);padding-top:12px}
  .review::backdrop{background:rgb(0 0 0/.55)}
  .fact-presentation{position:fixed;inset:0;margin:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:clamp(16px,4vw,60px)}
  .fact-presentation::backdrop{background:var(--panel)}
  .sheet{max-width:64rem;margin:auto;--fact-size:var(--text-md);--fact-meta-size:var(--text-sm)}
  .fact-presentation dl>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr) auto;align-items:center;gap:8px 16px;padding:18px 0;border-top:1px solid var(--border)}
  .fact-presentation dl button{min-width:6rem;justify-content:center}
  @media(min-width:601px){
    .fact-presentation dl.spacious>div{padding-block:clamp(24px,5vh,64px)}
    .spacious dd{--fact-size:clamp(1.25rem,2.6vw,2rem)}
    .fact-presentation .spacious dd>span{display:block;font-size:var(--fact-size)}
  }
  .fact-presentation :is(dd,dt){font-size:var(--text-md)}
  .modes{width:fit-content;padding:2px;border-radius:var(--radius-sm);background:var(--panel-raised);gap:2px;margin-bottom:14px}
  .modes button{padding:6px 10px;border-radius:var(--radius-sm);color:var(--muted);background:none;border:1px solid transparent;cursor:pointer}
  .modes button[aria-pressed=true]{background:var(--selection-surface);border-color:var(--interface-accent);color:var(--text)}
  .steps{gap:10px;justify-content:center;margin-bottom:12px;font-variant-numeric:tabular-nums}
  .steps button[aria-disabled=true]{color:var(--muted);background:none;cursor:default;border-color:var(--border)}
  .fact-presentation .single>div{grid-template-columns:minmax(0,1fr) auto}
  .single dd{grid-column:1/-1;grid-row:2;--fact-size:clamp(1.25rem,3vw,2.5rem)}
  @media(max-width:600px){.fact-presentation dl>div{grid-template-columns:minmax(0,1fr) auto}.fact-presentation dd{grid-row:2;grid-column:1/-1}}
  @media print{.shelf,:global(body:has(dialog[aria-labelledby="present-facts-title"][open]) > *){display:none!important}}
  .review .selected {display:grid;grid-template-columns:minmax(0,1fr);margin:0}
  .review .selected>div{display:grid;align-items:baseline;grid-template-columns:minmax(6rem,1fr) minmax(0,2fr);gap:6px 12px}
  .review .selected dd{display:grid;gap:3px;margin:0}
  .review .selected .tools{gap:2px 12px}
  @media(min-width:900px){.review {width:min(60rem,94vw)}.review .selected dd{grid-template-columns:1fr 1fr;gap:8px 18px}.review .selected .tools{grid-column:1/-1}}
</style>
