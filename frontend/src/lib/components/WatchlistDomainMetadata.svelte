<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import WatchConditionList from '#lib/components/WatchConditionList.svelte';
  import WatchConditionPreview from '#lib/components/WatchConditionPreview.svelte';
  import { watchContextBrandDisplay, type WatchBrandNames } from '#lib/analysis/watchlist-context-labels.ts';
  import { afterPaint } from '#lib/after-paint.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { MeasuredWatchlists, WatchlistEntry, Watchlists } from '#lib/watchlists.ts';
  import { updateWatchContexts } from '#lib/watchlists.ts';
  import {
    WATCH_PRIORITIES,
    type WatchPriority,
  } from '../../../../packages/workspace/brand-candidate-workflow.mts';
  import { conditionEvidence, planWatchConditions, reviewWatchConditions } from '../../../../packages/workspace/watch-condition-review.mts';
  import { WATCH_CONDITIONS, watchConditionDefinition, type WatchConditionId } from '../../../../packages/workspace/watch-conditions.mts';
  import { watchlistOutstanding } from '../../../../packages/workspace/watchlist-history.mts';
  import { outstandingForReview, reviewedOutstanding } from '../../../../packages/workspace/watchlist-outstanding.mts';
  let {
    watchlists,
    name,
    entry,
    onsaved,
    brandNames,
    whole = false,
  }: {
    watchlists: Watchlists; name: string; entry: WatchlistEntry; brandNames: WatchBrandNames;
    /** Receives the lists as they were just saved. */
    onsaved: (saved: MeasuredWatchlists) => void;
    /** Draw a page of contexts at once, for a link to something below them. */
    whole?: boolean;
  } = $props();
  const contextControlsId = $props.id();
  let filter = $state('all'),
    search = $state(''),
    page = $state(1),
    sort = $state<'priority' | 'domain'>('priority'),
    selected = $state<Set<string>>(new Set()),
    priority = $state<WatchPriority>('unassigned');
  let reason = $state(''),
    reviewDate = $state(''),
    busy = $state(false),
    message = $state(''),
    preview = $state(''),
    identity = $state('');
  let conditionMode = $state<'keep' | 'choose'>('keep'),
    conditionIds = $state<Set<WatchConditionId>>(new Set());
  let reasonField = $state<HTMLTextAreaElement>();
  const evidence = $derived(conditionEvidence(entry));
  const outstanding = $derived(new Map(watchlistOutstanding(entry).members.map((member) => [member.domain, member])));
  const all = $derived(
    entry.domainMetadata.flatMap((metadata) =>
      metadata.contexts.map((context) => ({
        domain: metadata.domain,
        context,
        candidate: metadata.candidate,
        brand: watchContextBrandDisplay(context.brandProfileId, brandNames),
        key: `${metadata.domain}:${context.brandProfileId ?? ''}`,
      })),
    ),
  );
  const PAGE_SIZE = 200;
  /** The contexts that come with each frame of a page. */
  const FRAME_ROWS = 25;
  let drawn = $state(FRAME_ROWS);
  let contextsHeading = $state<HTMLHeadingElement>();
  const filteredRows = $derived(
    all
      .filter((row) => (filter === 'all' || row.context.priority === filter) && (!search.trim() || `${row.domain} ${row.brand.label} ${row.context.brandProfileId ?? ''} ${row.context.reason}`.toLowerCase().includes(search.trim().toLowerCase())))
      .sort((a, b) =>
        sort === 'priority'
          ? (a.context.priority === 'unassigned' ? 5 : Number(a.context.priority.slice(1))) -
              (b.context.priority === 'unassigned' ? 5 : Number(b.context.priority.slice(1))) ||
            a.domain.localeCompare(b.domain)
          : a.domain.localeCompare(b.domain),
      ),
  );
  const pageCount = $derived(Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(page, pageCount));
  const rows = $derived(filteredRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE));
  const complete = $derived(whole || drawn >= rows.length);
  const drawnRows = $derived(complete ? rows : rows.slice(0, drawn));
  $effect(() => { filter; search; sort; page = 1; });
  $effect.pre(() => { name; filter; search; sort; currentPage; untrack(() => { drawn = FRAME_ROWS; }); });
  $effect(() => {
    if (complete) { drawn = PAGE_SIZE; return; }
    drawn;
    return afterPaint(() => { drawn += FRAME_ROWS; });
  });
  const chosen = $derived(all.filter((row) => selected.has(row.key)));
  type ContextRow = (typeof all)[number];
  function conditionReviews({ domain, context }: ContextRow) {
    const member = outstanding.get(domain);
    return reviewWatchConditions(context, evidence(domain), member ? outstandingForReview(member, context.brandProfileId) : null,
      reviewedOutstanding(member, context.brandProfileId));
  }
  const conditionPlan = (row: ContextRow) => planWatchConditions(row.context.conditions ?? [], evidence(row.domain), conditionIds);
  function toggleCondition(id: WatchConditionId, checked: boolean) {
    // Still registered and still not registered answer one question, so only one of them can be chosen.
    const { field } = watchConditionDefinition(id);
    conditionIds = new Set([...conditionIds].filter((item) => watchConditionDefinition(item).field !== field).concat(checked ? [id] : []));
    preview = '';
  }
  /** Open one saved reason in the form, with its current values. */
  export async function edit(domain: string, brandProfileId: string | null) {
    const row = all.find((item) => item.domain === domain && item.context.brandProfileId === brandProfileId);
    if (!row) return;
    selected = new Set([row.key]);
    filter = 'all';
    search = domain;
    priority = row.context.priority;
    reason = row.context.reason;
    reviewDate = row.context.reviewDueAt?.slice(0, 10) ?? '';
    conditionMode = 'choose';
    conditionIds = new Set(row.context.conditions?.map((item) => item.id));
    preview = message = '';
    await tick();
    reasonField?.focus();
  }
  const previewIdentity = $derived(
    JSON.stringify({
      name,
      selected: chosen.map((row) => ({ domain: row.domain, context: row.context })),
      priority,
      reason,
      reviewDate,
      conditions: conditionMode === 'keep' ? null : [...conditionIds],
    }),
  );
  $effect(() => {
    if (identity !== name) {
      identity = name;
      selected = new Set();
      preview = '';
      reason = '';
      conditionMode = 'keep';
      conditionIds = new Set();
      message = '';
      page = 1;
    }
  });
  function toggle(key: string, checked: boolean) {
    const next = new Set(selected);
    checked ? next.add(key) : next.delete(key);
    selected = next;
    preview = '';
  }
  async function setPage(value: number) {
    page = Math.max(1, Math.min(value, pageCount));
    await tick();
    contextsHeading?.focus();
  }
  async function save() {
    if (!preview || busy || !chosen.length) return;
    if (preview !== previewIdentity) {
      preview = '';
      message =
        'The selection, context or proposed reason changed. Preview the exact changes again.';
      return;
    }
    const submitted = [...chosen],
      selectedName = name,
      changedAt = new Date().toISOString();
    const input = {
      priority,
      reason,
      reviewDueAt: reviewDate ? new Date(`${reviewDate}T00:00:00Z`).toISOString() : null,
      changedAt,
    };
    busy = true;
    try {
      const saved = await updateWatchContexts(
        watchlists,
        selectedName,
        submitted.map((row) => ({
          domain: row.domain,
          expected: row.context,
          input: {
            ...input, brandProfileId: row.context.brandProfileId,
            conditions: conditionMode === 'keep' ? row.context.conditions ?? [] : conditionPlan(row).conditions,
          },
        })),
      );
      onsaved(saved);
      if (name !== selectedName) return;
      message = `${submitted.length} exact domain contexts changed. Collection mode, cadence, evidence and other Brand contexts were not changed.`;
      preview = '';
    } catch (cause) {
      message =
        cause instanceof Error
          ? cause.message
          : 'The context edit failed; the draft remains available.';
    } finally {
      busy = false;
    }
  }
</script>

<section class="domain-metadata card" aria-labelledby="watch-context-title">
  <h3 id="watch-context-title" bind:this={contextsHeading} tabindex="-1">Domain watch reasons and priorities</h3>
  <p
    >{entry.domainMetadata.length} retained domains · {entry.results.length} latest observed results ·
    {entry.history.length} retained checks. Metadata-only domains have no invented successful scan or
    evidence baseline.</p
  >
  <p
    >A due review date is a reminder; it does not schedule a scan.</p
  >
  {#if message}<p role="status" aria-live="polite">{message}</p>{/if}
  <div class="toolbar"
    ><label>Search domain contexts<input type="search" bind:value={search} maxlength="300" /></label><label
      >Filter review priority<select bind:value={filter}
        ><option value="all">All priorities</option>{#each WATCH_PRIORITIES as option}<option
            value={option.value}>{option.label}</option
          >{/each}</select
      ></label
    ><label
      >Sort domain contexts<select bind:value={sort}
        ><option value="priority">Review priority</option><option value="domain">Domain</option
        ></select
      ></label
    ></div
  >
  <p
    >{rows.length} contexts shown on this page · {filteredRows.length} matching · {all.length} retained; {chosen.length} selected across pages and filters. Every bulk edit
    lists its exact selected contexts before saving.</p
  >
  <div class="metadata-grid" aria-busy={!complete}
    >{#each drawnRows as row, index (row.key)}<article>
        <label
          ><input
            type="checkbox"
            aria-label={`${row.domain} — ${row.brand.label}`}
            aria-describedby={row.context.brandProfileId ? `${contextControlsId}-${index}` : undefined}
            checked={selected.has(row.key)}
            onchange={(event) => toggle(row.key, event.currentTarget.checked)}
            disabled={busy || Boolean(entry.membershipRecovery)}
          /><strong>{row.domain}</strong></label
        >
        <p>{WATCH_PRIORITIES.find((option) => option.value === row.context.priority)?.label}</p>
        <p>{row.brand.label}</p>
        {#if row.context.brandProfileId}<details><summary>Exact Brand identity</summary><p id={`${contextControlsId}-${index}`}>{row.brand.description}</p></details>{/if}
        <p>Reason: {row.context.reason || 'Unassigned; historical evidence was not rewritten.'}</p>
        <p
          >Analyst changed: {formatEvidenceDate(row.context.changedAt, 'Unknown')} · next review: {formatEvidenceDate(row.context.reviewDueAt, 'Not set')}</p
        >
        {#if row.context.conditions?.length}<WatchConditionList reviews={conditionReviews(row)} />{/if}
        {#if row.candidate}<details
            ><summary>Retained candidate source context</summary
            >{#each row.candidate.sources as source}<p
                >{source.observedHostname} · {source.source} · revision {source.revision ||
                  'unknown'} · interval {formatEvidenceDate(source.sourceFirstObservedAt)} to {formatEvidenceDate(source.sourceLastObservedAt)} · first retained locally {formatEvidenceDate(source.firstLocalObservedAt)}</p
              ><p>{source.completeness}: {source.gap || 'Continuous coverage unknown'}</p
              >{/each}</details
          >{/if}
      </article>{/each}</div
  >
  <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Domain context pages" pageInputLabel="Domain context page" />
  <fieldset disabled={busy || Boolean(entry.membershipRecovery)}
    ><legend>Reviewed selected-context change</legend>
    <label
      >New analyst priority<select bind:value={priority}
        >{#each WATCH_PRIORITIES as option}<option value={option.value}>{option.label}</option
          >{/each}</select
      ></label
    >
    <label>New watch reason<textarea bind:this={reasonField} bind:value={reason} maxlength="300" rows="2"></textarea></label
    >
    <label>Optional next review date (UTC)<input type="date" bind:value={reviewDate} /></label>
    <fieldset class="condition-choice"
      ><legend>Conditions behind this reason</legend>
      <p
        >Choose what should stay true. When a later check shows that one no longer holds, the domain comes back for review. Every other change is still listed.</p
      >
      <label class="choice"><input type="radio" name={`${contextControlsId}-conditions`} value="keep" bind:group={conditionMode} />Keep the conditions already saved for each domain</label>
      <label class="choice"><input type="radio" name={`${contextControlsId}-conditions`} value="choose" bind:group={conditionMode} />Choose conditions</label>
      {#if conditionMode === 'choose'}
        <div class="condition-options">
          {#each WATCH_CONDITIONS as option (option.id)}
            <label class="choice"><input type="checkbox" checked={conditionIds.has(option.id)} onchange={(event) => toggleCondition(option.id, event.currentTarget.checked)} /><span>{option.label}<small>{option.needs === 'deep' ? 'Deep checks only' : 'Fast or Deep checks'}</small></span></label>
          {/each}
        </div>
        <p
          >Only what the latest saved check confirms can be saved. Browser checks run while this app is open, and local cycles run when you start them. Hosted monitoring runs Fast checks, which cannot answer website or mail conditions.</p
        >
      {/if}
    </fieldset>
    <button
      class="btn"
      disabled={!chosen.length || !reason.trim()}
      onclick={() => (preview = previewIdentity)}>Preview selected priority changes</button
    >
    {#if preview === previewIdentity}<section aria-label="Domain priority change preview"
        ><p
          >Set {WATCH_PRIORITIES.find((option) => option.value === priority)?.label} with reason “{reason}”.
          Additional requests: 0.</p
        ><ul
          >{#each chosen as row}<li
              >{row.domain} · {row.brand.label} · {row.context
                .priority} → {priority}{#if row.context.brandProfileId}<details><summary>Exact Brand identity</summary><p>{row.brand.description}</p></details>{/if}
              {#if conditionMode === 'choose'}<WatchConditionPreview {entry} domain={row.domain} plan={conditionPlan(row)} expanded={chosen.length === 1} />{:else if row.context.conditions?.length}<p>Keeps {row.context.conditions.length} saved {row.context.conditions.length === 1 ? 'condition' : 'conditions'}.</p>{/if}</li
            >{/each}</ul
        ><button class="btn" onclick={() => void save()} disabled={!chosen.length}
          >Apply reviewed context changes</button
        ></section
      >{/if}
  </fieldset>
</section>

<style>
  .domain-metadata {
    min-width: 0;
    padding: var(--card-pad);
    display: grid;
    gap: 12px;
    margin-top: 16px;
  }
  .domain-metadata p,
  .domain-metadata li,
  .domain-metadata summary {
    overflow-wrap: anywhere;
  }
  .domain-metadata label {
    display: grid;
    gap: 6px;
  }
  .domain-metadata label:has(input[type='checkbox']) {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .domain-metadata label.choice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .choice span,
  .choice small {
    display: block;
  }
  .choice small {
    color: var(--muted);
    font-size: var(--text-2xs);
  }
  .condition-choice p {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-xs);
  }
  .condition-options {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
    gap: 10px;
  }
  .metadata-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    gap: 12px;
  }
  .metadata-grid article {
    min-width: 0;
    border-top: 1px solid var(--border);
    padding-top: 12px;
  }
  .domain-metadata fieldset {
    min-width: 0;
    display: grid;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--border);
  }
  .domain-metadata select,
  .domain-metadata textarea,
  .domain-metadata input:not([type='checkbox'], [type='radio']) {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
  }
  .toolbar {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
  }
  .domain-metadata summary {
    cursor: pointer;
  }
</style>
