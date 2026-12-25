import { parseLocalMonitorState, serializeLocalMonitorState } from './local-monitor.mts';
import { CliReviewError, CliUsageError } from './errors.mts';
import { safeTerminalValue } from './formatters/terminal-shared.mts';
import { normalizeDomain } from '../packages/evidence/domain-name.mts';
import { sha256IdentityHex } from '../packages/evidence/record-identity.mts';
import { reviewScheduledWatchlistChanges } from '../packages/monitoring/scheduled-monitor-model.mts';
import { LOCAL_MONITOR_REVIEW_SCHEMA, LOCAL_MONITOR_REVIEW_VERSION } from '../packages/contracts/monitoring-plan.mts';
import { watchlistOutstanding } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken } from '../packages/workspace/watchlist-outstanding.mts';
import { outstandingChangeSummaries, outstandingLimitNote, outstandingStatus } from '../packages/workspace/watchlist-outstanding-summary.mts';

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

type LocalState = ReturnType<typeof parseLocalMonitorState>;

function waitingChanges(state: LocalState, selected: ReadonlySet<string> | null) {
  return state.scheduler.watchlists.flatMap(list => {
    const rows = new Map(list.entry.results.map(row => [row.domain, row]));
    return watchlistOutstanding(list.entry).members.flatMap(member => {
      if (selected && !selected.has(member.domain)) return [];
      const view = outstandingForReview(member, null);
      return view ? [{ listId: list.id, list: list.name, view, token: outstandingReviewToken(view), status: outstandingStatus(view, rows.get(member.domain)) }] : [];
    });
  });
}

/** One code for the changes in this output. A later change or review gives a different code. */
function reviewCode(items: ReturnType<typeof waitingChanges>): string {
  const shown = items.map(item => [item.listId, item.view.domain, item.token]);
  return sha256IdentityHex(new TextEncoder().encode(JSON.stringify(shown))).slice(0, 24);
}

/** Read one private state file and, when asked, record that its shown changes were reviewed. No request is made. */
export function reviewLocalMonitorChanges(raw: string, options: Readonly<{ domains: readonly string[]; acknowledge: string | null; at: string }>) {
  const domains = options.domains.map(value => normalizeDomain(value));
  if (domains.some(domain => !domain)) throw new CliUsageError('--select requires a plain domain name.');
  const selected = domains.length ? new Set(domains as string[]) : null;
  let state = parseLocalMonitorState(raw);
  const known = new Set(state.scheduler.watchlists.flatMap(list => list.sources.map(source => source.domain)));
  const missing = [...selected ?? []].filter(domain => !known.has(domain));
  if (missing.length) throw new CliUsageError(`This monitoring state does not include ${missing[0]}.`);
  let items = waitingChanges(state, selected);
  let reviewed = 0;
  if (options.acknowledge !== null) {
    if (!/^[a-f0-9]{24}$/u.test(options.acknowledge)) throw new CliUsageError('--acknowledge requires the review code printed with the changes.');
    if (!items.length || reviewCode(items) !== options.acknowledge) {
      throw new CliReviewError('The changes differ from the ones this review code covers. Show them again; no review was recorded.');
    }
    for (const listId of new Set(items.map(item => item.listId))) {
      state = { ...state, scheduler: reviewScheduledWatchlistChanges(state.scheduler, listId,
        items.filter(item => item.listId === listId).map(item => ({ domain: item.view.domain, token: item.token })), options.at) };
    }
    reviewed = items.length;
    items = waitingChanges(state, selected);
  }
  const lists = state.scheduler.watchlists.map(list => {
    const outstanding = watchlistOutstanding(list.entry);
    return { list: list.name, domains: list.sources.length, lastRunAt: list.lastRunAt, status: list.status,
      recordedFrom: outstanding.from, earlierCoverage: outstanding.earlier };
  });
  const document = {
    schema: LOCAL_MONITOR_REVIEW_SCHEMA, version: LOCAL_MONITOR_REVIEW_VERSION, asOf: options.at,
    reviewedDomains: reviewed, waitingDomains: items.length, waitingChanges: items.reduce((total, item) => total + item.view.count, 0),
    reviewCode: items.length ? reviewCode(items) : null,
    lists,
    items: items.map(({ list, view, status }) => ({ list, domain: view.domain, changes: view.count, firstAt: view.firstAt, lastAt: view.lastAt, undated: view.undated,
      fields: outstandingChangeSummaries(view).map(({ field: _field, ...change }) => change), latestCheck: status, limited: outstandingLimitNote(view) })),
    networkRequestsMade: false, stateChanged: reviewed > 0,
    limitations: ['A change here is a difference between two comparable checks. It does not show that a domain is safe or harmful.',
      'A check that failed or was incomplete neither adds a change nor removes one.'],
  };
  return { document, stateText: reviewed ? serializeLocalMonitorState(state) : null };
}

type ReviewDocument = ReturnType<typeof reviewLocalMonitorChanges>['document'];

export function formatLocalMonitorReview(document: ReviewDocument, command: string): string {
  const lines: string[] = [];
  if (document.reviewedDomains) lines.push(`Recorded your review of ${plural(document.reviewedDomains, 'domain')}.`);
  lines.push(document.waitingDomains
    ? `${plural(document.waitingDomains, 'domain')} with ${plural(document.waitingChanges, 'change')} to review.`
    : 'No changes are waiting for a review in this selection.');
  for (const item of document.items) {
    lines.push('', `${safeTerminalValue(item.domain)} (${safeTerminalValue(item.list)})`);
    for (const change of item.fields) {
      lines.push(`  ${change.label}${change.source ? ` from ${change.source}` : ''}: ${safeTerminalValue(change.values, '—', 600)}${change.reversed ? ' (back to the earlier value)' : ''}`);
      for (const step of change.steps) lines.push(`    ${step.at ?? 'time not recorded'}  ${step.mode}: ${safeTerminalValue(step.value)}`);
    }
    lines.push(`  ${safeTerminalValue(item.latestCheck.text, '—', 600)}`);
    if (item.limited) lines.push(`  ${safeTerminalValue(item.limited, '—', 600)}`);
  }
  lines.push('');
  for (const list of document.lists) {
    lines.push(`${safeTerminalValue(list.list)}: ${plural(list.domains, 'domain')}, last run ${list.lastRunAt ?? 'not recorded'} (${list.status}). ${list.recordedFrom
      ? `Changes are recorded from ${list.recordedFrom}.` : 'No completed check is recorded yet.'}${list.earlierCoverage === 'unknown' ? ' Changes from before then may be missing.' : ''}`);
  }
  if (document.reviewCode) lines.push('', 'When you have reviewed these changes, record it with:', `  ${command} --acknowledge ${document.reviewCode}`);
  return `${lines.join('\n')}\n`;
}
