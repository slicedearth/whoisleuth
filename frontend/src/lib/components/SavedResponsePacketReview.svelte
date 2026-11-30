<script lang="ts">
  import { onMount } from 'svelte';
  import { loadCases } from '#lib/cases.ts';
  import { caseRecordedDeliveryHref } from '#lib/analysis/case-response-stage.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { captureConsoleReferenceScope } from '#lib/console-workflow-state.ts';
  import { readCaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { caseDeliveryCopyKey, caseRecordedDeliveries, compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../../../../packages/contracts/domain-control-manifest.mts';
  import CasePacketOriginalMatches from './CasePacketOriginalMatches.svelte';

  let { file, packaged }: {
    file: Blob;
    packaged?: Readonly<{ entryId: string; verifiedEntries: Parameters<typeof compareCaseDeliveryOriginals>[1] }>;
  } = $props();
  type MatchedDelivery = Readonly<{ key: string; actionId: string; eventId: string; recipient: string; occurredAt: string }>;
  type ReadingSource = Pick<CaseResponsePacket, 'profile' | 'incident' | 'provenance'>
    & Partial<Pick<CaseResponsePacket, 'actionBinding' | 'recipientRoute' | 'escalationHistory' | 'authorisation' | 'selectedEvidence' | 'contradictions'>>;
  function readingContents(record: Readonly<Record<string, unknown>>) {
    // Only called after packet admission. Older versions omit these fields;
    // do not use the first historical action as the selected request.
    const { profile, incident, provenance, actionBinding, recipientRoute, escalationHistory, authorisation, selectedEvidence, contradictions } = record as ReadingSource;
    const actionId = actionBinding?.selectedActionId;
    const action = actionId ? escalationHistory?.find(item => item.actionId === actionId) : undefined;
    const correction = action?.correction;
    return {
      subject: profile.subject, audience: profile.audience, status: authorisation?.status ?? null,
      action: action ? {
        type: correction ? (correction.purpose === 'correction' ? 'Correction request' : 'Retraction request') : action.type.replaceAll('_', ' '),
        recipient: recipientRoute?.contact ?? action.recipient,
        objects: action.responseObjects ?? [], statement: correction?.correctedStatement ?? null,
      } : null,
      hasActionBinding: actionBinding !== undefined,
      incident,
      evidence: selectedEvidence ?? null,
      contradictions: contradictions ?? null,
      limitations: [...new Set([...provenance.limitations, ...authorisation?.limitations ?? []])],
    };
  }
  type Packet = Readonly<{
    caseId: string; key: string; domain: string; version: number; preparedAt: string | null;
    originals: ReturnType<typeof compareCaseDeliveryOriginals> | null;
    contents: ReturnType<typeof readingContents>;
  }>;
  let heading = $state<HTMLHeadingElement>();
  let packet = $state.raw<Packet | null>(null);
  let verifying = $state(true);
  let findingReceipts = $state(false);
  let matches = $state.raw<readonly MatchedDelivery[] | null>(null);
  let selectedDeliveryKey = $state('');
  let receiptError = $state(false);
  let current = () => false;
  const chosen = $derived(matches?.length === 1 ? matches[0] : matches?.find(item => item.key === selectedDeliveryKey));

  async function verify() {
    let bytes: Uint8Array | undefined;
    try {
      if (!file.size || file.size > MAX_DOMAIN_CONTROL_MANIFEST_BYTES) return;
      bytes = new Uint8Array(await file.arrayBuffer());
      if (!current()) return;
      const copy = await readCaseHandoffCopy(bytes);
      const digest = (copy.record.integrity as { digestSha256?: unknown } | undefined)?.digestSha256;
      if (current() && copy.kind === 'response_packet' && typeof digest === 'string') {
        const references = copy.record.artefactReferences;
        packet = {
          caseId: copy.caseId, domain: copy.domain, version: copy.version, preparedAt: copy.exportedAt,
          key: caseDeliveryCopyKey({
            caseId: copy.caseId, target: copy.domain, packetVersion: copy.version, packetDigestSha256: digest,
          }),
          // Older packets did not declare supporting files. Do not turn
          // unavailable inventory into a declaration that there were none.
          originals: packaged && Array.isArray(references)
            ? compareCaseDeliveryOriginals(references as CaseResponsePacket['artefactReferences'], packaged.verifiedEntries)
            : null,
          contents: readingContents(copy.record),
        };
      }
    } catch { /* A failed semantic or integrity check admits no packet. */ }
    finally { bytes?.fill(0); if (current()) verifying = false; }
  }

  async function findReceipts() {
    const checkedPacket = packet;
    if (!checkedPacket || findingReceipts || !current()) return;
    findingReceipts = true; receiptError = false; matches = null; selectedDeliveryKey = '';
    try {
      const cases = await loadCases();
      if (!current()) return;
      // Match only applied receipts, using the same Case, target, version
      // and canonical digest identity as the recorded-delivery verifier.
      matches = cases.filter(record => record.id === checkedPacket.caseId)
        .flatMap(caseRecordedDeliveries)
        .filter(({ receipt }) => caseDeliveryCopyKey(receipt) === checkedPacket.key)
        .map(({ key, action, event, receipt }) => ({
          key, actionId: action.id, eventId: event.id, recipient: receipt.recipient, occurredAt: event.occurredAt,
        }));
    } catch { if (current()) receiptError = true; }
    finally { if (current()) findingReceipts = false; }
  }

  onMount(() => {
    let active = true;
    const owner = captureConsoleReferenceScope();
    current = () => {
      if (!active) return false;
      const scope = captureConsoleReferenceScope();
      return scope.workspaceId === owner.workspaceId && scope.generation === owner.generation;
    };
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
    void verify();
    return () => { active = false; };
  });
</script>

<section class="card packet-review" aria-label="Response packet verification" aria-busy={verifying || findingReceipts}>
  <h3 bind:this={heading} tabindex="-1">{packaged ? `Review response packet ${packaged.entryId}` : 'Verify a saved response packet'}</h3>
  {#if verifying}<p role="status">Checking the selected packet…</p>
  {:else if !packet}<p role="alert">The response packet could not be verified. Its format, size or integrity check failed.</p>
  {:else}
    {@const contents = packet.contents}
    <p role="status"><strong>Packet integrity verified.</strong> This checks the file, not delivery or its claims.</p>
    <p>{packet.domain} · format v{packet.version} · prepared {formatEvidenceDate(packet.preparedAt)}</p>
    <details class="packet-contents">
      <summary>Read verified packet</summary>
      <section aria-label="Verified packet contents">
        <h4>{contents.subject}</h4>
        <dl>
          <div><dt>Audience</dt><dd>{contents.audience}</dd></div>
          <div><dt>Authorisation in this copy</dt><dd>{contents.status === 'authorised' ? 'Recorded as authorised' : contents.status === 'draft' ? 'Draft' : 'Not recorded in this format'}</dd></div>
          <div><dt>Requested action</dt><dd>{contents.action?.type ?? (contents.hasActionBinding ? 'No action selected' : 'Not recorded in this format')}</dd></div>
          {#if contents.action?.recipient}<div><dt>Selected recipient</dt><dd>{contents.action.recipient}</dd></div>{/if}
          <div><dt>Incident observed</dt><dd>{formatEvidenceDate(contents.incident.observedAt)}</dd></div>
        </dl>
        {#if contents.action?.statement}<p>{contents.action.statement}</p>{/if}
        {#if contents.action?.objects.length}
          <h5>Objects named in the request</h5>
          <ul>{#each contents.action.objects as object}<li>{object.kind.replaceAll('_', ' ')} · <span>{object.identifier}</span></li>{/each}</ul>
        {/if}
        <h5>Incident described in the packet</h5>
        <p>{contents.incident.observedHarm}</p>
        <ul aria-label="Incident URLs">{#each contents.incident.abusiveUrls as url}<li>{url}</li>{/each}</ul>
        <h5>Selected evidence</h5>
        {#if contents.evidence === null}<p>Selected evidence is not recorded separately in this packet format.</p>
        {:else if contents.evidence.length}
          <ul class="packet-evidence">
            {#each contents.evidence as item (item.id)}
              <li><strong>{item.label}</strong><p>{item.source} · {item.completeness} · {formatEvidenceDate(item.observedAt)}{item.observationHostname ? ` · ${item.observationHostname}` : ''}</p>
                {#if item.limitations.length}<ul>{#each item.limitations as limitation}<li>{limitation}</li>{/each}</ul>{/if}
              </li>
            {/each}
          </ul>
        {:else}<p>No evidence was selected for this packet.</p>{/if}
        {#if contents.contradictions?.length}
          <h5>Contradictions recorded in the packet</h5>
          <ul>{#each contents.contradictions as item (item.id)}<li>{item.statement} · {item.state}{#if item.limitations.length}<ul>{#each item.limitations as limitation}<li>{limitation}</li>{/each}</ul>{/if}</li>{/each}</ul>
        {/if}
        {#if contents.limitations.length}
          <h5>Packet limitations</h5><ul>{#each contents.limitations as limitation}<li>{limitation}</li>{/each}</ul>
        {/if}
      </section>
    </details>
    {#if packaged}
      <section class="supporting-files" aria-label="Supporting files in this package">
        <h4>Supporting files in this package</h4>
        {#if packet.originals}<CasePacketOriginalMatches comparison={packet.originals} />
        {:else}<p>This packet format does not declare a file inventory, so supporting files cannot be checked.</p>{/if}
      </section>
    {/if}
    <button class="btn" type="button" disabled={findingReceipts} onclick={() => void findReceipts()}>Match against saved delivery receipts</button>
    {#if findingReceipts}<p role="status">Checking this workspace’s saved Cases…</p>
    {:else if receiptError}<p role="alert">Saved Cases could not be read. No receipt check was completed.</p>
    {:else if matches?.length === 0}<p role="status">No matching delivery receipt in this workspace.</p>
    {:else if matches}
      <p role="status">Matches {matches.length} saved delivery {matches.length === 1 ? 'receipt' : 'receipts'} in this workspace.</p>
      {#if matches.length > 1}
        <label>Matching recorded delivery
          <select bind:value={selectedDeliveryKey}>
            <option value="">Choose a delivery</option>
            {#each matches as item, index (item.key)}
              <option value={item.key}>{index + 1} · {formatEvidenceDate(item.occurredAt)} · {item.recipient} · action {item.actionId}, event {item.eventId}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if chosen}<a href={caseRecordedDeliveryHref(packet.caseId, chosen.actionId, chosen.eventId)}>Open recorded delivery</a>{/if}
    {/if}
  {/if}
</section>

<style>
  .packet-review { display: grid; gap: .6rem; min-width: 0; padding: var(--card-pad); }
  h3, h4, h5, p { margin: 0; }
  p { font-size: var(--text-sm); }
  button, a { justify-self: start; max-width: 100%; white-space: normal; }
  a { color: var(--interface-accent); text-decoration: underline; text-underline-offset: .18em; }
  label, .supporting-files { display: grid; gap: .4rem; min-width: 0; }
  select { width: 100%; min-width: 0; }
  .supporting-files { padding-block: .6rem; border-block: 1px solid var(--border); }
  .packet-contents { min-width: 0; overflow-wrap: anywhere; }
  .packet-contents section { display: grid; gap: .55rem; padding-block: .6rem; min-width: 0; }
  .packet-contents dl, .packet-contents ul { margin: 0; font-size: var(--text-sm); }
  .packet-contents dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: .55rem; }
  .packet-contents dt { font-weight: 650; }
  .packet-contents dd { margin: 0; }
  .packet-contents ul { padding-inline-start: 1.4rem; }
  .packet-evidence > li + li { margin-block-start: .45rem; }
  [role=alert] { color: var(--danger); }
</style>
