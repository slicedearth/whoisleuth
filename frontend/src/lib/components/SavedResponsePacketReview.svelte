<script lang="ts">
  import { onMount } from 'svelte';
  import { loadCases } from '#lib/cases.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { captureConsoleReferenceScope } from '#lib/console-workflow-state.ts';
  import { readCaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { caseDeliveryCopyKey, caseRecordedDeliveries } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../../../../packages/contracts/domain-control-manifest.mts';

  let { file }: { file: File } = $props();
  let heading = $state<HTMLHeadingElement>();
  let packet = $state.raw<{ caseId: string; key: string } | null>(null);
  let verifying = $state(true);
  let findingReceipts = $state(false);
  let receiptCount = $state<number | null>(null);
  let receiptError = $state(false);
  let current = () => false;

  async function verify() {
    let bytes: Uint8Array | undefined;
    try {
      if (!file.size || file.size > MAX_DOMAIN_CONTROL_MANIFEST_BYTES) return;
      bytes = new Uint8Array(await file.arrayBuffer());
      if (!current()) return;
      const copy = await readCaseHandoffCopy(bytes);
      const digest = (copy.record.integrity as { digestSha256?: unknown } | undefined)?.digestSha256;
      if (current() && copy.kind === 'response_packet' && typeof digest === 'string') {
        packet = { caseId: copy.caseId, key: caseDeliveryCopyKey({
          caseId: copy.caseId, target: copy.domain, packetVersion: copy.version, packetDigestSha256: digest,
        }) };
      }
    } catch { /* A failed semantic or integrity check admits no packet. */ }
    finally { bytes?.fill(0); if (current()) verifying = false; }
  }

  async function findReceipts() {
    const checkedPacket = packet;
    if (!checkedPacket || findingReceipts || !current()) return;
    findingReceipts = true; receiptError = false; receiptCount = null;
    try {
      const cases = await loadCases();
      if (!current()) return;
      // Match only applied receipts, using the same Case, target, version
      // and canonical digest identity as the recorded-delivery verifier.
      receiptCount = cases.filter(record => record.id === checkedPacket.caseId)
        .flatMap(caseRecordedDeliveries).filter(({ receipt }) => caseDeliveryCopyKey(receipt) === checkedPacket.key).length;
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
    heading?.focus();
    void verify();
    return () => { active = false; };
  });
</script>

<section class="card packet-review" aria-label="Response packet verification" aria-busy={verifying || findingReceipts}>
  <h3 bind:this={heading} tabindex="-1">Verify a saved response packet</h3>
  {#if verifying}<p role="status">Checking the selected packet…</p>
  {:else if !packet}<p role="alert">The response packet could not be verified. Its format, size or integrity check failed.</p>
  {:else}
    <p role="status"><strong>Packet integrity verified.</strong> This checks the file, not delivery or its claims.</p>
    <button class="btn" type="button" disabled={findingReceipts} onclick={() => void findReceipts()}>Match against saved delivery receipts</button>
    {#if findingReceipts}<p role="status">Checking this workspace’s saved Cases…</p>
    {:else if receiptError}<p role="alert">Saved Cases could not be read. No receipt check was completed.</p>
    {:else if receiptCount === 0}<p role="status">No matching delivery receipt in this workspace.</p>
    {:else if receiptCount !== null}
      <p role="status">Matches {receiptCount} saved delivery {receiptCount === 1 ? 'receipt' : 'receipts'} in this workspace.</p>
      <a href={caseWorkspaceHref(packet.caseId, 'response')}>Open Case response</a>
    {/if}
  {/if}
</section>

<style>
  .packet-review { display: grid; gap: .6rem; min-width: 0; padding: var(--card-pad); }
  h3, p { margin: 0; }
  p { font-size: var(--text-sm); }
  button, a { justify-self: start; max-width: 100%; white-space: normal; }
  a { color: var(--interface-accent); text-decoration: underline; text-underline-offset: .18em; }
  [role=alert] { color: var(--danger); }
</style>
