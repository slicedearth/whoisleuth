<script lang="ts">
  import { caseLookupTarget } from '../../../../packages/cases/case-evidence-model.mts';
  import type { CaseRecord } from '../cases.ts';
  import { caseResponseQueue } from '../../../../packages/cases/case-response-queue.mts';
  import { caseCheckConditions, caseFollowUpText, caseQuestionStatus, caseReviewResultLabel, type CaseObjectResult, type CaseQuestionReview } from '../../../../packages/cases/case-object-results.mts';
  import type { CaseObservedEffectReview } from '../../../../packages/cases/case-response-records.mts';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import { evidenceTime } from '#lib/analysis/evidence-time.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  let { record, mutationBusy, onaction, onrecheck, onquestion, onclosure, onrequest }: {
    record: CaseRecord;
    mutationBusy: boolean;
    onaction: (id: string) => void | Promise<void>;
    onrecheck: (questionId: string, object?: string) => void | Promise<void>;
    onquestion: (questionId: string) => void | Promise<void>;
    onclosure: () => void | Promise<void>;
    onrequest: (actionId: string, requestId: string) => void | Promise<void>;
  } = $props();
  let completed = $state(false);
  const queue = $derived(caseResponseQueue(record, new Date($reviewClock).toISOString()));
  const actions = $derived(queue.actions.filter(item => completed || item.action.state !== 'terminal'));
  const finished = $derived(queue.actions.length - queue.actions.filter(item => item.action.state !== 'terminal').length);
  const FIRST_OBJECTS = 6;
  let allObjects = $state(false);
  const results = $derived(queue.results);
  const objects = $derived(allObjects ? results.objects : results.objects.slice(0, FIRST_OBJECTS));
  const unassigned = $derived(results.unassigned);
  const showUnassignedChecks = $derived(!results.objects.length || unassigned.checks.shown.length > 0);
  const checksHeading = $derived(results.objects.length ? 'Observations without an exact object' : 'Latest independent observations');
  const questionsHeading = $derived(results.objects.length ? 'Questions without an exact object' : 'Open recheck questions');
  function openNext(row: CaseObjectResult) {
    if (row.next.kind === 'review_closure') return onclosure();
    if (row.next.kind === 'review_answer' && row.next.questionId) return onquestion(row.next.questionId);
    return onrecheck(row.next.questionId ?? '', row.key);
  }
  function objectContext(row: CaseObjectResult): string {
    return [tokenLabel(row.object.kind), row.targetState === 'resolved' ? 'link marked resolved' : row.targetState === null && row.object.incidentTargetId ? 'no current incident link' : '',
      row.closures.length ? 'closed by the analyst' : ''].filter(Boolean).join(' · ');
  }
  const time = (value: string | null) => evidenceTime(value)?.readable ?? 'Time unavailable';
</script>

<section class="response-queue" aria-labelledby={`response-queue-${record.id}`}>
  <h3 id={`response-queue-${record.id}`}>Response and rechecks</h3>
  <p>Provider replies and independent observations are separate records.</p>
  {#if finished}<label class="finished"><input type="checkbox" bind:checked={completed}>Include completed actions · {finished}</label>{/if}
  <ul class="queue-list" aria-label="Response follow-up queue">
    {#each actions as item (item.action.id)}
      <li>
        <div class="row-title"><strong>{item.action.recipient}</strong><span>{item.action.state.replaceAll('_', ' ')}</span></div>
        <p>{item.action.type.replaceAll('_', ' ')} · route {item.routeFreshness}</p>
        <small>{item.action.contactSource} · observed {time(item.action.routeObservedAt)} · review after {item.action.routeReviewAfter ? time(item.action.routeReviewAfter) : 'not recorded'}</small>
        <div class="dates">
          {#if item.due.at}<span>Action due: {time(item.due.at)} · {item.due.due === null ? 'Clock unavailable' : item.due.due ? 'Due now' : 'Upcoming'}</span>{/if}
          {#if item.followUp.at}<span>Follow-up: {time(item.followUp.at)} · {item.followUp.due === null ? 'Clock unavailable' : item.followUp.due ? 'Due now' : 'Upcoming'}</span>{/if}
          {#if !item.due.at && !item.followUp.at}<span>No dated follow-up</span>{/if}
        </div>
        {#if item.action.reference}<p>Reference: {item.action.reference}</p>{/if}
        {#if item.action.providerOutcome}<p>Provider outcome: {item.action.providerOutcome.replaceAll('_', ' ')}{item.action.outcome ? ` · ${item.action.outcome}` : ''}</p>{/if}
        {#each queue.requestedEvidence.filter(request => request.actionId === item.action.id) as request (request.eventId)}
          <div class="evidence-request">
            <strong>{request.request.summary}</strong><p>{request.label}</p>
            {#if request.deadline}<small>Provider deadline: {time(request.deadline)}{request.due && !request.deliveries.length ? ' · due now' : ''}</small>{/if}
            {#if request.editable}<button class="btn small" type="button" disabled={mutationBusy} onclick={() => void onrequest(request.actionId, request.request.id)}>Review requested evidence</button>{/if}
          </div>
        {/each}
        {#if item.latestEvent.latest.length || item.latestEvent.undated.length}
          <details><summary>Latest applied events · {item.latestEvent.latest.length + item.latestEvent.undated.length}</summary>
            <ol>{#each [...item.latestEvent.latest, ...item.latestEvent.undated] as event (event.id)}<li>{event.nextState.replaceAll('_', ' ')} · {event.sourceClass} · {time(event.occurredAt)}{#if event.reference}<p>{event.reference}</p>{/if}</li>{/each}</ol>
          </details>
        {/if}
        <button class="btn small" type="button" disabled={mutationBusy} onclick={() => void onaction(item.action.id)}>Review action and receipt<span class="sr-only"> — {item.action.recipient}</span></button>
      </li>
    {:else}<li>No open response action.</li>{/each}
  </ul>
  {#if results.questions.open}
    <div class="question-counts" role="group" aria-label="Recheck question counts">
      <p>{results.questions.open} open question{results.questions.open === 1 ? '' : 's'} · {results.questions.answered} answered · {results.questions.unanswered} unanswered{results.questions.earlierWording ? ` · ${results.questions.earlierWording} with an answer to earlier wording` : ''}</p>
    </div>
  {/if}
  {#if results.objects.length}<section aria-label="Results by reported object">
    <h4>Results by reported object</h4>
    <ul class="queue-list" aria-label="Reported objects">
      {#each objects as row (row.key)}
        <li data-result={row.state}>
          <div class="row-title"><strong>{row.object.identifier}</strong><span class="result">{row.label}</span></div>
          <small>{objectContext(row)}</small>
          <dl>
            <div><dt>Provider statement</dt><dd>
              {#each [...row.provider.latest, ...row.provider.undated] as event (event.eventId)}
                <p>{tokenLabel(event.outcome ?? event.state)} · recorded as {tokenLabel(event.sourceClass).toLowerCase()} · {time(event.occurredAt)}{event.reference ? ` · ${event.reference}` : ''}</p>
              {:else}<p>None recorded for this object.</p>{/each}
              {#if row.unappliedProviderEvents}<p>{row.unappliedProviderEvents} other statement{row.unappliedProviderEvents === 1 ? '' : 's'} kept but not applied.</p>{/if}
            </dd></div>
            <div><dt>Independent check</dt><dd>
              {#each row.checks.shown as review (review.id)}{@render check(review, row.checks.shown.length > 1)}
              {:else}<p>None recorded for this object.</p>{/each}
              {#each row.lastConclusive as review (review.id)}<p>Earlier result: {caseReviewResultLabel(review)} · {time(review.observedAt)}. It may no longer apply.</p>{/each}
              {#each row.followUps as item (item.at + item.questionId)}<p>{caseFollowUpText(item, time)}{#if item.question && row.questions.length > 1}<br><small>{item.question}</small>{/if}</p>{/each}
            </dd></div>
          </dl>
          {#each row.questions as item (item.question.id)}<p class="question"><strong>{item.question.statement}</strong><br>{caseQuestionStatus(item)}</p>{/each}
          {#if row.next.kind === 'scheduled' || row.next.kind === 'none'}<p>{row.next.label}.</p>
          {:else}<button class="btn small" type="button" disabled={mutationBusy} onclick={() => void openNext(row)}>{row.next.label}<span class="sr-only"> — {row.object.identifier}</span></button>{/if}
        </li>
      {/each}
    </ul>
    {#if results.objects.length > FIRST_OBJECTS}<button class="btn small" type="button" aria-expanded={allObjects} onclick={() => allObjects = !allObjects}>
      {allObjects ? 'Show fewer objects' : `Show all ${results.objects.length} objects`}</button>{/if}
  </section>{/if}
  <div class="recheck-grid">
    {#if showUnassignedChecks}<section aria-label={checksHeading}>
      <h4>{checksHeading}</h4>
      {#each unassigned.checks.shown as review (review.id)}
        <article>{@render check(review, true)}</article>
      {:else}<p>No independent recheck recorded.</p>{/each}
      {#each unassigned.followUps as item (item.at + item.questionId)}<p>{caseFollowUpText(item, time)}{#if item.question}<br><small>{item.question}</small>{/if}</p>{/each}
    </section>{/if}
    {#if unassigned.questions.length}<section aria-label={questionsHeading}>
      <h4>{questionsHeading}</h4>
      {#each unassigned.questions as item (item.question.id)}{@render question(item)}{/each}
    </section>{/if}
  </div>
  <div class="recheck-actions">
    <button class="btn small" type="button" disabled={mutationBusy} onclick={() => void onrecheck('')}>Record an independent recheck</button>
    <a class="btn small" href={`/lookup?q=${encodeURIComponent(caseLookupTarget(record))}&case=${encodeURIComponent(record.id)}`}>Prepare recheck for {caseLookupTarget(record)}</a>
  </div>
</section>

{#snippet check(review: CaseObservedEffectReview, labelled: boolean)}
  <p>{#if labelled}<strong>{caseReviewResultLabel(review)}</strong> · {/if}{review.source} · {review.sourceClass} · {review.completeness} · {time(review.observedAt)}</p>
  {#if caseCheckConditions(review)}<p>{caseCheckConditions(review)}</p>{/if}
  {#if review.limitations.length}<p>Limitations: {review.limitations.join(' ')}</p>{/if}
{/snippet}

{#snippet question(item: CaseQuestionReview)}
  <article><strong>{item.question.statement}</strong><p>{item.question.recheck!.targetHostname} · {item.question.recheck!.conditions}</p>
    {#each [...item.latest.latest, ...item.latest.undated] as answer (answer.id)}<small>Recorded answer: {caseReviewResultLabel(answer)} · {answer.completeness} · {time(answer.observedAt)}</small>{:else}<small>No answer recorded</small>{/each}
    <small>{caseQuestionStatus(item)}</small>
    <button class="btn small" type="button" disabled={mutationBusy} onclick={() => void onrecheck(item.question.id)}>Review question and answers · {item.answers.length}<span class="sr-only"> — {item.question.statement}</span></button>
  </article>
{/snippet}

<style>
  .response-queue{display:grid;gap:12px;padding:var(--card-pad);border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);min-width:0}
  h3,h4,p{margin:0}h4{font-size:var(--text-sm)}p,small,li{overflow-wrap:anywhere}p,li{font-size:var(--text-xs);line-height:1.55}small{color:var(--muted)}
  .queue-list{list-style:none;padding:0;margin:0;display:grid;gap:12px}.queue-list>li{display:grid;gap:6px;padding-block:10px;border-bottom:1px solid var(--border);min-width:0}
  .row-title{display:flex;gap:12px;justify-content:space-between;flex-wrap:wrap}.dates{display:grid;gap:4px}.finished{display:flex;align-items:center;gap:8px;min-height:44px;font-size:var(--text-xs)}
  .evidence-request{display:grid;gap:6px;padding:10px;border-inline-start:2px solid var(--border);min-width:0}
  .recheck-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}section,article{min-width:0}article,.recheck-grid>section{display:grid;gap:8px}.btn{justify-self:start}summary{cursor:pointer;min-height:32px;align-content:center}
  .queue-list>li>dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:0}dl>div{min-width:0}dt{color:var(--muted);font-size:var(--text-xs)}dd{margin:4px 0 0;display:grid;gap:4px}
  .result{font-size:var(--text-xs);font-weight:650}li[data-result='conflicting'] .result{color:var(--amber)}.row-title>*{min-width:0;overflow-wrap:anywhere}.question-counts{color:var(--muted)}.recheck-actions{display:flex;flex-wrap:wrap;gap:8px}
  @media(max-width:700px){.recheck-grid,.queue-list>li>dl{grid-template-columns:1fr}}
</style>
