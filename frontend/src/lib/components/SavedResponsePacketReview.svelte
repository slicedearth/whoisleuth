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
  type Packet = Readonly<{
    caseId: string; key: string; domain: string; version: number; preparedAt: string | null;
    originals: ReturnType<typeof compareCaseDeliveryOriginals> | null;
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
    <p role="status"><strong>Packet integrity verified.</strong> This checks the file, not delivery or its claims.</p>
    {#if packaged}
      <p>{packet.domain} · format v{packet.version} · prepared {formatEvidenceDate(packet.preparedAt)}</p>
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
  h3, h4, p { margin: 0; }
  p { font-size: var(--text-sm); }
  button, a { justify-self: start; max-width: 100%; white-space: normal; }
  a { color: var(--interface-accent); text-decoration: underline; text-underline-offset: .18em; }
  label, .supporting-files { display: grid; gap: .4rem; min-width: 0; }
  select { width: 100%; min-width: 0; }
  .supporting-files { padding-block: .6rem; border-block: 1px solid var(--border); }
  [role=alert] { color: var(--danger); }
</style>
