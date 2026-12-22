<script lang="ts">
  import type { CaseRecord } from '#lib/cases.ts';
  import { caseRecipientHistory, medianHours, type CaseRecipientHistoryWindow } from '../../../../packages/cases/case-recipient-history.mts';

  // The analyst's own recorded history by recipient and route, within the report's
  // selected window; not a provider rating.
  let { records, window, windowLabel }: { records: readonly CaseRecord[]; window: CaseRecipientHistoryWindow; windowLabel: string } = $props();
  const history = $derived(caseRecipientHistory(records, window));
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const duration = (hours: number) => hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} d`;
</script>

<section class="recipient-history" aria-labelledby="recipient-history-title">
  <h3 id="recipient-history-title">Response history by recipient</h3>
  <p>Requests whose latest recorded event is in the selected window: {windowLabel}.</p>
  {#if history.groups.length}
    <ul>
      {#each history.groups as group (`${group.actionType}|${group.recipient}`)}
        {const median = $derived(medianHours(group.elapsedHours))}
        <li>
          <strong>{group.recipient}</strong>
          <span>{group.actionType.replaceAll('_', ' ')} · {plural(group.caseCount, 'Case')}</span>
          <p>{group.acknowledged} acknowledged of {group.sent} sent · {group.notRecorded} without a recorded acknowledgement or response</p>
          {#if Object.keys(group.outcomes).length}<p>Recorded outcomes: {Object.entries(group.outcomes).map(([outcome, count]) => `${outcome.replaceAll('_', ' ')} ${count}`).join(' · ')}</p>{/if}
          {#if median !== null}<p>Median time to acknowledgement: {duration(median)} across {plural(group.elapsedHours.length, 'timed request')}</p>{/if}
        </li>
      {/each}
    </ul>
    {#if history.omittedGroups}<p>{history.omittedGroups} more recipients not listed.</p>{/if}
  {:else}
    <p>No sent requests are recorded in this window.</p>
  {/if}
  <p class="note">This is your own recorded history, not a rating of any recipient. An acknowledgement or a provider-reported outcome is not independently observed remediation.</p>
</section>

<style>
  .recipient-history { display: grid; gap: 8px; min-width: 0; margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border); }
  h3 { margin: 0; font: 700 var(--text-md) var(--font-heading); }
  ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  li { display: grid; gap: 3px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  li strong, li span, p { overflow-wrap: anywhere; }
  li span, p { color: var(--muted); font-size: var(--text-xs); line-height: 1.5; }
  li p { color: var(--text); }
  p { margin: 0; }
</style>
