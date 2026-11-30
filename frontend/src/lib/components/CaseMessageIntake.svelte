<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { CaseRecord } from '#lib/cases.ts';
  import { caseNoticeIntakeId, caseNoticeIntakeRequest, type PersistCaseOperation } from '#lib/analysis/case-response-stage.ts';
  import { isCaseDeliveryEvent } from '../../../../packages/cases/case-packet-correction.mts';
  import type { MessageIntakeResult } from '../../../../packages/contracts/message-intake.mts';
  import { messageCaseEvidence } from '../../../../packages/investigation/message-case-evidence.mts';
  import { prepareCaseAttachmentFiles, retainCaseAttachments } from '#lib/case-attachments.ts';
  import MessageIntake from './MessageIntake.svelte';
  import CaseIncomingNotice from './CaseIncomingNotice.svelte';

  let { record, mutationBusy, persistOperation }: { record: CaseRecord; mutationBusy: boolean; persistOperation: PersistCaseOperation } = $props();
  const anchorId = $derived(caseNoticeIntakeId(record.id));
  const deliveryRequested = $derived(page.url.searchParams.get('case') === record.id ? caseNoticeIntakeRequest(page.url.hash, record.id) : null);
  const selectedDelivery = $derived.by(() => {
    const selection = deliveryRequested?.selection;
    if (!selection) return null;
    const action = record.actions.find(value => value.id === selection.actionId);
    const event = action?.history.find(value => value.id === selection.eventId
      && value.applied && isCaseDeliveryEvent(value));
    return action && event ? { actionId: action.id, eventId: event.id } : null;
  });
  async function save(result: MessageIntakeResult, original: File, retainOriginal: boolean): Promise<boolean> {
    const id = record.id;
    const report = new File([JSON.stringify(result.report, null, 2)], 'message-review.json', { type: 'application/json' });
    const files = await prepareCaseAttachmentFiles(retainOriginal ? [report, original] : [report], 'Analyst-selected message review', null);
    if (id !== record.id) return false;
    const reviewSummary = messageCaseEvidence(result.report, files[0]!.attachment.digestSha256);
    return persistOperation(() => retainCaseAttachments(id, files, { reviewSummary }), 'Saved the minimised message review and its source hash.', null);
  }
</script>

{#key record.id}
  {#if deliveryRequested && !selectedDelivery}<p role="status">That recorded delivery is no longer available in this Case. You can still review the notice and choose a recorded action.</p>{/if}
  <MessageIntake {anchorId} disabled={mutationBusy} onsave={save} onselect={target => goto(`/lookup?${new URLSearchParams({ q: target, case: record.id })}`)}>
    {#snippet reviewContent(result)}
      {#key JSON.stringify([record.id, record.actions, result.report.source.digestSha256, selectedDelivery])}<CaseIncomingNotice {record} {result} {selectedDelivery} />{/key}
    {/snippet}
  </MessageIntake>
{/key}
