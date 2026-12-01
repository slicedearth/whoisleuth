<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { verifiedDeliveryPinInventory, type CaseRecordedDelivery } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { readCaseHandoffCopy, type CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../../../../packages/contracts/domain-control-manifest.mts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import CasePacketPackagePicker from './CasePacketPackagePicker.svelte';

  let { deliveries, onverified }: {
    deliveries: readonly CaseRecordedDelivery[];
    onverified: (inventories: ReadonlyMap<string, ReadonlySet<string>>) => void;
  } = $props();
  const maximum = 8;
  let packagePicker = $state<ReturnType<typeof CasePacketPackagePicker>>();
  let packetInput = $state<HTMLInputElement>();
  let inventories = $state.raw<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  let notice = $state(''), busy = $state(false), packageOpen = $state(false);
  let generation = 0;
  onDestroy(() => { generation++; });
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const current = captureConsoleReferenceScope();
      if (scope.workspaceId === current.workspaceId && scope.generation === current.generation) return;
      scope = current;
      clear();
    });
  });

  function publish(value: ReadonlyMap<string, ReadonlySet<string>>) {
    inventories = value; onverified(value);
  }

  function clear() {
    generation++; packagePicker?.reset();
    publish(new Map()); notice = ''; busy = false; packageOpen = false;
    if (packetInput) packetInput.value = '';
  }

  function countMessage(count: number) {
    return `${count} verified packet ${count === 1 ? 'inventory' : 'inventories'}.`;
  }

  async function selectFiles(event: Event) {
    const input = event.currentTarget as HTMLInputElement, files = input.files;
    const turn = ++generation;
    packagePicker?.reset(); publish(new Map()); notice = ''; busy = false;
    if (!files?.length) return;
    if (files.length > maximum) { notice = `Select at most ${maximum} packet copies at a time.`; input.value = ''; return; }
    const selected = Array.from(files);
    input.value = '';
    if (selected.some(file => !file.size || file.size > MAX_DOMAIN_CONTROL_MANIFEST_BYTES)
      || selected.reduce((sum, file) => sum + file.size, 0) > 2 * MAX_DOMAIN_CONTROL_MANIFEST_BYTES) {
      notice = 'Select non-empty files up to 16 MiB each and 32 MiB combined.'; return;
    }
    const receipts = deliveries;
    const matches = new Map<string, ReadonlySet<string>>();
    let unmatched = 0;
    busy = true;
    for (const file of selected) {
      let bytes: Uint8Array | undefined;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
        if (turn !== generation) return;
        const copy = await readCaseHandoffCopy(bytes);
        if (turn !== generation) return;
        const inventory = await verifiedDeliveryPinInventory(copy, receipts);
        if (inventory) matches.set(inventory.key, inventory.pinIds); else unmatched++;
      } catch { unmatched++; } finally { bytes?.fill(0); }
      if (turn !== generation) return;
    }
    publish(matches); busy = false;
    notice = countMessage(matches.size) + (unmatched ? ` ${unmatched} selected copies could not be matched to a usable receipt and pin list.` : '');
  }

  async function addPackagedCopy(copy: CaseHandoffCopy) {
    const turn = ++generation;
    busy = true;
    try {
      const checked = await verifiedDeliveryPinInventory(copy, deliveries);
      if (turn !== generation) return;
      if (!checked) { notice = `${countMessage(inventories.size)} This packet did not match a usable receipt and pin list.`; return; }
      if (!inventories.has(checked.key) && inventories.size >= maximum) {
        notice = `This check already has ${maximum} verified copies. Clear the check to review a different set.`; return;
      }
      const next = new Map(inventories).set(checked.key, checked.pinIds);
      publish(next); notice = countMessage(next.size);
    } finally { if (turn === generation) busy = false; }
  }
</script>

<svelte:window onpagehide={clear} />
<label>Earlier packet copies (JSON) <input bind:this={packetInput} type="file" multiple accept="application/json,.json" onchange={selectFiles}></label>
<details bind:open={packageOpen}>
  <summary>Use an earlier packet from a package</summary>
  {#if packageOpen}<CasePacketPackagePicker bind:this={packagePicker} label="Earlier evidence package" confirmLabel="Add packet to this check" disabled={busy} onpacket={addPackagedCopy} />{/if}
</details>
<p role="status" aria-label="Checked packet copies">{busy ? 'Verifying selected copies…' : notice}</p>
{#if inventories.size}<button class="btn" type="button" onclick={() => { clear(); packetInput?.focus(); }}>Clear checked copies</button>{/if}

<style>
  label { display: grid; gap: .25rem; min-width: 0; }
  input { box-sizing: border-box; max-width: 100%; min-width: 0; }
  p { margin: 0; overflow-wrap: anywhere; }
  button { justify-self: start; max-width: 100%; white-space: normal; }
  p:empty { display: none; }
</style>
