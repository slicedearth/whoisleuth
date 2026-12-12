<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import LocalFileInput from './LocalFileInput.svelte';
  import LookupPageComparison from './LookupPageComparison.svelte';
  import { buildLookupPageComparisonDisplay } from '#lib/analysis/lookup-page-network-display.ts';
  import { parseLookupHttpResponse, type JsonObject } from '../../../../lib/lookup-response-contract.mts';
  import { compareWithSelectedReference } from '../../../../packages/comparison/page-reference-comparison.mts';
  import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
  import { LOOKUP_EVIDENCE_SCHEMA, LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS, LOOKUP_EVIDENCE_PORTABLE_MAX_DEPTH,
    LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES } from '../../../../packages/contracts/lookup-evidence.mts';
  import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, parseLookupEvidenceReplay } from '../../../../lib/lookup-evidence-replay.mts';
  import { lookupInspectedPageOrigin } from '../../../../packages/evidence/lookup-target.mts';
  import { scanBoundedJson } from '../../../../packages/analysis/bounded-json.mts';

  // The current Lookup's page evidence, compared with one saved Lookup the analyst selects. Nothing is fetched or saved.
  let { domain, availability }: { domain: string; availability: Record<string, unknown> } = $props();
  const MAX_REFERENCE_BYTES = LOOKUP_EVIDENCE_REPLAY_MAX_BYTES;
  const id = $props.id();
  let file = $state<File | null>(null), busy = $state(false), error = $state('');
  type ReferenceKind = 'exported_evidence' | 'raw_response';
  let result = $state.raw<{ digest: string; referenceDomain: string; referenceOrigin: string | null; kind: ReferenceKind; schemaVersion: number | null; pageQuality: string | null;
    outcome: ReturnType<typeof compareWithSelectedReference> } | null>(null);
  let resultHeading = $state<HTMLElement>();
  let revision = 0;
  onDestroy(() => { revision++; });
  const DESTINATION = { external: 'declares an external form destination', not_external: 'no external form destination observed', unknown: 'not established' } as const;
  const currentOrigin = $derived(lookupInspectedPageOrigin(availability.http)?.origin);

  function clear() { revision++; busy = false; error = ''; result = null; }
  async function compare() {
    if (!file || busy) return;
    clear();
    const token = revision, selected = file;
    busy = true;
    let bytes: Uint8Array | undefined;
    try {
      if (!selected.size || selected.size > MAX_REFERENCE_BYTES) throw new TypeError('Choose a non-empty saved Lookup within the byte limit.');
      bytes = new Uint8Array(await selected.arrayBuffer());
      const serialised = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      scanBoundedJson(serialised, { maximumDepth: LOOKUP_EVIDENCE_PORTABLE_MAX_DEPTH,
        maximumKeys: LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES, maximumValues: LOOKUP_EVIDENCE_PORTABLE_MAX_ENTRIES,
        maximumContainerItems: LOOKUP_EVIDENCE_PORTABLE_MAX_ARRAY_ITEMS });
      const document = JSON.parse(serialised) as unknown;
      const digest = await sha256ArtifactBytes(bytes);
      let next: NonNullable<typeof result>;
      if (document && typeof document === 'object' && (document as { schema?: unknown }).schema === LOOKUP_EVIDENCE_SCHEMA) {
        // The product's own evidence download: read only through the validated replay projection.
        const replay = await parseLookupEvidenceReplay(bytes, { includePageComparison: true });
        const material = replay.pageComparisonMaterial;
        if (!material || replay.targetType !== 'domain') throw new TypeError('The selected evidence file is not a domain Lookup.');
        next = { digest, referenceDomain: material.hostname ?? '', referenceOrigin: replay.pageResponseOrigin ?? null,
          kind: 'exported_evidence', schemaVersion: replay.schemaVersion,
          pageQuality: replay.webCollection?.page ?? null,
          outcome: compareWithSelectedReference({ reference: material, observed: { domain, availability } }) };
      } else {
        // A raw Lookup response is validated by the response contract and labelled as such.
        const parsed = parseLookupHttpResponse(document);
        if (!parsed.ok || parsed.value.type !== 'domain') throw new TypeError('Choose a Lookup evidence download or a raw domain Lookup response from this application.');
        const referenceAvailability = (parsed.value.availability ?? {}) as Record<string, unknown>;
        const referenceDomain = String(referenceAvailability.observationHostname ?? referenceAvailability.domain ?? parsed.value.registrableDomain ?? '');
        const quality = referenceAvailability.webCollectionQuality as { page?: unknown } | undefined;
        next = { digest, referenceDomain, referenceOrigin: lookupInspectedPageOrigin(referenceAvailability.http)?.origin ?? null,
          kind: 'raw_response', schemaVersion: null, pageQuality: typeof quality?.page === 'string' ? quality.page : null,
          outcome: compareWithSelectedReference({ reference: { domain: referenceDomain, availability: referenceAvailability }, observed: { domain, availability } }) };
      }
      if (revision !== token) return;
      result = next;
      await tick();
      resultHeading?.focus();
    } catch (cause) {
      if (revision === token) error = cause instanceof SyntaxError ? 'The selected file is not readable JSON.' : cause instanceof Error ? cause.message : 'The selected Lookup could not be compared.';
    } finally {
      bytes?.fill(0);
      if (revision === token) busy = false;
    }
  }
  function returnToPage() {
    const target = document.getElementById('evidence-page');
    target?.scrollIntoView({ block: 'start' });
    target?.querySelector<HTMLElement>('summary, h4, [tabindex]')?.focus();
  }
  const display = $derived(result?.outcome.state === 'compared' ? buildLookupPageComparisonDisplay(result.outcome.comparison as unknown as JsonObject) : null);
</script>

<section class="reference-comparison evidence-card card" aria-labelledby={`${id}-title`}>
  <h4 id={`${id}-title`}>Compare with a saved Lookup</h4>
  <p class="note">Choose a Lookup evidence download (or a raw Lookup response) you saved earlier, such as a known page, to compare page text, structure, forms and favicon with this capture. The file stays in this browser.</p>
  <form onsubmit={event => { event.preventDefault(); void compare(); }}>
    <LocalFileInput label="Select a saved Lookup JSON" accept=".json,application/json" maximumBytes={MAX_REFERENCE_BYTES} bind:file onselect={clear} />
    <button class="btn" type="submit" disabled={!file || busy}>{busy ? 'Reading selected file…' : 'Compare with selected Lookup'}</button>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <div class="result" tabindex="-1" bind:this={resultHeading} aria-label="Selected reference comparison">
      <p role="status">Reference request: {result.referenceDomain || 'host not retained'} · selected file <code>{result.digest}</code></p>
      <p class="note">Inspected page origins: reference <code>{result.referenceOrigin ?? 'not retained'}</code> · this Lookup <code>{currentOrigin ?? 'not retained'}</code></p>
      <p class="note">{result.kind === 'exported_evidence' ? `Exported Lookup evidence (schema version ${result.schemaVersion}), read through the validated replay projection` : 'Raw Lookup response, validated by the Lookup response contract'} · page collection {result.pageQuality ?? 'not recorded'}</p>
      {#if result.outcome.state === 'not_comparable'}
        <p>{result.outcome.reason}</p>
      {:else if display}
        <dl class="destinations">
          <div><dt>Form destination</dt><dd>Reference: {DESTINATION[result.outcome.destinations.reference]} · this page: {DESTINATION[result.outcome.destinations.observed]}</dd></div>
          <div><dt>Destination comparison</dt><dd>{result.outcome.destinations.detail}</dd></div>
        </dl>
        <LookupPageComparison comparison={display} unavailable={false} eyebrow="Selected reference" title="Page comparison with the selected Lookup" headingId={`${id}-grid`}
          context={`Comparing this capture with ${display.referenceDomain}, observed ${display.referenceObservedLabel}, from the selected file.`} />
        <ul class="limits">{#each result.outcome.limitations as limitation}<li>{limitation}</li>{/each}</ul>
      {/if}
      <button class="btn" type="button" onclick={returnToPage}>Return to page evidence</button>
    </div>
  {/if}
</section>

<style>
  .reference-comparison,.reference-comparison form,.result{display:grid;gap:10px;min-width:0;overflow-wrap:anywhere}
  .evidence-card{padding:var(--card-pad)}
  h4,p,dl,dd,ul{margin:0}
  .note,.limits{color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .limits{padding-inline-start:1.2rem}
  .destinations{display:grid;gap:6px;font-size:var(--text-xs)}
  dt{font-weight:600}
  code{overflow-wrap:anywhere}
  .result:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
  button{justify-self:start}
</style>
