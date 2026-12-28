<script lang="ts">
  import CommandTokens from './CommandTokens.svelte';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { afterNavigate } from '$app/navigation';
  import { onDestroy, onMount, tick } from 'svelte';
  import { PUBLIC_EXAMPLES_INDEX } from '#lib/generated/public-examples-index.ts';
  import { locateExampleCue, publicExampleReadings } from '#lib/analysis/public-example-readings.ts';
  import { PUBLIC_EXAMPLE_LOADERS, type PublicExampleId, type PublicExampleOutput } from '#lib/generated/public-examples.ts';
  import {
    DEFERRED_MODULE_RECOVERY_DETAIL,
    loadDeferredModule,
    reloadDeferredModulePage,
  } from '#lib/deferred-module.ts';

  type ExampleOutput = PublicExampleOutput;
  let { command }: { command?: string } = $props();
  const instanceId = $props.id();
  const headingId = $derived(command ? instanceId : 'example-gallery-title');

  let clientReady = $state(false);
  let format = $state('all');
  let direction = $state('all');
  let openedId = $state('');
  let view = $state<'data' | 'reading' | 'annotated'>('data');
  let copyGeneration = 0;
  let loadingId = $state('');
  let loadError = $state('');
  let actionStatus = $state('');
  let outputs = $state<Partial<Record<PublicExampleId, ExampleOutput>>>({});
  const pendingOutputs = new Map<PublicExampleId, Promise<ExampleOutput>>();
  let loadGeneration = 0;
  let active = true;
  const moduleController = new AbortController();

  const formats = Object.freeze([...new Set(PUBLIC_EXAMPLES_INDEX.examples.map((example) => example.format))]);
  const filtered = $derived(PUBLIC_EXAMPLES_INDEX.examples.filter((example) => command
    ? example.direction === 'output' && example.command.split(' ')[1] === command
    : (format === 'all' || example.format === format) && (direction === 'all' || example.direction === direction)));

  function outputFor(id: PublicExampleId): ExampleOutput | null {
    return outputs[id] ?? null;
  }

  function ensureOutput(id: PublicExampleId): Promise<ExampleOutput> {
    const retained = outputs[id];
    if (retained) return Promise.resolve(retained);
    let pending = pendingOutputs.get(id);
    if (!pending) {
      pending = loadDeferredModule<ExampleOutput>(PUBLIC_EXAMPLE_LOADERS[id], { signal: moduleController.signal })
        .then(output => { if (active) outputs[id] = output; return output; })
        .finally(() => pendingOutputs.delete(id));
      pendingOutputs.set(id, pending);
    }
    return pending;
  }

  function preloadOutput(id: PublicExampleId): void {
    if (loadError) return;
    void ensureOutput(id).catch(() => undefined);
  }

  async function toggleOutput(id: PublicExampleId) {
    if (loadError) return;
    copyGeneration++;
    if (openedId === id) {
      openedId = '';
      actionStatus = '';
      return;
    }
    const request = ++loadGeneration;
    loadError = '';
    actionStatus = '';
    loadingId = id;
    try {
      await ensureOutput(id);
      if (!active || request !== loadGeneration) return;
      view = 'data';
      openedId = id;
    } catch {
      if (!active || request !== loadGeneration) return;
      loadError = 'The fictional example is unavailable.';
    } finally {
      if (active && request === loadGeneration) loadingId = '';
    }
  }

  async function revealExample(id: PublicExampleId) {
    if (!filtered.some(item => item.id === id)) {
      format = 'all';
      direction = 'all';
    }
    await tick();
    if (!active) return;
    const button = document.querySelector<HTMLButtonElement>(`#example-${id} button`);
    button?.focus();
    button?.scrollIntoView({ block: 'center' });
  }

  afterNavigate(({ from, to }) => {
    if (command || !from || !to || from.url.pathname !== to.url.pathname) return;
    const target = PUBLIC_EXAMPLES_INDEX.examples.find(item => '#example-' + item.id === to.url.hash);
    if (target) void revealExample(target.id);
  });

  export async function showExample(id: PublicExampleId) {
    await revealExample(id);
    if (active && openedId !== id) await toggleOutput(id);
  }

  async function selectData(id: PublicExampleId, cue?: NonNullable<ReturnType<typeof locateExampleCue>>) {
    view = 'data';
    await tick();
    if (!active || openedId !== id || view !== 'data') return;
    const data = document.querySelector<HTMLTextAreaElement>(`#example-output-${id} textarea`);
    if (!data) return;
    data.focus({ preventScroll: true });
    if (cue) {
      data.setSelectionRange(cue.start, cue.end);
      const lineHeight = Number.parseFloat(getComputedStyle(data).lineHeight);
      data.scrollTop = Math.max(0, (cue.line - 3) * lineHeight);
    } else data.select();
    data.scrollIntoView({ block: 'nearest' });
  }

  async function copyOutput(example: ExampleOutput) {
    const request = ++copyGeneration;
    const initialView = view;
    const stillOpen = () => active && request === copyGeneration && openedId === example.id && initialView === view
      && filtered.some(item => item.id === example.id);
    try {
      await navigator.clipboard.writeText(example.content);
      if (stillOpen()) actionStatus = `${example.title} copied.`;
    } catch {
      if (!stillOpen()) return;
      actionStatus = 'Clipboard unavailable. Copy the selected text manually.';
      await selectData(example.id);
    }
  }

  /** A binary example carries its bytes as base64 for download; its visible content is a readable summary. */
  function binaryBytes(example: ExampleOutput): Uint8Array | null {
    return 'binaryBase64' in example ? Uint8Array.from(atob(example.binaryBase64), character => character.charCodeAt(0)) : null;
  }

  function downloadOutput(example: ExampleOutput) {
    copyGeneration++;
    const bytes = binaryBytes(example);
    downloadLocalFile(new Blob([bytes ? new Uint8Array(bytes) : example.content], { type: example.mediaType }), example.downloadName);
    actionStatus = `${example.title} downloaded as a fictional local example.`;
  }

  onMount(() => { clientReady = true; });

  onDestroy(() => {
    active = false;
    loadGeneration += 1;
    moduleController.abort();
  });
</script>

<section class={['gallery', { inline: Boolean(command) }]} aria-labelledby={headingId} data-testid="public-example-gallery">
  {#if command}<h4 id={headingId}>Example output</h4>
  {:else}<div class="gallery-heading"><div><p class="eyebrow">Inputs and outputs</p><h2 id={headingId}>Open a fictional example</h2><p>Fictional examples for the current CLI.</p></div><label><span>Example type</span><select bind:value={direction} disabled={!clientReady}><option value="all">Inputs and outputs</option><option value="input">Inputs</option><option value="output">Outputs</option></select></label><label><span>Format</span><select bind:value={format} disabled={!clientReady}><option value="all">All formats</option>{#each formats as item}<option value={item}>{item}</option>{/each}</select></label></div>{/if}
  {#if loadError}<div class="load-error" role="alert"><p>{loadError}</p><small>{DEFERRED_MODULE_RECOVERY_DETAIL}</small><button type="button" onclick={reloadDeferredModulePage}>Reload page</button></div>{/if}
  <div class="example-grid independent-grid">
    {#each filtered as example (example.id)}
      <article class="card" id={`example-${example.id}`} data-example={example.id}>
        <header><span class="synthetic-chip">Fictional example</span><span>{example.format} · {example.direction}{example.large ? ' · larger output' : ''}</span></header>
        <h3>{example.title}</h3>
        <p>{example.summary}</p>
        <code><CommandTokens value={example.command} /></code>
        <button type="button" disabled={!clientReady || Boolean(loadError)} aria-expanded={openedId === example.id} aria-controls={openedId === example.id && outputFor(example.id) ? `example-output-${example.id}` : undefined} onpointerenter={() => preloadOutput(example.id)} onfocus={() => preloadOutput(example.id)} aria-label={`${loadingId === example.id ? `Loading fictional ${example.direction}` : openedId === example.id ? `Close fictional ${example.direction}` : `Open fictional ${example.direction}`} for ${example.title}`} onclick={() => void toggleOutput(example.id)}>{loadingId === example.id ? `Loading fictional ${example.direction}…` : openedId === example.id ? `Close fictional ${example.direction}` : `Open fictional ${example.direction}`}</button>
        {#if openedId === example.id && outputFor(example.id)}
          {const output = $derived(outputFor(example.id)!)}
          {const reading = $derived(publicExampleReadings[example.id])}
          {const binary = $derived('binaryBase64' in output)}
          {const cue = $derived(locateExampleCue(example.id, output.content))}
          <div class="example-output" id={`example-output-${example.id}`}>
            <strong>{output.notice}</strong>
            <div class="switch" role="group" aria-label={`View ${output.title}`}>
              <button type="button" aria-pressed={view === 'data'} onclick={() => view = 'data'}>{binary ? 'ZIP summary' : 'Example data'}</button>
              <button type="button" aria-pressed={view === 'reading'} onclick={() => view = 'reading'}>Interpretation</button>
              {#if cue}<button type="button" aria-pressed={view === 'annotated'} onclick={() => view = 'annotated'}>Annotated</button>{/if}
            </div>
            <div class="views">
              <textarea class={['output-scroll', { inactive: view !== 'data' }]} readonly wrap="off" spellcheck="false" aria-label={`${output.title} fictional ${output.direction}`} value={output.content}></textarea>
              <div class={['reading', { inactive: view !== 'reading' }]} role="region" aria-label={`Interpretation of ${output.title}`}>
                <code>{reading.cue}</code>
                <p>{reading.meaning}</p>
                <strong>Next step</strong>
                <p>{reading.next}</p>
              </div>
              {#if cue}
                <div class={['reading annotated', { inactive: view !== 'annotated' }]} role="region" aria-label={`Annotated ${output.title}`}>
                  <strong>{binary ? 'ZIP summary' : output.downloadName} · Line {cue.line}</strong>
                  <code>{cue.before}<mark>{reading.cue}</mark>{cue.after}</code>
                  <p>{reading.meaning}</p>
                  <button type="button" class="btn" onclick={() => void selectData(example.id, cue)}>Select line {cue.line} excerpt in {binary ? 'summary' : 'data'}</button>
                </div>
              {/if}
            </div>
            <p class="action-status" role="status">{actionStatus}</p>
            <div class="output-actions">{#if !binary}<button type="button" onclick={() => void copyOutput(output)}>Copy example<span class="sr-only"> data</span></button>{/if}<button type="button" onclick={() => downloadOutput(output)}>Download example</button></div>
          </div>
        {/if}
      </article>
    {/each}
  </div>
</section>

<style>
  .gallery-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-bottom:16px}.gallery-heading>div{max-width:760px}.gallery-heading h2{margin:.3rem 0 .55rem;font:700 clamp(1.5rem,3vw,2.15rem) var(--font-heading);letter-spacing:-.04em}.gallery-heading p:not(.eyebrow){margin:0;color:var(--muted);line-height:1.6}.gallery-heading label{display:grid;flex:0 0 180px;gap:6px}.gallery-heading label span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.gallery-heading select{padding-block:9px}
  .inline{margin-top:20px}.inline h4{font:700 var(--text-sm) var(--mono);margin:0 0 10px}.inline .example-grid{grid-template-columns:minmax(0,1fr)}.action-status:empty{display:none}
  .load-error{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:12px;padding:10px;border-left:2px dotted var(--muted);background:var(--panel-raised);color:var(--muted);font-size:var(--text-xs)}.load-error p,.load-error small{margin:0;overflow-wrap:anywhere}.load-error p{color:var(--danger)}.load-error small{flex:1}.load-error button{flex:0 0 auto}.action-status{min-height:1.4em;color:var(--interface-accent);font-size:var(--text-xs)}
  .example-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.example-grid article{display:flex;min-width:0;align-items:flex-start;flex-direction:column;padding:18px}.example-grid header{display:flex;width:100%;align-items:center;justify-content:space-between;gap:12px;color:var(--muted);font:650 var(--text-2xs) var(--mono)}.synthetic-chip{padding:4px 7px;border:1px solid var(--amber);border-radius:999px;color:var(--amber);text-transform:uppercase}.example-grid h3{margin:15px 0 7px;font:700 var(--text-md) var(--font-heading)}.example-grid>article>p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.example-grid>article>code{display:block;max-width:100%;margin:14px 0;color:var(--accent);font-size:var(--text-xs);overflow-wrap:anywhere}.example-grid button{padding:9px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font:700 var(--text-xs) var(--mono)}.example-grid>article>button{margin-top:auto}.example-output{width:100%;margin-top:14px;padding-top:14px;border-top:1px solid var(--border)}.example-output>strong{display:block;color:var(--amber);font-size:var(--text-xs);line-height:1.5}.output-scroll{display:block;width:100%;height:320px;max-height:430px;margin:10px 0;padding:13px;resize:vertical;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text);font:.72rem/1.55 var(--mono);white-space:pre}.output-scroll:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.output-actions{display:flex;flex-wrap:wrap;gap:7px}
  .gallery{container-type:inline-size}
  .switch{display:flex;flex-wrap:wrap;gap:4px;margin:12px 0 10px}
  .switch button{flex:1 1 auto}
  .switch button,.output-actions button{min-height:44px;font-family:var(--font-sans);padding-inline:6px;white-space:normal;overflow-wrap:anywhere}
  .switch button[aria-pressed='true']{color:var(--interface-accent);border-color:currentColor;background:var(--selection-surface);background:var(--selection-surface)}
  /* Keep all views in the same grid cell so changing views doesn't move
     the page or reset the selection and scroll offsets in the data. */
  .views{display:grid;grid-template-columns:minmax(0,1fr);margin-bottom:10px}
  .views>.output-scroll,.reading{grid-area:1/1;margin:0;min-width:0}
  .inactive{visibility:hidden}
  .reading{padding:14px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);font-size:var(--text-sm);line-height:1.55;overflow-wrap:anywhere}
  @media print{.inactive{display:none}}
  .reading code{display:block;padding:8px;background:var(--panel-raised);white-space:pre-wrap;color:var(--text);font-size:var(--text-xs)}
  .reading p{margin:6px 0 14px;color:var(--muted)}
  .annotated code{margin-top:8px}
  .annotated mark{background:var(--selection-surface);color:var(--text);font-weight:700;text-decoration:underline var(--interface-accent) 2px;text-underline-offset:3px}
  .annotated button{min-height:44px;white-space:normal}
  @media(prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects='minimal'])) .views>:not(.inactive){animation:reveal-view .15s ease-out}
  }
  @keyframes reveal-view{from{opacity:.7}to{opacity:1}}
  @container(max-width:700px){.gallery-heading{align-items:flex-start;flex-direction:column}.gallery-heading label{width:100%;flex:auto}.example-grid{grid-template-columns:minmax(0,1fr)}.load-error{align-items:stretch;flex-direction:column}.load-error button{width:100%}}
</style>
