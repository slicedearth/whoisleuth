<script lang="ts">
  import { tick } from 'svelte';
  import type { confirmCaseImport } from '#lib/cases.ts';
  import CaseImportReview from './CaseImportReview.svelte';

  let {
    domain,
    setDomain,
    trackDomain,
    openingCase = false,
    caseCount,
    calibrationSelectedCount,
    downloadCases,
    reviewCalibrationDataset,
    onCasesImported,
  }: {
    domain: string;
    setDomain: (value: string) => void;
    trackDomain: () => void;
    openingCase?: boolean;
    caseCount: number;
    calibrationSelectedCount: number;
    downloadCases: () => void;
    reviewCalibrationDataset: () => void | Promise<void>;
    onCasesImported: (result: Awaited<ReturnType<typeof confirmCaseImport>>, message: string) => void;
  } = $props();

  let selected = $state.raw<File | null>(null);
  let importInput = $state<HTMLInputElement>();
  let previewStatus = $state('');

  function selectFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) { selected = file; previewStatus = ''; }
  }

  async function closePreview(focusOrigin: Element | null, status: string) {
    selected = null;
    previewStatus = status;
    await tick();
    // A pointer click does not focus the button in every browser, so focus can still be where it was.
    const focused = document.activeElement;
    if (focusOrigin && importInput?.isConnected && (focused === document.body || focused === focusOrigin)) importInput.focus();
  }
</script>

<section class="case-workspace-controls" aria-label="Case workspace controls">
<div class="case-toolbar">
  <form class="track" onsubmit={(event) => { event.preventDefault(); trackDomain(); }}>
    <label for="new-case">Open a Case for a domain</label>
    <div><input id="new-case" value={domain} oninput={(event) => setDomain(event.currentTarget.value)} placeholder="suspicious.example" autocomplete="off" spellcheck="false"><button class="primary" type="submit" disabled={!domain.trim() || openingCase}>Open or create Case</button></div>
  </form>
  <details class="file-tools">
      <summary class="utility-action">Import and export</summary>
      <div class="top-actions toolbar" id="case-files" tabindex="-1">
    <button class="btn" onclick={downloadCases} disabled={!caseCount}>Export Cases JSON</button>
    {#if calibrationSelectedCount}<button class="btn" onclick={() => void reviewCalibrationDataset()}>Review calibration export ({calibrationSelectedCount})</button>{/if}
    <label class="btn file-btn">Import Cases JSON<input bind:this={importInput} type="file" accept="application/json,.json" onchange={selectFile} disabled={selected !== null}></label>
  </div>
    </details>
</div>
{#if calibrationSelectedCount}<p class="calibration-note">Calibration export includes only explicitly selected reviewed cases and a bounded subset of their latest normalised evidence. It excludes notes and does not change Risk.</p>{/if}
{#if selected}<CaseImportReview file={selected} onclose={closePreview} oncommitted={onCasesImported} />{/if}
{#if previewStatus}<p role="status">{previewStatus}</p>{/if}
</section>

<style>
  .file-tools{min-width:0}
  .file-tools[open]{flex-basis:100%}
  .file-tools summary{cursor:pointer;min-height:44px;align-content:center}
  .file-tools[open] #case-files{padding-block:12px}
  .case-toolbar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:end;padding-bottom:var(--card-pad)}
  .case-workspace-controls{min-width:0}
  #new-case,#case-files{scroll-margin-top:calc(var(--console-toolbar-height,54px) + 56px)}
  #case-files:focus-visible{outline:2px solid var(--focus);outline-offset:4px}
  .track{flex:1 1 420px;min-width:0;max-width:600px}
  .track>label{display:block;margin-bottom:6px;color:var(--text);font:650 var(--text-sm) var(--font-heading)}
  .track>div{display:flex;gap:8px}
  .track input{flex:1;min-width:0;min-height:var(--control-h)}
  .track .primary{flex:none;min-height:var(--control-h);white-space:nowrap}
  .calibration-note{margin:8px 2px 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  @media(max-width:800px){
    .case-toolbar{flex-direction:column;align-items:stretch}
    .track{flex-basis:auto;max-width:none}
    .track>div{flex-direction:column}
    .top-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr))}
  }
</style>
