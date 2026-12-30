<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import { casePruningNotice } from '#lib/analysis/case-mutation-feedback.ts';
  import ExternalImportReview, { type ExternalImportPreview } from './ExternalImportReview.svelte';
  import { parseSelectedFindingJson, parseSelectedFindingCsv, type SelectedFindingOriginal } from '#lib/analysis/selected-finding-original.ts';
  import { parseSelectedWacz } from '#lib/analysis/selected-wacz-original.ts';
  import {
    EXTERNAL_FINDINGS_SCHEMA,
    MAX_EXTERNAL_FINDINGS_IMPORT_BYTES,
  } from '../../../../packages/contracts/external-observation-interchange.mts';
  import {
    importExternalFindings,
    importExternalFindingsIntoCase,
    importExternalIntelligence,
    type CaseRecord,
  } from '../cases.ts';
  import {
    MAX_EXTERNAL_INTELLIGENCE_IMPORT_BYTES,
    parseExternalIntelligenceDocument,
  } from '../analysis/external-intelligence-import.ts';
  import { INFRASTRUCTURE_OBSERVATION_SCHEMA } from '../../../../packages/investigation/infrastructure-observation.mts';
  import { convertInfrastructureObservation } from '../../../../packages/interchange/external-findings-converters.mts';
  import { convertReconJsonl, RECON_JSONL_FORMATS, type ReconJsonlFormat } from '../../../../packages/interchange/recon-jsonl-import.mts';
  import {
    EXTERNAL_FINDING_ROWS_SCHEMA,
    CERTIFICATE_OBSERVATION_ROWS_SCHEMA,
    DNS_OBSERVATION_ROWS_SCHEMA,
    DOMAIN_OBSERVATION_ROWS_SCHEMA,
    convertExternalFindingRows,
    convertSupportedExternalFindings,
    type ExternalFindingConversionReport,
  } from '#lib/analysis/external-findings-converters.ts';
  import {
    WEB_CAPTURE_SUMMARY_SCHEMA,
    WEB_CAPTURE_MANIFEST_SCHEMA,
    parseWebCaptureManifest,
    parseWebCaptureSummary,
  } from '#lib/analysis/web-capture-import.ts';
  import {
    MAX_WARC_IMPORT_BYTES,
    parseWarcEvidenceArchive,
  } from '#lib/analysis/warc-evidence-import.ts';
  import {
    MAX_WACZ_IMPORT_BYTES,
  } from '#lib/analysis/wacz-evidence-import.ts';
  import { onDisclosureClose } from '#lib/disclosure-close.ts';

  let {
    cases,
    oncomplete,
    oncommitted,
    onmessage,
  }: {
    cases: readonly CaseRecord[];
    oncomplete: () => void | Promise<void>;
    oncommitted: (cases: CaseRecord[]) => void;
    onmessage: (message: string) => void;
  } = $props();

  let preview = $state.raw<ExternalImportPreview | null>(null);
  let selectedOriginal = $state.raw<SelectedFindingOriginal | null>(null);
  let open = $state(false);
  let disposed = false;
  let conversionReport = $state<ExternalFindingConversionReport | null>(null);
  let applying = $state(false);
  let parsing = $state(false);
  let jsonlProducer = $state<ReconJsonlFormat>('dnsx-jsonl');
  let selectionGeneration = 0;
  let fileInput: HTMLInputElement;

  function clearPreview() {
    selectionGeneration += 1;
    selectedOriginal?.dispose(); selectedOriginal = null;
    preview = null; conversionReport = null; parsing = false;
    if (fileInput) fileInput.value = '';
  }
  beforeNavigate(clearPreview);
  onDestroy(() => { disposed = true; clearPreview(); });
  onMount(() => {
    window.addEventListener('pagehide', clearPreview);
    return () => window.removeEventListener('pagehide', clearPreview);
  });

  async function reconcileCommitted(cases: CaseRecord[], success: string): Promise<void> {
    try {
      await oncomplete();
      onmessage(success);
    } catch {
      try {
        oncommitted(cases);
        onmessage(`${success} The import was saved, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.`);
      } catch {
        onmessage(`${success} The import was saved, but cases could not be reread or reconciled in the current view. Reload before importing another document.`);
      }
    }
  }


  async function sourceDigest(bytes: ArrayBuffer): Promise<string> {
    if (!globalThis.crypto?.subtle) throw new Error('Browser cryptography is unavailable for the required source-file digest.');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
  }

  async function selectFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    clearPreview();
    const generation = ++selectionGeneration;
    const owns = () => !disposed && open && generation === selectionGeneration;
    parsing = Boolean(file);
    if (!file) return;
    try {
      const wacz = file.name.toLowerCase().endsWith('.wacz') || file.type === 'application/wacz';
      if (wacz) {
        if (file.size > MAX_WACZ_IMPORT_BYTES) {
          throw new Error('Portable WACZ imports are limited to 8 MiB.');
        }
        const parsed = await parseSelectedWacz(await file.arrayBuffer(), file.name);
        if (!owns()) { parsed.original.dispose(); return; }
        const { report } = parsed;
        selectedOriginal = parsed.original;
        preview = { kind: 'findings', document: report.document };
        onmessage(`Validated ${report.accepted} portable WACZ finding${report.accepted === 1 ? '' : 's'} from ${report.warcResources} verified WARC resource${report.warcResources === 1 ? '' : 's'} and ${report.records} bounded record${report.records === 1 ? '' : 's'}; ${report.excluded} excluded. The package stayed local and only normalised page evidence is available for deliberate import.`);
        return;
      }
      const warc = file.name.toLowerCase().endsWith('.warc') || file.type === 'application/warc';
      if (warc) {
        if (file.size > MAX_WARC_IMPORT_BYTES) {
          throw new Error('Portable WARC imports are limited to 8 MiB.');
        }
        const report = await parseWarcEvidenceArchive(await file.arrayBuffer(), file.name);
        if (!owns()) return;
        preview = { kind: 'findings', document: report.document };
        onmessage(`Validated ${report.accepted} portable WARC finding${report.accepted === 1 ? '' : 's'} from ${report.records} bounded record${report.records === 1 ? '' : 's'}; ${report.excluded} excluded. The archive stayed local and only normalised page evidence is available for deliberate import.`);
        return;
      }
      if (file.size > MAX_EXTERNAL_INTELLIGENCE_IMPORT_BYTES) {
        throw new Error('External intelligence imports are limited to 512 KiB.');
      }
      const bytes = await file.arrayBuffer();
      if (!owns()) return;
      if (/\.(?:jsonl|ndjson)$/iu.test(file.name) || file.type === 'application/x-ndjson') {
        conversionReport = convertReconJsonl(new TextDecoder('utf-8', { fatal: true }).decode(bytes), jsonlProducer);
        preview = { kind: 'findings', document: conversionReport.document };
        onmessage(`Prepared ${conversionReport.accepted} findings from ${conversionReport.inputRows} supplied rows; ${conversionReport.rejected} rejected, ${conversionReport.duplicates} duplicates. Retained limits ${conversionReport.truncated ? 'reached' : 'not reached'}. Review before importing.`);
        return;
      }
      const csv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv';
      let value: unknown = null;
      let directDocument = null;
      if (!csv) {
        const parsed = await parseSelectedFindingJson(bytes);
        if (!owns()) { parsed.original?.dispose(); return; }
        value = parsed.value; directDocument = parsed.document; selectedOriginal = parsed.original;
      }
      if (value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>).schema === INFRASTRUCTURE_OBSERVATION_SCHEMA) {
        const document = convertInfrastructureObservation(value);
        preview = { kind: 'findings', document };
        onmessage('Validated one source-qualified infrastructure snapshot. Review before retaining it as Case evidence. No host will be resolved or enrolled in monitoring automatically.');
      } else if (value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>).schema === EXTERNAL_FINDINGS_SCHEMA) {
        if (file.size > MAX_EXTERNAL_FINDINGS_IMPORT_BYTES) {
          throw new Error('External finding imports are limited to 384 KiB.');
        }
        if (!directDocument) throw new Error('The selected findings document could not be validated.');
        const document = directDocument;
        preview = { kind: 'findings', document };
        const domainCount = new Set(document.findings.map((finding) => finding.domain)).size;
        onmessage(`Ready to review: ${document.findings.length} finding${document.findings.length === 1 ? '' : 's'} for ${domainCount} domain${domainCount === 1 ? '' : 's'}. Nothing has been imported.`);
      } else if (
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && [
          DOMAIN_OBSERVATION_ROWS_SCHEMA,
          DNS_OBSERVATION_ROWS_SCHEMA,
          CERTIFICATE_OBSERVATION_ROWS_SCHEMA,
        ].includes(String((value as Record<string, unknown>).schema))
      ) {
        if (file.size > MAX_EXTERNAL_FINDINGS_IMPORT_BYTES) {
          throw new Error('Converted observation imports are limited to 384 KiB.');
        }
        const schema = (value as Record<string, unknown>).schema;
        const format = schema === DOMAIN_OBSERVATION_ROWS_SCHEMA
          ? 'domain-observations-v1'
          : schema === DNS_OBSERVATION_ROWS_SCHEMA
            ? 'dns-observations-v1'
            : 'certificate-observations-v1';
        conversionReport = convertSupportedExternalFindings(value, format);
        preview = { kind: 'findings', document: conversionReport.document };
        onmessage(`Converted ${conversionReport.accepted} accepted ${format.replaceAll('-', ' ')} row${conversionReport.accepted === 1 ? '' : 's'}; ${conversionReport.rejected} rejected, ${conversionReport.duplicates} duplicate, truncation ${conversionReport.truncated ? 'reached' : 'not reached'}. Review before importing.`);
      } else if (
        csv
        || Array.isArray(value)
        || (
          value
          && typeof value === 'object'
          && !Array.isArray(value)
          && (value as Record<string, unknown>).schema === EXTERNAL_FINDING_ROWS_SCHEMA
        )
      ) {
        if (file.size > MAX_EXTERNAL_FINDINGS_IMPORT_BYTES) {
          throw new Error('Converted finding imports are limited to 384 KiB.');
        }
        let document;
        if (csv) {
          const parsed = await parseSelectedFindingCsv(bytes);
          if (!owns()) { parsed.original.dispose(); return; }
          document = parsed.document; selectedOriginal = parsed.original;
        } else document = convertExternalFindingRows(value);
        preview = { kind: 'findings', document };
        const domainCount = new Set(document.findings.map((finding) => finding.domain)).size;
        onmessage(`Converted and validated ${document.findings.length} finding${document.findings.length === 1 ? '' : 's'} for ${domainCount} domain${domainCount === 1 ? '' : 's'}. Review the normalised preview before importing.`);
      } else if (
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && (value as Record<string, unknown>).schema === WEB_CAPTURE_MANIFEST_SCHEMA
      ) {
        if (file.size > MAX_EXTERNAL_FINDINGS_IMPORT_BYTES) {
          throw new Error('Sanitised web-capture manifests are limited to 384 KiB.');
        }
        const document = parseWebCaptureManifest(value);
        preview = { kind: 'findings', document };
        const domainCount = new Set(document.findings.map((finding) => finding.domain)).size;
        onmessage(`Review ${document.findings.length} capture-manifest finding${document.findings.length === 1 ? '' : 's'} for ${domainCount} domain${domainCount === 1 ? '' : 's'}. No original file bytes have been imported.`);
      } else if (
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && (value as Record<string, unknown>).schema === WEB_CAPTURE_SUMMARY_SCHEMA
      ) {
        if (file.size > MAX_EXTERNAL_FINDINGS_IMPORT_BYTES) {
          throw new Error('Sanitised web-capture imports are limited to 384 KiB.');
        }
        const document = parseWebCaptureSummary(value);
        preview = { kind: 'findings', document };
        const domainCount = new Set(document.findings.map((finding) => finding.domain)).size;
        onmessage(`Validated ${document.findings.length} sanitised web-capture finding${document.findings.length === 1 ? '' : 's'} for ${domainCount} domain${domainCount === 1 ? '' : 's'}. Review the normalised preview before importing.`);
      } else {
        const document = parseExternalIntelligenceDocument(value, await sourceDigest(bytes));
        if (!owns()) return;
        preview = { kind: 'intelligence', document };
        onmessage(`Validated ${document.items.length} ${document.format.toUpperCase()} claim${document.items.length === 1 ? '' : 's'} with ${document.duplicatesSkipped} duplicate${document.duplicatesSkipped === 1 ? '' : 's'}, ${document.conflicts.length} conflict${document.conflicts.length === 1 ? '' : 's'}, and ${document.exclusions.length} exclusion${document.exclusions.length === 1 ? '' : 's'}. Select an existing case before merging.`);
      }
    } catch (cause) {
      if (!owns()) return;
      selectedOriginal?.dispose(); selectedOriginal = null;
      onmessage(cause instanceof Error ? cause.message : 'External findings import could not be validated.');
    } finally {
      if (owns()) {
        parsing = false;
        input.value = '';
      }
    }
  }

  async function applyImport(selected: ExternalImportPreview, targetCaseId: string, submitter: HTMLElement) {
    if (!preview || selected.kind !== preview.kind || parsing || applying) return;
    // A pointer click does not focus the button in every browser, so remember both.
    const origin = document.activeElement;
    applying = true;
    try {
      if (selected.kind === 'findings' && targetCaseId) {
        const result = await importExternalFindingsIntoCase(targetCaseId, selected.document);
        await reconcileCommitted(result.cases, `Imported ${result.findingsAdded} findings into the selected incident Case; ${result.duplicatesSkipped} duplicates skipped.${casePruningNotice(result.pruned)}`);
      } else if (selected.kind === 'findings') {
        const result = await importExternalFindings(selected.document);
        await reconcileCommitted(result.cases, `Imported ${result.findingsAdded} finding${result.findingsAdded === 1 ? '' : 's'} into ${result.casesCreated} new and ${result.casesUpdated} existing case${result.casesCreated + result.casesUpdated === 1 ? '' : 's'}${result.duplicatesSkipped ? `; skipped ${result.duplicatesSkipped} duplicate${result.duplicatesSkipped === 1 ? '' : 's'}` : ''}.${casePruningNotice(result.pruned)}`);
      } else {
        if (!targetCaseId) throw new Error('Select an existing case before merging external intelligence.');
        const result = await importExternalIntelligence(targetCaseId, selected.document);
        await reconcileCommitted(result.cases, `Merged ${result.assertionsAdded} external assertion${result.assertionsAdded === 1 ? '' : 's'} into ${result.record.domain}${result.duplicatesSkipped ? `; skipped ${result.duplicatesSkipped} existing assertion${result.duplicatesSkipped === 1 ? '' : 's'}` : ''}${result.capacitySkipped ? `; skipped ${result.capacitySkipped} at the case assertion limit` : ''}${result.expiredSkipped ? `; skipped ${result.expiredSkipped} whose publisher validity ended after the preview` : ''}. No collection, scoring, or case creation was started.${casePruningNotice(result.pruned)}`);
      }
      clearPreview();
    } catch (cause) {
      onmessage(cause instanceof Error ? cause.message : 'External findings could not be imported.');
    } finally {
      applying = false;
      await tick();
      const active = document.activeElement;
      if (!disposed && open && (active === origin || active === null || active === document.body || active === document.documentElement)) {
        const target = submitter.isConnected ? submitter : fileInput;
        target?.focus({ preventScroll: true });
      }
    }
  }

  async function cancelReview() {
    if (applying) return;
    const origin = document.activeElement;
    clearPreview();
    await tick();
    const active = document.activeElement;
    if (!disposed && open && (active === document.body || active === origin)) fileInput?.focus();
  }
</script>

<details class="external-import" aria-busy={parsing} bind:open {@attach onDisclosureClose(clearPreview)}>
  <summary>Import external observations and claims</summary>
  <div class="import-body">
    <p>Review local evidence before adding it to Cases. Imports do not collect data, change analyst dispositions or submit reports.</p>
    <details class="formats"><summary>Supported files and limits</summary>
      <p>Source-qualified infrastructure snapshots: 128 KiB. Findings, sanitised capture manifests, observation rows, dnsx/httpx JSONL and fixed-column CSV/JSON: 384 KiB. STIX 2.1 bundles and MISP events: 512 KiB. WARC/WACZ archives: 8 MiB.</p>
      <p>Archive import retains sanitised response evidence, not raw requests, sensitive headers or unsupported content. WACZ resources must pass their declared integrity checks. References are never fetched. See the <a href="/cli">CLI reference</a> for the supported interchange formats.</p>
    </details>
    <label class="jsonl-producer">For JSONL files, select the producer
      <select bind:value={jsonlProducer} onchange={clearPreview} disabled={parsing || applying}>
        {#each RECON_JSONL_FORMATS as format (format)}<option value={format}>{format === 'dnsx-jsonl' ? 'dnsx' : 'httpx'}</option>{/each}
      </select>
    </label>
    <label class="btn file-btn">{parsing ? 'Reading selected file…' : 'Choose an evidence file'}<input bind:this={fileInput} type="file" accept="application/json,application/x-ndjson,text/csv,application/warc,application/wacz,.json,.jsonl,.ndjson,.csv,.warc,.wacz" onchange={selectFile} disabled={parsing || applying}></label>
    {#if preview && !parsing}
      {#if preview.kind === 'findings'}
        {#each preview.document.findings.filter(finding => finding.infrastructureObservation) as finding, index (index)}
          <details class="snapshot-preview"><summary>Exact infrastructure evidence for {finding.domain}</summary><p>Review all selected hosts, owners, outcomes, independent source roles and completeness before retaining this snapshot. Supplied source identities are not authenticated.</p><pre>{JSON.stringify(finding.infrastructureObservation, null, 2)}</pre></details>
        {/each}
      {/if}
      {#key preview}
        <ExternalImportReview {preview} {selectedOriginal} {conversionReport} {cases} {applying} onimport={applyImport} oncancel={() => { void cancelReview(); }} />
      {/key}
    {/if}
  </div>
</details>

<style>
  .external-import{border-top:1px solid var(--border)}
  .external-import>summary{cursor:pointer;min-height:48px;padding:12px 0;align-content:center;font:650 var(--text-sm)/1.5 var(--font-sans)}
  .external-import>summary:hover{color:var(--interface-accent)}
  summary:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
  details[open]>summary{border-bottom:1px solid var(--border)}
  .import-body{display:grid;gap:10px;padding:13px}
  .import-body>p{max-width:880px;margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .formats summary{padding:4px 0;min-height:30px}
  .formats p{max-width:75ch;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .file-btn{justify-self:start}
  .jsonl-producer{display:grid;gap:6px;justify-self:start;color:var(--muted);font-size:var(--text-xs)}
  .snapshot-preview{min-width:0}.snapshot-preview pre{max-height:30rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--text-xs)}
</style>
