<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    fetchScheduledMonitoring,
    mutateScheduledMonitoring,
    SCHEDULED_MONITOR_PRECONDITION_FAILED,
    SCHEDULED_MONITOR_VERSION_MISMATCH,
    ScheduledMonitoringRequestError,
    type ScheduledMonitoringCommand,
    type ScheduledMonitoringResponse,
    type ScheduledWatchlist,
  } from '#lib/scheduled-monitoring.ts';
  import type { Capability } from '#lib/capabilities.ts';
  import OutstandingChanges from './OutstandingChanges.svelte';
  import HostedWatchlistChoice from './HostedWatchlistChoice.svelte';
  import { monitorChoiceDelivery, type MonitorChoice, type MonitorChoiceComparison, type MonitorChoiceNote, type SentMonitorChoice } from '#lib/monitor-choice-note.ts';
  import { waitingWatchlistRows } from '#lib/analysis/watchlist-review-rows.ts';
  import { watchlistOutstanding } from '../../../../packages/workspace/watchlist-history.mts';
  import { shorteningText } from '../../../../packages/workspace/watchlist-storage-review.mts';
  import { planHostedWatchlistRestore, type HostedWatchlistRestorePreview, type Watchlists } from '#lib/watchlists.ts';
  import { planHostedWatchlistReplacement, scheduledWatchlistContentPrecondition, type HostedWatchlistReplacementPlan } from '../../../../packages/monitoring/scheduled-watchlist-replacement.mts';

  let {
    capability,
    localWatchlists,
    localNames,
    localSourceState,
    restoreHosted,
    formatDate,
  }: {
    capability: Capability | null;
    localWatchlists: Watchlists;
    localNames: string[];
    localSourceState: 'loading' | 'ready' | 'unavailable';
    restoreHosted: (reviewed: HostedWatchlistRestorePreview) => Promise<string | void>;
    formatDate: (value: string) => string;
  } = $props();

  let response = $state<ScheduledMonitoringResponse | null>(null);
  let selectedLocal = $state('');
  let intervalHours = $state(24);
  // The analyst chose or submitted this interval for the selected list. It then stays when the hosted lists are read again.
  let intervalChosen = $state(false);
  let loading = $state(false);
  let busy = $state(false);
  let loaded = $state(false);
  let mounted = $state(false);
  let autoRequested = $state(false);
  let requestGeneration = 0;
  let message = $state('');
  let error = $state('');
  let restorePreview = $state<HostedWatchlistRestorePreview | null>(null);
  let restoreHeading = $state<HTMLHeadingElement>();
  let restoreTrigger: HTMLButtonElement | null = null;
  // A replacement is reviewed before anything is sent. `source` keeps the path's own
  // inputs so the same plan can be re-derived and compared before saving. Its interval is
  // the one that was asked for, or null to keep the hosted interval, whatever that is by then.
  // `delivery` records what happened to this exact review: not yet sent, refused by the
  // hosted precondition (never confirmable again), opened from a hosted snapshot that a
  // refusal showed to be out of date, or sent without a confirmed outcome.
  type ReplacementReview = Readonly<{
    plan: HostedWatchlistReplacementPlan;
    source: Readonly<{ localName: string; fromForm: boolean; interval: number | null }>;
    success: string;
    delivery: 'not_sent' | 'refused' | 'refresh_required' | 'unconfirmed';
    refusal: string;
    refusedAtSnapshot: number;
  }>;
  let replacement = $state.raw<ReplacementReview | null>(null);
  let replacementHeading = $state<HTMLHeadingElement>();
  let reviewAgainButton = $state<HTMLButtonElement>();
  let replacementTrigger: HTMLElement | null = null;
  // Counts hosted snapshots accepted from the server, so a refused review can require
  // one received after the refusal before it is reviewed again.
  let hostedSnapshot = 0;
  // The hosted precondition refused a review built from this snapshot, so every new review
  // from it is retired: across cancel and reopen, both entry points and every row, until
  // a later snapshot is accepted. The refused watchlist keeps the server's exact refusal.
  let refusedSnapshot: Readonly<{ id: string; snapshot: number; refusal: string }> | null = null;
  const hosted = $derived(response?.state.watchlists || []);
  // Set when the host answers in another version, until it answers in this one again.
  let otherVersion = $state(false);
  // By saved watchlist, the last change that was sent without a confirmed result, or null when only a note says that there was
  // one. A later snapshot, or a refusal of another request, does not show that it was not saved. A confirmed save ends the doubt.
  let unconfirmed = $state.raw<ReadonlyMap<string, SentMonitorChoice | null>>(new Map());
  // The reload that a version mismatch needs would lose this choice, so a comparison note is offered for it.
  const choice = $derived.by((): MonitorChoice | null => {
    if (!otherVersion || !response || localSourceState !== 'ready') return null;
    const localName = replacement?.source.localName ?? selectedLocal, entry = localWatchlists[localName];
    const item = replacement ? hosted.find((candidate) => candidate.id === replacement?.plan.id) : selectedHosted;
    if (!entry || entry.membershipRecovery || (replacement && !item)) return null;
    // Selecting a scheduled list without a new interval is not a change yet.
    if (!replacement && item?.intervalHours === intervalHours) return null;
    const chosen = { entry, hostedId: item?.id ?? null, intervalHours: replacement ? wantedInterval(replacement) : intervalHours };
    return { localName, entry, hosted: item ?? null, intervalHours: chosen.intervalHours, delivery: monitorChoiceDelivery(chosen, unconfirmed.get(localName)) };
  });
  let choiceNote = $state<ReturnType<typeof HostedWatchlistChoice>>();
  let scheduleButton = $state<HTMLButtonElement>();
  let comparedName = '';
  let openReviews = $state<Record<string, boolean>>({});
  // Each hosted list has one review that everyone signed in here shares, so no private decision or Brand applies.
  const reviews = $derived(new Map(hosted.map((item) => {
    const entry = { ...item.entry, domainMetadata: [] };
    return [item.id, {
      rows: waitingWatchlistRows({ [item.name]: entry }, new Date().toISOString()).lists.get(item.name) ?? [],
      record: watchlistOutstanding(entry),
      checked: new Map(entry.results.map((row) => [row.domain, row] as const)),
    }] as const;
  })));
  const selectedEntry = $derived(selectedLocal ? localWatchlists[selectedLocal] || null : null);
  const selectedHosted = $derived(selectedLocal
    ? hosted.find((item) => item.name.toLowerCase() === selectedLocal.toLowerCase()) || null
    : null);
  const recoveryMessage = $derived(response?.recovery
    ? `${response.recovery.recoveredItems} hosted-monitoring recovery correction${response.recovery.recoveredItems === 1 ? '' : 's'} ${response.recovery.recoveredItems === 1 ? 'was' : 'were'} applied to the canonical view: ${[
        [response.recovery.categories.invalidWatchlists, 'invalid watchlist'],
        [response.recovery.categories.duplicateIdentifiers, 'duplicate identifier'],
        [response.recovery.categories.duplicateNames, 'duplicate name'],
        [response.recovery.categories.truncatedInputs, 'truncated input'],
        [response.recovery.categories.normalisedWatchlists, 'normalised watchlist'],
        [response.recovery.categories.invalidActiveRuns, 'invalid active run'],
        [response.recovery.categories.releasedMalformedLeases, 'released malformed lease'],
        [response.recovery.categories.resetInconsistentStatuses, 'reset inconsistent status'],
      ].filter(([count]) => Number(count) > 0).map(([count, label]) => `${count} ${label}${Number(count) === 1 ? '' : 's'}`).join(', ')}. ${response.action && response.action !== 'unchanged'
        ? `${response.recovery.recoveredItems === 1 ? 'This correction was' : 'These corrections were'} saved with the successful hosted change.`
        : `${response.recovery.recoveredItems === 1 ? 'This correction remains' : 'These corrections remain'} view-only until the next successful hosted change.`}`
    : '');

  onMount(() => {
    mounted = true;
    return () => { requestGeneration += 1; mounted = false; };
  });
  $effect(() => {
    if (mounted && capability?.status === 'supported' && !autoRequested) {
      autoRequested = true;
      void refresh();
    }
  });
  $effect(() => {
    if (selectedHosted && !intervalChosen) intervalHours = selectedHosted.intervalHours;
  });

  function localNameFor(name: string) {
    const matches = localNames.filter((candidate) => candidate.toLowerCase() === name.toLowerCase());
    return matches.length === 1 ? matches[0] ?? null : null;
  }

  function localEntryFor(name: string) {
    const localName = localNameFor(name);
    return localName ? localWatchlists[localName] || null : null;
  }

  /** What this review should ask for now. A later interval choice in the form counts while the form still shows the same list. */
  function wantedInterval({ source }: ReplacementReview): number | null {
    return source.fromForm && intervalChosen && selectedLocal === source.localName ? intervalHours : source.interval;
  }

  /** Re-derive a reviewed plan from the current hosted and saved lists, or null if it no longer applies. */
  function currentPlan(review: ReplacementReview): HostedWatchlistReplacementPlan | null {
    const hostedItem = hosted.find((item) => item.id === review.plan.id);
    const localEntry = localWatchlists[review.source.localName];
    if (!hostedItem || !localEntry) return null;
    try {
      return planHostedWatchlistReplacement({
        hosted: hostedItem, localEntry,
        intervalHours: review.source.interval ?? undefined,
      });
    } catch { return null; }
  }

  const replacementStale = $derived(replacement !== null
    && (wantedInterval(replacement) !== replacement.source.interval
      || JSON.stringify(currentPlan(replacement)) !== JSON.stringify(replacement.plan)));

  async function openReplacement(item: ScheduledWatchlist, source: ReplacementReview['source'], trigger: HTMLElement | null) {
    if (busy || loading) return;
    const localEntry = localWatchlists[source.localName];
    if (!localEntry) return;
    error = '';
    message = '';
    try {
      const plan = planHostedWatchlistReplacement({ hosted: item, localEntry, intervalHours: source.interval ?? undefined });
      restorePreview = null;
      const stale = refusedSnapshot && refusedSnapshot.snapshot >= hostedSnapshot ? refusedSnapshot : null;
      const exact = stale?.id === item.id;
      replacement = {
        plan, source, success: `Updated the hosted snapshot for "${item.name}".`,
        delivery: stale ? (exact ? 'refused' : 'refresh_required') : 'not_sent',
        refusal: exact ? stale.refusal : '', refusedAtSnapshot: stale?.snapshot ?? 0,
      };
      replacementTrigger = trigger;
      await tick();
      replacementHeading?.focus();
    } catch (cause) {
      replacement = null;
      error = cause instanceof Error ? cause.message : 'Could not preview the hosted replacement.';
    }
  }

  /** A comparison is drawn again after a refresh, so the button that opened a review may be gone. */
  function focusReplacementTrigger() {
    (replacementTrigger?.isConnected ? replacementTrigger : scheduleButton)?.focus();
  }

  function cancelReplacement() {
    replacement = null;
    focusReplacementTrigger();
  }

  async function reviewReplacementAgain() {
    const review = replacement;
    if (!review || busy || loading) return;
    // A refused review is re-planned only from a hosted snapshot received after the refusal.
    if (retired(review) && hostedSnapshot <= review.refusedAtSnapshot && !await refresh()) {
      await tick();
      reviewAgainButton?.focus();
      return;
    }
    const current = replacement;
    const item = current ? hosted.find((candidate) => candidate.id === current.plan.id) : null;
    if (!current || !item) { cancelReplacement(); return; }
    // Only the request is kept: the lists, their differences and the content check are all planned again.
    await openReplacement(item, { ...current.source, interval: wantedInterval(current) }, replacementTrigger);
  }

  function retired(review: ReplacementReview): boolean {
    return review.delivery === 'refused' || review.delivery === 'refresh_required';
  }

  async function confirmReplacement() {
    const review = replacement;
    if (!review || busy || loading || retired(review)) return;
    if (replacementStale) return;
    const { plan, source } = review, localEntry = localWatchlists[source.localName];
    if (!localEntry) return;
    const failed = await execute({
      action: 'update', id: plan.id, entry: plan.entry,
      ...(source.interval === null ? {} : { intervalHours: source.interval }),
      expectedContent: plan.expectedContent,
    }, review.success);
    settle(failed, source.localName, { entry: localEntry, hostedId: plan.id, intervalHours: source.interval });
    if (replacement !== review) return;
    if (!failed) {
      replacement = null;
      await tick();
      focusReplacementTrigger();
    } else if (failed === SCHEDULED_MONITOR_PRECONDITION_FAILED) {
      // Retire this exact review at once and keep the server's refusal with it, independent
      // of the refresh that follows; only a fresh review can be confirmed afterwards.
      replacement = { ...review, delivery: 'refused', refusal: error, refusedAtSnapshot: hostedSnapshot };
      refusedSnapshot = { id: plan.id, snapshot: hostedSnapshot, refusal: error };
      error = '';
      await tick();
      replacementHeading?.focus();
      await refresh();
    } else if (failed !== 'busy' && failed !== SCHEDULED_MONITOR_VERSION_MISMATCH) {
      // The request was sent but no saved outcome was confirmed; only a version refusal is
      // known to have saved nothing. Retrying repeats the same reviewed-content precondition,
      // so a replacement that was saved is refused, not repeated.
      replacement = { ...review, delivery: 'unconfirmed' };
    }
  }

  /** Keep what is known about a sent change. A saved one no longer needs the note that it was compared with. */
  function settle(failed: string | null, localName: string, sent: SentMonitorChoice) {
    if (!failed) {
      unconfirmed = new Map([...unconfirmed].filter(([name]) => name !== localName));
      if (selectedLocal === localName) intervalChosen = false;
      if (comparedName !== localName) return;
      comparedName = '';
      choiceNote?.forget();
    } else if (failed !== 'busy' && failed !== SCHEDULED_MONITOR_PRECONDITION_FAILED && failed !== SCHEDULED_MONITOR_VERSION_MISMATCH) {
      unconfirmed = new Map([...unconfirmed, [localName, sent]]);
    }
  }

  function accept(next: ScheduledMonitoringResponse) {
    response = next;
    hostedSnapshot += 1;
    loaded = true;
    otherVersion = false;
  }

  function reject(cause: unknown, fallback: string) {
    error = cause instanceof Error ? cause.message : fallback;
    if (cause instanceof ScheduledMonitoringRequestError && cause.otherVersion) otherVersion = true;
  }

  /** Start again from the current lists. A hosted copy opens its ordinary review; otherwise only the form is filled in. */
  async function reviewChoice(note: MonitorChoiceNote, compared: MonitorChoiceComparison, trigger: HTMLElement) {
    const { localName, item } = compared;
    if (busy || loading || localName === null) return;
    const chosenInterval = note.interval?.to ?? null;
    if (note.delivery !== 'not_accepted' && !unconfirmed.has(localName)) unconfirmed = new Map([...unconfirmed, [localName, null]]);
    comparedName = localName;
    selectedLocal = localName;
    intervalChosen = chosenInterval !== null;
    if (chosenInterval !== null) intervalHours = chosenInterval;
    if (item) { await openReplacement(item, { localName, fromForm: true, interval: chosenInterval }, trigger); return; }
    await tick();
    scheduleButton?.focus();
  }

  /** Returns true only when a hosted snapshot was received and accepted. */
  async function refresh(): Promise<boolean> {
    if (capability?.status !== 'supported' || loading || busy) return false;
    const generation = ++requestGeneration;
    loading = true;
    error = '';
    try {
      const next = await fetchScheduledMonitoring();
      if (generation !== requestGeneration) return false;
      accept(next);
      return true;
    } catch (cause) {
      if (generation !== requestGeneration) return false;
      reject(cause, 'Could not load hosted monitoring.');
      return false;
    } finally {
      if (generation === requestGeneration) loading = false;
    }
  }

  /** Returns null on success, otherwise the bounded server error code (or 'error'). */
  async function execute(command: ScheduledMonitoringCommand, success: string): Promise<string | null> {
    if (busy || loading) return 'busy';
    const generation = ++requestGeneration;
    busy = true;
    error = '';
    message = '';
    try {
      const next = await mutateScheduledMonitoring(command);
      if (generation !== requestGeneration) return 'superseded';
      accept(next);
      message = success;
      return null;
    } catch (cause) {
      if (generation !== requestGeneration) return 'superseded';
      reject(cause, 'Could not update hosted monitoring.');
      return cause instanceof ScheduledMonitoringRequestError && cause.code ? cause.code : 'error';
    } finally {
      if (generation === requestGeneration) busy = false;
    }
  }

  /** Mark exactly the shown changes as reviewed for everyone. A refused request keeps the panel and loads the newer changes. */
  async function reviewChanges(item: ScheduledWatchlist, shown: readonly { domain: string; token: string }[]) {
    const failed = await execute({ action: 'review', id: item.id, reviews: shown.map(({ domain, token }) => ({ domain, token })) }, '');
    if (!failed) return;
    const reason = failed === 'busy' ? 'Another hosted change is still being saved. Try again when it is finished.' : error || 'The review was not confirmed. Refresh hosted monitoring before trying again.';
    error = '';
    if (failed === SCHEDULED_MONITOR_PRECONDITION_FAILED) await refresh();
    throw new Error(reason);
  }

  async function scheduleSelected() {
    if (!selectedLocal || !selectedEntry) {
      error = 'Choose a saved watchlist to schedule.';
      return;
    }
    if (selectedHosted) {
      await openReplacement(selectedHosted, { localName: selectedLocal, fromForm: true, interval: intervalChosen ? intervalHours : null }, document.activeElement instanceof HTMLElement ? document.activeElement : null);
      return;
    }
    const localName = selectedLocal, sent = { entry: selectedEntry, hostedId: null, intervalHours };
    intervalChosen = true;
    settle(await execute({
      action: 'create',
      name: localName,
      entry: sent.entry,
      intervalHours: sent.intervalHours,
    }, `Scheduled "${localName}" for hosted monitoring.`), localName, sent);
  }

  async function toggle(item: ScheduledWatchlist) {
    await execute({ action: 'update', id: item.id, enabled: !item.enabled },
      `${item.enabled ? 'Paused' : 'Resumed'} hosted monitoring for "${item.name}".`);
  }

  async function replace(item: ScheduledWatchlist, trigger: HTMLButtonElement) {
    const localName = localNameFor(item.name);
    if (!localName) return;
    await openReplacement(item, { localName, fromForm: false, interval: null }, trigger);
  }

  async function restore(item: ScheduledWatchlist, trigger: HTMLButtonElement) {
    if (busy || loading) return;
    error = '';
    message = '';
    try {
      restorePreview = planHostedWatchlistRestore(localWatchlists, item.name, item.entry);
      replacement = null;
      restoreTrigger = trigger;
      await tick();
      restoreHeading?.focus();
    }
    catch (cause) { restorePreview = null; error = cause instanceof Error ? cause.message : 'Could not preview the hosted snapshot.'; }
  }

  function cancelRestore() {
    restorePreview = null;
    restoreTrigger?.focus();
  }

  async function confirmRestore() {
    if (busy || loading || !restorePreview) return;
    const reviewed = restorePreview;
    const generation = ++requestGeneration;
    busy = true;
    message = '';
    error = '';
    try {
      const saved = await restoreHosted(reviewed);
      if (generation !== requestGeneration) return;
      restorePreview = null;
      message = saved || `Restored evidence for "${reviewed.name}"; ${reviewed.retained.length + reviewed.added.length} active domains retained.`;
    } catch (cause) {
      if (generation !== requestGeneration) return;
      error = cause instanceof Error ? cause.message : 'Could not restore the hosted snapshot.';
    } finally {
      if (generation === requestGeneration) {
        busy = false;
        await tick();
        if (!restorePreview) restoreTrigger?.focus();
      }
    }
  }

  async function remove(item: ScheduledWatchlist) {
    const waiting = reviews.get(item.id)?.rows.length ?? 0;
    if (!confirm(`Delete the hosted copy of "${item.name}" and its hosted history?${waiting ? ` Unreviewed changes to ${waiting} ${waiting === 1 ? 'domain' : 'domains'} are deleted with it.` : ''} The saved watchlist is not deleted.`)) return;
    const failed = await execute({ action: 'delete', id: item.id, expectedContent: scheduledWatchlistContentPrecondition(item) },
      `Deleted the hosted copy of "${item.name}".`);
    if (failed !== SCHEDULED_MONITOR_PRECONDITION_FAILED) return;
    // Load what the deletion would have removed unseen. The next confirmation then counts it.
    const refusal = error;
    if (await refresh()) error = refusal;
    else error = `${refusal} ${error || 'Refresh hosted monitoring first.'}`;
  }

  function intervalLabel(hours: number) {
    return hours === 168 ? 'Weekly' : hours === 24 ? 'Daily' : `Every ${hours} hours`;
  }

  function statusLabel(value: string) {
    const label = value.replace(/_/gu, ' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
</script>

<section class="hosted card" aria-labelledby="hosted-monitoring-title">
  <header class="section-head">
    <div>
      <p class="eyebrow">Optional hosted monitoring</p>
      <h2 id="hosted-monitoring-title">Scheduled watchlists</h2>
      <p>Ordinary watchlists stay in this workspace. Only a watchlist you schedule here is copied as compact encrypted evidence to the hosted store. Scheduled runs use Fast compact collection: registration-led RDAP and the bounded authoritative DNS fallback where required, without WHOIS, HTTP, TLS, page, or optional intelligence collection.</p>
    </div>
    {#if capability?.status === 'supported'}
      <button class="btn" onclick={refresh} disabled={loading || busy}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    {/if}
  </header>

  {#if capability?.status !== 'supported'}
    <div class="state-row muted-state">
      <strong>{capability?.status === 'disabled' ? 'Disabled' : 'Unavailable'}</strong>
      <span>{capability?.reason || 'Hosted monitoring is not available in this deployment.'}</span>
    </div>
  {:else}
    {#if restorePreview}
      <section class="restore-preview" aria-labelledby="restore-preview-title">
        <h3 id="restore-preview-title" bind:this={restoreHeading} tabindex="-1">Review hosted restore: {restorePreview.name}</h3>
        <p>The hosted snapshot replaces current evidence and history. All local active domains, candidate records and Brand contexts remain. Restoring does not run a scan.</p>
        <p>{restorePreview.retained.length} retained · {restorePreview.added.length} added · {restorePreview.removed.length} removed. The next Bulk queue contains {restorePreview.retained.length + restorePreview.added.length} of {restorePreview.capacity} permitted domains.</p>
        {#if restorePreview.waiting.after !== restorePreview.waiting.before || restorePreview.waiting.reviewedThere}
          <p>{restorePreview.waiting.after} {restorePreview.waiting.after === 1 ? 'domain' : 'domains'} will have changes awaiting review here; {restorePreview.waiting.before} {restorePreview.waiting.before === 1 ? 'has' : 'have'} now.{#if restorePreview.waiting.reviewedThere}{' '}This includes {restorePreview.waiting.reviewedThere} already marked as reviewed in hosted monitoring, because a shared review does not count as your own.{/if}</p>
        {/if}
        {#if shorteningText(restorePreview.waiting.shortened)}<p>To fit the storage limit of this browser, this restore would shorten waiting changes. {shorteningText(restorePreview.waiting.shortened)}</p>{/if}
        {#each [{label:'Retained domains',domains:restorePreview.retained},{label:'Added domains',domains:restorePreview.added}] as group}
          <details><summary>{group.label} ({group.domains.length})</summary><ul>{#each group.domains as domain}<li>{domain}</li>{/each}</ul></details>
        {/each}
        <div class="toolbar"><button class="btn primary" onclick={confirmRestore} disabled={busy || loading || localSourceState !== 'ready'}>Restore reviewed evidence</button><button class="btn" onclick={cancelRestore} disabled={busy}>Cancel restore</button></div>
      </section>
    {/if}
    {#if replacement}
      {const plan = $derived(replacement.plan)}
      <section class="restore-preview replacement-preview" aria-labelledby="replacement-preview-title">
        <h3 id="replacement-preview-title" bind:this={replacementHeading} tabindex="-1">Review hosted replacement: {plan.name}</h3>
        {#if replacement.delivery === 'refused' && unconfirmed.has(replacement.source.localName)}
          <p class="error" role="alert">The hosted watchlist changed after review, so this request was refused. An earlier request had no confirmed result and may have been saved. This review can’t be sent again. Choose Review again to compare the saved watchlist with the current hosted watchlist.</p>
        {:else if replacement.delivery === 'refused'}
          <p class="error" role="alert">{replacement.refusal || 'The hosted watchlist changed after review.'} No replacement was saved, and this review can’t be sent again. Choose Review again to compare the saved watchlist with the current hosted watchlist.</p>
        {:else if replacement.delivery === 'refresh_required'}
          <p class="error" role="alert">Hosted monitoring refused a replacement reviewed from this hosted snapshot, so it may be out of date. This review was not sent. Choose Review again to refresh hosted monitoring and review this replacement before saving.</p>
        {:else if replacement.delivery === 'unconfirmed'}
          <p class="error" role="alert">The save request was sent, but no saved replacement was confirmed. Sending again repeats this review’s content check, so a replacement that was already saved, or any other hosted change, is refused rather than overwritten.</p>
        {/if}
        <p>Replace hosted snapshot sends this reviewed replacement: the saved watchlist from this browser replaces the hosted evidence and history for this watchlist. Nothing is sent until you choose it.</p>
        <p>{plan.added.length} added · {plan.removed.length} removed · {plan.retained.length} retained. The hosted watchlist will monitor {plan.added.length + plan.retained.length} domains.</p>
        {#each [{label:'Added domains',domains:plan.added},{label:'Removed domains',domains:plan.removed},{label:'Retained domains',domains:plan.retained}] as group}
          <details><summary>{group.label} ({group.domains.length})</summary>{#if group.domains.length}<ul>{#each group.domains as domain}<li>{domain}</li>{/each}</ul>{:else}<p>None.</p>{/if}</details>
        {/each}
        <dl class="replacement-effects">
          <div><dt>Awaiting review</dt><dd>{plan.waiting.kept || plan.waiting.removed.length ? `Hosted changes to ${plan.waiting.kept} ${plan.waiting.kept === 1 ? 'domain stay' : 'domains stay'} for review.` : 'No hosted change is waiting for a review.'}{#if plan.waiting.removed.length}{' '}Unreviewed changes to {plan.waiting.removed.length} removed {plan.waiting.removed.length === 1 ? 'domain are' : 'domains are'} deleted: {plan.waiting.removed.join(', ')}.{/if}</dd></div>
          <div><dt>Interval</dt><dd>{plan.cadence.from === plan.cadence.to ? `${intervalLabel(plan.cadence.to)} (unchanged)` : `${intervalLabel(plan.cadence.from)} → ${intervalLabel(plan.cadence.to)}`}</dd></div>
          <div><dt>Hosted history</dt><dd>{plan.history.hostedEvents} saved hosted check{plan.history.hostedEvents === 1 ? '' : 's'}{plan.history.latestHostedCheck ? `, latest ${formatDate(plan.history.latestHostedCheck)},` : ''} replaced by {plan.history.replacementEvents} from this browser.{plan.history.prunedHostedEvents ? ` The count of ${plan.history.prunedHostedEvents} older pruned events is kept.` : ''}</dd></div>
          <div><dt>Active work</dt><dd>{plan.activeRun ? `The hosted scan in progress (${plan.activeRun.completed} of ${plan.activeRun.total} checked) stops, and its partial results are discarded.` : 'No hosted scan is in progress.'} {plan.enabled ? 'The next hosted scan becomes due when you save.' : 'The watchlist stays paused.'}</dd></div>
        </dl>
        {#if replacementStale && !retired(replacement)}<p class="error" role="alert">The hosted watchlist or the saved watchlist changed after this review. Review the replacement again before saving.</p>{/if}
        <div class="toolbar">
          {#if replacementStale || retired(replacement)}
            <button class="btn primary" bind:this={reviewAgainButton} onclick={reviewReplacementAgain} disabled={busy || loading}>Review again</button>
          {:else}
            <button class="btn primary" aria-describedby="hosted-watchlist-audience" onclick={confirmReplacement} disabled={busy || loading || localSourceState !== 'ready'}>Replace hosted snapshot</button>
          {/if}
          <button class="btn" onclick={cancelReplacement} disabled={busy}>Cancel replacement</button>
        </div>
      </section>
    {/if}
    {#if response}
      <div class="capacity" role="group" aria-label="Hosted monitoring capacity">
        <div><strong>{response.capacity.projectedLookupsPerWeek.toLocaleString()}</strong> of {response.capacity.admittedLookupsPerWeek.toLocaleString()} admitted lookups per week</div>
        <progress max={response.capacity.admittedLookupsPerWeek} value={Math.min(response.capacity.projectedLookupsPerWeek, response.capacity.admittedLookupsPerWeek)}></progress>
        <small>{response.capacity.reservePercent}% of capacity is kept free for delayed and resumed work.</small>
      </div>
    {/if}

    <p class="hint" id="hosted-watchlist-audience">Anyone signed in to this deployment can view and manage hosted watchlists and their retained evidence.</p>
    <div class="schedule-form">
      <label>Saved watchlist
        <select bind:value={selectedLocal} onchange={() => { intervalChosen = false; }} disabled={loading || busy || localSourceState !== 'ready' || !localNames.length}>
          <option value="">Choose a watchlist</option>
          {#each localNames as name}<option value={name}>{name} ({localWatchlists[name]?.results.length ?? 0})</option>{/each}
        </select>
      </label>
      <label>Interval
        <select bind:value={intervalHours} onchange={() => { intervalChosen = true; }} disabled={loading || busy}>
          <option value={6}>Every 6 hours</option>
          <option value={12}>Every 12 hours</option>
          <option value={24}>Daily</option>
          <option value={168}>Weekly</option>
        </select>
      </label>
      <button class="primary" bind:this={scheduleButton} aria-describedby="hosted-watchlist-audience" onclick={scheduleSelected} disabled={loading || busy || localSourceState !== 'ready' || !selectedEntry || Boolean(selectedEntry.membershipRecovery)}>
        {selectedHosted ? 'Replace hosted snapshot' : 'Schedule watchlist'}
      </button>
    </div>
    <p class="hint">If the operator enables alerts, the destination receives a generated ID and a change summary, not the watchlist name or its domains.</p>
    {#if localSourceState === 'unavailable'}<p class="hint">Saved watchlists are unavailable. Hosted status, pause, resume, and deletion remain available; scheduling, replacement, and restore are disabled.</p>
    {:else if localSourceState === 'loading'}<p class="hint">Saved watchlists are still loading. Hosted status remains available.</p>
    {:else if !localNames.length}<p class="hint">Save a Bulk result as a watchlist before scheduling it.</p>{/if}

    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if recoveryMessage}<p class="recovery" role="status" aria-live="polite">{recoveryMessage} No malformed values were included in this status or displayed.</p>{/if}
    {#if message}<p class="message" role="status" aria-live="polite">{message}</p>{/if}
    <HostedWatchlistChoice bind:this={choiceNote} {choice} hosted={otherVersion ? null : response?.state.watchlists ?? null}
      localWatchlists={localSourceState === 'ready' ? localWatchlists : null} disabled={busy || loading} onreview={reviewChoice} {formatDate} {intervalLabel} />

    {#if hosted.length}
      <div class="hosted-list">
        {#each hosted as item (item.id)}
          <article>
            <div class="hosted-summary">
              <div><strong>{item.name}</strong><small>{item.domainCount} domain{item.domainCount === 1 ? '' : 's'} · {item.intervalHours === 168 ? 'Weekly' : item.intervalHours === 24 ? 'Daily' : `Every ${item.intervalHours} hours`}</small></div>
              <span class={{ paused: !item.enabled }}>{statusLabel(item.status)}</span>
            </div>
            <dl>
              <div><dt>Next run</dt><dd>{item.nextRunAt ? formatDate(item.nextRunAt) : 'Paused'}</dd></div>
              <div><dt>Last run</dt><dd>{item.lastRunAt ? formatDate(item.lastRunAt) : 'Not run yet'}</dd></div>
              <div><dt>Progress</dt><dd>{item.progress ? `${item.progress.completed}/${item.progress.total}` : 'No active scan'}</dd></div>
            </dl>
            {#if item.lastError}<p class="item-error">{item.lastError}</p>{/if}
            {#if item.prunedHistoryEvents}<p class="hint">{item.prunedHistoryEvents} older hosted history event{item.prunedHistoryEvents === 1 ? '' : 's'} pruned.</p>{/if}
            {#if reviews.get(item.id)}
              {const review = $derived(reviews.get(item.id)!)}
              {const waiting = $derived(new Set(review.rows.map(row => row.domain)).size)}
              <details class="hosted-review" bind:open={() => openReviews[item.id] ?? false, value => { openReviews[item.id] = value; }}>
                <summary>{waiting ? `Changes awaiting review: ${waiting} ${waiting === 1 ? 'domain' : 'domains'}` : 'No recorded change awaits review'}</summary>
                {#if openReviews[item.id]}
                  <OutstandingChanges id={`hosted-review-${item.id}`} name={item.name} rows={review.rows} entry={item.entry} record={review.record} checked={review.checked} shared
                    disabled={loading || busy} onreview={shown => reviewChanges(item, shown)} />
                {/if}
              </details>
            {/if}
            <div class="toolbar actions">
              <button class="btn small" onclick={() => toggle(item)} disabled={loading || busy}>{item.enabled ? 'Pause' : 'Resume'}</button>
              <button class="btn small" aria-describedby="hosted-watchlist-audience" onclick={event => replace(item, event.currentTarget)} disabled={loading || busy || localSourceState !== 'ready' || !localEntryFor(item.name) || Boolean(localEntryFor(item.name)?.membershipRecovery)}>Replace from browser</button>
              <button class="btn small" onclick={event => restore(item, event.currentTarget)} disabled={loading || busy || localSourceState !== 'ready'}>Restore to browser</button>
              <button class="btn small danger" onclick={() => remove(item)} disabled={loading || busy}>Delete hosted copy</button>
            </div>
          </article>
        {/each}
      </div>
    {:else if loaded && !loading}
      <p class="empty">No watchlists are scheduled. Saved monitoring is unchanged.</p>
    {/if}
  {/if}
</section>

<style>
  .hosted{margin-top:16px;padding:var(--card-pad)}
  .restore-preview{margin-block:16px;padding:var(--card-pad);border:1px solid var(--border);border-radius:var(--radius-md);overflow-wrap:anywhere}
  .restore-preview ul{max-height:16rem;overflow:auto}
  .restore-preview .toolbar{margin-top:12px;flex-wrap:wrap}
  .replacement-effects{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:12px 0 0}.replacement-effects div{display:grid;grid-template-columns:minmax(7rem,.3fr) minmax(0,1fr);gap:8px}
  .replacement-effects dt{color:var(--muted)}.replacement-effects dd{margin:0;min-width:0}
  @media(max-width:600px){.replacement-effects div{grid-template-columns:1fr;gap:2px}}
  .hosted h2{margin:0}
  .hosted .section-head p:not(.eyebrow){max-width:760px;margin:6px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .state-row{display:flex;gap:12px;align-items:flex-start;margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md)}
  .state-row strong{flex-shrink:0}
  .state-row span{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .capacity{display:grid;gap:7px;margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .capacity div{font-size:var(--text-xs)}
  .capacity progress{width:100%;height:8px;accent-color:var(--accent)}
  .capacity small,.hint,.empty{color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .schedule-form{display:grid;grid-template-columns:minmax(220px,1fr) minmax(150px,220px) auto;gap:12px;align-items:end;margin-top:16px}
  .schedule-form label{display:grid;gap:6px;font-size:var(--text-xs);font-weight:700}
  .schedule-form select{width:100%}
  .schedule-form .primary{min-height:42px;white-space:nowrap}
  .message{color:var(--accent);font-size:var(--text-xs)}
  .recovery{padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel);color:var(--text);font-size:var(--text-xs);line-height:1.5}
  .error,.item-error{color:var(--danger);font-size:var(--text-xs)}
  .hosted-list{display:grid;gap:10px;margin-top:18px}
  .hosted-list article{padding:15px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .hosted-review{margin-bottom:12px}
  .hosted-review summary{cursor:pointer;font-size:var(--text-xs)}
  .hosted-review[open] summary{margin-bottom:12px}
  .hosted-summary{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
  .hosted-summary>div{display:grid;gap:4px;min-width:0}
  .hosted-summary strong{overflow-wrap:anywhere}
  .hosted-summary small{color:var(--muted);font-size:var(--text-2xs)}
  .hosted-summary>span{flex:none;padding:4px 9px;border:1px solid color-mix(in srgb,var(--accent) 45%,var(--border));border-radius:99px;color:var(--accent);font:600 var(--text-2xs) var(--mono)}
  .hosted-summary>span.paused{border-color:var(--border);color:var(--muted)}
  dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:14px 0}
  dl div{min-width:0}
  dt{color:var(--muted);font-size:var(--text-2xs)}
  dd{margin:3px 0 0;font-size:var(--text-xs);overflow-wrap:anywhere}
  .actions{flex-wrap:wrap}
  @media(max-width:760px){
    .hosted .section-head{display:grid;gap:12px}
    .hosted .section-head .btn{justify-self:start}
    .schedule-form{grid-template-columns:1fr}
    .schedule-form .primary{width:100%}
    dl{grid-template-columns:1fr}
    .actions .btn{flex:1 1 145px}
  }
</style>
