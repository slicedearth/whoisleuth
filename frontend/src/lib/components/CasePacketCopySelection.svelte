<script lang="ts">
  import { onDestroy } from 'svelte';
  import { verifiedDeliveryPinInventory, type CaseRecordedDelivery } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { readCaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../../../../packages/contracts/domain-control-manifest.mts';

  let { deliveries, onverified }: {
    deliveries: readonly CaseRecordedDelivery[];
    onverified: (inventories: ReadonlyMap<string, ReadonlySet<string>>) => void;
  } = $props();
  let notice = $state(''), busy = $state(false);
  let generation = 0;
  onDestroy(() => { generation++; });

  async function selectFiles(event: Event) {
    const input = event.currentTarget as HTMLInputElement, files = input.files;
    const turn = ++generation;
    onverified(new Map()); notice = ''; busy = false;
    if (!files?.length) return;
    if (files.length > 8) { notice = 'Select at most eight packet copies at a time.'; input.value = ''; return; }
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
    onverified(matches); busy = false;
    notice = `${matches.size} verified packet ${matches.size === 1 ? 'inventory' : 'inventories'}.` + (unmatched ? ` ${unmatched} selected copies could not be matched to a usable receipt and pin list.` : '');
  }
</script>

<label>Earlier packet copies (JSON) <input type="file" multiple accept="application/json,.json" onchange={selectFiles}></label>
<p role="status">{busy ? 'Verifying selected copies…' : notice}</p>

<style>
  label { display: grid; gap: .25rem; min-width: 0; }
  input { box-sizing: border-box; max-width: 100%; min-width: 0; }
  p { margin: 0; overflow-wrap: anywhere; }
  p:empty { display: none; }
</style>
