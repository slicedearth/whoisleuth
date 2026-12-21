<script lang="ts">
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { onDestroy, onMount, tick } from 'svelte';
  import { PUBLIC_EXAMPLES_INDEX } from '#lib/generated/public-examples-index.ts';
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
    if (openedId === id) {
      openedId = '';
      return;
    }
    const request = ++loadGeneration;
    loadError = '';
    actionStatus = '';
    loadingId = id;
    try {
      await ensureOutput(id);
      if (!active || request !== loadGeneration) return;
      openedId = id;
    } catch {
      if (!active || request !== loadGeneration) return;
      loadError = 'The synthetic example is unavailable.';
    } finally {
      if (active && request === loadGeneration) loadingId = '';
    }
  }

  export async function showExample(id: PublicExampleId) {
    format = 'all';
    direction = 'all';
    await tick();
    const button = document.querySelector<HTMLButtonElement>(`#example-${id} button`);
    button?.focus();
    button?.scrollIntoView({ block: 'center' });
    if (openedId !== id) await toggleOutput(id);
  }

  async function copyOutput(example: ExampleOutput) {
    try {
      await navigator.clipboard.writeText(example.content);
      actionStatus = `${example.title} copied.`;
    } catch {
      actionStatus = 'Copy was unavailable. The example remains visible for manual selection.';
    }
  }

  /** A binary example carries its bytes as base64 for download; its visible content is a readable summary. */
  function binaryBytes(example: ExampleOutput): Uint8Array | null {
    return 'binaryBase64' in example ? Uint8Array.from(atob(example.binaryBase64), character => character.charCodeAt(0)) : null;
  }

  function downloadOutput(example: ExampleOutput) {
    const bytes = binaryBytes(example);
    downloadLocalFile(new Blob([bytes ? new Uint8Array(bytes) : example.content], { type: example.mediaType }), example.downloadName);
    actionStatus = `${example.title} downloaded as a synthetic local example.`;
  }

  onMount(() => { clientReady = true; });

  onDestroy(() => {
    active = false;
    loadGeneration += 1;
    moduleController.abort();
  });
</script>

<section class="gallery" class:inline={Boolean(command)} aria-labelledby={headingId} data-testid="public-example-gallery">
  {#if command}<h4 id={headingId}>Example output</h4>
  {:else}<div class="gallery-heading"><div><p class="eyebrow">Inputs and outputs</p><h2 id={headingId}>Open a synthetic format</h2><p>Fictional examples for the current CLI.</p></div><label><span>Example type</span><select bind:value={direction} disabled={!clientReady}><option value="all">Inputs and outputs</option><option value="input">Inputs</option><option value="output">Outputs</option></select></label><label><span>Format</span><select bind:value={format} disabled={!clientReady}><option value="all">All formats</option>{#each formats as item}<option value={item}>{item}</option>{/each}</select></label></div>{/if}
  {#if loadError}<div class="load-error" role="alert"><p>{loadError}</p><small>{DEFERRED_MODULE_RECOVERY_DETAIL}</small><button type="button" onclick={reloadDeferredModulePage}>Reload page</button></div>{/if}
  <p class="action-status" role="status" aria-live="polite">{actionStatus}</p>
  <div class="example-grid independent-grid">
    {#each filtered as example (example.id)}
      <article class="card" id={`example-${example.id}`} data-example={example.id}>
        <header><span class="synthetic-chip">Synthetic</span><span>{example.format} · {example.direction}{example.large ? ' · larger output' : ''}</span></header>
        <h3>{example.title}</h3>
        <p>{example.summary}</p>
        <code>{example.command}</code>
        <button type="button" disabled={!clientReady || Boolean(loadError)} aria-expanded={openedId === example.id} aria-controls={openedId === example.id && outputFor(example.id) ? `example-output-${example.id}` : undefined} onpointerenter={() => preloadOutput(example.id)} onfocus={() => preloadOutput(example.id)} aria-label={`${loadingId === example.id ? `Loading synthetic ${example.direction}` : openedId === example.id ? `Close synthetic ${example.direction}` : `Open synthetic ${example.direction}`} for ${example.title}`} onclick={() => void toggleOutput(example.id)}>{loadingId === example.id ? `Loading synthetic ${example.direction}…` : openedId === example.id ? `Close synthetic ${example.direction}` : `Open synthetic ${example.direction}`}</button>
        {#if openedId === example.id && outputFor(example.id)}
          {@const output = outputFor(example.id)!}
          <div class="example-output" id={`example-output-${example.id}`}>
            <strong>{output.notice}</strong>
            <textarea class="output-scroll" readonly aria-label={`${output.title} synthetic ${output.direction}`} value={output.content}></textarea>
            <div class="output-actions">{#if !('binaryBase64' in output)}<button type="button" onclick={() => void copyOutput(output)}>Copy example</button>{/if}<button type="button" onclick={() => downloadOutput(output)}>Download example</button></div>
          </div>
        {/if}
      </article>
    {/each}
  </div>
</section>

<style>
  .gallery-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:24px}.gallery-heading>div{max-width:760px}.gallery-heading h2{margin:.3rem 0 .55rem;font:700 clamp(1.5rem,3vw,2.15rem) var(--font-heading);letter-spacing:-.04em}.gallery-heading p:not(.eyebrow){margin:0;color:var(--muted);line-height:1.6}.gallery-heading label{display:grid;flex:0 0 180px;gap:6px}.gallery-heading label span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.gallery-heading select{padding-block:9px}
  .inline{margin-top:20px}.inline h4{font:700 var(--text-sm) var(--mono);margin:0 0 10px}.inline .example-grid{grid-template-columns:minmax(0,1fr)}.inline .action-status:empty{display:none}
  .load-error{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:12px;padding:10px;border-left:2px dotted var(--muted);background:var(--panel-raised);color:var(--muted);font-size:var(--text-xs)}.load-error p,.load-error small{margin:0;overflow-wrap:anywhere}.load-error p{color:var(--danger)}.load-error small{flex:1}.load-error button{flex:0 0 auto}.action-status{min-height:1.4em;color:var(--interface-accent);font-size:var(--text-xs)}
  .example-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.example-grid article{display:flex;min-width:0;align-items:flex-start;flex-direction:column;padding:18px}.example-grid header{display:flex;width:100%;align-items:center;justify-content:space-between;gap:12px;color:var(--muted);font:650 var(--text-2xs) var(--mono)}.synthetic-chip{padding:4px 7px;border:1px solid var(--amber);border-radius:999px;color:var(--amber);text-transform:uppercase}.example-grid h3{margin:15px 0 7px;font:700 var(--text-md) var(--font-heading)}.example-grid>article>p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.example-grid>article>code{display:block;max-width:100%;margin:14px 0;color:var(--accent);font-size:var(--text-xs);overflow-wrap:anywhere}.example-grid button{padding:9px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font:700 var(--text-xs) var(--mono)}.example-grid>article>button{margin-top:auto}.example-output{width:100%;margin-top:14px;padding-top:14px;border-top:1px solid var(--border)}.example-output>strong{display:block;color:var(--amber);font-size:var(--text-xs);line-height:1.5}.output-scroll{display:block;width:100%;height:320px;max-height:430px;margin:10px 0;padding:13px;resize:vertical;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text);font:.72rem/1.55 var(--mono);white-space:pre}.output-scroll:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.output-actions{display:flex;flex-wrap:wrap;gap:7px}
  .gallery{container-type:inline-size}
  @container(max-width:700px){.gallery-heading{align-items:flex-start;flex-direction:column}.gallery-heading label{width:100%;flex:auto}.example-grid{grid-template-columns:minmax(0,1fr)}.load-error{align-items:stretch;flex-direction:column}.load-error button{width:100%}}
</style>
