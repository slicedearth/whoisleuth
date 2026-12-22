<script lang="ts">
  import type { CaseAssertionPublisherValidity } from '../../../../packages/cases/case-response-records.mts';
  import { casePublisherValidityState } from '../../../../packages/cases/case-assertion-publisher-validity.mts';
  import { evidenceTime } from '#lib/analysis/evidence-time.ts';

  // The publisher's own window for an imported claim. An ended window qualifies
  // the claim; it does not close, remove or re-score it.
  let { validity, now = new Date() }: { validity: CaseAssertionPublisherValidity; now?: Date } = $props();
  const state = $derived(casePublisherValidityState(validity, now));
  const from = $derived(evidenceTime(validity.validFrom));
  const until = $derived(evidenceTime(validity.validUntil));
</script>

<span class={['publisher-validity', { ended: state === 'validity_ended' }]}
  >{#if state === 'not_yet_valid' && from}Publisher validity starts <time datetime={from.datetime}>{from.readable}</time>{#if until}{' · ends '}<time datetime={until.datetime}>{until.readable}</time>{/if}{:else if state === 'validity_ended' && until}Publisher validity ended <time datetime={until.datetime}>{until.readable}</time>{:else if until}Publisher validity ends <time datetime={until.datetime}>{until.readable}</time>{:else if from}Publisher validity from <time datetime={from.datetime}>{from.readable}</time>{/if}</span
>

<style>
  .publisher-validity { overflow-wrap: anywhere; }
  .ended { color: var(--amber); font-weight: 600; }
</style>
