<script lang="ts">
  import { page } from '$app/state';
  import { beforeNavigate, goto } from '$app/navigation';
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import EvidenceTimestamp from '#lib/components/EvidenceTimestamp.svelte';
  import CaseRelationships from '#lib/components/CaseRelationships.svelte';
  import CaseActivity from './CaseActivity.svelte';
  import CaseBenchSubjects from './CaseBenchSubjects.svelte';
  import CaseBenchWorkpad from './CaseBenchWorkpad.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import { caseNextQuestion } from '#lib/analysis/case-next-question.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { caseWorkspaceRelationships } from '#lib/analysis/case-workspace-relationships.ts';
  import EvidenceTimeline from '#lib/components/EvidenceTimeline.svelte';
  import CaseReportExport from '#lib/components/CaseReportExport.svelte';
  import CaseResponseWorkspace from '#lib/components/CaseResponseWorkspace.svelte';
  import CaseBrandAssociations from '#lib/components/CaseBrandAssociations.svelte';
  import CaseAnalystContext from '#lib/components/CaseAnalystContext.svelte';
  import TemporaryCaseboard from '#lib/components/TemporaryCaseboard.svelte';
  import { readCaseNavigationContext, pinConsoleCaseCheckpoint, readConsoleCaseSourcePin, readConsoleReferenceView, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { loadReviewSession } from '#lib/review-session.ts';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { keepFocusBelow } from '#lib/visible-focus.ts';
  import { restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import { CASE_WORKSPACE_SECTIONS, caseNoticeIntakeRequest, caseRecheckQuestionRequest, caseRecordedDeliveryAnchor, caseRecordedDeliveryPrefix, caseSavedNotesAnchor,
    caseSourcePinAnchor, caseSourcePinNavigationId, caseWorkspaceHref, caseWorkspaceSection, retainedCaseSourcePinId, type CaseWorkspaceSection } from '#lib/analysis/case-response-stage.ts';
  import { caseRecordedDeliveries } from '../../../../packages/cases/case-delivery-comparison.mts';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import {
    CASE_DISPOSITIONS,
    caseStatusOptionsForDirectEdit,
    dispositionLabel,
    statusLabel,
  } from '../../../../packages/cases/case-record-decisions.mts';
  import { CASE_REVIEW_REASONS, MAX_NOTE_LENGTH } from '../../../../packages/cases/case-record-contracts.mts';
  import { caseLookupTarget } from '../../../../packages/cases/case-evidence-model.mts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { sourceLabel } from '../../../../packages/cases/case-record-core.mts';
  import type { CaseRecord } from '../cases.ts';

  let {
    record, allRecords, bench, tagDraft, setTagDraft, noteDraft, setNoteDraft, pendingNoteCaseIds,
    selectCase, returnToList, setStatus, setDisposition, setReviewReason,
    addBrandProfileAssociation, removeBrandProfileAssociation, saveTags, addNote, removeCase,
    refreshCases, installCommittedCaseSnapshot, setMessage, brandProfiles, brandProfilesUnavailable, drafts, switchList,
  }: {
    record: CaseRecord;
    allRecords: CaseRecord[];
    bench: boolean;
    tagDraft: string;
    setTagDraft: (value: string) => void;
    noteDraft: string;
    setNoteDraft: (value: string) => void;
    pendingNoteCaseIds: string[];
    selectCase: (record: CaseRecord) => void;
    returnToList: () => void | Promise<void>;
    setStatus: (record: CaseRecord, value: string) => void;
    setDisposition: (record: CaseRecord, value: string) => void;
    setReviewReason: (record: CaseRecord, value: string) => void;
    addBrandProfileAssociation: (record: CaseRecord, id: string) => boolean | Promise<boolean>;
    removeBrandProfileAssociation: (record: CaseRecord, id: string) => boolean | Promise<boolean>;
    saveTags: (record: CaseRecord) => void;
    addNote: (record: CaseRecord) => void;
    removeCase: (record: CaseRecord) => void | Promise<void>;
    refreshCases: () => void | Promise<void>;
    installCommittedCaseSnapshot: (cases: CaseRecord[]) => void;
    setMessage: (value: string) => void;
    brandProfiles: BrandProfile[];
    brandProfilesUnavailable: boolean;
    drafts: Snippet;
    switchList: Snippet;
  } = $props();
  const activeSection = $derived(caseWorkspaceSection(new URL(page.url.href)));
  const relationships = $derived(caseWorkspaceRelationships(allRecords, record.id));
  let response = $state<ReturnType<typeof CaseResponseWorkspace>>();
  let timeline = $state<ReturnType<typeof EvidenceTimeline>>();
  // The Bench workpad already shows the next step beside its editor.
  const next = $derived(caseNextQuestion(record, response?.nextStage(), new Date($reviewClock).toISOString()));
  async function openNext() {
    const target = next?.open;
    if (target?.kind === 'question') await response?.openRecheckQuestion(target.id);
    else if (target) await response?.openStage(target.id);
  }
  let comparisonOpened = $state(false);
  // The parent keys this detail by Case ID. Replacing a snapshot (e.g.
  // after adding a note) must not restart the checkpoint selection.
  const initialSelection = untrack(() => ({ caseId: record.id, checkpointIds: [] }));
  const panes = ['Subjects', 'Case', 'Workpad'] as const;
  type Pane = typeof panes[number];
  let pane = $state<Pane>('Case');
  let workpadCollapsed = $state(false);
  let paneGroup = $state<HTMLDivElement>();
  const panePositions = new Map<Pane, number>();
  const readingLocation = $derived(bench ? page.url.href : null);
  $effect(() => {
    // Same-Case history links must expose their requested content even if a
    // narrow viewport was previously showing a different pane.
    readingLocation;
    pane = 'Case';
    panePositions.clear();
  });

  async function changePane(target: Pane) {
    if (target === 'Workpad') workpadCollapsed = false;
    if (target === pane) return;
    panePositions.set(pane, window.scrollY);
    pane = target;
    await tick();
    if (!paneGroup || pane !== target) return;
    const top = paneGroup.getBoundingClientRect().top + window.scrollY -
      (Number.parseFloat(getComputedStyle(paneGroup).scrollMarginTop) || 0);
    window.scrollTo({ top: panePositions.get(target) ?? Math.max(0, top), behavior: 'instant' });
  }
  function pinCheckpoint(snapshotId: string) {
    const result = pinConsoleCaseCheckpoint({ caseId: record.id, snapshotId });
    setMessage(result === 'added' ? 'Checkpoint pinned in this tab. Open Pinned checkpoints in the console context.'
      : result === 'already-pinned' ? 'This checkpoint is already pinned.'
      : result === 'full' ? 'Four checkpoints are already pinned. Remove one before adding another.'
      : 'The current workspace is unavailable. No reference was pinned.');
  }
  const returnContext = $derived(readCaseNavigationContext(record.id));
  let referenceRevision = $state(0);
  onMount(() => subscribeConsoleReferenceView(() => { referenceRevision++; }));
  const references = $derived.by(() => { referenceRevision; return readConsoleReferenceView(); });
  const sourceNavigationId = $derived(activeSection === 'evidence' ? caseSourcePinNavigationId(page.url.hash) : null);
  const sourcePinId = $derived.by(() => {
    referenceRevision;
    return sourceNavigationId === null ? null : retainedCaseSourcePinId(record, readConsoleCaseSourcePin(record.id, sourceNavigationId));
  });
  const sourceAnchor = $derived(sourceNavigationId === null ? null : caseSourcePinAnchor(sourceNavigationId));
  const sourcePinTarget = $derived(sourceAnchor && sourcePinId ? { anchorId: sourceAnchor, pinId: sourcePinId } : null);
  let hasSavedReviewReturn = $state(false);
  $effect(() => {
    const id = record.id;
    let current = true;
    hasSavedReviewReturn = false;
    void loadReviewSession().then(saved => { if (current) hasSavedReviewReturn = saved?.selected?.caseId === id; }).catch(() => {});
    return () => { current = false; };
  });
  const notesAnchor = $derived(caseSavedNotesAnchor(record.id));
  const savedNotesTarget = $derived(activeSection === 'history' && record.notes.length && page.url.hash === `#${notesAnchor}` ? notesAnchor : null);
  const requestedQuestion = $derived(activeSection === 'response' ? caseRecheckQuestionRequest(page.url.hash, record.id) : null);
  const deepLinkTargetId = $derived(requestedQuestion ? null : savedNotesTarget ?? (page.url.searchParams.get('response') === '1'
    ? `case-response-preflight-${record.id}`
    : caseNoticeIntakeRequest(page.url.hash, record.id)?.anchorId ?? (page.url.hash.startsWith('#case-response-') ? page.url.hash.slice(1) : null)));
  const deliveryUnavailable = $derived(activeSection === 'response'
    && deepLinkTargetId?.startsWith(caseRecordedDeliveryPrefix(record.id))
    && !caseRecordedDeliveries(record).some(({ action, event }) =>
      caseRecordedDeliveryAnchor(record.id, action.id, event.id) === deepLinkTargetId));
  let deepLinkNavigation: { href: string; caseId: string; origin: Element | null } | null = null;
  beforeNavigate(({ to }) => {
    const destination = to?.url;
    const active = document.activeElement;
    deepLinkNavigation = destination?.pathname === '/cases'
      && destination.searchParams.get('case') === record.id
      && (destination.searchParams.get('response') === '1' || destination.hash.startsWith('#case-response-')
        || caseSourcePinNavigationId(destination.hash) !== null)
      ? {
        href: destination.href,
        caseId: record.id,
        // Section history can preserve focus until the outgoing panel is hidden.
        // Only that Case's original control may yield to the requested target.
        origin: active?.closest('[data-case-detail]')?.getAttribute('data-case-detail') === record.id ? active : null,
      }
      : null;
  });

  // Reading positions are transient and belong only to this mounted Case.
  const readingPositions = new Map<CaseWorkspaceSection, number>();
  let noteField = $state<HTMLTextAreaElement>();
  let savedNotesHeading = $state<HTMLHeadingElement>();
  let navigationGeneration = 0;
  const caseIdentity = $derived(record.id);
  $effect(() => {
    caseIdentity;
    readingPositions.clear();
    navigationGeneration += 1;
    return () => { navigationGeneration += 1; readingPositions.clear(); };
  });

  async function selectSection(section: CaseWorkspaceSection) {
    pane = 'Case';
    if (section === activeSection) return;
    const caseId = record.id;
    const generation = ++navigationGeneration;
    readingPositions.set(activeSection, window.scrollY);
    try {
      await goto(caseWorkspaceHref(caseId, section), { reset: false });
      await tick();
      if (generation !== navigationGeneration || record.id !== caseId || activeSection !== section) return;
      const navigation = document.querySelector<HTMLElement>('[data-case-detail] .case-sections');
      const startMarker = navigation?.previousElementSibling;
      const start = navigation && startMarker ? startMarker.getBoundingClientRect().top + window.scrollY - (Number.parseFloat(getComputedStyle(navigation).top) || 0) : 0;
      window.scrollTo({ top: readingPositions.get(section) ?? Math.max(0, start), behavior: 'instant' });
    } catch {
      setMessage('The case section could not be opened. Your drafts are unchanged.');
    }
  }

  function actionOwner(origin: HTMLElement) {
    // Pointer activation does not always focus a button. Establish the origin
    // before the pane changes, so subsequent focus moves still cancel recovery.
    origin.focus({ preventScroll: true });
    return origin.closest('[data-case-detail]');
  }

  async function inspectCheckpoint(origin: HTMLElement, id: string) {
    const detail = actionOwner(origin);
    const navigation = selectSection('evidence');
    const generation = navigationGeneration;
    await navigation;
    await tick();
    if (generation !== navigationGeneration || activeSection !== 'evidence' || !detail?.isConnected) return;
    const targetId = timeline?.revealCheckpoint(id);
    if (!targetId) {
      setMessage('That exact checkpoint is no longer available. No other snapshot was selected.');
      return;
    }
    await tick();
    const target = document.getElementById(targetId);
    if (generation === navigationGeneration && target && detail.contains(target) && restoreSubmittedFocus(origin, target, detail)) {
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }

  async function inspectNote(origin: HTMLElement, id: string) {
    const detail = actionOwner(origin);
    const navigation = selectSection('history');
    const generation = navigationGeneration;
    await navigation;
    await tick();
    if (generation !== navigationGeneration || activeSection !== 'history' || !detail?.isConnected) return;
    const index = [...record.notes].reverse().findIndex(note => note.id === id);
    const target = detail.querySelectorAll<HTMLElement>('.notes > li')[index];
    if (!target || record.notes.filter(note => note.id === id).length !== 1) {
      setMessage('That exact note is no longer available. No other note was selected.');
      return;
    }
    if (restoreSubmittedFocus(origin, target, detail)) target.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  async function openNote(origin: HTMLElement, view: 'editor' | 'saved') {
    const detail = actionOwner(origin);
    const navigation = selectSection('history');
    const generation = navigationGeneration;
    await navigation;
    const target = view === 'saved' ? savedNotesHeading : noteField;
    if (generation !== navigationGeneration || activeSection !== 'history' || !target || !detail?.contains(target)) return;
    if (restoreSubmittedFocus(origin, target, detail)) {
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }

  function keepCaseControlsVisible(navigation: HTMLElement) {
    const article = navigation.closest<HTMLElement>('[data-case-detail]');
    if (!article) return;
    let width = window.innerWidth;
    const focus = keepFocusBelow(article, () => navigation);
    let frame: number | null = null;
    const refresh = () => {
      frame = null;
      const height = `${navigation.getBoundingClientRect().height}px`;
      if (article.style.getPropertyValue('--case-navigation-height') !== height) {
        article.style.setProperty('--case-navigation-height', height);
      }
      if (width !== window.innerWidth) {
        readingPositions.clear();
        panePositions.clear();
        width = window.innerWidth;
        const focused = document.activeElement?.closest<HTMLElement>('[data-case-pane]')?.dataset.casePane;
        const active = panes.find(name => name === focused);
        if (active) pane = active;
      }
      focus.reveal();
    };
    const resize = new ResizeObserver(() => {
      // Layout writes and focus scrolling must not re-enter resize delivery.
      if (frame === null) frame = requestAnimationFrame(refresh);
    });
    resize.observe(navigation);
    return () => {
      resize.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      focus.destroy();
      article.style.removeProperty('--case-navigation-height');
    };
  }
  $effect(() => {
    const question = requestedQuestion, workspace = response;
    if (!question || !workspace) return;
    let current = true;
    void tick().then(() => { if (current) void workspace.openRecheckQuestion(question); });
    return () => { current = false; };
  });
  $effect(() => {
    const targetId = sourceAnchor ?? deepLinkTargetId;
    const navigation = deepLinkNavigation;
    const origin = navigation?.href === page.url.href && navigation.caseId === record.id ? navigation.origin : null;
    let current = true;
    void tick().then(() => {
      if (!current || !targetId) return;
      const target = document.getElementById(targetId);
      const detail = target?.closest('[data-case-detail]');
      if (!target || detail?.getAttribute('data-case-detail') !== record.id || target.closest('[hidden]')) return;
      for (let element: HTMLElement | null = target; element && element !== detail; element = element.parentElement) {
        if (element instanceof HTMLDetailsElement) element.open = true;
      }
      const heading = target.querySelector<HTMLElement>(':scope > summary') ?? target;
      if (restoreSubmittedFocus(origin, heading, target)) {
        heading.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      if (deepLinkNavigation === navigation) deepLinkNavigation = null;
    });
    return () => { current = false; };
  });
</script>

{#snippet noteEditor()}
  <form class="note-edit" onsubmit={(event) => { event.preventDefault(); addNote(record); }}>
    <label class="field" for={`note-${record.id}`}>Add note</label>
    <textarea bind:this={noteField} id={`note-${record.id}`} value={noteDraft} oninput={(event) => setNoteDraft(event.currentTarget.value)} rows="3" maxlength={MAX_NOTE_LENGTH} placeholder="Observations, evidence or decisions"></textarea>
    <button class="btn" type="submit" disabled={!noteDraft.trim() || pendingNoteCaseIds.includes(record.id)}>{pendingNoteCaseIds.includes(record.id) ? 'Adding…' : 'Add note'}</button>
  </form>
{/snippet}

<article class={['case-detail', { bench, workpadCollapsed }]} data-case-detail={record.id} data-pane={pane}>
  <div class="case-return">
    <a href="/cases" onclick={(event) => { if (handlesLocalLink(event)) { event.preventDefault(); void returnToList(); } }}>All Cases</a>
    {#if returnContext && returnContext.href !== '/cases'}<a href={returnContext.href}>Return to {returnContext.label}</a>
    {:else if hasSavedReviewReturn}<a href="/monitor?view=inbox&resume=1">Return to saved review</a>{/if}
    {@render switchList()}
    {#if bench}
      <button class="toggle-workpad btn" type="button" aria-expanded={!workpadCollapsed}
        aria-controls={`workpad-${record.id}`} onclick={() => workpadCollapsed = !workpadCollapsed}>
        {workpadCollapsed ? 'Show' : 'Hide'} Workpad{workpadCollapsed && noteDraft.trim() ? ' · Unsaved note' : ''}
      </button>
    {/if}
  </div>
  <header class="case-subject card">
  <div id={`case-head-${record.id}`} class="case-heading" tabindex="-1">
    <h1>{record.domain}</h1>
    {#if record.title}<h2>{record.title}</h2>{/if}
    <div class="case-identity">
      <span class="case-number" title={`Complete Case number: ${caseNumber(record.id)}`}>Case …{caseNumber(record.id).slice(-8)}</span>
      <span class={`badge status-${record.status}`}>{statusLabel(record.status)}</span>
      <span class={`badge disposition-${record.disposition}`}>{dispositionLabel(record.disposition)}</span>
    </div>
  </div>
  {#if next && !bench}
    <div class="case-next" data-status={next.status} role="status" aria-label="Next unanswered question">
      <span class="caption">Next unanswered question</span>
      <strong>{next.question}</strong>
      <p>{next.detail}</p>
      <button class="btn small" type="button" onclick={() => void openNext()}>{next.openLabel}</button>
    </div>
  {/if}
  <div class="case-actions">
    <a class="btn" href={`/lookup?q=${encodeURIComponent(caseLookupTarget(record))}&case=${encodeURIComponent(record.id)}`}>Look up {caseLookupTarget(record) === record.domain ? 'domain' : 'latest hostname'}</a>
    <a class="btn" href={`/monitor?view=inbox&queue=all&case-review=${encodeURIComponent(record.id)}`}>Review follow-up</a>
    <details class="case-more">
      <summary class="utility-action">Case details and options</summary>
      <div><span>Case record updated <EvidenceTimestamp value={record.updatedAt} label="Case update time" /></span><span>Source: {sourceLabel(record.source)}</span><span>Opened <EvidenceTimestamp value={record.createdAt} label="Case opening time" /></span><span class="complete-id">{caseNumber(record.id)}</span><button id={`case-delete-${record.id}`} class="btn danger" onclick={() => void removeCase(record)}>Delete case</button></div>
    </details>
    {@render drafts()}
  </div>
  </header>
  <div class="case-sections" {@attach keepCaseControlsVisible}>
    {#if bench}
      <div class="pane-controls" role="group" aria-label="Evidence Bench views">
        {#each panes as name}
          <button type="button" class="btn small" aria-pressed={pane === name} onclick={() => void changePane(name)}>{name}</button>
        {/each}
      </div>
    {/if}
    <nav class="workspace-view-nav" aria-label="Case sections">
      <label class="mobile-section">Case section<select value={activeSection} onchange={event => { const section = CASE_WORKSPACE_SECTIONS.find(item => item.id === event.currentTarget.value); if (section) void selectSection(section.id); }}>{#each CASE_WORKSPACE_SECTIONS as section}<option value={section.id}>{section.label}</option>{/each}</select></label>
      {#each CASE_WORKSPACE_SECTIONS as section}
        <a href={caseWorkspaceHref(record.id, section.id)} aria-current={activeSection === section.id ? 'page' : undefined}
          onclick={(event) => { if (handlesLocalLink(event)) { event.preventDefault(); void selectSection(section.id); } }}>{section.label}</a>
      {/each}
    </nav>
  </div>
  <div class="case-panes" bind:this={paneGroup}>
  {#if bench}
    <nav class="case-sidebar subjects" data-case-pane="Subjects" aria-label="Bench subjects">
      <CaseBenchSubjects {record} records={allRecords} {references} {relationships} {inspectCheckpoint} />
    </nav>
  {/if}
  <div class="case-content" data-case-pane="Case">
  {#if deliveryUnavailable}<p role="status">That recorded delivery is no longer available in this Case. No other delivery was selected.</p>{/if}
  {#if sourceAnchor && !sourcePinTarget}<p id={sourceAnchor} role="status" tabindex="-1">That source pin is no longer available in this tab or Case. No other pin was selected.</p>{/if}
  <CaseResponseWorkspace bind:this={response} {record} onsaved={refreshCases} oncommitted={installCommittedCaseSnapshot} onmessage={setMessage}
    {activeSection} {selectSection} onopennote={openNote} {sourcePinTarget} advancedInitially={page.url.searchParams.get('response') === '1' || page.url.hash.startsWith('#case-response-')}>
    {#snippet summary()}
      <details class="metadata-editor">
      <summary>Edit status, tags and Brand associations</summary>
      <div class="metadata-fields">
      <div class="field-grid">
        <label class="field">Status<select value={record.status} onchange={(event) => setStatus(record, event.currentTarget.value)}>{#each caseStatusOptionsForDirectEdit(record.status) as option}<option value={option.value}>{option.label}</option>{/each}</select><small>Record a new deliberate closure in Response.</small></label>
        <label class="field">Disposition<select value={record.disposition} onchange={(event) => setDisposition(record, event.currentTarget.value)}>{#each CASE_DISPOSITIONS as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
        <label class="field">Review reason<select value={record.reviewReasonCode ?? ''} onchange={(event) => setReviewReason(record, event.currentTarget.value)}>{#each CASE_REVIEW_REASONS as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
      </div>
      <CaseBrandAssociations {record} profiles={brandProfiles} profilesUnavailable={brandProfilesUnavailable} addAssociation={addBrandProfileAssociation} removeAssociation={removeBrandProfileAssociation} />
      <form class="tags-edit" onsubmit={(event) => { event.preventDefault(); saveTags(record); }}>
        <label class="field" for={`tags-${record.id}`}>Additional tags <small>comma separated</small></label>
        <div><input id={`tags-${record.id}`} value={tagDraft} oninput={(event) => setTagDraft(event.currentTarget.value)} placeholder="campaign-name, priority" autocomplete="off"><button class="btn" type="submit">Save tags</button></div>
      </form>
      </div>
      </details>
      <TemporaryCaseboard {record} />
    {/snippet}
    {#snippet evidence()}
      {#if comparisonOpened || (bench && record.evidenceHistory.length >= 2)}
        <details class="bench-comparison" hidden={!bench} ontoggle={event => { if (event.currentTarget.open) comparisonOpened = true; }}>
          <summary>Compare checkpoints in this Case</summary>
          {#if comparisonOpened}
            <DeferredSurface load={() => import('./CaseCheckpointStage.svelte')} props={{ cases: [record], initialSelection }}
              loadingLabel="Opening checkpoint comparison…" unavailableLabel="The checkpoint comparison could not be opened. No evidence changed." />
          {/if}
        </details>
      {/if}
      <EvidenceTimeline bind:this={timeline} {record} onpincheckpoint={pinCheckpoint} />
      <CaseAnalystContext {record} />
      <CaseRelationships {record} records={allRecords} summary={relationships} onselect={selectCase} />
    {/snippet}
    {#snippet history()}
      <CaseActivity {record} {inspectCheckpoint} {inspectNote} />
      {#if record.notes.length}
        <h3 id={notesAnchor} bind:this={savedNotesHeading} tabindex="-1">Saved notes</h3>
        <ol class="notes">{#each [...record.notes].reverse() as note}<li tabindex="-1"><div class="note-time"><EvidenceTimestamp value={note.createdAt} label="note time" /></div><p>{note.body}</p></li>{/each}</ol>
      {/if}
      {#if !bench || activeSection === 'history'}{@render noteEditor()}{/if}
    {/snippet}
    {#snippet exports()}<CaseReportExport {record} onmessage={setMessage} />{/snippet}
  </CaseResponseWorkspace>
  </div>
  {#if bench}
    <aside class="case-sidebar workpad" id={`workpad-${record.id}`} data-case-pane="Workpad" aria-label="Case workpad">
      <CaseBenchWorkpad {record} next={response?.nextStage()} openStage={stage => void response?.openStage(stage)}
        {inspectNote} openQuestions={() => void response?.openStage('questions')}>
        {#snippet editor()}
          {#if activeSection === 'history'}
            <button class="btn" type="button" onclick={event => void openNote(event.currentTarget, 'editor')}>Write note in History</button>
          {:else}
            {@render noteEditor()}
          {/if}
        {/snippet}
      </CaseBenchWorkpad>
    </aside>
  {/if}
  </div>
</article>

<style>
  .case-detail { min-width: 0; }
  .case-content { min-width:0; }
  .case-panes { scroll-margin-top:calc(var(--console-toolbar-height) + var(--case-navigation-height, 96px)); }
  .case-sidebar { min-width:0; overflow-wrap:anywhere; font-size:var(--text-xs); line-height:1.55; padding:var(--space-3); }
  .case-sidebar :global(:is(button, a, input, summary, textarea)) { scroll-margin-block:8px; }
  .workpad {
    background:var(--panel);
    border:1px solid var(--border);
    border-radius:var(--radius-md);
    padding:var(--space-4);
  }
  .workpad .note-edit { padding-block:var(--space-3); border-top:1px solid var(--border); }
  .workpad :global(h2) { letter-spacing:-.015em; }
  .workpad .btn { min-height:44px; }
  .workpad textarea { min-width:0; max-width:100%; min-height:88px; resize:vertical; }
  .bench-comparison summary { min-height:44px; cursor:pointer; align-content:center; font-size:var(--text-sm); font-weight:650; }
  .bench-comparison[hidden] { display:none; }
  .pane-controls,.toggle-workpad.btn { display:none; }
  @container case-space (width >= 61rem) {
    .bench .case-panes { display:grid; grid-template-columns:clamp(12rem,18%,17rem) minmax(0,1fr) clamp(15rem,23%,22rem); align-items:start; gap:clamp(16px,1.45cqi,24px); }
    .bench.workpadCollapsed .case-panes { grid-template-columns:clamp(12rem,18%,17rem) minmax(0,1fr); }
    .workpadCollapsed .workpad { display:none; }
    .toggle-workpad.btn { display:inline-flex; min-height:44px; font-size:var(--text-xs); }
    .case-sidebar :global(h2) { display:flex; align-items:center; min-height:32px; margin-bottom:8px; }
    .case-sidebar { --pane-top:calc(var(--console-toolbar-height) + var(--case-navigation-height, 96px) + 8px); position:sticky; top:var(--pane-top); overflow:auto; max-height:max(14rem,calc(100dvh - var(--pane-top) - 12px)); margin-block:8px; scrollbar-gutter:stable; }
    .subjects { border-inline-end:1px solid var(--border-strong); padding:var(--space-3) var(--space-3) var(--space-3) 4px; }
    .workpad { padding-block-start:calc(var(--space-3) - 1px); }
  }
  @container case-space (width < 61rem) {
    .workpad { margin-block:var(--space-3); }
    .pane-controls { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:2px; padding:2px; margin-block:4px; border-radius:var(--radius-sm); background:var(--panel-raised); }
    .pane-controls .btn { padding-inline:3px; min-height:44px; font:650 var(--text-xs) var(--font-sans); white-space:normal; overflow-wrap:anywhere; border-color:transparent; background:none; }
    .pane-controls .btn[aria-pressed='true'] { background:var(--selection-surface); color:var(--text); border-color:var(--interface-accent); }
    .bench:not([data-pane='Subjects']) .subjects, .bench:not([data-pane='Workpad']) .workpad,
    .bench:not([data-pane='Case']) :is(.case-content, .case-sections .workspace-view-nav) { display:none; }
  }
  @media (max-height:540px) { .case-detail .case-sidebar { position:static; max-height:none; } }
  @media print { .case-sidebar, .pane-controls, .toggle-workpad { display:none!important; } .bench .case-panes, .bench .case-content { display:block!important; } }
  .case-sections { position: sticky; top: var(--console-toolbar-height, 0px); z-index: 16; margin-top: 0; padding-block: 4px; background: var(--bg); border-bottom: 1px solid var(--border); }
  .case-detail :global(:is(input, select, textarea, button, summary, [tabindex])) { scroll-margin-top: calc(var(--console-toolbar-height, 0px) + var(--case-navigation-height, 96px) + 12px); }
  .case-sections .workspace-view-nav { border:0; margin:0; padding-bottom:0; }
  .case-return, .case-actions, .case-identity { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
  .case-return { width:100%; min-width:0; gap:4px var(--space-3); padding:0 2px; font-size:var(--text-xs); }
  .case-return a { min-height:32px; display:inline-flex; align-items:center; font-weight:650; text-decoration:underline; text-underline-offset:.2em; }
  .case-return a:first-child { color:var(--interface-accent); }
  .note-edit { margin-top:var(--space-4); }
  @media(max-width:720px){ .case-return a { min-height:40px; } }
  @media(max-height:480px){ .case-detail .case-sections { position:static; } }
  .case-subject { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:var(--space-3); padding:var(--card-pad); margin:6px 0 var(--space-2); }
  .case-subject .case-actions { flex-basis:100%; margin:0; gap:var(--space-2); }
  .case-heading { min-width:0; flex:1 1 20rem; align-self:start; scroll-margin-top: 90px; }
  .case-heading h1 { margin:0; font:680 clamp(1.25rem,2.6vw,1.75rem)/1.25 var(--mono); letter-spacing:-.03em; overflow-wrap:anywhere; }
  .case-heading h2 { margin:4px 0 0; font:600 var(--text-md)/1.4 var(--font-heading); overflow-wrap:anywhere; }
  .case-identity { gap:6px 12px; margin-top:8px; color: var(--muted); font-size: var(--text-xs); overflow-wrap: anywhere; }
  .case-number { font-variant-numeric:tabular-nums; }
  .case-next { display:grid; flex:1 1 20rem; gap:4px; min-width:0; max-width:34rem; padding-inline-start:var(--space-3); border-inline-start:3px solid var(--interface-accent); overflow-wrap:anywhere; }
  .case-next[data-status='attention'] { border-inline-start-color:var(--amber); }
  .case-next .caption { color:var(--muted); font-size:var(--text-xs); }
  .case-next strong { font:650 var(--text-md)/1.35 var(--font-heading); }
  .case-next p { margin:0; color:var(--muted); font-size:var(--text-sm); line-height:1.45; }
  .case-next .btn { justify-self:start; min-height:44px; margin-top:4px; }
  .case-actions { min-width:0; align-items: start; }
  .case-more { min-width: 0; }
  .case-actions > :global(details > summary) { min-height: 44px; padding: 10px 0; align-content: center; cursor: pointer; font: 600 var(--text-sm)/1.5 var(--font-sans); }
  .case-more > div { display: grid; gap: 8px; max-width: 32rem; padding: 12px; border: 1px solid var(--border); background: var(--panel); color: var(--muted); font-size: var(--text-xs); }
  .complete-id { overflow-wrap: anywhere; }
  .case-more .btn { justify-self: start; }
  .field-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .metadata-fields { display: grid; gap: 16px; padding-bottom: 16px; }
  .tags-edit > div { display: flex; gap: 8px; margin-top: 6px; }
  .tags-edit input { min-width: 0; flex: 1; }
  .note-edit textarea { width: 100%; margin-block: 6px 8px; }
  .notes { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .notes li { padding: 12px; border-bottom: 1px solid var(--border); }
  .note-time { color: var(--muted); font-size: var(--text-xs); }
  .notes p { margin: 6px 0 0; font-size: var(--text-sm); line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; }
  @media(max-width: 720px) { .field-grid { grid-template-columns: minmax(0,1fr); } }
  .mobile-section{display:none}
  @media(max-width: 600px) { .case-sections{display:block;padding-block:6px}.case-sections .workspace-view-nav{display:block}.case-sections .workspace-view-nav>a{display:none}.mobile-section{display:flex;align-items:center;gap:12px;font-size:var(--text-xs);font-weight:600}.mobile-section select{min-height:44px;flex:1;min-width:0;font:inherit}.tags-edit > div{flex-wrap:wrap} }
</style>
