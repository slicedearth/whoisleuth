<script lang="ts">
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import ComparedValue from './ComparedValue.svelte';
  import { onDestroy, onMount } from 'svelte';
  import {
    type LookupEvidenceReplay,
  } from '#lib/analysis/lookup-evidence-replay.ts';
  import { runLookupEvidenceReplayWorker, type LookupEvidenceReplayComparison } from '#lib/lookup-evidence-replay-worker.ts';
  import { buildLookupReplayCheckpointFacts } from '#lib/analysis/case-evidence-checkpoint.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { LookupCaseController } from '#lib/controllers/lookup-case-controller.ts';
  import type { CaseRecord, CaseTransitionExpectation } from '#lib/cases.ts';
  import LookupEvidenceReading from './LookupEvidenceReading.svelte';
  import LookupEvidenceCheckpoint from '#lib/components/LookupEvidenceCheckpoint.svelte';
  import CasePicker from './CasePicker.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import CopyableCommand from './CopyableCommand.svelte';
  import SelectedProofReview from './SelectedProofReview.svelte';
  import ZeekDnsReplayPreview from './ZeekDnsReplayPreview.svelte';
  import {
    lookupEvidenceReplayDiffLabel,
    LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES,
  } from '#lib/analysis/lookup-evidence-replay-diff.ts';

  let { initialFile }: { initialFile?: File } = $props();

  let replay = $state.raw<LookupEvidenceReplay | null>(null);
  let status = $state('');
  let loading = $state(false);
  let statusState = $state<'idle' | 'success' | 'error'>('idle');
  let expectedSha256 = $state('');
  let comparison = $state.raw<LookupEvidenceReplayComparison | null>(null);
  // File names stay in page memory to label each side, as CLI diff labels its inputs.
  let replayFileName = $state('');
  let comparisonFileName = $state('');
  let comparisonStatus = $state('');
  let comparisonLoading = $state(false);
  let comparisonState = $state<'idle' | 'success' | 'error'>('idle');
  let caseRecord = $state<CaseRecord | null>(null);
  let caseCandidates = $state.raw<CaseRecord[]>([]);
  let caseStatus = $state('');
  let caseBusy = $state(false);
  const replayCheckpointFacts = $derived(replay ? buildLookupReplayCheckpointFacts(replay) : []);
  const caseController = new LookupCaseController();
  let replayGeneration = 0;
  let comparisonGeneration = 0;
  let replayAbort: AbortController | null = null;
  let comparisonAbort: AbortController | null = null;

  function load(event: Event) {
    const control = event.currentTarget as HTMLInputElement;
    const file = control.files?.[0];
    control.value = '';
    if (file) void reviewFile(file);
  }

  async function reviewFile(file: File) {
    const generation = ++replayGeneration;
    replayAbort?.abort();
    const controller = replayAbort = new AbortController();
    comparisonGeneration += 1;
    comparisonAbort?.abort();
    comparisonAbort = null;
    comparisonLoading = false;
    loading = true;
    status = '';
    statusState = 'idle';
    replay = null;
    comparison = null;
    comparisonFileName = '';
    comparisonStatus = '';
    comparisonState = 'idle';
    caseRecord = null;
    caseCandidates = [];
    caseStatus = '';
    caseBusy = false;
    try {
      const next = await runLookupEvidenceReplayWorker({ kind: 'read', file: file.slice(), expectedSha256 }, controller.signal);
      if (generation !== replayGeneration) return;
      replay = next;
      replayFileName = file.name;
      statusState = 'success';
      status = `Loaded ${file.name} locally${next.digestVerified ? ' and verified its checksum' : ''}.`;
      const existing = next.caseDomain
        ? await caseController.refresh(next.caseDomain)
        : { record: null, records: [], status: '' };
      if (generation !== replayGeneration) return;
      caseRecord = existing.record;
      caseCandidates = existing.records;
      caseStatus = existing.status;
    } catch (cause) {
      if (generation !== replayGeneration) return;
      status = cause instanceof Error ? cause.message : 'The evidence file could not be replayed.';
      statusState = 'error';
    } finally {
      if (generation === replayGeneration) {
        replayAbort = null;
        loading = false;
      }
    }
  }

  onMount(() => { if (initialFile) void reviewFile(initialFile); });
  onDestroy(() => {
    replayGeneration++;
    comparisonGeneration++;
    replayAbort?.abort();
    comparisonAbort?.abort();
  });

  async function saveReplayToCase() {
    const caseDomain = replay?.caseDomain;
    if (!replay || !caseDomain || caseBusy) return;
    const current = replay;
    const generation = replayGeneration;
    caseBusy = true;
    const result = await caseController.openReplay(
      caseDomain,
      current.caseEvidence ?? null,
      caseRecord ? { caseId: caseRecord.id } : {},
    );
    if (generation === replayGeneration && replay === current) {
      if (result.record) {
        caseRecord = result.record;
        caseCandidates = [...caseCandidates.filter(record => record.id !== result.record!.id), result.record];
      }
      caseStatus = result.status;
      caseBusy = false;
    }
  }

  async function saveReplayCheckpoint(
    fields: string[],
    expectations: Readonly<Record<string, CaseTransitionExpectation>> = {},
  ) {
    if (!replay || !caseRecord || caseBusy) return 'stale' as const;
    const current = replay;
    const generation = replayGeneration;
    caseBusy = true;
    const result = await caseController.recordCheckpoint(
      caseRecord,
      replayCheckpointFacts,
      fields,
      expectations,
    );
    if (generation === replayGeneration && replay === current) {
      caseRecord = result.record;
      caseStatus = result.status;
      caseBusy = false;
      return result.mutationOutcome ?? 'rejected';
    }
    return 'stale' as const;
  }

  async function loadComparison(event: Event) {
    const control = event.currentTarget as HTMLInputElement;
    const file = control.files?.[0];
    control.value = '';
    if (!file || !replay || loading || comparisonLoading) return;
    const primary = replay;
    const primaryGeneration = replayGeneration;
    const generation = ++comparisonGeneration;
    const controller = comparisonAbort = new AbortController();
    comparisonLoading = true;
    comparisonStatus = '';
    comparisonState = 'idle';
    try {
      const next = await runLookupEvidenceReplayWorker({ kind: 'compare', file: file.slice(), left: primary }, controller.signal);
      if (generation !== comparisonGeneration || primaryGeneration !== replayGeneration || replay !== primary) return;
      comparison = next;
      comparisonFileName = file.name;
      comparisonState = 'success';
      comparisonStatus = `Compared ${file.name} locally.`;
    } catch (cause) {
      if (generation !== comparisonGeneration || primaryGeneration !== replayGeneration || replay !== primary) return;
      comparison = null;
      comparisonStatus = cause instanceof Error ? cause.message : 'The second evidence file could not be compared.';
      comparisonState = 'error';
    } finally {
      if (generation === comparisonGeneration) {
        comparisonAbort = null;
        comparisonLoading = false;
      }
    }
  }
</script>

<div class="body">
    <details class="compact-disclosure"><summary>Have a private CLI Lookup file?</summary>
      <a class="text-link" href="/resources#files" target="_blank" rel="noopener noreferrer">Which files can I replay? (new tab)</a>
      <p>Keep <code>lookup.json</code> as your private original. Create the separate privacy-minimised browser replay below, then choose <code>evidence.json</code> here.</p>
      <CopyableCommand command="whoisleuth export lookup.json --output evidence.json" label="create a browser replay file command" compact />
    </details>
    <label class="picker">
      <span>{loading ? 'Reading evidence…' : 'Choose evidence JSON'}</span>
      <input type="file" accept="application/json,.json" disabled={loading} onchange={load} />
    </label>
    <label class="checksum">
      <span>Expected SHA-256 <small>optional</small></span>
      <input bind:value={expectedSha256} maxlength="64" inputmode="text" autocomplete="off" spellcheck="false" placeholder="Paste a trusted 64-character checksum before choosing the file" />
    </label>
    <p class="note">Choose a Lookup evidence export up to 5 MB. The file stays in this tab.</p>
    <p class={['replay-status', {
      'status-success': statusState === 'success',
      'status-error': statusState === 'error',
    }]} role={statusState === 'error' ? 'alert' : 'status'} aria-live="polite" aria-atomic="true">{status}</p>

    {#if replay}
      <section class="comparison" aria-labelledby="replay-comparison-title">
        <h2 id="replay-comparison-title">Compare another capture</h2>
        <p class="note">Compare two exports for the same target. Changes to values, coverage and interpretation are shown separately.</p>
        <label class="picker"><span>{comparisonLoading ? 'Reading second evidence…' : 'Choose second evidence JSON'}</span><input type="file" accept="application/json,.json" disabled={loading || comparisonLoading} onchange={loadComparison} /></label>
        <p class={['comparison-status', {
          'status-success': comparisonState === 'success',
          'status-error': comparisonState === 'error',
        }]} role={comparisonState === 'error' ? 'alert' : 'status'} aria-live="polite" aria-atomic="true">{comparisonStatus}</p>
        {#if comparison}
          <dl class="comparison-sides" aria-label="Compared exports">
            {#each [{ label: 'Left', name: replayFileName, side: comparison.left }, { label: 'Right', name: comparisonFileName, side: comparison.right }] as item (item.label)}
              <div><dt>{item.label}</dt><dd><strong>{item.name}</strong><small>Exported {formatEvidenceDate(item.side.exportedAt)} · sha256:{item.side.digestSha256.slice(0, 12)}</small></dd></div>
            {/each}
          </dl>
          <p class="note">Sides keep the order the files were chosen; an export time does not show when each source was observed.</p>
          <div class="comparison-counts"><span><strong>{comparison.counts.observedChanges}</strong> observed</span><span><strong>{comparison.counts.collectionDifferences}</strong> collection limits</span><span><strong>{comparison.counts.interpretationDifferences}</strong> interpretation</span></div>
          <ol>
            {#each comparison.rows.filter((item) => item.kind !== 'unchanged') as row}
              <li data-comparison-kind={row.kind}>
                <div><strong>{row.label}</strong><span>{lookupEvidenceReplayDiffLabel(row)}</span></div>
                <dl class="comparison-values">
                  <div><dt>Left</dt><dd><ComparedValue value={row.left} other={row.right} comparable={row.kind === 'observed_change'} /></dd></div>
                  <div><dt>Right</dt><dd><ComparedValue value={row.right} other={row.left} comparable={row.kind === 'observed_change'} /></dd></div>
                </dl>
                <small>{row.explanation}</small>
              </li>
            {/each}
          </ol>
          {#if !comparison.rows.some((item) => item.kind !== 'unchanged')}<p>{LOOKUP_EVIDENCE_REPLAY_DIFF_NO_CHANGES}</p>{/if}
        {/if}
      </section>

      <section class="replay-result" aria-labelledby="replay-title">
        <div class="replay-context">Replay <bdi>{replay.target}</bdi></div>
        <LookupEvidenceReading {replay} />

        {#if replay.observationHostname}
          {#key replay}<ZeekDnsReplayPreview {replay} hostname={replay.observationHostname} />{/key}
        {/if}

        {#if replay.caseDomain}
          <section class="case-handoff" aria-labelledby="replay-case-title">
            <div>
              <p class="eyebrow">Saved handoff</p>
              <h3 id="replay-case-title">Continue this historical review in a Case</h3>
              <p class="note">
                Registration: {replay.caseDomain}. Submitted target: {replay.target}.
                {#if replay.observationHostname}{' '}DNS, TLS and web request target: {replay.observationHostname}.{/if}
                {#if replay.pageResponseOrigin}{' '}Inspected page origin: {replay.pageResponseOrigin}.{/if}
                {#if replay.webObservationMode}{' '}The web request used a selected URL rather than a homepage lookup.{/if}
                {' '}{replay.caseEvidence
                  ? 'The Case snapshot keeps the retained source observation time. Facts from other times remain available to review or pin separately.'
                  : 'There is no dated observation to add to the Case timeline. You can still review the export and pin individually dated facts.'}
              </p>
            </div>
            {#if caseCandidates.length > 1}<CasePicker id="replay-incident-case" records={caseCandidates} selectedId={caseRecord?.id ?? ''} disabled={caseBusy} select={(id) => { caseRecord = caseCandidates.find(record => record.id === id) ?? null; caseStatus = ''; }} />{/if}
            {#if replay.caseEvidence || caseCandidates.length === 0}
              <button class="btn" type="button" disabled={caseBusy || (caseCandidates.length > 0 && !caseRecord)} onclick={() => void saveReplayToCase()}>{caseBusy ? 'Saving…' : caseRecord ? 'Add replay evidence to Case' : 'Create Case'}</button>
            {/if}
            <p class="case-status" role="status" aria-live="polite" aria-atomic="true">{caseStatus}</p>
            {#if caseRecord}<a class="case-link" href={caseWorkspaceHref(caseRecord.id)}>Open Case in Respond <IntelligenceIcon name="arrow-right" size={16} /></a>{/if}
          </section>

          {#if caseRecord && replayCheckpointFacts.length}
            <LookupEvidenceCheckpoint
              facts={replayCheckpointFacts}
              pins={caseRecord.evidencePins}
              onsave={saveReplayCheckpoint}
              actionBusy={caseBusy}
              headingId="replay-checkpoint-title"
            />
          {/if}
        {/if}

      </section>
    {/if}
    <SelectedProofReview />
</div>

<style>
  .note{color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .body{padding:0 var(--card-pad) var(--card-pad);border-top:1px solid var(--border)}
  .picker{position:relative;display:inline-flex;align-items:center;margin-top:12px;padding:8px 11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font:680 var(--text-xs) var(--mono);cursor:pointer}
  .picker:focus-within{outline:2px solid var(--focus);outline-offset:3px}
  /* Give the concealed input the picker's vertical bounds for focus scrolling. */
  .picker input{position:absolute;inset-block-start:0;inset-inline-start:0;width:1px;height:100%;overflow:hidden;clip:rect(0 0 0 0)}
  .checksum{display:grid;gap:5px;max-width:760px;margin-top:10px}.checksum span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.checksum small{font-weight:500}.checksum input{width:100%;font-family:var(--mono)}
  .note{max-width:760px;margin:9px 0}
  .status-success{color:var(--success)}
  .status-error{color:var(--danger)}
  .replay-status:empty,.comparison-status:empty{min-height:0;margin:0}
  .replay-result{display:grid;gap:12px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
  .case-handoff{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:8px 14px;padding:11px;border:1px solid color-mix(in srgb,var(--accent2) 38%,var(--border));border-radius:var(--radius-sm);background:var(--panel-raised)}
  .case-handoff h3,.case-handoff p{margin:0}.case-handoff .note{margin-top:5px}.case-status{grid-column:1/-1;margin:0;color:var(--muted);font-size:var(--text-xs)}.case-status:empty{display:none}.case-link{grid-column:1/-1;width:max-content;font:680 var(--text-xs) var(--mono)}
  .comparison h2,.case-handoff h3{margin:0;font-size:var(--text-sm)}
  .comparison{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin-top:12px;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .comparison .note{margin:0}
  .comparison .picker{inline-size:fit-content;max-inline-size:100%;margin:0}
  .comparison .picker span,.comparison-status{overflow-wrap:anywhere}
  .comparison-counts{display:flex;flex-wrap:wrap;gap:6px}.comparison-counts span{padding:6px 8px;border:1px solid var(--border);border-radius:999px;color:var(--muted);font-size:var(--text-2xs)}
  .comparison ol{display:grid;gap:6px;margin:0;padding:0;list-style:none}.comparison li{min-width:0;padding:8px;border:1px solid color-mix(in srgb,var(--amber) 48%,var(--border));border-radius:var(--radius-sm);background:rgb(var(--amber-rgb) / .06)}
  .comparison li>div{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 8px}
  .comparison li span{color:var(--amber);font:650 var(--text-2xs) var(--mono)}.comparison li small{overflow-wrap:anywhere;color:var(--muted)}
  .comparison-sides{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:6px;margin:0}.comparison-sides>div{min-width:0;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm)}.comparison-sides dt,.comparison-values dt{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.comparison-sides dd{display:grid;gap:2px;margin:2px 0 0;min-width:0;overflow-wrap:anywhere;font-size:var(--text-xs)}.comparison-sides small{color:var(--muted)}.comparison-values{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 10px;margin:5px 0;font-size:var(--text-xs)}.comparison-values dd{margin:0;overflow-wrap:anywhere}
  @media(max-width:760px){
    .case-handoff{grid-template-columns:minmax(0,1fr)}.case-handoff .btn{width:100%}.case-status,.case-link{grid-column:1}
  }
  .replay-context{position:sticky;top:var(--console-toolbar-height,0px);font-size:var(--text-xs);padding:8px 12px;background:var(--panel);border-bottom:1px solid var(--border);z-index:3;display:flex;align-items:center;gap:8px}
  .replay-context bdi{display:block;font:600 var(--text-xs)/1.5 var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  @media(max-height:460px),print{.replay-context{display:none}}
</style>
