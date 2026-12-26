<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { readSelectedCaseFileBodies } from '#lib/case-attachments.ts';
  import { buildLookupCollectionPreflight } from '#lib/analysis/collection-preflight.ts';
  import { caseRecheckQuestionHref } from '#lib/analysis/case-response-stage.ts';
  import { currentBrowserWorkspaceId } from '#lib/browser-workspace-context.ts';
  import { subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { MAX_RETAINED_RECHECK_BYTES, type RetainedRecheckRead } from '#lib/analysis/case-recheck-retained-evidence.ts';
  import {
    buildRecheckPlan, matchRecheckQuestion, MAX_RECHECK_PLAN_ORIGINALS, MAX_RECHECK_PLAN_QUESTIONS, originalIdentity, recheckLookupHref, recheckPlanCommand,
    recheckPlanOriginals, type RecheckMatches,
  } from '#lib/analysis/case-recheck-plan.ts';
  import type { RecheckPlanQuestion } from '#lib/analysis/case-recheck-questions.ts';
  import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  import CollectionPreflight from './CollectionPreflight.svelte';
  import CopyButton from './CopyButton.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';

  let { records, questions, filtered }: {
    records: readonly CaseRecord[];
    questions: readonly RecheckPlanQuestion[];
    filtered: boolean;
  } = $props();

  const LISTED = 100;
  /** One worker reads one batch, so cancelling stops soon and memory stays bounded. */
  const BATCH = { files: 16, bytes: 16 * 1024 * 1024 };
  const id = $props.id();
  const now = $derived(new Date($reviewClock).toISOString());
  const waiting = $derived(questions.filter(question => question.state === 'due' || question.state === 'unanswered'));
  const listed = $derived(waiting.slice(0, LISTED));
  const due = $derived(listed.filter(question => question.state === 'due'));
  const unanswered = $derived(listed.filter(question => question.state === 'unanswered'));
  const later = $derived(questions.filter(question => question.state === 'later').length);
  const answered = $derived(questions.filter(question => question.state === 'answered').length);

  /** The due questions that one reading allows start included. Every other choice is the analyst's. */
  let choices = $state.raw<ReadonlyMap<string, boolean>>(new Map());
  const first = $derived(new Set(due.slice(0, MAX_RECHECK_PLAN_QUESTIONS).map(question => question.key)));
  const included = (question: RecheckPlanQuestion) => choices.get(question.key) ?? first.has(question.key);
  const selected = $derived(listed.filter(included));
  // A replacement can keep every ID. Bind the reading to the actual Case snapshot.
  // A clock tick alone matters only if the selected questions move to a different state.
  const selection = $derived(JSON.stringify(selected.map(question => [question.key, question.state])));
  const signature = $derived({ records, selection });
  let checked = $state.raw<Readonly<{ signature: typeof signature; questions: readonly RecheckPlanQuestion[]; results: ReadonlyMap<string, RecheckMatches>; originals: number }> | null>(null);
  let recollect = $state.raw<ReadonlySet<string>>(new Set());
  let progress = $state(''), error = $state(''), heading = $state<HTMLHeadingElement>();
  let active: AbortController | null = null;
  const current = $derived(checked?.signature === signature ? checked : null);
  const plan = $derived(current ? buildRecheckPlan(current.questions, current.results, recollect) : null);

  const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;
  function stop() { active?.abort(); active = null; progress = ''; }
  function reset() { stop(); checked = null; error = ''; recollect = new Set(); }
  onDestroy(stop);
  onMount(() => {
    const workspace = currentBrowserWorkspaceId();
    return subscribeConsoleReferenceView(() => { if (currentBrowserWorkspaceId() !== workspace) reset(); });
  });
  // A changed selection or Case ends a reading that is still running for the earlier one.
  $effect(() => { signature; untrack(() => { if (active) { stop(); error = 'The selection or a Case changed while it was being read. Check again.'; } }); });

  function choose(keys: readonly string[], value: boolean) {
    const next = new Map(choices);
    for (const key of keys) next.set(key, value);
    choices = next;
  }

  async function check() {
    if (active || !selected.length || selected.length > MAX_RECHECK_PLAN_QUESTIONS) return;
    error = '';
    checked = null;
    recollect = new Set();
    const chosen = selected, basis = signature, originals = recheckPlanOriginals(chosen), at = now;
    if (originals.length > MAX_RECHECK_PLAN_ORIGINALS) {
      error = `These questions refer to ${originals.length} saved originals. Up to ${MAX_RECHECK_PLAN_ORIGINALS} are read at once, so include fewer questions. Nothing was read.`;
      return;
    }
    const controller = active = new AbortController(), reads = new Map<string, RetainedRecheckRead>();
    const readable: CaseAttachment[] = [];
    for (const item of originals) if (item.byteLength > MAX_RETAINED_RECHECK_BYTES) reads.set(originalIdentity(item), { state: 'oversize' }); else readable.push(item);
    try {
      for (let start = 0; start < readable.length;) {
        const batch: CaseAttachment[] = [];
        for (let bytes = 0; start + batch.length < readable.length && batch.length < BATCH.files; ) {
          const item = readable[start + batch.length]!;
          if (batch.length && bytes + item.byteLength > BATCH.bytes) break;
          batch.push(item);
          bytes += item.byteLength;
        }
        progress = `Reading saved originals ${start + 1} to ${start + batch.length} of ${readable.length}…`;
        const files = await readSelectedCaseFileBodies(batch);
        if (active !== controller) return;
        const facts = await runLookupEvidenceReplayWorker({ kind: 'recheck_facts',
          originals: batch.map((item, index) => ({ file: files[index]?.file ?? null, reference: { byteLength: item.byteLength, digestSha256: item.digestSha256 } })) }, controller.signal);
        if (active !== controller) return;
        batch.forEach((item, index) => reads.set(originalIdentity(item), facts[index]!));
        start += batch.length;
      }
      checked = { signature: basis, questions: chosen, results: new Map(chosen.map(question => [question.key, matchRecheckQuestion(question, reads, at)])), originals: originals.length };
      active = null;
      progress = '';
      await tick();
      heading?.focus();
    } catch (cause) {
      if (active !== controller) return;
      error = `${cause instanceof Error ? cause.message : 'The saved originals could not be read.'} No plan was made.`;
      stop();
    }
  }
  function toggleRecollect(key: string) {
    const next = new Set(recollect);
    if (!next.delete(key)) next.add(key);
    recollect = next;
  }
</script>

{#snippet choice(question: RecheckPlanQuestion)}
  <li><label><input type="checkbox" checked={included(question)} disabled={Boolean(progress)} onchange={event => choose([question.key], event.currentTarget.checked)}>
    <span><b>{question.statement}</b><small>{question.caseDomain}{question.context.targetHostname === question.caseDomain ? '' : ` · about ${question.context.targetHostname}`}{#if question.dueAt}{' · due '}<EvidenceTimestamp value={question.dueAt} copyable={false} />{/if}</small></span></label></li>
{/snippet}
{#snippet subject(question: RecheckPlanQuestion)}
  <a href={caseRecheckQuestionHref(question.caseId, question.id)}>{question.statement}</a> <span class="case">{question.caseDomain}</span>
{/snippet}
{#snippet rejections(question: RecheckPlanQuestion)}
  {const rows = $derived(plan?.rejected.get(question.key) ?? [])}
  {#if rows.length}<details><summary>Why {count(rows.length, 'saved item')} did not answer it</summary>
    <ul>{#each rows as row}<li>{row.name}: {row.reasons.join(' ')}</li>{/each}</ul></details>{/if}
{/snippet}

<section class="recheck-plan" aria-label="Plan of missing rechecks">
  <p>Checks what each Case already holds, then lists only the Lookups that are still needed. Opening this plan sends nothing and saves nothing.</p>
  {#if filtered}<p>Only Cases that match the current filters are included.</p>{/if}
  {#if listed.length}
    {#each [{ name: 'Due now', rows: due }, { name: 'Not answered yet', rows: unanswered }] as group}
      {#if group.rows.length}
        {const all = $derived(group.rows.every(included))}
        <fieldset disabled={Boolean(progress)}>
          <legend>{group.name} · {group.rows.length}</legend>
          {#if group.rows.length > 1}<button class="btn small" type="button" onclick={() => choose(group.rows.map(row => row.key), !all)}>{all ? 'Leave out all' : 'Include all'}<span class="sr-only">{group.name.toLowerCase()}</span></button>{/if}
          <ul class="choices">{#each group.rows as question (question.key)}{@render choice(question)}{/each}</ul>
        </fieldset>
      {/if}
    {/each}
  {:else}<p>No open recheck question is due or waiting for a first answer.</p>{/if}
  {#if waiting.length > listed.length}<p class="warning">{count(waiting.length - listed.length, 'more question is', 'more questions are')} not listed here. Filter the Cases to reach them.</p>{/if}
  {#if later || answered}<p>Not listed: {[later ? `${later} scheduled for later` : '', answered ? `${answered} answered with no further check scheduled` : ''].filter(Boolean).join(' and ')}.</p>{/if}
  {#if listed.length}
    <div class="run">
      <button class="primary" type="button" disabled={!selected.length || selected.length > MAX_RECHECK_PLAN_QUESTIONS || Boolean(progress)} onclick={() => void check()}>Check saved evidence for {count(selected.length, 'question')}</button>
      {#if progress}<button class="btn" type="button" onclick={() => { stop(); error = 'Stopped. No plan was made.'; }}>Stop</button>{/if}
    </div>
    {#if selected.length > MAX_RECHECK_PLAN_QUESTIONS}<p class="warning">Include up to {MAX_RECHECK_PLAN_QUESTIONS} questions at once.</p>{/if}
  {/if}
  {#if progress}<p role="status">{progress}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>
  {:else if checked && !current}<p role="status">The selection or a Case changed, so the earlier plan is no longer shown. Check again.</p>{/if}

  {#if plan && current}
    <div class="plan">
      <h2 tabindex="-1" bind:this={heading}>{count(plan.held.length, 'question')} already covered, {count(plan.actions.length, 'Lookup')} still needed</h2>
      <p>Read {count(current.originals, 'saved original')} and the pins of each Case. A question is answered only when you record its recheck.</p>
      {#if plan.held.length}
        <section aria-labelledby="{id}-held"><h3 id="{id}-held">Saved evidence to review first</h3>
          <ul class="rows">{#each plan.held as { question, matches } (question.key)}
            <li><div class="subject">{@render subject(question)}</div>
              {#each matches.slice(0, 3) as match}<p><b>{match.name}</b><span>{match.label} · {match.source} · {match.hostname} · observed <EvidenceTimestamp value={match.observedAt} copyable={false} /></span>
                {#if match.beforeDue}<span class="warning">Observed before this check was due. Decide whether it is recent enough.</span>{/if}</p>{/each}
              {#if matches.length > 3}<p>{count(matches.length - 3, 'older match', 'older matches')} not shown.</p>{/if}
              <button class="btn small" type="button" onclick={() => toggleRecollect(question.key)}>Plan a new Lookup instead<span class="sr-only">for {question.statement}</span></button></li>
          {/each}</ul></section>
      {/if}
      {#if plan.actions.length}
        <section aria-labelledby="{id}-needed"><h3 id="{id}-needed">Lookups still needed</h3>
          <ul class="rows">{#each plan.actions as action (action.key)}
            <li><div class="action"><h4>{action.mode === 'deep' ? 'Deep' : 'Fast'} Lookup of <span class="host">{action.target}</span></h4>
                <a class="btn small" href={recheckLookupHref(action)}>Prepare in Lookup<span class="sr-only">for {action.target}</span></a></div>
              <p>Could inform {count(action.needs.length, 'question')}:</p>
              <ol>{#each action.needs as need (need.question.key)}
                <li><div class="subject">{@render subject(need.question)}</div>
                  <p><span>Needs {need.field} from {need.sourceLabel} for {need.hostname}{need.question.answeredAt ? ', observed after the last answer' : ', observed after its baseline'}.</span>{#each need.notes as note}<span>{note}</span>{/each}</p>
                  {@render rejections(need.question)}
                  {#if recollect.has(need.question.key)}<button class="btn small" type="button" onclick={() => toggleRecollect(need.question.key)}>Use the saved evidence<span class="sr-only">for {need.question.statement}</span></button>{/if}</li>
              {/each}</ol>
              {#if new Set(action.needs.map(need => need.question.caseId)).size > 1}<p>These questions belong to different Cases. Save the result to each Case that needs it.</p>{/if}
              {#if action.securityTxt}
                <p>To check security.txt, select “Retrieve security.txt contacts” in Lookup. Neither this link nor the CLI plan selects it.</p>
              {/if}
              <CollectionPreflight preflight={buildLookupCollectionPreflight({ mode: action.mode, targetCount: 1, targetType: 'domain', includeSecurityTxt: false })} />
              <div class="command"><code>{recheckPlanCommand(action)}</code><CopyButton value={recheckPlanCommand(action)} label="Copy command" description="Copy command that previews the Lookup of {action.target} offline" /></div></li>
          {/each}</ul></section>
      {/if}
      {#if plan.manual.length}
        <section aria-labelledby="{id}-manual"><h3 id="{id}-manual">Needs a manual check</h3>
          <ul class="rows">{#each plan.manual as { question, reason } (question.key)}<li><div class="subject">{@render subject(question)}</div><p>{reason}</p>{@render rejections(question)}</li>{/each}</ul></section>
      {/if}
      <p>A Lookup can still return partial evidence, another source or nothing. This plan is a preview, not an approval.</p>
    </div>
  {/if}
</section>

<style>
  .recheck-plan,.plan,.plan section{display:grid;gap:12px;min-width:0;overflow-wrap:anywhere}
  .recheck-plan{padding-block:8px}
  p,small{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  fieldset{display:grid;gap:6px;min-width:0;margin:0;padding:0;border:0}
  fieldset .btn{justify-self:start}
  legend{padding:0;font-size:var(--text-sm);font-weight:650}
  ul,ol{margin:0;padding:0;list-style:none}
  .choices li{border-top:1px solid var(--border)}
  label{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding-block:8px}
  label>span,.rows p{display:grid;gap:2px;min-width:0}
  label b{font-size:var(--text-sm);font-weight:600}
  .run{display:flex;flex-wrap:wrap;gap:8px}
  h2,h3,h4{margin:0}
  h2{font-size:var(--text-md);scroll-margin-top:76px}
  h3{font-size:var(--text-sm)}
  h4{font-size:var(--text-sm);min-width:0}
  .host{font-family:var(--mono);font-weight:600}
  .rows>li{display:grid;gap:8px;min-width:0;padding-block:12px;border-top:1px solid var(--border)}
  .rows>li>.btn,.rows ol .btn{justify-self:start}
  .rows ol{display:grid;gap:10px;padding-left:12px;border-left:1px solid var(--border)}
  .rows ol>li{display:grid;gap:4px;min-width:0}
  .subject{font-size:var(--text-sm)}
  .case{color:var(--muted);font:var(--text-xs) var(--mono)}
  .action{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px}
  .command{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
  code{min-width:0;font:var(--text-xs)/1.5 var(--mono);overflow-wrap:anywhere}
  details{min-width:0}
  summary{cursor:pointer;min-height:32px;align-content:center;font-size:var(--text-xs)}
  details li{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .warning{color:var(--amber)}
  .error{color:var(--danger)}
</style>
