<script module lang="ts">
  import PublisherValidity from '#lib/components/PublisherValidity.svelte';
  import type { ExternalFindingsDocument } from '#lib/analysis/external-findings-import.ts';
  import type { ExternalIntelligencePreview } from '#lib/analysis/external-intelligence-import.ts';

  export type ExternalImportPreview =
    | Readonly<{ kind: 'findings'; document: ExternalFindingsDocument }>
    | Readonly<{ kind: 'intelligence'; document: ExternalIntelligencePreview }>;
</script>

<script lang="ts">
  import Pagination from './Pagination.svelte';
  import ImportedFindingExplanation from './ImportedFindingExplanation.svelte';
  import type { SelectedFindingOriginal } from '#lib/analysis/selected-finding-original.ts';
  import { externalFindingCaseProjection } from '#lib/analysis/external-findings-import.ts';
  import { externalIntelligenceAssertionContent } from '#lib/analysis/external-intelligence-import.ts';
  import type { ExternalFindingConversionReport } from '#lib/analysis/external-findings-converters.ts';
  import type { CaseRecord } from '#lib/analysis/case-model.ts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  let { preview, selectedOriginal = null, conversionReport, cases, applying, onimport, oncancel }: {
    preview: ExternalImportPreview;
    selectedOriginal?: SelectedFindingOriginal | null;
    conversionReport: ExternalFindingConversionReport | null;
    cases: readonly CaseRecord[];
    applying: boolean;
    onimport: (selected: ExternalImportPreview, targetCaseId: string) => void | Promise<void>;
    oncancel: () => void;
  } = $props();

  const PAGE_SIZE = 10;
  let page = $state(1);
  let diagnosticPage = $state(1);
  let relationshipPage = $state(1);
  let sightingPage = $state(1);
  let excluded = $state<number[]>([]);
  let targetCaseId = $state('');
  const findings = $derived(preview.kind === 'findings' ? preview.document : null);
  const intelligence = $derived(preview.kind === 'intelligence' ? preview.document : null);
  const total = $derived(findings?.findings.length ?? intelligence?.items.length ?? 0);
  const selectedCount = $derived(total - excluded.length);
  const pageCount = $derived(Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const offset = $derived((page - 1) * PAGE_SIZE);
  const noun = $derived(findings ? 'finding' : 'claim');
  const domains = $derived(new Set(findings?.findings.map((finding) => finding.domain)).size);
  const diagnostics = $derived(intelligence
    ? [...intelligence.conflicts, ...intelligence.exclusions].map((item) => ({ label: item.type, reference: item.externalId, reason: item.reason }))
    : (conversionReport?.exclusions ?? []).map((item) => ({ label: `Row ${item.row}`, reference: null, reason: item.reason })));
  const diagnosticPageCount = $derived(Math.max(1, Math.ceil(diagnostics.length / PAGE_SIZE)));
  const inspection = $derived(intelligence?.sourceInspection);
  const mispSightings = $derived(inspection?.mispSightings);
  // Earlier imports stay as recorded; the analyst decides what a withdrawal means for them.
  const withdrawnInTarget = $derived(intelligence && targetCaseId
    ? (cases.find((record) => record.id === targetCaseId)?.assertions ?? []).filter((assertion) =>
      assertion.provenance?.externalId && intelligence.withdrawnExternalIds.includes(assertion.provenance.externalId)).length
    : 0);

  function select(index: number, included: boolean) {
    if (applying) return;
    excluded = included ? excluded.filter((value) => value !== index) : [...new Set([...excluded, index])];
  }

  function importSelection() {
    if (applying || !selectedCount) return;
    const selected: ExternalImportPreview = preview.kind === 'findings'
      ? { kind: 'findings', document: { ...preview.document, findings: preview.document.findings.filter((_, index) => !excluded.includes(index)) } }
      : { kind: 'intelligence', document: { ...preview.document, items: preview.document.items.filter((_, index) => !excluded.includes(index)) } };
    void onimport(selected, targetCaseId);
  }

  function countLabel(count: number, singular: string) { return `${count} ${singular}${count === 1 ? '' : 's'}`; }
</script>

<section class="import-review" aria-label="Import content review" aria-busy={applying}>
  <header>
    <div><p class="eyebrow">Format-checked {findings ? 'findings' : intelligence?.format.toUpperCase()} preview</p><h3>{findings?.source.name ?? intelligence?.sourceName}</h3></div>
    <span>{countLabel(total, noun)}{findings ? ` · ${countLabel(domains, 'domain')}` : ` · ${countLabel(intelligence?.exclusions.length ?? 0, 'exclusion')}`}</span>
  </header>
  {#if conversionReport}
    <p class="metrics" role="group" aria-label="Observation conversion summary">{conversionReport.accepted} accepted · {conversionReport.rejected} rejected · {conversionReport.duplicates} duplicate · truncation {conversionReport.truncated ? 'reached' : 'not reached'}</p>
  {:else if intelligence}
    <p class="metrics" role="group" aria-label="External intelligence normalisation summary">{total} accepted · {intelligence.duplicatesSkipped} duplicate · {intelligence.conflicts.length} conflict · {intelligence.exclusions.length} excluded</p>
    {#if intelligence.truncated}<p class="warning">Partial source preview: an object, exclusion or claim bound was reached.</p>{/if}
    {#if intelligence.limitations.length}<ul class="limitations">{#each intelligence.limitations as limitation}<li>{limitation}</li>{/each}</ul>{/if}
  {/if}
  {#if inspection}
    <details aria-label="Interchange source structure">
      <summary>Source objects, relationships and transformations</summary>
      <p>{inspection.objectCount} source objects or attributes; {inspection.objectTypes.map(row => `${row.count} ${row.type}`).join(' · ')}.</p>
      <p>Source SHA-256: <code>{intelligence?.sourceDigestSha256}</code></p>
      <ul class="limitations">{#each inspection.transformations as detail}<li>{detail}</li>{/each}</ul>
      {#if inspection.relationships.length}
        <h4>Relationships — preview only, not imported</h4>
        <ol class="diagnostic-list" start={(relationshipPage - 1) * PAGE_SIZE + 1}>
          {#each inspection.relationships.slice((relationshipPage - 1) * PAGE_SIZE, relationshipPage * PAGE_SIZE) as relationship}
            <li><strong>{relationship.type ?? 'Relationship type unavailable'}</strong>
              <p>From <code>{relationship.source ?? 'unknown'}</code> · {relationship.sourceState}</p>
              <p>To <code>{relationship.target ?? 'unknown'}</code> · {relationship.targetState}</p>
              <p>{relationship.createdAt ? `Created ${relationship.createdAt}` : 'Creation time unavailable'}{relationship.modifiedAt ? ` · modified ${relationship.modifiedAt}` : ''}</p>
              {#if relationship.markings.length}<p>Marking references: {relationship.markings.join(', ')}</p>{/if}
            </li>
          {/each}
        </ol>
        <Pagination currentPage={relationshipPage} pageCount={Math.ceil(inspection.relationships.length / PAGE_SIZE)} setPage={(next) => { relationshipPage = next; }} ariaLabel="Source relationship pages" />
      {:else}<p>No supported relationship structure is present in this preview.</p>{/if}
      {#if inspection.omittedRelationships}<p class="warning">{inspection.omittedRelationships} additional source relationships exceed the preview bound.</p>{/if}
    </details>
  {/if}
  {#if mispSightings?.notes.length}
    <details>
      <summary>MISP false-positive and expiry reports ({mispSightings.notes.length})</summary>
      <p>These are source reports about the listed attributes, not a safety verdict or a withdrawal. They are not retained on import.</p>
      <ul class="diagnostic-list">
        {#each mispSightings.notes.slice((sightingPage - 1) * PAGE_SIZE, sightingPage * PAGE_SIZE) as note}
          <li><strong>{note.kind === 'false_positive' ? 'Reported false positive' : 'Declared expiry'}</strong>
            <p>{note.organisation ?? 'Organisation not declared'} · {formatEvidenceDate(note.time)}</p>
            <p>Attribute <code>{note.attributeId}</code></p></li>
        {/each}
      </ul>
      {#if mispSightings.omitted}<p>Additional sighting entries not shown: {mispSightings.omitted}.</p>{/if}
      <Pagination currentPage={sightingPage} pageCount={Math.ceil(mispSightings.notes.length / PAGE_SIZE)} setPage={(next) => { sightingPage = next; }} ariaLabel="MISP sighting report pages" />
    </details>
  {/if}
  <div class="selection">
    <p role="status" aria-live="polite">{selectedCount} of {total} {noun}{total === 1 ? '' : 's'} selected</p>
    <button type="button" class="btn small" disabled={applying || selectedCount === total} onclick={() => { excluded = []; }}>Select all {noun}s</button>
    <button type="button" class="btn small" disabled={applying || !selectedCount} onclick={() => { excluded = Array.from({ length: total }, (_, index) => index); }}>Clear selection</button>
  </div>
  <p class="note">Review the normalised Case fields to save. IDs, import times and evidence links are assigned on save; duplicate and capacity checks use the latest stored Cases.</p>
  <ul class="records">
    {#if findings}
      {#each findings.findings.slice(offset, offset + PAGE_SIZE) as finding, localIndex (offset + localIndex)}
        {@const index = offset + localIndex}
        {@const projection = externalFindingCaseProjection(finding, findings.source)}
        <li>
          <label class="record-selection"><input type="checkbox" checked={!excluded.includes(index)} disabled={applying} onchange={(event) => select(index, event.currentTarget.checked)} aria-label={`Include finding ${index + 1}: ${finding.domain}`}><strong>{finding.domain}</strong></label>
          <p class="metadata">{finding.category} · {finding.evidenceClass.replaceAll('_', ' ')} · {finding.completeness}</p>
          <p>{finding.summary}</p>
          <p class="metadata">Observed <time datetime={finding.observedAt}>{finding.observedAt}</time></p>
          <p class="metadata">Retained observation hostname: {projection.evidencePin.observationHostname ?? 'Unknown'} · Retained completeness: {projection.evidencePin.completeness} · Storage truncation: {projection.evidencePin.truncated === true ? 'yes' : projection.evidencePin.truncated === false ? 'no' : 'unknown'}</p>
          {#if projection.evidencePin.limitations.length}<details><summary>Retained caveats for finding {index + 1}</summary><ul class="limitations">{#each projection.evidencePin.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>{/if}
          {#if projection.shortenedFields.length || projection.omittedLimitations}<p class="warning">{projection.shortenedFields.length ? `Shortened Case fields: ${projection.shortenedFields.join(', ')}. ` : ''}{projection.omittedLimitations ? `${projection.omittedLimitations} supplied limitations are omitted with a retained notice. ` : ''}Review the retained fields.</p>{/if}
          <ImportedFindingExplanation {finding} document={findings} {selectedOriginal} source={findings.source} {projection} number={index + 1} />
          <details>
            <summary>Retained fields for finding {index + 1}</summary>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named scroll region provides keyboard access to every retained field -->
            <div class="retained-fields" role="region" tabindex="0" aria-label={`Retained Case fields for finding ${index + 1}`}><pre>{JSON.stringify({ evidencePin: projection.evidencePin, sighting: projection.sighting }, null, 2)}</pre></div>
          </details>
          <details>
            <summary>Accepted source fields for finding {index + 1}</summary>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named scroll region provides keyboard access to every accepted field -->
            <div class="retained-fields" role="region" tabindex="0" aria-label={`Accepted source fields for finding ${index + 1}`}><pre>{JSON.stringify({ source: findings.source, finding }, null, 2)}</pre></div>
          </details>
        </li>
      {/each}
    {:else if intelligence}
      {#each intelligence.items.slice(offset, offset + PAGE_SIZE) as item, localIndex (item.key)}
        {@const index = offset + localIndex}
        <li>
          <label class="record-selection"><input type="checkbox" checked={!excluded.includes(index)} disabled={applying} onchange={(event) => select(index, event.currentTarget.checked)} aria-label={`Include claim ${index + 1}: ${item.entityValue}`}><strong>{item.entityValue}</strong></label>
          <p class="metadata">{item.entityType} · {item.claimType}{item.confidence === null ? '' : ` · confidence ${item.confidence}`}</p>
          <p>{item.publisher ?? intelligence.publisher ?? 'Publisher not declared'}{item.markings.length ? ` · ${item.markings.join(', ')}` : ''}</p>
          <p class="metadata">{item.observedAt ? `Observed ${item.observedAt}` : 'Observation time not declared'}{item.createdAt ? ` · created ${item.createdAt}` : ''}{item.modifiedAt ? ` · modified ${item.modifiedAt}` : ''}</p>
          {#if item.publisherValidity}<p class="metadata"><PublisherValidity validity={item.publisherValidity} /></p>{/if}
          <details>
            <summary>Retained fields for claim {index + 1}</summary>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named scroll region provides keyboard access to every retained field -->
            <div class="retained-fields" role="region" tabindex="0" aria-label={`Retained Case fields for claim ${index + 1}`}><pre>{JSON.stringify(externalIntelligenceAssertionContent(item, intelligence), null, 2)}</pre></div>
          </details>
        </li>
      {/each}
    {/if}
  </ul>
  <p class="note">Showing {total ? offset + 1 : 0}–{Math.min(offset + PAGE_SIZE, total)} of {total} accepted {noun}s. Selection applies across pages.</p>
  <Pagination currentPage={page} {pageCount} setPage={(next) => { page = next; }} ariaLabel="Import preview pages" />
  {#if diagnostics.length}
    <details class="diagnostics"><summary>{findings ? 'Review conversion exclusions' : 'Review conflicts and exclusions'} ({diagnostics.length})</summary>
      <ul class="diagnostic-list">{#each diagnostics.slice((diagnosticPage - 1) * PAGE_SIZE, diagnosticPage * PAGE_SIZE) as item}<li><strong>{item.label}</strong>{#if item.reference}<span>{item.reference}</span>{/if}<p>{item.reason}</p></li>{/each}</ul>
      <Pagination currentPage={diagnosticPage} pageCount={diagnosticPageCount} setPage={(next) => { diagnosticPage = next; }} ariaLabel="Import diagnostic pages" />
    </details>
  {/if}
  {#if cases.length || intelligence}
    <label class="case-target">Merge into existing case<select bind:value={targetCaseId} disabled={applying || (!total && !intelligence?.withdrawnExternalIds.length)}><option value="">{findings?'Resolve by domain only when unambiguous':'Select a case'}</option>{#each cases as record}<option value={record.id}>{record.title || record.domain} · {record.domain} · Case …{caseNumber(record.id).slice(-8)}</option>{/each}</select></label>
    {#if findings}<p class="note">A selected Case accepts only findings for its registration domain or hostnames. Import separate domain groups separately when selecting an incident.</p>{/if}
    {#if !cases.length}<p class="warning">Open a Case before importing intelligence. Claims never create one automatically.</p>{/if}
    {#if withdrawnInTarget}<p class="warning" role="status">{withdrawnInTarget === 1 ? '1 assertion in this Case cites a source record' : `${withdrawnInTarget} assertions in this Case cite source records`} this file marks withdrawn. {withdrawnInTarget === 1 ? 'It is' : 'They are'} unchanged; review {withdrawnInTarget === 1 ? 'it' : 'them'} in the Case.</p>{/if}
  {/if}
  <div class="actions">
    <button class="primary" type="button" onclick={importSelection} disabled={applying || !selectedCount || (preview.kind === 'intelligence' && !targetCaseId)}>{applying ? (findings ? 'Importing…' : 'Merging…') : findings ? 'Import into cases' : 'Merge assertions into case'}</button>
    <button class="btn" type="button" onclick={oncancel} disabled={applying}>Cancel</button>
  </div>
</section>

<style>
  .import-review{display:grid;gap:12px;min-width:0}
  header{display:flex;flex-wrap:wrap;align-items:start;justify-content:space-between;gap:8px}
  h3{margin:0;font-size:var(--text-md);overflow-wrap:anywhere}
  header>span,.metadata,.metrics,.note{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  p{margin:0;overflow-wrap:anywhere;line-height:1.55}
  .selection,.actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  .selection p{flex:1 1 180px;font-size:var(--text-xs)}
  .records,.diagnostic-list,.limitations{margin:0;padding:0;list-style:none}
  .records{display:grid;gap:16px}
  .records>li{display:grid;gap:7px;min-width:0;padding-top:14px;border-top:1px solid var(--border)}
  .record-selection{display:flex;align-items:start;gap:9px;min-width:0;cursor:pointer}
  .record-selection input{flex:0 0 auto;width:18px;height:18px;margin:2px 0}
  .record-selection strong{overflow-wrap:anywhere}
  summary{cursor:pointer;min-height:30px;padding:4px 0;font-size:var(--text-xs)}
  summary:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
  .retained-fields{max-width:100%;max-height:28rem;margin:8px 0;overflow:auto;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--code-bg,var(--panel));color:var(--text)}
  .retained-fields:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  pre{margin:0;padding:10px;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--text-xs)/1.5 var(--mono)}
  .warning{color:var(--amber);font-size:var(--text-xs)}
  .limitations,.diagnostic-list{display:grid;gap:7px;min-width:0;overflow-wrap:anywhere;color:var(--muted);font-size:var(--text-xs)}
  .diagnostic-list li{padding:8px 0;border-bottom:1px solid var(--border);overflow-wrap:anywhere}
  .diagnostic-list span{display:block}
  .case-target{display:grid;gap:5px;max-width:480px;min-width:0;font-size:var(--text-xs)}
  .case-target select{min-width:0;max-width:100%}
  @media(max-width:680px){.actions button{flex:1 1 140px}}
</style>
