<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { gallerySelectionSignature, resolveGalleryFile, type GalleryFile, type GalleryFileReference } from '#lib/analysis/retained-evidence-gallery.ts';
  import { readSelectedCaseFileBodies } from '#lib/case-attachments.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { currentCaseEvidence, caseSnapshotObservedHost } from '../../../../packages/cases/case-evidence-model.mts';
  import { observedDestinationHostname } from '../../../../packages/evidence/registration-object-scope.mts';
  import { rankRegionCandidates, readSearchPngSize, type LocalRegionSearchResult } from '#lib/image-region-search.ts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import { MAX_REGION_MASKS, REGION_SEARCH_FILE_BYTES, REGION_SEARCH_MAX_FILES, REGION_SEARCH_MIN_EDGE, REGION_SEARCH_TOTAL_BYTES,
    type RegionBox, type RegionSearchImage } from '../../../../packages/comparison/image-region-search.mts';
  import type { ImageDimensions } from '../../../../packages/evidence/image-regions.mts';
  import ArtifactPreview from './ArtifactPreview.svelte';
  import RegionLeadReview from './RegionLeadReview.svelte';
  import ComparisonFrame from './ComparisonFrame.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import LocalFileInput from './LocalFileInput.svelte';

  let { cases, visibleFiles }: { cases: readonly CaseRecord[]; visibleFiles: readonly GalleryFile[] } = $props();
  let reference = $state.raw<File | null>(null), dimensions = $state.raw<ImageDimensions | null>(null);
  let region = $state<Partial<RegionBox>>({});
  let masks = $state<Partial<RegionBox>[]>([]);
  let drawing = $state(-1);
  const outlines = $derived([region, ...masks].flatMap(({ x, y, width, height }, index) =>
    x !== undefined && y !== undefined && width !== undefined && height !== undefined
      ? [{ x, y, width, height, kind: index === 0 ? 'outline' as const : 'redact' as const }] : []));
  let refs = $state.raw<readonly GalleryFileReference[]>([]);
  let busy = $state(false), error = $state(''), referenceError = $state('');
  let result = $state.raw<LocalRegionSearchResult | null>(null), searchedRegion = $state.raw<RegionBox | null>(null);
  let feedback = $state<HTMLElement>();
  let controller: AbortController | null = null;
  let referenceGeneration = 0;
  const selected = $derived(refs.map(ref => resolveGalleryFile(cases, ref)));
  const signature = $derived(gallerySelectionSignature(cases, refs));
  const choices = $derived([...new Map([...selected.filter(file => file !== null), ...visibleFiles].map(file => [file.key, file])).values()]);
  const byteCount = $derived((reference?.size ?? 0) + selected.reduce((sum, file) => sum + (file?.attachment.byteLength ?? 0), 0));
  const regionFields = [
    { key: 'x', label: 'Left (px)' }, { key: 'y', label: 'Top (px)' },
    { key: 'width', label: 'Width (px)' }, { key: 'height', label: 'Height (px)' },
  ] as const;
  const states = { no_lead: 'No distinct lead in the searched regions', ambiguous: 'Repeated or ambiguous pattern', undersampled: 'Region too small at the supported search scales',
    unavailable: 'Original pixels unavailable', lead: 'Visual lead' };

  function invalidate() { controller?.abort(); controller = null; busy = false; result = null; searchedRegion = null; error = ''; }
  $effect(() => { signature; untrack(invalidate); });
  onDestroy(() => { referenceGeneration++; invalidate(); });
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (scope.workspaceId !== next.workspaceId || scope.generation !== next.generation) {
        reference = null; masks = []; drawing = -1; region = {}; dimensions = null; refs = []; referenceGeneration++; invalidate();
      }
      scope = next;
    });
  });
  async function inspectReference(file: File | null) {
    invalidate(); dimensions = null; region = {}; drawing = -1; masks = []; referenceError = '';
    const generation = ++referenceGeneration;
    if (!file) return;
    try {
      const size = await readSearchPngSize(file);
      if (referenceGeneration !== generation) return;
      dimensions = size;
      region = { x: 0, y: 0, width: size.width, height: size.height };
    } catch (cause) {
      if (referenceGeneration === generation) referenceError = cause instanceof Error ? cause.message : 'The screenshot could not be read.';
    }
  }
  function sameRef(a: GalleryFileReference, b: GalleryFileReference) { return a.caseId === b.caseId && a.attachmentId === b.attachmentId; }
  function checked(file: GalleryFile) { return refs.some(ref => sameRef(file.reference, ref)); }
  function select(file: GalleryFile) {
    if (checked(file)) refs = refs.filter(ref => !sameRef(file.reference, ref));
    else if (refs.length < REGION_SEARCH_MAX_FILES && file.attachment.byteLength <= REGION_SEARCH_FILE_BYTES) refs = [...refs, file.reference];
  }
  function chooseRegion(value: RegionBox) {
    invalidate();
    if (drawing < 0) region = value;
    else masks[drawing] = value;
  }
  function destination(file: GalleryFile) {
    const record = cases.find(item => item.id === file.reference.caseId);
    if (!record) return null;
    const { snapshot } = currentCaseEvidence(record);
    const host = snapshot && observedDestinationHostname(snapshot.httpFinalOrigin);
    return snapshot && host ? { source: caseSnapshotObservedHost(record.domain, snapshot), host, at: snapshot.capturedAt } : null;
  }
  function describe(box: RegionBox) { return box.width + ' × ' + box.height + ' px · left ' + box.x + ', top ' + box.y; }
  function renderCrop(node: HTMLCanvasElement, value: RegionSearchImage) {
    node.width = value.width; node.height = value.height;
    node.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(value.pixels), value.width, value.height), 0, 0);
  }
  async function search() {
    if (busy || !reference || !dimensions || !refs.length || signature === null || byteCount > REGION_SEARCH_TOTAL_BYTES) return;
    const { x, y, width, height } = region;
    if (x === undefined || y === undefined || width === undefined || height === undefined || ![x, y, width, height].every(Number.isSafeInteger)
      || x < 0 || y < 0 || width < REGION_SEARCH_MIN_EDGE || height < REGION_SEARCH_MIN_EDGE || x + width > dimensions.width || y + height > dimensions.height) {
      error = 'Choose a rectangle inside the screenshot, at least 32 × 32 pixels.'; return;
    }
    const box = { x, y, width, height };
    const excluded = outlines.filter(item => item.kind === 'redact');
    if (excluded.length !== masks.length || excluded.some(mask => ![mask.x, mask.y, mask.width, mask.height].every(Number.isSafeInteger)
      || mask.x < x || mask.y < y || mask.width < 1 || mask.height < 1
      || mask.x + mask.width > x + width || mask.y + mask.height > y + height)) {
      error = 'Set each mask inside the search rectangle or remove it.'; return;
    }
    const scope = captureConsoleReferenceScope(), expected = signature;
    if (scope.workspaceId === null) return;
    invalidate();
    const current = new AbortController();
    controller = current; busy = true;
    const owns = () => {
      const now = captureConsoleReferenceScope();
      return controller === current && signature === expected && scope.workspaceId === now.workspaceId && scope.generation === now.generation;
    };
    try {
      const attachments = selected.flatMap(choice => choice ? [choice.attachment] : []);
      if (attachments.length !== refs.length) return;
      let candidates: (Blob | null)[];
      try {
        candidates = (await readSelectedCaseFileBodies(attachments)).map(item => item?.file ?? null);
      } catch {
        // Isolate an integrity failure without reopening other files on the
        // normal path. Missing bodies already have per-file results.
        candidates = [];
        for (const attachment of attachments) {
          if (!owns()) return;
          try { candidates.push((await readSelectedCaseFileBodies([attachment]))[0]?.file ?? null); }
          catch { candidates.push(null); }
        }
      }
      if (!owns()) return;
      const next = await runInvestigationPackageWorker('regionSearch', { reference, candidates, region: box, masks: excluded }, { signal: current.signal });
      if (owns()) {
        if (next.state === 'searched' && next.candidates.length !== candidates.length) throw new TypeError('Search results could not be matched to their selected files.');
        searchedRegion = box; result = next;
        await tick(); if (owns()) feedback?.focus();
      }
    } catch (cause) {
      if (owns()) error = cause instanceof Error ? cause.message : 'The selected files could not be searched.';
    } finally { if (controller === current) { controller = null; busy = false; } }
  }
</script>

<section class="region-search" aria-label="Screenshot region search">
  <p>Choose a distinctive area from a local screenshot, then select which retained images to search. The rest of the gallery isn’t opened.</p>
  <LocalFileInput label="Screenshot to search from" bind:file={reference} onselect={inspectReference} accept=".png,image/png" maximumBytes={REGION_SEARCH_FILE_BYTES} />
  {#if referenceError}<p role="alert">{referenceError}</p>{/if}
  {#if reference && dimensions}
    <ArtifactPreview file={reference} mediaType="image/png" label="Selected screenshot" focusOnReady={false}
      onselect={chooseRegion} regions={outlines} />
    <fieldset><legend>Search rectangle</legend>
      <div class="region-fields">{#each regionFields as field (field.key)}
        <label>{field.label}<input type="number" min={field.key === 'x' || field.key === 'y' ? 0 : REGION_SEARCH_MIN_EDGE} step="1"
          bind:value={region[field.key]} oninput={invalidate} /></label>
      {/each}</div>
    </fieldset>
    <details ontoggle={event => { if (!event.currentTarget.open) drawing = -1; }}>
      <summary>Compare without a logo or shared component</summary>
      <p>Mask up to four areas inside the search rectangle. Use screenshot coordinates or draw the selected rectangle. This does not redact the images.</p>
      {#if masks.length}
        <label><input type="radio" name="drawing" bind:group={drawing} value={-1} /> Draw search rectangle</label>
      {/if}
      {#each masks as mask, i (i)}
        <fieldset><legend>Mask {i + 1}</legend>
          <label><input type="radio" name="drawing" bind:group={drawing} value={i} /> Draw mask {i + 1}</label>
          <div class="region-fields">{#each regionFields as field (field.key)}
            <label>{field.label}<input type="number" min={field.key === 'x' || field.key === 'y' ? 0 : 1}
              step="1" bind:value={mask[field.key]} oninput={invalidate} /></label>
          {/each}</div>
          <button class="btn" onclick={() => { masks.splice(i, 1); drawing = -1; invalidate(); }}>Remove mask {i + 1}</button>
        </fieldset>
      {/each}
      <button class="btn" disabled={masks.length >= MAX_REGION_MASKS} onclick={() => {
        invalidate(); drawing = masks.length; masks.push({});
      }}>Add mask</button>
    </details>
  {/if}
  <fieldset>
    <legend>Retained PNGs to search · {refs.length} of {REGION_SEARCH_MAX_FILES} selected</legend>
    <p>Use the gallery filter or pagination to find a file. Your selections carry across pages.</p>
    {#each choices as file (file.key)}
      <label class="choice"><input type="checkbox" checked={checked(file)} onchange={() => select(file)}
        disabled={!checked(file) && (refs.length >= REGION_SEARCH_MAX_FILES || file.attachment.byteLength > REGION_SEARCH_FILE_BYTES)} />
        <span>{file.attachment.fileName} · {file.caseTitle} · {file.caseNumber}<small>File reference {file.attachment.id}{#if file.attachment.byteLength > REGION_SEARCH_FILE_BYTES} · Over 8 MiB{/if}</small></span>
      </label>
    {:else}<p>No PNG references on this page.</p>{/each}
    {#if signature === null}<p role="status">A selected reference is no longer available. Clear the selection and choose current references.</p>{/if}
    {#if refs.length}<button class="btn" onclick={() => { refs = []; }}>Clear selected references</button>{/if}
  </fieldset>
  {#if byteCount > REGION_SEARCH_TOTAL_BYTES}<p role="status">Choose a smaller selection to stay within 32 MiB total.</p>{/if}
  <div class="actions">
    <button class="btn" onclick={() => void search()} disabled={busy || !reference || !dimensions || !refs.length || signature === null || byteCount > REGION_SEARCH_TOTAL_BYTES}>Search selected images</button>
    {#if busy}<button class="btn" onclick={invalidate}>Cancel search</button><span role="status">Searching selected images locally…</span>{/if}
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <h4 tabindex="-1" bind:this={feedback}>Screenshot search results</h4>
    {#if result.state === 'insufficient_detail'}
      <p>The selected region doesn’t have enough distinctive detail. Try a larger area with several visible features.</p>
    {:else}
      {const searchResult = $derived(result)}
      <p>Similarity within these images is a lead, not proof of copying or common control. Other sizes or appearances may not be found.</p>
      {#if searchResult.masked === null}
        <p>Not enough detail remained after masking. Only the full crop is ranked.</p>
      {:else if searchResult.masked}
        <p>Direct matches with masks applied come first. The previews still show the full pixels.</p>
      {/if}
      <ol>
        {#each rankRegionCandidates(searchResult) as { original, index, match } (index)}
          {const file = $derived(selected[index])}
          {#if file}
            {const context = $derived(destination(file))}
            <li>
              {#if searchResult.masked}
                <p>Full crop: {states[original.state]}{original.state === 'lead' ? ' · ' + describe(original.region) : ''}</p>
                Masked:
              {/if}
              <strong>{states[match.state]}</strong> · <a href={'/cases?case=' + encodeURIComponent(file.reference.caseId)}>{file.caseTitle} · {file.caseNumber}</a> · {file.attachment.fileName}
              <p>Separate Case evidence: {#if context}{context.source} led to {context.host} · <EvidenceTimestamp value={context.at} label="observation time" unavailable="Time not recorded" />{:else}no distinct destination observation available{/if}</p>
              {#if match.state === 'lead' && searchedRegion}
                <ComparisonFrame>
                  {#snippet header()}<h5>Matched regions</h5>{/snippet}
                  {#snippet left()}<figure><div role="img" aria-label="Selected area of the query screenshot"><canvas aria-hidden="true" {@attach node => renderCrop(node, searchResult.reference)}></canvas></div><figcaption>Selected screenshot · {describe(searchedRegion!)}</figcaption></figure>{/snippet}
                  {#snippet right()}<figure><div role="img" aria-label="Similar area of the retained image"><canvas aria-hidden="true" {@attach node => renderCrop(node, match.preview)}></canvas></div><figcaption>Retained file · {describe(match.region)}</figcaption></figure>{/snippet}
                  {#snippet children()}<p>Verified file bytes · {file.attachment.source ?? 'Source not declared'} · <EvidenceTimestamp value={file.attachment.observedAt} label="observation time" unavailable="Time not recorded" /></p>{/snippet}
                </ComparisonFrame>
              {/if}
            </li>
          {/if}
        {/each}
      </ol>
      {#key searchResult}
        <RegionLeadReview result={searchResult} names={selected.map(file => file?.attachment.fileName ?? 'Unavailable')} />
      {/key}
    {/if}
  {/if}
</section>

<style>
  .region-search{display:grid;gap:12px;min-width:0;overflow-wrap:anywhere}
  p,h4,h5,figure{margin:0}
  fieldset{min-width:0;border:1px solid var(--border);border-radius:var(--radius-sm);padding:10px}
  .region-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(96px,100%),1fr));gap:8px}
  .region-fields label{display:grid;gap:4px;min-width:0}
  .region-fields input{width:100%;min-width:0}
  .choice{display:flex;align-items:center;gap:8px;min-height:44px;font-size:var(--text-sm)}
  .choice small{display:block;color:var(--muted)}
  .actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  ol{display:grid;gap:14px;padding-left:1.5rem;margin:0}
  li{padding-bottom:10px;border-bottom:1px solid var(--border)}
  canvas{display:block;max-width:100%;height:auto;border:1px solid var(--border);margin-bottom:4px}
  figcaption{font-size:var(--text-xs)}
  @media print{.region-search{display:none}}
</style>
