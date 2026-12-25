<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import { BRAND_REFERENCE_CONTEXTS, MAX_BRAND_REVIEW_REFERENCES, brandReviewReferences, type BrandReferenceContext } from '#lib/analysis/brand-review-references.ts';
  import { filterGalleryFiles, galleryComparisonUnavailableReason, galleryObservationContext, type GalleryFile } from '#lib/analysis/retained-evidence-gallery.ts';
  import { readRetainedCaseFiles } from '#lib/case-attachments.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { onDisclosureClose } from '#lib/disclosure-close.ts';
  import ComparisonFrame from './ComparisonFrame.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import Pagination from './Pagination.svelte';

  let { profile, cases, casesState }: { profile: BrandProfile; cases: readonly CaseRecord[]; casesState: 'loading' | 'ready' | 'unavailable' } = $props();
  let open = $state(false), query = $state(''), page = $state(1), chosenKey = $state('');
  let selected = $state<{ key: string; context: BrandReferenceContext }[]>([]);
  let leftKey = $state(''), rightKey = $state('');
  let baselineSelected = $state(false), baselineContext = $state<BrandReferenceContext>('Unspecified');
  let message = $state(''), error = $state(''), busy = $state(false);
  type Opened = Readonly<{ source: GalleryFile; body: Blob }>;
  let prepared = $state.raw<readonly [Opened] | readonly [Opened, Opened] | null>(null);
  let heading = $state<HTMLHeadingElement>(), picker = $state<HTMLSelectElement>(), previewTrigger: HTMLButtonElement | null = null;
  let generation = 0;
  const files = $derived(casesState === 'ready' ? brandReviewReferences(profile.id, cases) : []);
  const matches = $derived(filterGalleryFiles(files, 'png', query));
  const pageCount = $derived(Math.max(1, Math.ceil(matches.length / 20)));
  const currentPage = $derived(Math.min(page, pageCount));
  const visible = $derived(matches.slice((currentPage - 1) * 20, currentPage * 20));
  const count = $derived(selected.length + Number(baselineSelected));
  const selectedFiles = $derived(selected.flatMap(item => files.find(file => file.key === item.key) ?? []));
  const left = $derived(selectedFiles.find(file => file.key === leftKey));
  const right = $derived(selectedFiles.find(file => file.key === rightKey));
  const pairIssue = $derived(galleryComparisonUnavailableReason('png', left, right));

  function invalidate() { generation++; prepared = null; busy = false; error = ''; previewTrigger = null; }
  function clear() { invalidate(); selected = []; leftKey = ''; rightKey = ''; baselineSelected = false; baselineContext = 'Unspecified'; chosenKey = ''; query = ''; page = 1; }
  $effect(() => {
    profile; cases; casesState;
    untrack(() => { const hadReferences = count > 0; clear(); message = hadReferences ? 'The Brand or Case source changed. Choose references from the current records.' : ''; });
  });
  onDestroy(clear);
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (next.workspaceId !== scope.workspaceId || next.generation !== scope.generation) clear();
      scope = next;
    });
  });
  async function setPage(next: number) { page = Math.max(1, Math.min(pageCount, next)); chosenKey = ''; await tick(); picker?.focus(); }
  function add() {
    if (count >= MAX_BRAND_REVIEW_REFERENCES || selected.some(item => item.key === chosenKey) || !visible.some(file => file.key === chosenKey)) return;
    selected = [...selected, { key: chosenKey, context: 'Unspecified' }]; chosenKey = ''; message = 'Reference added for this review only.';
  }
  function remove(key: string) {
    invalidate(); selected = selected.filter(item => item.key !== key);
    if (leftKey === key) leftKey = '';
    if (rightKey === key) rightKey = '';
    message = 'Reference removed from this review. The retained file is unchanged.';
  }
  async function closePreview() { const trigger = previewTrigger; invalidate(); await tick(); if (trigger?.isConnected) trigger.focus(); }
  async function preview(sources: readonly [GalleryFile] | readonly [GalleryFile, GalleryFile], trigger: HTMLButtonElement) {
    if (busy || casesState !== 'ready' || !open || sources.some(source => !selectedFiles.includes(source))) return;
    const expectedScope = captureConsoleReferenceScope();
    if (expectedScope.workspaceId === null) return;
    invalidate(); const current = generation; const expectedProfile = profile, expectedCases = cases;
    previewTrigger = trigger; busy = true;
    const owns = () => {
      const scope = captureConsoleReferenceScope();
      return current === generation && open && profile === expectedProfile && cases === expectedCases
        && casesState === 'ready' && sources.every(source => selectedFiles.includes(source))
        && scope.workspaceId === expectedScope.workspaceId && scope.generation === expectedScope.generation;
    };
    try {
      const originals = await readRetainedCaseFiles(sources.map(source => source.attachment));
      if (!owns()) return;
      const first = { source: sources[0], body: originals[0]!.file };
      prepared = sources[1] ? [first, { source: sources[1], body: originals[1]!.file }] : [first];
      await tick(); if (owns()) heading?.focus();
    } catch { if (owns()) error = sources.length === 2
      ? 'Both original files must be readable and verified before comparison. Check their Cases; saved evidence is unchanged.'
      : 'The selected original could not be read and verified. Open its Case to restore or retain the matching original. Saved evidence is unchanged.'; }
    finally { if (current === generation) busy = false; }
  }
</script>

{#snippet originalView(item: Opened, side: string)}
  <h4>{side}: {item.source.attachment.fileName}</h4>
  <p>{item.source.caseNumber} · {item.source.attachment.source ?? 'Source not declared'} · Observed: {item.source.attachment.observedAt ?? 'Unknown'}</p>
  <DeferredSurface load={() => import('./ArtifactPreview.svelte')} props={{ file: item.body, mediaType: 'image/png', label: `${side}: ${item.source.attachment.fileName}`, focusOnReady: false }}
    loadingLabel="Preparing selected PNG…" unavailableLabel="The local PNG viewer could not be loaded." />
{/snippet}

<details class="brand-reference-review card" bind:open {@attach onDisclosureClose(() => { clear(); message = ''; })}>
  <summary>Choose Brand review references</summary>
  {#if open}
    <p>Compare the context of references you have reviewed for {profile.name}. Choose up to {MAX_BRAND_REVIEW_REFERENCES} for this visit.</p>
    <details><summary>Reference scope and lifetime</summary><p>Context labels are your own notes for this review. PNG references come only from Cases associated with this Brand; files with ambiguous identities are left out. Choices and previews clear when this panel closes, its Brand or Case data refreshes, or you leave the page. Nothing is saved or exported.</p></details>
    {#if profile.pageBaseline}
      {const baseline = $derived(profile.pageBaseline)}
      <section aria-label="Saved Brand page baseline">
        <label class="choice"><input type="checkbox" bind:checked={baselineSelected} disabled={!baselineSelected && count >= MAX_BRAND_REVIEW_REFERENCES} />Use the saved page baseline</label>
        <p>{baseline.domain} · Observed: {baseline.observedAt}<br />Lookup domain: {baseline.lookupDomain} · Canonical host: {baseline.canonicalHost ?? 'Not retained'}<br />Page title: {baseline.pageTitle ?? 'Not retained'}</p>
        <p>{baseline.complete && !baseline.truncated ? 'Complete retained profile' : 'Partial retained profile'} · Baseline version {baseline.baselineVersion} · Fingerprint version {baseline.fingerprintVersion}. This compact profile contains no original screenshot, retained-at time or capture-condition declaration.</p>
        {#if baselineSelected}<label>Baseline context for this review<select bind:value={baselineContext}>{#each BRAND_REFERENCE_CONTEXTS as context}<option>{context}</option>{/each}</select></label>{/if}
      </section>
    {:else}<p>No saved page baseline is available for this Brand.</p>{/if}
    {#if casesState !== 'ready'}
      <p role="status">{casesState === 'loading' ? 'Reading associated Case references…' : 'Case references are unavailable. No absence of evidence is inferred.'}</p>
    {:else}
      <label>Find an associated PNG reference<input type="search" maxlength="200" bind:value={query} oninput={() => { page = 1; chosenKey = ''; }} /></label>
      <p>{matches.length} matching references from {files.length} PNG references in explicitly associated Cases. Showing page {currentPage} of {pageCount}.</p>
      <label>Reference on this page<select bind:this={picker} bind:value={chosenKey}><option value="">Choose a reference</option>{#each visible as file (file.key)}<option value={file.key} disabled={selected.some(item => item.key === file.key)}>{file.attachment.fileName} · {file.caseNumber}</option>{/each}</select></label>
      <Pagination {currentPage} {pageCount} setPage={value => void setPage(value)} ariaLabel="Brand reference pages" pageInputLabel="Brand reference page" />
      <button class="btn" disabled={!chosenKey || count >= MAX_BRAND_REVIEW_REFERENCES} onclick={add}>Add review reference</button>
      <p role="status">{count} of {MAX_BRAND_REVIEW_REFERENCES} references selected. {message}</p>
      <ol aria-label="Selected Brand references">
        {#each selected as item, index (item.key)}
          {const file = $derived(files.find(candidate => candidate.key === item.key))}
          {#if file}<li>
            <h3>{file.attachment.fileName}</h3><a href={`/cases?case=${encodeURIComponent(file.reference.caseId)}`}>Open {file.caseNumber}</a>
            <p>Case domain: {file.caseDomain}<br />Declared source: {file.attachment.source ?? 'Not declared'}<br />Observed: {file.attachment.observedAt ?? 'Unknown'}<br />Retained: {file.attachment.retainedAt}</p>
            <details><summary>Recorded file identity</summary><code>{file.reference.attachmentId}</code><br /><code>{file.attachment.digestSha256}</code><p>{file.attachment.byteLength} bytes. {file.attachment.derivation ? 'Derived image; the original parent pixels are not selected by this reference.' : 'No image derivation declaration is retained.'}</p>{#if file.attachment.derivation}<code>{file.attachment.derivation.source.digestSha256}</code>{/if}</details>
            <label>Context for reference {index + 1}: {file.attachment.fileName}<select bind:value={item.context}>{#each BRAND_REFERENCE_CONTEXTS as context}<option>{context}</option>{/each}</select></label>
            <div class="actions"><button class="btn" disabled={busy} onclick={event => void preview([file], event.currentTarget)}>Preview {file.attachment.fileName}<span class="sr-only"> — reference {index + 1}</span></button><button class="btn" onclick={() => remove(file.key)}>Remove {file.attachment.fileName}<span class="sr-only"> — reference {index + 1}</span></button></div>
          </li>{/if}
        {/each}
      </ol>
      {#if selectedFiles.length >= 2}
        <section aria-label="Choose two Brand originals">
          <label>Reference PNG<select bind:value={leftKey} onchange={invalidate}><option value="">Choose a reference</option>{#each selectedFiles as file (file.key)}<option value={file.key}>{file.attachment.fileName} · {file.caseNumber}</option>{/each}</select></label>
          <label>Comparison PNG<select bind:value={rightKey} onchange={invalidate}><option value="">Choose a comparison</option>{#each selectedFiles as file (file.key)}<option value={file.key}>{file.attachment.fileName} · {file.caseNumber}</option>{/each}</select></label>
          <p>{pairIssue ?? 'Only these two retained originals will be read. A saved page baseline is not an image.'}</p>
          <button class="btn" disabled={busy || Boolean(pairIssue)} onclick={event => { if (!pairIssue && left && right) void preview([left, right], event.currentTarget); }}>Compare selected Brand PNGs</button>
        </section>
      {/if}
    {/if}
    {#if busy}<div class="actions"><p role="status">Reading and checking selected originals…</p><button class="btn" onclick={closePreview}>Cancel preview</button></div>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if prepared?.length === 2}
      {const [first, second] = $derived(prepared)}
      <section aria-label="Selected Brand image comparison">
        <ComparisonFrame>
          {#snippet header()}<h3 bind:this={heading} tabindex="-1">Two verified Brand originals</h3>{/snippet}
          {#snippet left()}{@render originalView(first, 'Reference')}{/snippet}
          {#snippet right()}{@render originalView(second, 'Comparison')}{/snippet}
          {#snippet children()}
            <DeferredSurface load={() => import('./ImageChangeReview.svelte')}
              props={{ left: first.body, right: second.body, contexts: [galleryObservationContext(first.source), galleryObservationContext(second.source)] }}
              loadingLabel="Opening selected image comparison…" unavailableLabel="The image comparison could not be loaded." />
          {/snippet}
        </ComparisonFrame>
        <button class="btn" onclick={closePreview}>Close comparison</button>
      </section>
    {:else if prepared}
      <section aria-label="Selected Brand original">
        <h3 bind:this={heading} tabindex="-1">{prepared[0].source.attachment.fileName}</h3>
        <DeferredSurface load={() => import('./ArtifactPreview.svelte')} props={{ file: prepared[0].body, mediaType: 'image/png', label: prepared[0].source.attachment.fileName, focusOnReady: false }} loadingLabel="Preparing selected PNG…" unavailableLabel="The local PNG viewer could not be loaded. Saved evidence is unchanged." />
        <button class="btn" onclick={closePreview}>Close preview</button>
      </section>
    {/if}
  {/if}
</details>

<style>
  .brand-reference-review{padding:var(--card-pad);margin-bottom:16px;min-width:0}summary{min-height:44px;align-content:center;cursor:pointer}p{font-size:var(--text-xs);color:var(--muted);line-height:1.6}
  p,h3,h4,a,code{overflow-wrap:anywhere}h3,h4{font-size:var(--text-sm)}code{font-size:var(--text-2xs)}section,li{min-width:0}section,ol{margin-block:12px}li+li{margin-top:16px}label{display:grid;gap:6px;font-size:var(--text-xs);margin-block:10px;min-width:0}select,input{min-width:0;width:100%}.choice{display:flex;align-items:center;gap:8px}.choice input{width:auto}
  .actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}button{white-space:normal;max-width:100%}h3:focus{outline:2px solid var(--focus);outline-offset:3px}[role='alert']{color:var(--danger)}@media print{.brand-reference-review{display:none}}
</style>
