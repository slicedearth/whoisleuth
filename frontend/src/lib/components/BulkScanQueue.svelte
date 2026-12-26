<script lang="ts">
  import { buildBulkCollectionPreflight } from '#lib/analysis/collection-preflight.ts';
  import CollectionPreflight from '#lib/components/CollectionPreflight.svelte';
  import type {
    BulkPacing,
    BulkPacingOption,
    BulkProgressEstimate,
    BulkProgressOutcomes,
  } from '#lib/analysis/bulk-pacing.ts';
  import { MAX_DOMAIN_INPUT_CHARACTERS } from '#lib/analysis/utils.ts';
  import type { BulkQueueSummary } from '#lib/controllers/bulk-view-state.ts';
  import { tick } from 'svelte';

  type ScanMode = 'fast' | 'deep';

  let {
    lookupDisabledReason,
    scanLimitations,
    profileName,
    profileContextState,
    handoffCount,
    handoffSource,
    handoffContextTruncated,
    input,
    setInput,
    mode,
    setMode,
    pacing,
    setPacing,
    pacingOptions,
    concurrency,
    progress,
    outcomes,
    running,
    paused,
    entryCount,
    queryLimit,
    duplicateCount,
    rejectedCount,
    implausibleEntries = [],
    equivalentCount,
    inputTooLarge,
    inputError,
    importDomainFile,
    start,
    togglePause,
    cancel,
    completed,
    total,
    status,
    hasResults = false,
    openRequest = 0,
    restoreRequest = 0,
    restoreSummary = 'saved',
    onsummarychanged,
  }: {
    lookupDisabledReason: string;
    scanLimitations: string[];
    profileName: string;
    profileContextState: 'loading' | 'ready' | 'unavailable';
    handoffCount: number;
    handoffSource: string;
    handoffContextTruncated: boolean;
    input: string;
    setInput: (value: string) => void;
    mode: ScanMode;
    setMode: (value: ScanMode) => void;
    pacing: BulkPacing;
    setPacing: (value: BulkPacing) => void;
    pacingOptions: readonly BulkPacingOption[];
    concurrency: number;
    progress: BulkProgressEstimate;
    outcomes: BulkProgressOutcomes;
    running: boolean;
    paused: boolean;
    entryCount: number;
    queryLimit: number;
    duplicateCount: number;
    rejectedCount: number;
    implausibleEntries?: readonly string[];
    equivalentCount: number;
    inputTooLarge: boolean;
    inputError: string;
    importDomainFile: (event: Event) => void | Promise<void>;
    start: () => void | Promise<void>;
    togglePause: () => void;
    cancel: () => void;
    completed: number;
    total: number;
    status: string;
    /** Results are listed below, so a completed run can make room for them. */
    hasResults?: boolean;
    /** Incremented by the page whenever the draft is changed explicitly. */
    openRequest?: number;
    restoreRequest?: number;
    restoreSummary?: BulkQueueSummary;
    onsummarychanged: (summary: BulkQueueSummary | null) => void;
  } = $props();
  // Once a run completes, the inputs shrink to an editable summary so the results
  // lead. It only happens at completion and while the draft still matches what was
  // scanned; editing or any change to the draft keeps the full form open.
  let editing = $state(false);
  let scannedInput = $state<string | null>(null);
  let wasRunning = false;
  let handledOpenRequest = 0;
  let handledRestoreRequest = 0;
  let restored = $state<BulkQueueSummary | null>(null);
  let queue = $state<HTMLElement>(), domains = $state<HTMLTextAreaElement>();
  const finished = $derived(!running && hasResults && total > 0 && completed === total);
  const summaryKind = $derived(!running && hasResults && (finished || restored) && !editing && scannedInput === input
    ? restored ?? 'completed' : null);
  const collapsed = $derived(summaryKind !== null);
  $effect(() => {
    if (running && !wasRunning) { scannedInput = input; editing = false; restored = null; }
    if (!running && wasRunning) void settleFocus();
    wasRunning = running;
  });
  $effect(() => {
    if (openRequest !== handledOpenRequest) { handledOpenRequest = openRequest; editing = true; }
  });
  $effect(() => {
    if (restoreRequest !== handledRestoreRequest) {
      handledRestoreRequest = restoreRequest;
      scannedInput = input;
      restored = restoreSummary;
      editing = false;
    }
  });
  $effect(() => onsummarychanged(summaryKind));
  async function settleFocus() {
    const lost = !document.activeElement || document.activeElement === document.body || Boolean(queue?.contains(document.activeElement));
    await tick();
    if (collapsed && lost) queue?.focus({ preventScroll: true });
  }
  async function editInputs() {
    editing = true;
    await tick();
    domains?.focus();
  }
  const canStart = $derived(!running && profileContextState !== 'loading' && Boolean(input.trim()) && entryCount > 0
    && !inputTooLarge && !inputError && !rejectedCount && entryCount <= queryLimit && !lookupDisabledReason);
  const scanLabel = $derived(entryCount ? `Scan ${entryCount} domain${entryCount === 1 ? '' : 's'}` : 'Scan domains');
  const summary = $derived(`${total} domain${total === 1 ? '' : 's'} · ${mode === 'deep' ? 'Deep' : 'Fast'}`);
  // The counts beside it already say this, so it is announced but not shown twice.
  const repeatsCounts = $derived(summaryKind === 'completed' && status === `Completed ${completed} of ${total} lookups.`);
  const preflight = $derived(buildBulkCollectionPreflight({
    mode,
    targetCount: entryCount,
    concurrency,
    pacingLabel: pacingOptions.find((option) => option.id === pacing)?.detail ?? 'Bounded request pacing',
    disabledSourceIds: scanLimitations.map((item) => item.replaceAll(' ', '_')),
  }));
</script>

{#snippet outcomeCounts()}
  <dl class="outcomes" aria-label="Settled scan outcomes">
    {#if summaryKind !== 'completed'}<div><dt>Complete</dt><dd>{outcomes.complete}</dd></div>{/if}
    <div class={{ attention: outcomes.limited > 0 }}><dt>Limited</dt><dd>{outcomes.limited}</dd></div>
    <div class={{ error: outcomes.failed > 0 }}><dt>Failed</dt><dd>{outcomes.failed}</dd></div>
    <div><dt>Pending</dt><dd>{outcomes.pending}</dd></div>
  </dl>
{/snippet}

<section class={['queue card', { collapsed }]} bind:this={queue} tabindex="-1" aria-label={collapsed ? `${summaryKind === 'saved' ? 'Saved session' : 'Completed scan'}: ${summary}` : undefined}>
  {#if lookupDisabledReason}<p class="feature-disabled" role="note">{lookupDisabledReason}</p>{/if}
  {#if !lookupDisabledReason && scanLimitations.length}<p class="feature-disabled" role="note">Some {mode} scan sources are disabled by deployment policy: {scanLimitations.join(', ')}. {mode === 'deep' ? 'Saved evidence will not claim a complete deep scan.' : 'Results will identify unevaluated evidence.'}</p>{/if}
  {#if profileContextState === 'loading'}<p class="profile-context" role="status" aria-live="polite">Loading saved Brand Profile context. Scanning and retries remain unavailable until this read settles.</p>
  {:else if profileContextState === 'unavailable'}<p class="profile-context limitation" role="alert">Brand Profile context is unavailable. A scan may continue with trust, allowlist, profile matches, and profile-dependent conclusions retained as inconclusive.</p>
  {:else if profileName}<p class="profile-context">Active profile: <strong>{profileName}</strong>. Official, partner and allowlisted domains stay listed but are kept out of high-risk triage and Monitor saves.</p>
  {/if}
  {#if collapsed}
    <div class="run-summary">
      <p>{#if summaryKind === 'saved'}<strong>Saved session</strong> · {completed} of {total} recorded · {mode === 'deep' ? 'Deep' : 'Fast'}{:else}<strong>{outcomes.complete} of {total} complete</strong> · {mode === 'deep' ? 'Deep' : 'Fast'}{/if}</p>
      {@render outcomeCounts()}
      <div class="summary-actions">
        <button class="btn" type="button" onclick={editInputs}>Edit inputs</button>
        {#if summaryKind === 'completed'}<button class="btn again" type="button" onclick={start} disabled={!canStart}>Scan again</button>{/if}
      </div>
    </div>
  {:else}
  {#if handoffSource}<p class="handoff">Loaded {handoffCount} candidate{handoffCount === 1 ? '' : 's'} from {handoffSource}.{#if handoffContextTruncated} Generated coverage context was capped to fit browser tab storage; selected candidates were retained in full.{/if}</p>{/if}
  <div class="queue-label"><label class="queue-title" for="domains">Domains</label><label class="btn small file-btn">Import CSV or text<input type="file" accept=".csv,.txt,text/csv,text/plain" onchange={importDomainFile} disabled={running}></label></div>
  <textarea id="domains" bind:this={domains} value={input} maxlength={MAX_DOMAIN_INPUT_CHARACTERS} rows="3" oninput={(event) => setInput(event.currentTarget.value)} disabled={running} placeholder="example.com&#10;example.net"></textarea>
  <p class="input-help">Separate entries with new lines, commas, semicolons or tabs, or import a CSV with a domain column. Put each URL on its own line or quote its CSV field. Only its registrable domain is scanned. Up to {queryLimit} unique targets per {mode === 'deep' ? 'Deep' : 'Fast'} job.{#if duplicateCount} {duplicateCount} duplicate{duplicateCount === 1 ? '' : 's'} removed.{/if}{#if !rejectedCount && implausibleEntries.length} {implausibleEntries.length} entr{implausibleEntries.length === 1 ? 'y' : 'ies'} may not be a domain, IP address or ASN; the server checks every entry.{/if}{#if equivalentCount} {equivalentCount} equivalent hostname entr{equivalentCount === 1 ? 'y was' : 'ies were'} combined by registrable target.{/if}</p>
  {#if entryCount > queryLimit}<p class="input-limit" role="alert">Remove {entryCount - queryLimit} domain{entryCount - queryLimit === 1 ? '' : 's'} before starting this {mode === 'deep' ? 'Deep' : 'Fast'} job.</p>{/if}
  {#if inputTooLarge}<p class="input-limit" role="alert">The pasted domain list exceeds the 2 MiB or bounded row and cell limit. Reduce it before scanning.</p>{/if}
  {#if inputError}<p class="input-limit" role="alert">{inputError}</p>{/if}
  {#if rejectedCount}<p class="input-limit" role="alert">Check {rejectedCount} invalid entr{rejectedCount === 1 ? 'y' : 'ies'} before scanning. Use bare targets or HTTP(S) URLs with a registrable domain and without credentials.</p>{/if}
  <div class={['queue-actions', { ready: canStart }]}>
    <label class="field">Scan mode<select value={mode} onchange={(event) => setMode(event.currentTarget.value as ScanMode)} disabled={running}><option value="fast">Fast · registration</option><option value="deep">Deep · compact web and mail triage</option></select></label>
    <label class="field">Request pacing<select value={pacing} onchange={(event) => setPacing(event.currentTarget.value as BulkPacing)} disabled={running}>{#each pacingOptions as option}<option value={option.id}>{option.label}</option>{/each}</select></label>
    <button class="primary" onclick={start} disabled={!canStart}>{scanLabel}</button>
    {#if running}<button class="btn" onclick={togglePause}>{paused ? 'Resume' : 'Pause'}</button><button class="btn danger" onclick={cancel}>Cancel</button>{/if}
  </div>
  <p class="mode-help">{mode === 'deep' ? 'Deep adds compact WHOIS, DNS, website, TLS, mail and technology evidence. Open a domain in Lookup for full source detail.' : 'Fast checks registration evidence. Domains may need a DNS fallback.'} {pacingOptions.find((option) => option.id === pacing)?.detail ?? 'Request pacing'}; at most {concurrency} {concurrency === 1 ? 'lookup runs' : 'lookups run'} in parallel.</p>
  <CollectionPreflight {preflight} />
  {#if running || total}<div class="progress" role="progressbar" aria-label="Bulk scan progress" aria-valuemin="0" aria-valuemax={total} aria-valuenow={completed}><span style:width={`${total ? completed / total * 100 : 0}%`}></span></div>{/if}
  {#if running || total}<p class="progress-detail">{progress.completed} of {progress.total} processed · {progress.percent}% · {progress.label}</p>{/if}
  {/if}
  {#if !collapsed && (running || total)}{@render outcomeCounts()}{/if}
  <p class={['status', { 'sr-only': repeatsCounts }]} role="status" aria-live="polite">{status}</p>
</section>

<style>
  .queue{padding:var(--card-pad)}
  .queue:focus{outline:none}
  .queue:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .run-summary{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:2px 16px}
  .run-summary p{margin:0;min-width:0;overflow-wrap:anywhere;color:var(--muted);font-size:var(--text-md)}
  .run-summary strong{color:var(--text)}
  .summary-actions{display:flex;flex-wrap:wrap;gap:4px 8px;grid-area:1 / 2 / span 2}.summary-actions button{min-height:44px}
  .again{border-color:transparent;background:none;color:var(--interface-accent)}
  .run-summary .outcomes{gap:0;margin:0;font-size:var(--text-sm)}
  .run-summary .outcomes div{flex-direction:row-reverse;gap:.3em;padding:0;border:0;background:none}
  .run-summary .outcomes div+div::before{content:"·";order:1;margin-inline:.4em .1em;color:var(--muted)}
  .run-summary .outcomes :is(dt,dd){font:inherit;color:var(--muted)}
  .run-summary .outcomes dt{text-transform:lowercase}
  .run-summary .outcomes div:is(.attention,.error) dd{font-weight:700}
  @media(max-width:520px){.run-summary{grid-template-columns:minmax(0,1fr)}.summary-actions{grid-area:auto;margin-top:6px}}
  .collapsed .status{margin-top:6px;color:var(--muted);font-size:var(--text-xs)}
  .profile-context{margin:0 0 12px;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .profile-context strong{color:var(--text)}
  .profile-context.limitation{color:var(--amber)}
  .handoff{margin-top:0;color:var(--accent);font-size:var(--text-sm)}
  .queue-label{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:7px}
  .queue-title{font:700 var(--text-sm) var(--font-sans)}
  .input-help{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .input-limit{margin:8px 0 0;color:var(--danger);font-size:var(--text-xs)}
  textarea{width:100%;min-height:104px;padding:12px;background:rgb(var(--bg-rgb) / .78);font-family:var(--mono);font-size:var(--text-sm)}
  .queue-actions{display:flex;flex-wrap:wrap;gap:9px;align-items:end;margin-top:12px}
  .queue-actions .field{flex:1 1 210px;min-width:0}
  @media(min-width:960px){.queue-actions .field{max-width:24rem}.queue-actions .field+.field{max-width:20rem}}
  .queue-actions select{width:100%;min-width:0;min-height:44px}
  .queue-actions button{min-height:44px}
  .progress{height:6px;margin-top:16px;overflow:hidden;border-radius:99px;background:var(--border)}
  .progress span{display:block;height:100%;background:var(--accent);transition:width .15s}
  .status{margin-bottom:0}
  .progress-detail{margin:7px 0 0;color:var(--muted);font:600 var(--text-xs) var(--mono)}
  .outcomes{display:flex;flex-wrap:wrap;gap:7px;margin:8px 0 0}
  .outcomes div{display:flex;gap:5px;align-items:baseline;padding:4px 7px;border:1px solid var(--border);border-radius:99px;background:var(--panel)}
  .outcomes dt{color:var(--muted);font:600 var(--text-2xs) var(--mono)}
  .outcomes dd{margin:0;color:var(--text);font:700 var(--text-xs) var(--mono)}
  .outcomes div.attention{border-color:color-mix(in srgb,var(--amber) 42%,var(--border))}
  .outcomes div.attention dd{color:var(--amber)}
  .outcomes div.error{border-color:color-mix(in srgb,var(--danger) 42%,var(--border))}
  .outcomes div.error dd{color:var(--danger)}
  .mode-help{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  @media(max-width:700px){
    .queue-label{align-items:flex-start;flex-direction:column;gap:8px}
    .queue-actions{align-items:stretch;flex-direction:column}
    .queue-actions .field{flex:0 0 auto;margin:0}
    .queue-actions select{width:100%;min-width:0}
  }
  /* Only after scrolling past the request controls. Never float a start
     button over the editor, native keyboard or validation notices. */
  @media screen and (max-width:700px) and (min-height:42rem) {
    .queue-actions.ready { display:contents; }
    .queue-actions.ready .field { margin-block-start:12px; }
    .queue-actions.ready .primary {
      z-index:2;
      width:100%;
      margin-top:10px;
    }
    .queue:not(:has(textarea:focus, select:focus)) .queue-actions.ready .primary { position:sticky; top:calc(var(--console-toolbar-height) + 4px); }
    .queue :global(.collection-preflight summary) { scroll-margin-top:calc(var(--console-toolbar-height) + 64px); }
  }
</style>
