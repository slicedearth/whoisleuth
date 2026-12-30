<script lang="ts">
  import { onMount } from 'svelte';
  import LocalFileInput from './LocalFileInput.svelte';
  import {
    currentBrowserWorkspaceId,
    DEFAULT_BROWSER_WORKSPACE,
  } from '#lib/browser-workspace-context.ts';
  import { browserWorkspaceDirectory } from '#lib/browser-workspace-directory.ts';
  import { unlockedBrowserWorkspaceCodec } from '#lib/browser-workspace-unlock.ts';
  import { isLocalApplication } from '#lib/local-application-context.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import {
    clearMonitorChoiceKey,
    createMonitorChoiceKey,
    monitorChoiceEnded,
    monitorChoiceKeyExpiry,
    readMonitorChoiceKey,
  } from '#lib/monitor-choice-key.ts';
  import {
    compareMonitorChoice,
    createMonitorChoiceNote,
    readMonitorChoiceNote,
    type MonitorChoice,
    type MonitorChoiceComparison,
    type MonitorChoiceNote,
  } from '#lib/monitor-choice-note.ts';
  import { MAX_MONITOR_CHOICE_NOTE_BYTES } from '../../../../packages/contracts/monitoring-portability.mts';
  import type { ScheduledWatchlist } from '#lib/scheduled-monitoring.ts';
  import type { Watchlists } from '#lib/watchlists.ts';

  let {
    choice,
    hosted,
    localWatchlists,
    disabled,
    onreview,
    formatDate,
    intervalLabel,
  }: {
    /** The choice that a reload would lose, or null when none needs a note. */
    choice: MonitorChoice | null;
    /** The lists that this page last read, or null while they cannot be compared. */
    hosted: readonly ScheduledWatchlist[] | null;
    localWatchlists: Watchlists | null;
    disabled: boolean;
    onreview: (
      note: MonitorChoiceNote,
      compared: MonitorChoiceComparison,
      trigger: HTMLElement,
    ) => void | Promise<void>;
    formatDate: (value: string) => string;
    intervalLabel: (hours: number) => string;
  } = $props();

  let hasKey = $state(false);
  let status = $state('');
  let working = $state(false);
  let downloaded = $state.raw<Readonly<{ choice: MonitorChoice; expiresAt: number }> | null>(null);
  let file = $state<File | null>(null);
  let opened = $state.raw<Readonly<{ key: CryptoKey; note: MonitorChoiceNote }> | null>(null);
  let error = $state('');
  let details = $state<HTMLDetailsElement>();
  let summary = $state<HTMLElement>();
  let selection = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  // Every accepted refresh or local change compares the note again, so an earlier answer is never kept.
  const comparison = $derived(
    opened && hosted && localWatchlists
      ? compareMonitorChoice(opened.key, opened.note, hosted, localWatchlists)
      : null,
  );

  onMount(() => {
    try {
      const expiresAt = monitorChoiceKeyExpiry(currentBrowserWorkspaceId());
      if (expiresAt !== null) keepUntil(expiresAt);
    } catch {
      /* No workspace is selected. */
    }
    return () => {
      selection += 1;
      clearTimeout(expiry);
    };
  });

  /** The timer clears an expired note while this page is open. Each use checks the time as well, because timers can run late. */
  function keepUntil(expiresAt: number) {
    clearTimeout(expiry);
    hasKey = true;
    status = '';
    if (expiresAt <= Date.now()) expire();
    else expiry = setTimeout(expire, expiresAt - Date.now());
  }

  async function sealedCodec(id: string) {
    if (id === DEFAULT_BROWSER_WORKSPACE || isLocalApplication()) return null;
    const { encryption } = await browserWorkspaceDirectory.ready(id);
    if (!encryption) return null;
    const { sealed } = unlockedBrowserWorkspaceCodec(id, encryption);
    if (!sealed) throw new Error('This encrypted workspace cannot protect a comparison note.');
    return sealed;
  }

  async function download() {
    const noted = choice;
    if (!noted || working) return;
    working = true;
    error = '';
    try {
      const id = currentBrowserWorkspaceId();
      const kept = await createMonitorChoiceKey(id, sealedCodec(id));
      downloadLocalFile(
        new Blob([await createMonitorChoiceNote(kept, noted)], { type: 'application/json' }),
        `whoisleuth-comparison-note-${new Date().toISOString().slice(0, 10)}.json`,
      );
      keepUntil(kept.expiresAt);
      downloaded = { choice: noted, expiresAt: kept.expiresAt };
    } catch {
      forget();
      error =
        'The comparison note could not be prepared. Write down the watchlist and interval before you reload.';
    } finally {
      working = false;
    }
  }

  async function select(chosen: File | null) {
    const request = ++selection;
    opened = null;
    error = '';
    if (!chosen) return;
    try {
      const id = currentBrowserWorkspaceId();
      const key = await readMonitorChoiceKey(id, sealedCodec(id));
      if (!key)
        throw new Error(
          'This tab can no longer open this note. Make your choice again from the current lists.',
        );
      const note = await readMonitorChoiceNote(key, await chosen.text());
      if (request === selection) opened = { key, note };
    } catch (cause) {
      if (request === selection)
        error = cause instanceof Error ? cause.message : 'The comparison note could not be opened.';
    }
  }

  /** Remove this tab's key and any open comparison. The downloaded file then matches nothing here. */
  export function forget() {
    selection += 1;
    clearTimeout(expiry);
    clearMonitorChoiceKey();
    opened = null;
    downloaded = null;
    file = null;
    error = '';
    status = '';
    hasKey = false;
  }

  function discard() {
    forget();
    status = 'Discarded. This tab can no longer open the note. You can delete the file.';
    summary?.focus();
  }

  function expire() {
    const focused = details?.contains(document.activeElement);
    forget();
    status =
      'The comparison note from this tab has expired. Make your choice again from the current lists. You can delete the file.';
    if (focused) summary?.focus();
  }

  function review(
    note: MonitorChoiceNote,
    compared: MonitorChoiceComparison,
    trigger: HTMLElement,
  ) {
    if (monitorChoiceEnded(Date.parse(note.expiresAt), Date.now(), Date.parse(note.createdAt)))
      expire();
    else void onreview(note, compared, trigger);
  }

  const offerText = {
    not_accepted: 'This page did not send it, or the host refused it.',
    unknown: 'It was sent without a confirmed result, so it may have been saved.',
    earlier_unknown:
      'This is your current selection, not a record of what was sent. An earlier change for this watchlist has no confirmed result and may have been saved.',
  } satisfies Record<MonitorChoice['delivery'], string>;

  const quoted = (name: string | null) => (name === null ? 'the watchlist you chose' : `“${name}”`);

  /** What was known when the note was made, then what these lists show. The second never settles the first. */
  function deliveryText(
    { delivery, interval }: MonitorChoiceNote,
    compared: MonitorChoiceComparison,
  ) {
    if (delivery === 'not_accepted')
      return 'That page did not send this choice, or the host refused it.';
    if (delivery === 'earlier_unknown')
      return 'This was your selection, not a record of what was sent. An earlier change for this watchlist has no confirmed result and may have been saved.';
    return compared.matchesChoice
      ? `This choice was sent without a confirmed result. The hosted copy now has the domains${interval ? ' and interval' : ''} you chose, so it may already be saved.`
      : 'This choice was sent without a confirmed result. These lists do not show it, but it may still have been saved.';
  }

  function savedText({ saved, localName }: MonitorChoiceComparison) {
    if (saved === 'missing')
      return 'No saved watchlist here has the name you chose. It may have been renamed or deleted.';
    return `${quoted(localName)} ${saved === 'domains' ? 'has different domains now.' : saved === 'updated' ? 'has the same domains, but its save or check time is different.' : 'has the same domains, save time and latest check time.'}`;
  }

  function hostedText({ action }: MonitorChoiceNote, { hosted: state }: MonitorChoiceComparison) {
    switch (state) {
      case 'same':
        return 'It has the same domains, schedule, revision and check times.';
      case 'domains':
        return 'It has different domains now.';
      case 'updated':
        return 'It has the same domains, but its schedule, revision or check times are different.';
      case 'missing':
        return 'The copy you chose to replace is not listed now.';
      case 'renamed':
        return 'The copy you chose to replace has another name now, so it no longer belongs to this watchlist.';
      case 'unscheduled':
        return 'No copy with this name is listed now.';
      case 'appeared':
        return action === 'schedule'
          ? 'A copy with this name is listed now.'
          : 'A different copy has this name now.';
    }
  }

  function intervalText({ interval }: MonitorChoiceNote, { item }: MonitorChoiceComparison) {
    const chosen = !interval
      ? 'You kept the hosted interval.'
      : interval.from === null || interval.from === interval.to
        ? `You chose ${intervalLabel(interval.to)}.`
        : `You chose ${intervalLabel(interval.to)} instead of ${intervalLabel(interval.from)}.`;
    return item
      ? `${chosen} The hosted copy now uses ${intervalLabel(item.intervalHours)}.`
      : chosen;
  }
</script>

{#if choice}
  <section class="monitor-choice" aria-labelledby="monitor-choice-title">
    <h3 id="monitor-choice-title">Keep your choice for after the reload</h3>
    <p
      >Reloading clears this choice: {choice.hosted ? 'replace the hosted copy of' : 'schedule'}
      {quoted(choice.localName)}, {choice.intervalHours === null
        ? 'keeping its interval'
        : intervalLabel(choice.intervalHours)}. {offerText[choice.delivery]}</p
    >
    <p
      >You can download a small note and open it here after the reload, to compare your choice with
      the current lists. The note has no watchlist name, domain or ID, and it can’t make the change.
      To open it, this tab keeps a random value for one hour. Another note, discarding it or signing
      out removes that value sooner.</p
    >
    <button class="btn" onclick={download} disabled={disabled || working}
      >Download comparison note</button
    >
    {#if downloaded?.choice === choice}<p role="status"
        >The note was sent to your downloads. Reload the page, return to Scheduled checks and open
        it there by {formatDate(new Date(downloaded.expiresAt).toISOString())}.</p
      >{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </section>
{:else if hasKey || status}
  <details class="monitor-choice" open bind:this={details}>
    <summary bind:this={summary}>Compare a choice from before a reload</summary>
    {#if hasKey}
      <p>Open the note you downloaded. It is read in this tab and is not uploaded or saved.</p>
      <LocalFileInput
        label="Comparison note"
        accept=".json,application/json"
        maximumBytes={MAX_MONITOR_CHOICE_NOTE_BYTES}
        disabled={disabled || !hosted || !localWatchlists}
        bind:file
        onselect={select}
      />
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div aria-live="polite">
        {#if opened && comparison}
          {const note = $derived(opened.note)}
          {#await comparison then compared}
            {const reviewable = $derived(
              compared.localName !== null &&
                compared.hosted !== 'renamed' &&
                !localWatchlists?.[compared.localName]?.membershipRecovery,
            )}
            <section aria-labelledby="monitor-comparison-title">
              <h3 id="monitor-comparison-title">Your earlier choice and the current lists</h3>
              <dl>
                <div
                  ><dt>You chose to</dt><dd
                    >{note.action === 'schedule' ? 'Schedule' : 'Replace the hosted copy of'}
                    {quoted(compared.localName)} on {formatDate(note.createdAt)}.</dd
                  ></div
                >
                <div><dt>Result</dt><dd>{deliveryText(note, compared)}</dd></div>
                <div><dt>Saved watchlist</dt><dd>{savedText(compared)}</dd></div>
                <div><dt>Hosted copy</dt><dd>{hostedText(note, compared)}</dd></div>
                <div><dt>Interval</dt><dd>{intervalText(note, compared)}</dd></div>
              </dl>
              {#if reviewable}
                <p
                  >This compares only names, domains, schedules and times. It is not an approval. {compared.item
                    ? 'A new review shows the exact domains, history and interval before anything is sent.'
                    : 'This fills in the schedule form. Nothing is sent until you choose Schedule watchlist.'}</p
                >
                <button
                  class="btn"
                  onclick={(event) => review(note, compared, event.currentTarget)}
                  {disabled}
                  >{compared.item ? 'Review with the current lists' : 'Fill in the form'}</button
                >
              {:else}
                <p
                  >This choice no longer fits the current lists. Choose a saved watchlist in the
                  schedule form instead.</p
                >
              {/if}
            </section>
          {:catch cause}
            <p class="error" role="alert"
              >{cause instanceof Error
                ? cause.message
                : 'The current lists could not be compared.'}</p
            >
          {/await}
        {/if}
      </div>
      <button class="btn" onclick={discard}>Discard</button>
    {:else}
      <p role="status">{status}</p>
    {/if}
  </details>
{/if}

<style>
  /* The shared .choice class lays out a checkbox row, so this panel needs its own name. */
  .monitor-choice {
    margin-block: 16px;
    padding: var(--card-pad);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow-wrap: anywhere;
  }
  .monitor-choice p,
  dd {
    font-size: var(--text-xs);
    line-height: 1.55;
  }
  .monitor-choice h3 {
    margin: 0 0 8px;
  }
  .monitor-choice > .btn {
    margin-top: 12px;
  }
  summary {
    cursor: pointer;
    font-size: var(--text-xs);
    font-weight: 700;
  }
  details section {
    margin-top: 16px;
  }
  dl {
    display: grid;
    gap: 8px;
    margin: 12px 0;
  }
  dl div {
    display: grid;
    grid-template-columns: minmax(7rem, 0.3fr) minmax(0, 1fr);
    gap: 8px;
  }
  dt {
    color: var(--muted);
    font-size: var(--text-xs);
  }
  dd {
    margin: 0;
    min-width: 0;
  }
  .error {
    color: var(--danger);
  }
  @media (max-width: 600px) {
    dl div {
      grid-template-columns: 1fr;
      gap: 2px;
    }
  }
</style>
