// What one saved check covered. Registration answers and web comparison are separate questions about the same domains.
// Their counts can overlap, so they are never added together, and neither says which domains it counted.

import type { WatchlistHistoryEvent } from './watchlist-history.mts';

type CheckCounts = Pick<WatchlistHistoryEvent, 'mode' | 'resultCount' | 'conclusiveCount' | 'webComparisonLimitedCount'>;

export interface WatchlistCheckCoverage {
  domains: number;
  /** Domains whose registration answer the check recorded as conclusive, and the rest. */
  conclusive: number;
  inconclusive: number;
  /** Domains whose page or favicon evidence could not be compared fully. Null when the check did not record it. */
  webLimited: number | null;
  /** A Fast check collects no page evidence, so having no limited domain does not make its web comparison complete. */
  webCollected: boolean;
  registrationInconsistent: boolean;
  webInconsistent: boolean;
}

export function watchlistCheckCoverage(event: CheckCounts): WatchlistCheckCoverage {
  const domains = Math.max(0, event.resultCount), web = event.webComparisonLimitedCount;
  const valid = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= domains;
  const registrationInconsistent = !valid(event.conclusiveCount), conclusive = registrationInconsistent ? 0 : event.conclusiveCount;
  const webInconsistent = web !== undefined && (!valid(web) || (event.mode === 'fast' && web > 0));
  return {
    domains, conclusive, inconclusive: domains - conclusive,
    registrationInconsistent, webInconsistent,
    webLimited: webInconsistent ? null : web ?? null,
    webCollected: event.mode !== 'fast',
  };
}

const number = (value: number) => value.toLocaleString('en-AU');
const domains = (value: number) => `${number(value)} ${value === 1 ? 'domain' : 'domains'}`;

export const registrationCoverageText = (coverage: WatchlistCheckCoverage) => coverage.registrationInconsistent ? 'Inconsistent count' : `${number(coverage.conclusive)} of ${number(coverage.domains)} conclusive`;

export function webCoverageText({ webLimited, webCollected, webInconsistent }: WatchlistCheckCoverage): string {
  if (webInconsistent) return 'Inconsistent count';
  if (webLimited) return `${number(webLimited)} limited`;
  if (!webCollected) return 'Not collected';
  return webLimited === null ? 'Not recorded' : 'None limited';
}

/** Only a positive gap or conflicting counts warrant an alert. Missing historical counts are not a new alert. */
export const checkRecordsGap = (coverage: WatchlistCheckCoverage) =>
  coverage.inconclusive > 0 || Boolean(coverage.webLimited) || coverage.registrationInconsistent || coverage.webInconsistent;

/** A stronger test than whether to alert: an unknown Deep comparison cannot establish equivalence. */
export const checkCoverageComplete = (coverage: WatchlistCheckCoverage) =>
  coverage.domains > 0 && !checkRecordsGap(coverage) && (!coverage.webCollected || coverage.webLimited !== null);

export const omittedCheckDetails = (event: WatchlistHistoryEvent) =>
  Math.max(0, event.omittedChanges, event.changeCount - event.changes.length);

/** What the check left open, or null when neither count records a gap. Each part names the question it belongs to. */
export function checkCoverageGap(coverage: WatchlistCheckCoverage): { title: string; detail: string; note: string } | null {
  const { inconclusive, webLimited, webCollected } = coverage;
  if (!checkRecordsGap(coverage)) return null;
  if (coverage.registrationInconsistent || coverage.webInconsistent) return {
    title: 'saved check counts are inconsistent',
    detail: `Registration: ${registrationCoverageText(coverage)}. Web comparison: ${webCoverageText(coverage).toLowerCase()}. The counts do not fit this check of ${domains(coverage.domains)}.`,
    note: 'Do not rely on the inconsistent count. Review the individual answers before deciding whether to check again.',
  };
  const title = inconclusive && webLimited ? 'registration and web comparison are incomplete'
    : inconclusive ? `no conclusive registration answer for ${domains(inconclusive)}` : `web comparison limited for ${domains(webLimited!)}`;
  return { title, detail: [
    `Registration: ${registrationCoverageText(coverage)}.`,
    webLimited ? `Web comparison: limited for ${domains(webLimited)} by incomplete or unknown page or favicon evidence.`
      : !webCollected ? 'Web comparison: a Fast check collects no page evidence.'
        : webLimited === null ? 'Web comparison: this check did not record whether it was limited.' : 'Web comparison: no domain was recorded as limited.',
    inconclusive && webLimited ? 'The two counts can include the same domains.' : '',
    'A missing answer does not show that nothing changed.',
  ].filter(Boolean).join(' '), note: [
    !inconclusive ? 'Registration was checked. The saved website evidence cannot establish what changed on those sites.'
      : !webLimited ? 'Some registration answers are missing or inconclusive. That does not show that nothing changed.'
        : 'Neither question was answered for every domain, and the two counts can include the same domains. That does not show that nothing changed.',
    'Open the list to see its saved checks, then decide whether a new check is needed.',
  ].join(' ') };
}

/** One row for each question that a check can answer. The values are never added together. */
export const checkCoverageRows = (coverage: WatchlistCheckCoverage) => [
  { label: 'Registration', value: registrationCoverageText(coverage), limited: coverage.inconclusive > 0 || coverage.registrationInconsistent },
  { label: 'Web comparison', value: webCoverageText(coverage), limited: Boolean(coverage.webLimited) || coverage.webInconsistent },
] as const;
