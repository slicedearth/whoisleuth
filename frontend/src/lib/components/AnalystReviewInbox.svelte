<script lang="ts">
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { onDestroy, tick, type ComponentProps } from 'svelte';
  import { currentBrowserWorkspaceId } from '#lib/browser-workspace-context.ts';
  import { restoreSubmittedFocus } from '../controllers/submitted-draft.ts';
  import { page as route } from '$app/state';
  import { goto } from '$app/navigation';
  import { handlesLocalLink } from '../link-activation.ts';
  import { setCaseNavigationContext } from '../console-workflow-state.ts';
  import { analystReviewNeedsAttention } from '../analysis/analyst-review-attention.ts';
  import Pagination from './Pagination.svelte';
  import AnalystReviewInboxItem from './AnalystReviewInboxItem.svelte';
  import AnalystWorkbench from './AnalystWorkbench.svelte';
  import { activateRetainedControl, openRetainedPeek } from '#lib/controllers/retained-peek-key.ts';
  import ReviewSessionControl from './ReviewSessionControl.svelte';
  import type { ReviewFormDraft, ReviewSessionPosition } from '../../../../packages/contracts/review-session-contract.mts';
  import { createReviewSessionBaseline, describeReviewSessionResume, mergeReviewSessionDrafts } from '../../../../packages/workspace/review-session.mts';
  import { MAX_ANALYST_REVIEW_ITEMS } from '../../../../packages/contracts/analyst-review-state-contract.mts';
  import {
    ANALYST_REVIEW_EVIDENCE_FAMILIES,
    ANALYST_REVIEW_KINDS,
    ANALYST_REVIEW_QUEUE_OPTIONS,
    analystReviewItemNeedsAttention,
    analystReviewQueues,
    filterAnalystReviewItems,
    type AnalystReviewAge,
    type AnalystReviewDismissalReason,
    type AnalystReviewNextAction,
    type AnalystReviewPriority,
    type AnalystReviewInbox,
    type AnalystReviewItem,
    type AnalystReviewKind,
    type AnalystReviewQueue,
    type AnalystReviewEvidenceFamily,
    type AnalystReviewLifecycleState,
  } from '../analysis/analyst-review-inbox.ts';
  import type { AnalystReviewDisposition } from '../analysis/analyst-review-state.ts';

  const PAGE_SIZE = 25;

  let {
    inbox,
    sourcesAvailable = false,
    selectedSubjectKey = '',
    now = new Date().toISOString(),
    related,
    oninspect,
    ondismiss,
    onreview,
  }: {
    inbox: AnalystReviewInbox;
    sourcesAvailable?: boolean;
    selectedSubjectKey?: string;
    now?: string;
    /** Where the open item can be compared with other domains, once that is known. */
    related?: (item: AnalystReviewItem) => Readonly<{ label: string; href: string }> | null;
    /** The item whose detail is open, whenever that changes. */
    oninspect?: (item: AnalystReviewItem | null) => void;
    ondismiss?: (item: AnalystReviewItem, reason: AnalystReviewDismissalReason) => void | Promise<void>;
    onreview?: (item: AnalystReviewItem, input: { disposition: AnalystReviewDisposition; rationale: string; expiresAt: string | null; reviewDueAt: string | null }) => void | Promise<void>;
  } = $props();
  const attentionOnly = $derived(route.url.searchParams.get('attention') === '1');
  const queue = $derived<AnalystReviewQueue>(ANALYST_REVIEW_QUEUE_OPTIONS.find(option => option.value === route.url.searchParams.get('queue'))?.value ?? 'needs_action');
  let kindFilter = $state<AnalystReviewKind | ''>('');
  let sourceFilter = $state('');
  let ageFilter = $state<AnalystReviewAge | ''>('');
  let caseFilter = $state('');
  let priorityFilter = $state<AnalystReviewPriority | ''>('');
  let nextActionFilter = $state<AnalystReviewNextAction | ''>('');
  let evidenceFamilyFilter = $state<AnalystReviewEvidenceFamily | ''>('');
  let newOnly = $state(false);
  let lifecycleFilter = $state<AnalystReviewLifecycleState | ''>('');
  const activeFilterCount = $derived([
    newOnly, kindFilter, sourceFilter, ageFilter, caseFilter.trim(), priorityFilter, nextActionFilter, evidenceFamilyFilter, lifecycleFilter,
  ].filter(Boolean).length);
  let page = $state(1);
  /** Undefined until the reader chooses. The first item is then open beside the queue, or the queue comes first where only one of them fits. */
  let expandedId = $state<string | null | undefined>(undefined);
  let narrow = $state(false);
  let titleShown = $state(false);
  let reviewDrafts = $state<ReviewFormDraft[]>([]);
  let restoreRevision = $state(0);
  let showDrafts = $state(false);
  let itemsElement = $state<HTMLOListElement>();
  let inboxElement = $state<HTMLElement>();
  let draftsSummary = $state<HTMLElement>();
  const focusedCaseId = $derived(route.url.searchParams.get('case-review') ?? '');
  const emptyInbox = $derived(!inbox.items.length && !inbox.truncated);
  const scopedItems = $derived(focusedCaseId ? inbox.items.filter(item => item.caseId === focusedCaseId) : inbox.items);
  const sourceOptions = $derived([...new Set(inbox.items.flatMap((item) => item.sourceIds))].sort());
  const evidenceFamilyOptions = $derived([...new Set(inbox.items.map((item) => item.evidenceFamily))].sort());
  const queues = $derived(analystReviewQueues(scopedItems, now));
  const fresh = $derived(scopedItems.filter(item=>item.lifecycle.decision===null && item.lifecycle.state==='open'));
  const filteredByQueue = $derived.by(() => {
    if (selectedSubjectKey) return scopedItems.filter(item => item.subjectKey === selectedSubjectKey);
    if (attentionOnly) return scopedItems.filter(item => analystReviewItemNeedsAttention(item, now));
    const items = newOnly ? fresh : queues[queue];
    return kindFilter ? items.filter(item => item.kind === kindFilter) : items;
  });
  const filtered = $derived(selectedSubjectKey ? filteredByQueue : filterAnalystReviewItems(filteredByQueue, {
    ...(sourceFilter ? { source: sourceFilter } : {}),
    ...(ageFilter ? { age: ageFilter } : {}),
    ...(caseFilter ? { caseQuery: caseFilter } : {}),
    ...(priorityFilter ? { priority: priorityFilter } : {}),
    ...(nextActionFilter ? { nextAction: nextActionFilter } : {}),
    ...(evidenceFamilyFilter ? { evidenceFamily: evidenceFamilyFilter } : {}),
    ...(lifecycleFilter ? { lifecycle: lifecycleFilter } : {}),
  }));
  const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(page, pageCount));
  const visible = $derived(filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE));
  const expanded = $derived(expandedId !== undefined ? expandedId : narrow && !selectedSubjectKey ? null : visible[0]?.id);
  const filterKey = $derived(JSON.stringify([attentionOnly, newOnly, queue, focusedCaseId, selectedSubjectKey, kindFilter,
    sourceFilter, ageFilter, caseFilter, priorityFilter, nextActionFilter, evidenceFamilyFilter, lifecycleFilter]));
  $effect(() => { filterKey; page = 1; expandedId = undefined; titleShown = document.activeElement?.id === 'review-inbox-title'; });
  const currentItem = $derived(filtered.find(item => item.id === expanded));
  $effect(() => { oninspect?.(currentItem ?? null); });
  const currentBaseline = $derived(createReviewSessionBaseline(filtered, { sourcesAvailable, truncated: inbox.truncated }));
  const position = $derived<ReviewSessionPosition>({
    question: null,
    // The evidence of every matching item. Only saving or comparing a position needs it.
    get baseline() { return currentBaseline; },
    filters: { queue, attentionOnly, focusedCaseId, kind: kindFilter, source: sourceFilter, age: ageFilter, caseQuery: caseFilter,
      priority: priorityFilter, nextAction: nextActionFilter, evidenceFamily: evidenceFamilyFilter, lifecycle: lifecycleFilter },
    selected: currentItem ? { id: currentItem.id, subjectKey: currentItem.subjectKey, materialFingerprint: currentItem.materialFingerprint, caseId: currentItem.caseId } : null,
    drafts: reviewDrafts,
  });
  const admissionRows = $derived(ANALYST_REVIEW_EVIDENCE_FAMILIES
    .map((family) => ({ family, ...inbox.admission.byEvidenceFamily[family] }))
    .filter((row) => row.totalAtLeast > 0));

  function revisit(state: AnalystReviewLifecycleState) {
    resetDetailFilters();
    setQueue('all');
    lifecycleFilter = state;
  }
  function setQueue(value: AnalystReviewQueue, firstReview = false) {
    if(lifecycleFilter==='suppressed')lifecycleFilter='';
    newOnly = firstReview;
    const url = new URL(route.url.href);
    url.searchParams.delete('attention');
    url.searchParams.set('queue', value);
    void goto(`${url.pathname}${url.search}${url.hash}`, { reset: false });
    page = 1;
  }

  function retainCaseReturn(event: MouseEvent, item: AnalystReviewItem) {
    if (!handlesLocalLink(event) || !item.caseId) return;
    const target = new URL(item.href, route.url.href);
    if (target.origin !== route.url.origin || target.pathname !== '/cases' || target.searchParams.get('case') !== item.caseId) return;
    setCaseNavigationContext(item.caseId, `${route.url.pathname}${route.url.search}${route.url.hash}`, 'review inbox');
  }

  function resetDetailFilters() {
    newOnly = false;
    kindFilter = '';
    sourceFilter = '';
    ageFilter = '';
    caseFilter = '';
    priorityFilter = '';
    nextActionFilter = '';
    evidenceFamilyFilter = '';
    lifecycleFilter = '';
    page = 1;
  }

  function omissionText(row: { omittedAtLeast: number; totalIsExact: boolean }): string {
    if (row.totalIsExact) return `${row.omittedAtLeast} omitted`;
    return row.omittedAtLeast > 0 ? `at least ${row.omittedAtLeast} omitted` : 'additional items may be omitted';
  }

  async function focusReview(index: number) {
    const item = filtered[index];
    if (!item) return;
    page = Math.floor(index / PAGE_SIZE) + 1;
    expandedId = item.id;
    await tick();
    const visibleIndex = visible.findIndex(current => current.id === item.id);
    if (visibleIndex < 0 || expandedId !== item.id) return;
    itemsElement?.querySelectorAll<HTMLElement>(':scope > li > article > header > h4')[visibleIndex]?.focus();
  }

  let resumeGeneration = 0, disposed = false;
  onDestroy(() => { disposed = true; resumeGeneration++; });
  const resumeReview: ComponentProps<typeof ReviewSessionControl>['onresume'] = async (saved, ownsRequest) => {
    const generation = ++resumeGeneration, workspace = currentBrowserWorkspaceId();
    const current = () => !disposed && generation === resumeGeneration && ownsRequest() && workspace === currentBrowserWorkspaceId();
    if (!mergeReviewSessionDrafts(saved.drafts, reviewDrafts)) return { message: 'Saved and current forms exceed one admitted review queue. Finish or discard current drafts before resuming; no forms were removed.' };
    const url = new URL(route.url.href);
    url.searchParams.delete('review');
    url.searchParams.delete('resume');
    url.searchParams.delete('attention');
    url.searchParams.delete('case-review');
    url.searchParams.set('queue', saved.filters.queue);
    if (saved.filters.attentionOnly) url.searchParams.set('attention', '1');
    if (saved.filters.focusedCaseId) url.searchParams.set('case-review', saved.filters.focusedCaseId);
    await goto(`${url.pathname}${url.search}${url.hash}`, { reset: false });
    if (!current()) return { message: 'Review context changed before resume completed. No saved form was replayed.' };
    kindFilter = saved.filters.kind; sourceFilter = saved.filters.source; ageFilter = saved.filters.age;
    caseFilter = saved.filters.caseQuery; priorityFilter = saved.filters.priority; nextActionFilter = saved.filters.nextAction;
    newOnly = false;
    evidenceFamilyFilter = saved.filters.evidenceFamily; lifecycleFilter = saved.filters.lifecycle;
    await tick();
    if (!current()) return { message: 'Review context changed before resume completed. No saved form was replayed.' };
    // Reconcile after asynchronous navigation so a newer open form always wins.
    const retained = mergeReviewSessionDrafts(saved.drafts, reviewDrafts);
    if (!retained) return { message: 'Saved and current forms exceed one admitted review queue. No forms were removed.' };
    reviewDrafts = retained.drafts;
    restoreRevision += 1;
    const briefing = describeReviewSessionResume(saved, filtered, retained, currentBaseline);
    const selected = briefing.selected;
    if (selected.index >= 0) await focusReview(selected.index);
    else { page = 1; expandedId = null; }
    if (selected.state === 'changed') return { briefing, message: 'Position restored. The selected review has changed since this checkpoint; inspect the current evidence before deciding.' };
    if (selected.state === 'unavailable' || selected.state === 'ambiguous') return { briefing, message: 'Filters restored, but the saved item is unavailable or ambiguous in the current results. No other item was substituted.' };
    return { briefing, message: 'Review position restored against current results. No decision or collection was replayed.' };
  };

  const nextUnresolved = $derived(filtered.findIndex((item, index) =>
    index > currentIndex && analystReviewNeedsAttention(item.lifecycle)));
  const currentIndex = $derived(filtered.findIndex(item => item.id === expanded));
  const alsoWaiting = $derived.by(() => {
    if (queue !== 'needs_action' || attentionOnly) return 0;
    const due = new Set(queues.needs_action.map(item => item.id));
    return queues.waiting.filter(item => due.has(item.id)).length;
  });
  const words = (value: string) => value.replaceAll('_', ' ');
  const queueLine = (item: AnalystReviewItem & { lifecycle: { state: string } }) => [
    words(item.nextAction), words(item.evidenceFamily), item.completeness === 'complete' ? '' : item.completeness,
    item.lifecycle.state === 'open' ? '' : words(item.lifecycle.state),
  ].filter(Boolean).join(' · ');

  async function reviewMutation(item: AnalystReviewItem, operation: () => void | Promise<void>, advance = false) {
    const next = advance && currentIndex >= 0 ? filtered[currentIndex + 1] : null;
    const scope = filterKey;
    const workspace = currentBrowserWorkspaceId();
    let saved = false;
    const origin = inboxElement?.contains(document.activeElement) ? document.activeElement : null;
    let leftForm = false;
    const moved = (event: FocusEvent) => { if (event.target !== origin) leftForm = true; };
    if (next) document.addEventListener('focusin', moved);
    expandedId = item.id;
    try { await operation(); saved = true; }
    finally {
      await tick();
      document.removeEventListener('focusin', moved);
      if (!disposed && !leftForm && saved && next && scope === filterKey && workspace === currentBrowserWorkspaceId()
          && expanded === item.id && origin && (document.activeElement === origin || document.activeElement === document.body)) {
        const destination = filtered.findIndex(candidate => candidate.id === next.id && candidate.subjectKey === next.subjectKey);
        if (destination >= 0) await focusReview(destination);
      }
      if (origin && !origin.isConnected) restoreSubmittedFocus(origin, inboxElement?.querySelector<HTMLElement>('#review-inbox-title'), inboxElement);
    }
  }

  async function discardDraft(id: string, origin: EventTarget | null) {
    reviewDrafts = reviewDrafts.filter(current => current.id !== id);
    restoreRevision += 1;
    await tick();
    restoreSubmittedFocus(origin instanceof Element ? origin : null,
      draftsSummary?.isConnected ? draftsSummary : inboxElement?.querySelector<HTMLElement>('#review-inbox-title'), inboxElement);
  }
</script>

{#snippet session()}
  {#if !newOnly}<ReviewSessionControl {position} onresume={resumeReview} resumeRequested={route.url.searchParams.get('resume') === '1'} />{/if}
{/snippet}

<svelte:window onkeydown={(event)=>{
 if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.defaultPrevented||event.repeat
   ||document.querySelector('dialog:modal')||(event.target as Element)?.closest('input,textarea,select,[contenteditable]'))return;
 const by=event.key==='ArrowDown'?1:event.key==='ArrowUp'?-1:0;
 if(by&&filtered[currentIndex+by]){event.preventDefault();void focusReview(currentIndex+by)}
}}/>
<section class="review-inbox card" aria-label="Review inbox" bind:this={inboxElement}>
  {#if emptyInbox}
    <div class="empty-start empty-state">
      <InvestigationSketch scene="inbox" />
      <h2 id="review-inbox-title" tabindex="-1">No retained review items</h2>
      <p>Save an observation in a <a href="/cases">Case</a> to review changes here. <a href="/demo#case-practice">Try a practice Case</a>.</p>
      <div class="toolbar"><a class="primary" href="/lookup">Investigate a domain</a></div>
    </div>
  {/if}
  {#if reviewDrafts.length}
    <details class="current-drafts" bind:open={showDrafts}>
      <summary bind:this={draftsSummary}>Unfinished review forms ({reviewDrafts.length})</summary>
      {#if showDrafts}
        <p class="notice">Discarding here clears the form for this visit. Save the current position again to replace any checkpoint copy.</p>
        <ol>{#each reviewDrafts as draft, index (draft.id)}
          {const label = $derived(inbox.items.find(item => item.id === draft.id)?.title ?? 'Review no longer in the current inbox')}
          <li><strong>{label}</strong><p>{draft.rationale || 'No rationale entered.'}</p>
            {#if draft.uncertain}<p>This decision may already have been saved. Check its current state; discarding the form does not cancel or undo a write.</p>{/if}
            <button type="button" class="btn" aria-label={`Discard ${draft.uncertain ? 'uncertain ' : ''}draft ${index + 1}: ${label}`} onclick={event => void discardDraft(draft.id, event.currentTarget)}>{draft.uncertain ? 'Discard uncertain draft' : 'Discard draft'}</button>
          </li>
        {/each}</ol>
      {/if}
    </details>
  {/if}
  {#if inbox.items.length || inbox.truncated}
  <div class={['inbox-heading', { shown: titleShown || Boolean(focusedCaseId || selectedSubjectKey) }]} onfocusin={() => titleShown = true}>
    <div>
      <h2 id="review-inbox-title" tabindex="-1">Retained review items</h2>
      {#if focusedCaseId}<p>Associated with the selected Case.</p>{/if}
    </div>
    {#if inbox.items.length || inbox.truncated}<strong>{scopedItems.length}<span class="sr-only"> retained review {scopedItems.length === 1 ? 'item' : 'items'}{focusedCaseId ? ' for the selected Case' : ''}</span></strong>{/if}
  </div>
  {/if}

  {#if selectedSubjectKey}
    <p class="selected-review" role="status">{filteredByQueue.length ? 'Showing the selected review and its retained history.' : 'The selected review is unavailable in the admitted inbox. No other review has been substituted.'} <a href="/monitor?view=inbox&queue=all#review-inbox-title">Show all review items</a></p>
  {/if}
  {#if inbox.items.length && !selectedSubjectKey}
  {#if focusedCaseId || attentionOnly}
    <div class="filter-context">
      {#if focusedCaseId}<p>Selected Case · <a href="/monitor?view=inbox&queue=all">Show all Cases</a></p>{/if}
      {#if attentionOnly}<p role="status">Attention needed · {filteredByQueue.length} {filteredByQueue.length === 1 ? 'item' : 'items'}</p>{/if}
    </div>
  {/if}
    {#if newOnly}<p role="status">New findings only · No previous decision on file. <button type="button" class="text-link" onclick={()=>newOnly=false}>Show all</button></p>{/if}
  <div class="queue-settings">
  <div class="filters" role="group" aria-label="Review queue">
    <button class={['history-only',{active:newOnly}]} type="button" aria-pressed={newOnly} onclick={()=>{resetDetailFilters();setQueue('all',true)}}>New <span>{fresh.length}</span></button>
        <button class={['history-only',{active:lifecycleFilter==='suppressed'}]} type="button" aria-pressed={lifecycleFilter==='suppressed'} onclick={()=>revisit('suppressed')}>Set aside <span>{scopedItems.filter(item=>item.lifecycle.state==='suppressed').length}</span></button>
        <select aria-label="Choose review queue" value={attentionOnly || newOnly || lifecycleFilter==='suppressed' ? '' : queue}
      onchange={event => {
        const selected = ANALYST_REVIEW_QUEUE_OPTIONS.find(option => option.value === event.currentTarget.value);
        if (selected) setQueue(selected.value);
      }}>
      {#if attentionOnly || newOnly || lifecycleFilter==='suppressed'}<option value="" disabled>{newOnly?'New':lifecycleFilter==='suppressed'?'Set aside':'Attention needed'} ({filteredByQueue.length})</option>{/if}
      {#each ANALYST_REVIEW_QUEUE_OPTIONS as option}
        <option value={option.value}>{option.label} ({queues[option.value].length})</option>
      {/each}
    </select>
    {#each ANALYST_REVIEW_QUEUE_OPTIONS as option}
      <button type="button" class={{ active: !attentionOnly && !newOnly && lifecycleFilter!=='suppressed' && queue === option.value }} aria-pressed={!attentionOnly && !newOnly && lifecycleFilter!=='suppressed' && queue === option.value} onclick={() => setQueue(option.value)}>
        {option.label} <span>{queues[option.value].length}</span>
      </button>
    {/each}
  </div>
  <details class="advanced-filters">
    <summary class="utility-action">Advanced filters{activeFilterCount ? ' · ' + activeFilterCount + ' active' : ''}</summary>
    <div class="detail-filters responsive-grid" role="group" aria-label="Advanced review filters">
      <label class="field">Item type
        <select bind:value={kindFilter} onchange={() => { page = 1; }}>
          <option value="">All item types</option>
          {#each ANALYST_REVIEW_KINDS as kind}<option value={kind}>{kind.replaceAll('_', ' ')}</option>{/each}
        </select>
      </label>
      <label class="field">Source
        <select bind:value={sourceFilter} onchange={() => { page = 1; }}>
          <option value="">All sources</option>
          {#each sourceOptions as source}<option value={source}>{source.replaceAll('_', ' ')}</option>{/each}
        </select>
      </label>
      <label class="field">Age
        <select bind:value={ageFilter} onchange={() => { page = 1; }}>
          <option value="">Any age</option>
          <option value="current">Current</option><option value="aging">Ageing</option><option value="stale">Stale</option><option value="unknown">Age unknown</option>
        </select>
      </label>
      <label class="field">Case
        <input bind:value={caseFilter} oninput={() => { page = 1; }} maxlength="253" placeholder="Filter domain" />
      </label>
      <label class="field">Priority
        <select bind:value={priorityFilter} onchange={() => { page = 1; }}>
          <option value="">Any priority</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option>
        </select>
      </label>
      <label class="field">Next action
        <select bind:value={nextActionFilter} onchange={() => { page = 1; }}>
          <option value="">Any action</option><option value="review">Review</option><option value="refresh">Refresh</option><option value="follow_up">Follow up</option><option value="resume">Resume</option>
        </select>
      </label>
      <label class="field">Evidence family
        <select bind:value={evidenceFamilyFilter} onchange={() => { page = 1; }}>
          <option value="">All families</option>
          {#each evidenceFamilyOptions as family}<option value={family}>{family.replaceAll('_', ' ')}</option>{/each}
        </select>
      </label>
      <label class="field">Review state
        <select bind:value={lifecycleFilter} onchange={() => { page = 1; }}>
          <option value="">All review states</option>
          <option value="open">Open</option><option value="expected">Expected</option><option value="suppressed">Suppressed</option><option value="resolved">Resolved</option><option value="expired">Expired</option><option value="invalidated">Invalidated</option><option value="recurred">Recurred</option><option value="orphaned">Source unavailable</option>
        </select>
      </label>
      <button type="button" class="btn reset" onclick={resetDetailFilters}>Reset advanced filters</button>
    </div>
  </details>
  {@render session()}
  </div>
  {#if queue === 'waiting' && !attentionOnly}
    <p class="notice">Current evidence, provider, review-time and decision dependencies. Items can also appear in Needs action.</p>
  {:else if alsoWaiting}
    <p class="notice">{alsoWaiting} of these {queues.needs_action.length} {alsoWaiting === 1 ? 'is' : 'are'} also waiting on something else.</p>
  {/if}
  {:else if !selectedSubjectKey}
    {@render session()}
  {/if}

  {#if visible.length}
    <AnalystWorkbench label="Review items" selected={currentItem?.id ?? null} detailTitle={`Review ${currentIndex + 1} of ${filtered.length}`} paired bind:narrow onclose={() => expandedId = null}>
      {#snippet queue()}
        <ol class="review-queue">
          {#each visible as item (item.id)}
            <li class={{ inspected: expanded === item.id }}>
              <button type="button" aria-controls={`review-detail-${encodeURIComponent(item.id)}`} aria-pressed={expanded === item.id} aria-keyshortcuts="P" title="Preview retained evidence: P while this button is focused" onclick={event => activateRetainedControl(event.currentTarget, () => expandedId = item.id)} onkeydown={event => openRetainedPeek(event, () => expandedId = item.id)}>
                <strong><span class="sr-only">Inspect review: </span>{item.title}</strong>
                <span>{queueLine(item)}</span>
              </button>
            </li>
          {/each}
        </ol>
        <Pagination currentPage={currentPage} {pageCount} setPage={(value) => { page = value; expandedId = undefined; }} ariaLabel="Review inbox pages" />
      {/snippet}
      {#snippet children()}
    <div class="lines wide-action">
    <button type="button" class="text-link" aria-keyshortcuts="Alt+ArrowUp" disabled={currentIndex<=0} onclick={()=>focusReview(currentIndex-1)}>Previous</button>
    · {currentIndex+1} of {filtered.length} ·
    <button type="button" class="text-link" data-console-action="review-inbox" aria-keyshortcuts="Alt+ArrowDown" disabled={currentIndex>=filtered.length-1} onclick={()=>focusReview(currentIndex+1)}>Next</button>
    </div>
    <ol class="items" bind:this={itemsElement}>
      {#key restoreRevision}
      {#each visible as item, index (item.id)}
        <li id={`review-detail-${encodeURIComponent(item.id)}`} hidden={expanded !== item.id}>
          <AnalystReviewInboxItem {item} {now} expanded={expanded === item.id}
            related={expanded === item.id ? related?.(item) ?? null : null}
            {...(reviewDrafts.find(draft => draft.id === item.id) ? { restoredDraft: reviewDrafts.find(draft => draft.id === item.id)! } : {})}
            draftCapacityReached={reviewDrafts.length >= MAX_ANALYST_REVIEW_ITEMS && !reviewDrafts.some(draft => draft.id === item.id)}
            ondraft={draft => { reviewDrafts = [...reviewDrafts.filter(current => current.id !== item.id), ...(draft ? [draft] : [])]; }}
            {...((currentPage - 1) * PAGE_SIZE + index > 0 ? { onprevious: () => void focusReview((currentPage - 1) * PAGE_SIZE + index - 1) } : {})}
            {...((currentPage - 1) * PAGE_SIZE + index + 1 < filtered.length ? { onnext: () => void focusReview((currentPage - 1) * PAGE_SIZE + index + 1) } : {})}
            {...(expanded === item.id && nextUnresolved >= 0 ? { onskip: () => void focusReview(nextUnresolved) } : {})}
            {...(ondismiss ? { ondismiss: (current, reason) => reviewMutation(current, () => ondismiss?.(current, reason)) } : {})}
            {...(onreview ? { onreview: (current, input, advance) => reviewMutation(current, () => onreview?.(current, input), advance) } : {})}
            onopen={(event) => retainCaseReturn(event, item)} />
        </li>
      {/each}
      {/key}
    </ol>
      {/snippet}
    </AnalystWorkbench>
  {:else if !emptyInbox}
    <p class="empty">No retained items match this review filter.</p>
  {/if}

  {#if inbox.truncated}
    <div class="admission-warning">
      <p class="warning">
        Showing {inbox.admission.displayed} of {inbox.admission.totalIsExact ? '' : 'at least '}{inbox.admission.totalAtLeast} review items.
        {#if inbox.admission.omittedAtLeast > 0} At least {inbox.admission.omittedAtLeast} lower-ranked {inbox.admission.omittedAtLeast === 1 ? 'item is' : 'items are'} omitted.{:else} One or more sources reached an earlier bound, so additional items may be omitted.{/if}
      </p>
      <details>
        <summary>Admission by evidence family</summary>
        <ul>
          {#each admissionRows as row}
            <li><span>{row.family.replaceAll('_', ' ')}</span><span>{row.displayed} shown · {omissionText(row)}</span></li>
          {/each}
        </ul>
      </details>
    </div>
  {/if}
  {#if !emptyInbox && inbox.limitations.length}
  <details class="review-scope"><summary>Review scope and limitations</summary><ul class="limitations">{#each inbox.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>
  {/if}
</section>

<style>
  .review-inbox{padding:var(--card-pad)}
  .current-drafts{margin-block:12px}.current-drafts li{overflow-wrap:anywhere;margin-block:12px}.current-drafts p{white-space:pre-wrap}
  .empty-start{display:grid;justify-items:start;gap:8px;margin:0 0 20px}
  .empty-start h2{font-size:var(--text-lg)}
  .review-scope{margin-top:16px;padding-top:10px;border-top:1px solid var(--border)}
  .review-scope summary{cursor:pointer;font-size:var(--text-sm)}
  .inbox-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
  /* The page heading, the tab and the queue already say this. It stays the place where focus returns to. Once it is shown it keeps
     its place when focus leaves, or the page would move under a pointer that is being pressed and lose the click. */
  .inbox-heading:not(.shown){position:absolute;clip-path:inset(50%);height:1px;width:1px;overflow:hidden}
  .inbox-heading h2,.inbox-heading p{margin:0}
  .inbox-heading h2{margin-top:3px;font:700 var(--text-lg) var(--font-heading)}
  .inbox-heading>div>p:last-child{margin-top:7px;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .inbox-heading>strong{color:var(--text);font:650 1.4rem var(--font-heading);font-variant-numeric:tabular-nums}
  .filter-context{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:14px;color:var(--muted);font-size:var(--text-sm)}
  .filter-context p{margin:0}
  .filters select{display:none}
  .filters{display:flex;flex-wrap:wrap;gap:5px;margin:14px 0}
  .filters button{display:flex;gap:7px;align-items:center;min-height:36px;padding:3px 9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:transparent;color:var(--muted);font:650 var(--text-xs) var(--font-heading)}
  .filters button.active{border-color:rgb(var(--interface-accent-rgb) / .55);background:rgb(var(--interface-accent-rgb) / .08);color:var(--interface-accent)}
  .filters button span{color:var(--muted);font-size:var(--text-2xs);font-variant-numeric:tabular-nums}
  .queue-settings{display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;margin-bottom:12px}
  .queue-settings>:global(.review-session){margin:0}.queue-settings>:global(.review-session[open]){flex-basis:100%}
  .notice{margin:0 0 10px;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .advanced-filters{min-width:0}
  .advanced-filters[open]{flex-basis:100%}
  .queue-settings .filters{margin:4px 0;flex:1 1 auto;min-width:0}.advanced-filters>summary{width:fit-content;min-height:44px;align-content:center;cursor:pointer;color:var(--muted);font:650 var(--text-xs) var(--font-heading)}
  .detail-filters{--grid-min:13rem;align-items:end;margin-top:12px}
  .detail-filters select,.detail-filters input{min-width:0}
  .detail-filters .reset:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .admission-warning{display:grid;gap:7px;margin-top:14px}.admission-warning .warning{margin:0}.admission-warning details{font-size:var(--text-xs)}.admission-warning summary{cursor:pointer;font:700 var(--text-xs) var(--font-heading)}.admission-warning ul{display:grid;gap:4px;margin:8px 0 0;padding:0;list-style:none}.admission-warning li{display:flex;justify-content:space-between;gap:16px;color:var(--muted);font-size:var(--text-2xs);line-height:1.4}.admission-warning li span:first-child{color:var(--text);text-transform:capitalize}
  .items{display:grid;gap:0;margin:0;padding:0;list-style:none}
  .items>li{min-width:0}
  .review-queue { display: grid; list-style: none; margin: 0; padding: 0; }
  .review-queue li { min-width: 0; border-bottom: 1px solid var(--border); }
  .review-queue button { display: grid; gap: 3px; width: 100%; min-height: 56px; padding: 11px 12px; border: 0; background: transparent; color: var(--text); font: inherit; text-align: start; overflow-wrap: anywhere; cursor: pointer; }
  .review-queue button:hover { background: var(--control-hover); }
  .review-queue button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .review-queue li.inspected { background:var(--selection-surface); box-shadow:inset 3px 0 var(--interface-accent); }
  .review-queue strong { font-size: var(--text-sm); }
  .review-queue span { color: var(--muted); font-size: var(--text-xs); }
  .review-queue span::first-letter { text-transform: uppercase; }
  .selected-review{margin:14px 0;color:var(--muted);font-size:var(--text-sm);line-height:1.5;overflow-wrap:anywhere}
  .empty,.warning,.limitations{color:var(--muted);font-size:var(--text-sm)}
  .warning{color:var(--amber)}
  .limitations{margin:18px 0 0;padding-left:20px}
  @media(max-width:640px){
    .filters{display:block}
    .queue-settings{gap:0 16px;margin-bottom:6px}
    .queue-settings .filters{flex-basis:100%}
    .filters button{display:none}
    .filters select{display:block;min-width:0;width:100%;min-height:44px;font-size:var(--text-sm)}
    .filters button,.detail-filters select,.detail-filters input,.detail-filters .reset{min-height:44px}
  }
  .empty-start {grid-template-columns:auto minmax(0,1fr);align-items:center;gap:8px 12px}
  .empty-start :global(svg){width:50px;margin:0}
  .empty-start :is(p,.toolbar){grid-column:1/-1;margin:2px 0}
  .empty-start p{font:400 .9rem/1.55 var(--font-sans);color:var(--muted)}

  .review-inbox .filters button.history-only{display:flex}
  @media(min-width:901px){
   .review-inbox .filters button{border:0;border-radius:4px;font-size:.86rem;min-height:38px}
   .review-inbox .filters button.active{background:var(--selection-surface);box-shadow:inset 0 -2px var(--interface-accent)}
  }
</style>
