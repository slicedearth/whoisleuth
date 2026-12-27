<script lang="ts">
  import { tick, type ComponentProps } from 'svelte';
  import { restoreSubmittedFocus } from '../controllers/submitted-draft.ts';
  import { failedLocalMutationOutcome } from '../local-mutation-outcome.ts';
  import {
    ANALYST_REVIEW_DISMISSAL_REASONS, ANALYST_REVIEW_QUEUE_OPTIONS, analystReviewQueueMembership, analystReviewWaitingReasons, analystReviewTimeLabel,
    type AnalystReviewDismissalReason, type AnalystReviewInboxItem,
  } from '../analysis/analyst-review-inbox.ts';
  import ReviewLifecycleControls from './ReviewLifecycleControls.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';

  let { item, now, expanded, related = null, onprevious, onnext, onskip, onreview, ondismiss, onopen, restoredDraft, ondraft, draftCapacityReached = false }: {
    item: AnalystReviewInboxItem;
    now: string;
    expanded: boolean;
    /** A comparison with other domains that this item belongs to. */
    related?: Readonly<{ label: string; href: string }> | null;
    onprevious?: () => void;
    onnext?: () => void;
    onskip?: () => void;
    onreview?: ComponentProps<typeof ReviewLifecycleControls>['onreview'];
    restoredDraft?: ComponentProps<typeof ReviewLifecycleControls>['restoredDraft'];
    ondraft?: ComponentProps<typeof ReviewLifecycleControls>['ondraft'];
    draftCapacityReached?: boolean;
    ondismiss?: (item: AnalystReviewInboxItem, reason: AnalystReviewDismissalReason) => void | Promise<void>;
    onopen: (event: MouseEvent) => void;
  } = $props();
  let reason = $state<AnalystReviewDismissalReason | ''>('');
  let busy = $state(false);
  let uncertain = $state(false);
  let message = $state('');
  let form = $state<HTMLFormElement>();
  let statusElement = $state<HTMLParagraphElement>();
  let prepared = $state(false);
  $effect(() => { if (expanded) prepared = true; });
  const membership = $derived(analystReviewQueueMembership(item, now));
  const waiting = $derived(analystReviewWaitingReasons(item, now));
  const timeLabel = $derived(analystReviewTimeLabel(item.kind));
  // The action names the page that it opens.
  const DESTINATIONS: readonly (readonly [RegExp, string])[] = [
    [/^\/monitor\?(?:.*&)?view=watchlists\b/u, 'Open Watchlist'], [/^\/cases\b/u, 'Open Case'], [/^\/brands\b/u, 'Open Brand'], [/^\/bulk\b/u, 'Open Bulk'],
  ];
  const destination = $derived(DESTINATIONS.find(([path]) => path.test(item.href))?.[1] ?? 'Open review');
  const waitingLabels = { evidence: 'Evidence', provider: 'Provider response', analyst: 'Analyst decision', time: 'Reviewed time' };

  async function dismiss() {
    if (!ondismiss || !reason || !item.dismissalTarget || !item.caseId || busy || uncertain) return;
    const submitted = reason;
    const origin = form?.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    busy = true;
    message = '';
    try {
      await ondismiss(item, submitted);
      if (reason === submitted) reason = '';
    } catch (cause) {
      uncertain = failedLocalMutationOutcome(cause) === 'unknown';
      message = cause instanceof Error ? cause.message : 'The evidence-gap review could not be saved.';
    } finally {
      busy = false;
      await tick();
      restoreSubmittedFocus(origin, uncertain ? statusElement : origin, form);
    }
  }
</script>

<article class={['review-item', { urgent: item.priority === 'urgent', high: item.priority === 'high' }]}>
  <header>
    <h4 tabindex="-1">{item.title}</h4>
    <p class="summary-meta">{item.priority} priority · {item.lifecycle.state.replaceAll('_', ' ')}</p>
  </header>
  {#if expanded || prepared}
  <div class="item-body">
    {#if item.lifecycle.decision && (item.lifecycle.invalidated || item.lifecycle.recurred || item.lifecycle.expired || item.lifecycle.reviewDue)}
      <section class="since-decision">
        <strong>{item.lifecycle.invalidated?'Evidence changed':item.lifecycle.recurred?'Reappeared':item.lifecycle.expired?'Decision expired':'Review due'}</strong>
        <p>{item.lifecycle.reason}</p>
        <small>Previously {item.lifecycle.decision.disposition} · <EvidenceTimestamp value={item.lifecycle.decision.reviewedAt} label="Previous decision" /></small>
        <p>{item.lifecycle.decision.rationale}</p>
      </section>
    {/if}
    {#if item.coverage}
      <dl class="coverage">{#each item.coverage.rows as row}<div><dt>{row.label}</dt><dd><span class={['badge', { warn: row.limited }]}>{row.value}</span></dd></div>{/each}</dl>
      <p>{item.coverage.note}</p>
    {:else}
      <p>{item.detail}</p>
    {/if}
    {#if related}<p><a class="related" href={related.href}>{related.label}</a></p>{/if}

    <div class="item-actions">
      <a class="primary" href={item.href} onclick={onopen}>{destination}</a>
      {#if item.retryHref}<a class="btn secondary" href={item.retryHref}>Refresh evidence</a>{/if}
    </div>
    <dl class="item-facts">
      <div><dt>Source</dt><dd>{item.source}</dd></div>
      <div><dt>{timeLabel}</dt><dd><EvidenceTimestamp value={item.observedAt} label={`${timeLabel} for ${item.title}`} unavailable="at an unknown time" /></dd></div>
      <div><dt>Evidence</dt><dd>{item.evidenceFamily.replaceAll('_', ' ')} · {item.completeness} · {item.age}</dd></div>
      <div><dt>Item type</dt><dd>{item.kind.replaceAll('_', ' ')}</dd></div>
      {#if item.dueAt}<div class={{ overdue: Date.parse(item.dueAt) <= Date.parse(now) }}><dt>Due</dt><dd><EvidenceTimestamp value={item.dueAt} label={`due time for ${item.title}`} /></dd></div>{/if}
    </dl>
    <details class="queue-reason"><summary>Why this is in the queue</summary>
      <p>{ANALYST_REVIEW_QUEUE_OPTIONS.find(option => option.value === membership.queue)?.label}: {membership.reason}</p>
      <p>{item.rankingReason}</p>
    </details>
    {#if waiting.length}
      <div class="waiting-on" role="group" aria-label="Waiting on">
        <strong>Waiting on</strong>
        <ul>{#each waiting as dependency}<li><strong>{waitingLabels[dependency.kind]}</strong> · {dependency.reason}</li>{/each}</ul>
      </div>
    {/if}
    {#if ondismiss && item.dismissalTarget}
      <form class="dismissal" bind:this={form} aria-label={`Dismiss evidence gap for ${item.title}`} onsubmit={(event) => { event.preventDefault(); void dismiss(); }}>
        <label class="field">Dismissal reason
          <select bind:value={reason} required disabled={busy || uncertain}>
            <option value="">Select review outcome</option>
            {#each ANALYST_REVIEW_DISMISSAL_REASONS as option}<option value={option.value}>{option.label}</option>{/each}
          </select>
        </label>
        <button type="submit" class="btn" disabled={!reason || busy || uncertain}>{busy ? 'Saving…' : 'Dismiss gap'}</button>
        {#if message}<p bind:this={statusElement} tabindex="-1" role="status">{message}</p>{/if}
      </form>
    {/if}
    <ReviewLifecycleControls {item} canAdvance={!!onnext} lifecycle={item.lifecycle} {draftCapacityReached} {...(onreview ? { onreview } : {})} {...(restoredDraft ? { restoredDraft } : {})} {...(ondraft ? { ondraft } : {})} />
    {#if onprevious || onnext}
      <nav class="review-navigation" aria-label={`Adjacent reviews for ${item.title}`}>
        <button type="button" class="btn" disabled={!onprevious} onclick={onprevious}>Previous item</button>
        <button type="button" class="btn" disabled={!onnext} onclick={onnext}>Next item</button>
        {#if onskip}<button type="button" class="btn" data-console-action="unresolved" onclick={onskip}>Skip to next unresolved</button>{/if}
      </nav>
    {/if}
  </div>
  {/if}
</article>

<style>
  .since-decision{display:grid;gap:4px;background:var(--panel-raised);padding:12px;overflow-wrap:anywhere}
  .since-decision p{margin:0}
  .since-decision small{color:var(--muted)}
  .review-item{min-width:0;overflow-wrap:anywhere}
  .review-item.high,.review-item.urgent{padding-inline-start:12px;border-inline-start:3px solid var(--amber)}.review-item.urgent{border-inline-start-color:var(--danger)}
  h4{margin:0;font:650 var(--text-lg)/1.3 var(--font-heading);scroll-margin-top:76px}
  h4:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .summary-meta{margin:4px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .item-body{min-width:0;padding-top:4px}
  .item-body>p{margin:10px 0;color:var(--text);font-size:var(--text-sm);line-height:1.5}
  .coverage{margin:12px 0;border-block:1px solid var(--border)}
  .coverage>div{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 16px;padding:10px 0}
  .coverage>div+div{border-top:1px solid var(--border)}
  .coverage dt{color:var(--text);font-size:var(--text-sm);font-weight:650}
  .related{color:var(--accent);text-decoration:underline;text-underline-offset:.2em}
  .queue-reason{color:var(--muted);font-size:var(--text-xs)}
  .queue-reason>summary{padding-block:8px;cursor:pointer;min-height:40px}
  .waiting-on{margin-block:12px;font-size:var(--text-sm);line-height:1.5}.waiting-on ul{margin-block:6px;padding-inline-start:20px}
  .item-facts{display:grid;gap:5px;margin:12px 0;font-size:var(--text-xs);line-height:1.5}
  .item-facts>div{display:grid;grid-template-columns:6rem minmax(0,1fr);gap:8px;align-items:baseline}
  dt{color:var(--muted)}dd{margin:0;min-width:0}.overdue dt{color:var(--danger)}
  .review-navigation,.item-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.item-actions{margin-block:var(--space-3)}
  .review-navigation{margin-top:14px;padding-top:12px;border-top:1px solid var(--border)}
  button,select{min-width:0}button:disabled{opacity:.55;cursor:not-allowed}button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .dismissal{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-top:12px;font-size:var(--text-xs)}.dismissal label{min-width:0;flex:1 1 15rem}.dismissal p{flex-basis:100%;margin:0;color:var(--muted)}
  @media(max-width:640px){summary,button,select{min-height:44px}.item-facts>div{grid-template-columns:minmax(0,1fr);gap:0}.item-actions :is(.btn,.primary){flex:1 1 auto;text-align:center}}
</style>
