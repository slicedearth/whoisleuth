<script lang="ts">
  import { tick } from 'svelte';
  import { lookupKeyFactProvenance, type LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { displayKeyFact } from '#lib/analysis/display-key-fact.ts';

  let { items, clear }: { items: readonly LookupKeyFact[]; clear: () => void } = $props();
  let expanded = $state(true);
  let display: HTMLDialogElement;
  let exit: HTMLButtonElement;
  let revealed = $state<string[]>([]);
  let confirming = $state(false);
  const listId = $props.id();
  let viewportHeight = $state(0);
  let listHeight = $state(0);
  const scrollable = $derived(listHeight > viewportHeight);

  function conceal() {
    revealed = [];
    confirming = false;
  }

  function present() {
    conceal();
    display.showModal();
  }

  function toggle(id: string) {
    revealed = revealed.includes(id) ? revealed.filter(value => value !== id) : [...revealed, id];
  }

  async function requestExit() {
    revealed = [];
    confirming = true;
    await tick();
    exit.focus();
  }
</script>

<svelte:window onblur={conceal} />

<section class="shelf" aria-label="Comparison shelf">
  <div class="tools">
    <button type="button" class="text-link" aria-expanded={expanded} aria-controls={listId} onclick={() => expanded = !expanded}>
      {expanded ? 'Hide' : 'Show'} shelf ({items.length})
    </button>
    <button type="button" class="text-link" onclick={present}>Present facts</button>
    <button type="button" class="text-link" onclick={clear}>Clear shelf</button>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -- only the overflowing list needs a keyboard scroll stop. -->
  <div id={listId} hidden={!expanded} class="values" role="region" aria-label="Selected facts"
    bind:clientHeight={viewportHeight} tabindex={scrollable ? 0 : undefined}>
    <dl bind:offsetHeight={listHeight}>
      {#each items as item (item.id)}
        <div>
          <dt>{item.label}</dt>
          <dd><bdi>{displayKeyFact(item)}</bdi>
            <small>{lookupKeyFactProvenance(item)} · {formatEvidenceDate(item.observedAt, 'Time unavailable')}</small>
          </dd>
        </div>
      {/each}
    </dl>
  </div>
</section>

<dialog bind:this={display} aria-labelledby="present-facts-title"
  oncancel={event => { event.preventDefault(); void requestExit(); }}
  onclose={conceal}>
  <div class="sheet">
    <header>
      <h2 id="present-facts-title">Selected Lookup facts</h2>
      <div class="tools">
        <button class="btn" type="button" onclick={conceal}>Hide all</button>
        <button class="btn" type="button" bind:this={exit} onclick={requestExit}>End presentation</button>
      </div>
    </header>
    {#if confirming}
      <p role="alert">Stop sharing your screen before returning. The full Lookup will be visible.</p>
      <div class="tools">
        <button type="button" class="primary" onclick={conceal}>Stay in presentation</button>
        <button type="button" class="btn" onclick={() => display.close()}>Return to full Lookup</button>
      </div>
    {:else}
      <p>Only these labels are shown until you reveal a value and its source. Share the tab, not your whole screen. This view does not change saved records or exports.</p>
      <dl>
        {#each items as item (item.id)}
          {@const visible = revealed.includes(item.id)}
          <div>
            <dt>{item.label}</dt>
            <dd>
              {#if visible}
                <bdi>{displayKeyFact(item)}</bdi>
                <small>{lookupKeyFactProvenance(item)} · {formatEvidenceDate(item.observedAt, 'Time unavailable')}</small>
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
  .tools,header{display:flex;align-items:center;gap:4px 14px;flex-wrap:wrap}
  .tools button{min-height:40px;font-size:var(--text-xs)}
  .values{max-height:22dvh;overflow:auto}
  .values:focus-visible{outline-offset:-2px}
  .shelf dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:6px 16px;padding-bottom:6px}
  dl,dd,h2{margin:0}
  dt,small,p,dd span{color:var(--muted)}
  dt{font-weight:650;font-size:var(--text-xs)}
  small{display:block;font-size:var(--text-2xs)}
  bdi{font-weight:650;overflow-wrap:anywhere}
  dd{min-width:0;font-size:var(--text-sm);overflow-wrap:anywhere}
  dialog{position:fixed;inset:0;margin:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:clamp(16px,4vw,60px);background:var(--panel);color:var(--text);overscroll-behavior:contain}
  dialog::backdrop{background:var(--panel)}
  .sheet{max-width:64rem;margin:auto}
  header{justify-content:space-between}
  dialog dl>div{display:grid;grid-template-columns:1fr 2fr auto;align-items:center;gap:8px 16px;padding:18px 0;border-top:1px solid var(--border)}
  dialog :is(dd,dt){font-size:var(--text-md)}
  dialog small{margin-top:4px;font-size:var(--text-sm)}
  @media(max-width:600px){dialog dl>div{grid-template-columns:minmax(0,1fr) auto}dialog dd{grid-row:2;grid-column:1/-1}}
  @media(max-height:500px){.values{max-height:16dvh}}
  @media print{.shelf,:global(body:has(dialog[aria-labelledby="present-facts-title"][open]) > *){display:none!important}}
</style>
