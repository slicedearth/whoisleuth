<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { PUBLIC_TERMINAL_DEMO } from '#lib/generated/public-terminal-demo.ts';
  import { PUBLIC_EXAMPLE_LOADERS } from '#lib/generated/public-examples.ts';
  import { publicTerminalFields } from '#lib/analysis/public-terminal-fields.ts';
  import { loadDeferredModule } from '#lib/deferred-module.ts';
  import { PUBLIC_CLI_LOOKUP_SAMPLES } from '../../../../packages/contracts/public-product.mts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import CopyableCommand from './CopyableCommand.svelte';
  let ready = $state(false);
  onMount(() => { ready = true; });
  let activeIndex = $state(0);
  const active = $derived(PUBLIC_TERMINAL_DEMO.panels[activeIndex]!);
  const sample = PUBLIC_CLI_LOOKUP_SAMPLES.earlier;
  const controller = new AbortController();
  let showing = $state(false);
  let loading = $state(false);
  let fields = $state<ReturnType<typeof publicTerminalFields>>();
  const field = $derived(fields?.find(row => row?.panel === active.id));
  const message = {
    target: 'The query identifies the saved subject. It does not establish availability.',
    'key-facts': 'The registry names a registrar. That is not the registrant.',
    registration: 'The source was skipped. There is no WHOIS answer to compare.',
    dns: 'The first A record is the IPv4 address at the time of this check. Compare it with the later Lookup before describing a change.',
    collection: 'This is the time the file was generated, not the time every source was observed.',
  } as const;
  onDestroy(() => controller.abort());

  async function toggleFields() {
    showing = !showing;
    if (!showing || loading || fields) return;
    loading = true;
    try {
      const output = await loadDeferredModule(PUBLIC_EXAMPLE_LOADERS[sample.id], { signal: controller.signal });
      if (!controller.signal.aborted) fields = publicTerminalFields(output.content);
    } catch {
      // The complete example remains available separately if this optional view cannot load.
      fields = undefined;
    } finally {
      loading = false;
    }
  }
</script>

<div class="terminal-demo" role="group" aria-label="Offline terminal preview">
  <header><IntelligenceIcon name="command" /><span>{PUBLIC_TERMINAL_DEMO.notice}</span></header>
  <div class="panel-controls" role="group" aria-label="Preview terminal panels">
    {#each PUBLIC_TERMINAL_DEMO.panels as panel, index (panel.id)}<button type="button" disabled={!ready} aria-pressed={activeIndex === index} onclick={() => { activeIndex = index; }}>{panel.label}</button>{/each}
  </div>
  <button class="btn compare" type="button" disabled={!ready} aria-expanded={showing} onclick={() => void toggleFields()}>
    {showing ? 'Hide field comparison' : 'Compare browser, terminal and JSON'}
  </button>
  {#if showing}
    <section class="field-guide" aria-label="Same field in three views">
      <p>Change the panel above to follow one field from <code>{sample.filename}</code>. These are three views of one saved Lookup, not three separate checks.</p>
      <div aria-live="polite" aria-atomic="true">
        {#if loading}
          <p>Opening the fictional Lookup…</p>
        {:else if field}
          <dl>
            <div><dt>Browser</dt><dd><span>{field.label}</span><strong>{field.value}</strong></dd></div>
            <div><dt>Terminal</dt><dd><span>{active.label} panel</span><samp>{field.line}</samp></dd></div>
            <div><dt>JSON</dt><dd><code>{field.path}</code><samp>{JSON.stringify(field.value)}</samp></dd></div>
          </dl>
          <p>{message[field.panel]}</p>
        {:else if fields && active.id === 'mail'}
          <p>The mail summary is unavailable. A saved DNS mail record does not replace that check. Choose DNS to trace a recorded address.</p>
        {:else}
          <p>Could not match this field to the saved Lookup. Reopen the comparison or inspect the original example.</p>
        {/if}
      </div>
      <a class="text-link" href={`/examples#example-${sample.id}`}>Inspect {sample.filename} in Examples</a>
    </section>
  {/if}
  <div class="frame" aria-live="polite" aria-atomic="true">
    <textarea class="wide" readonly aria-label={`${active.label} terminal frame`} value={active.wide}></textarea>
    <textarea class="narrow" readonly aria-label={`${active.label} terminal frame`} value={active.narrow}></textarea>
  </div>
  <p>Browse saved evidence with numbered panels, search and keyboard navigation. This preview uses the CLI’s renderer; it runs no command.</p>
  <CopyableCommand command={PUBLIC_TERMINAL_DEMO.command} label="browse a saved Lookup command" compact />
  <CopyableCommand command={PUBLIC_TERMINAL_DEMO.comparisonCommand} label="browse a retained comparison command" compact />
</div>

<style>
  .compare{min-height:44px;max-width:100%;margin:0 0 12px;white-space:normal}
  .compare[aria-expanded='true']{color:var(--interface-accent);background:var(--selection-surface)}
  .field-guide{padding:4px 0 10px;min-width:0}
  .field-guide p{margin:0 0 10px}
  .field-guide dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:12px;margin:16px 0}
  .field-guide dl>div{display:grid;grid-row:span 3;grid-template-rows:subgrid;row-gap:6px;min-width:0;padding-top:10px;border-top:1px solid var(--border-strong)}
  .field-guide dt{color:var(--muted);font:var(--nav-caption);letter-spacing:.07em;text-transform:uppercase}
  .field-guide dd{display:grid;grid-row:span 2;grid-template-rows:subgrid;min-width:0;margin:0;font-size:var(--text-xs);overflow-wrap:anywhere}
  .field-guide code,.field-guide samp{white-space:pre-wrap;font:500 var(--text-xs)/1.45 var(--mono)}
  .field-guide samp,.field-guide strong{display:block;font-family:var(--mono);padding:9px;border-radius:var(--radius-sm);background:var(--bg);color:var(--text)}
  .field-guide a{display:inline-flex;min-height:44px;align-items:center;font-size:var(--text-xs)}
  @media(prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects='minimal'])) .field-guide dl{animation:trace-in .16s ease-out}
  }
  @keyframes trace-in{from{opacity:.75}to{opacity:1}}
  .terminal-demo{min-width:0;border:1px solid var(--border-strong);border-radius:var(--radius-md);padding:16px;background:var(--panel)}header{display:flex;align-items:center;gap:10px;color:var(--muted);font:var(--text-xs) var(--mono)}.panel-controls{display:flex;flex-wrap:wrap;gap:6px;margin:18px 0 12px}.panel-controls button{padding:7px 10px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--muted);font:650 var(--text-xs) var(--mono)}.panel-controls button[aria-pressed="true"]{color:var(--text);border-color:var(--accent)}.frame{min-width:0;overflow:hidden;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg)}textarea{display:block;width:100%;margin:0;padding:14px;overflow:auto;resize:vertical;border:0;border-radius:0;background:transparent;white-space:pre;font:.75rem/1.6 var(--mono);color:var(--text);height:29em;min-height:18em}textarea:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}.narrow{display:none}p{margin:14px 0;color:var(--muted);font-size:var(--text-sm);line-height:1.6}.terminal-demo :global(.copyable-command)+:global(.copyable-command){margin-top:8px}
  @media(max-width:650px){.terminal-demo{padding:12px}.wide{display:none}.narrow{display:block;font-size:.7rem;padding:10px}.panel-controls button{min-height:38px}}
  header :global(svg){color:var(--interface-accent);flex:none}
  .panel-controls button:hover{background:var(--panel-raised);color:var(--text)}
</style>
