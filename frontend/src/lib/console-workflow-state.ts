import type { BulkPacing } from './analysis/bulk-pacing.ts';
import type { BulkReviewPresetView } from '../../../packages/workspace/bulk-review-model.mts';
import type { LookupHttpResponse } from './analysis/lookup-response.ts';
import type { LinkedLookupCase } from './controllers/lookup-session.ts';
import type { LookupRequestDraft } from './analysis/lookup-presentation.ts';
import type { BulkProfileContextProvenance } from './analysis/bulk-session-model.ts';
import type { CandidateHandoff } from './candidate-handoff-core.ts';
import { normalizeOpaqueReferenceId } from '../../../packages/cases/opaque-reference-id.mts';
import { consoleNavigation, monitorNavigation, monitorViewNavigation, referenceNavigation, publicReferenceSectionNavigation, protectedReturnTarget, type NavigationItem } from './workspaces.ts';
import { currentBrowserWorkspaceId } from './browser-workspace-context.ts';
import { clearMonitorChoiceKey } from './monitor-choice-key.ts';
import { CASE_WORKSPACE_SECTIONS, type CaseWorkspaceSection } from './analysis/case-response-stage.ts';
import type { InfrastructureEntityType } from './analysis/investigation-infrastructure.ts';
import type { InfrastructureSourcePin, InvestigationStoreName } from './analysis/investigation-projection.ts';
import type { InvestigationHistoryFilters } from './analysis/investigation-search.ts';
import type { BulkListDisclosures, BulkListPresentation, BulkQueueSummary } from './controllers/bulk-view-state.ts';

export type LookupMode = 'fast' | 'deep';
export const CONSOLE_SAVED_WORK_SEARCH = Symbol('console-saved-work-search');

export type LookupWorkflowState = LookupRequestDraft & {
  completedTarget: string;
  /** Exact Incident URL retained only in this in-memory navigation state. */
  completedIncidentUrl?: string;
  linkedCase?: LinkedLookupCase;
  /** Optional only for compatibility with workflow state created before exact completed depth was retained. */
  completedLookupDepth?: LookupMode | null;
  /** Device time at receipt of this live result. Only used for elapsed time within the tab. */
  receivedAtMs?: number;
  error: string;
  result: LookupHttpResponse | null;
  reading?: {
    requestedSource: string; summaryMode: string; topic: string; showReport: boolean;
    selected: string[]; sections: string[]; y: number; generation: number;
  };
};

export type BulkWorkflowState<Result> = {
  guideContext: string;
  /** The admitted one-use handoff for this in-memory tab view, not a stored session. */
  handoff?: CandidateHandoff | null;
  input: string;
  mode: LookupMode;
  /** Exact admitted result input; absent historical transient state is not inferred from the editable queue. */
  resultInput?: Readonly<{ mode: LookupMode; domains: readonly string[] }> | null;
  pacing?: BulkPacing;
  completed: number;
  total: number;
  results: Result[];
  /** Missing only for transient workflow state created before Bulk session schema v4. */
  profileContext?: BulkProfileContextProvenance;
  view: BulkReviewPresetView;
  resultView?: 'review' | 'list' | 'analysis';
  /** Presentation only; these never form part of an exported or saved scan. */
  listDisclosures?: BulkListDisclosures;
  listPresentation?: BulkListPresentation;
  caseOrigin?: string | null;
  queueSummary?: BulkQueueSummary | null;
  queueReading?: {domain: string | null; y: number; advance: boolean; progress: boolean; filters: boolean};
  lookupOrigin?: string | null;
  page: number;
  status: string;
  /** Transient scan state is independent of its display wording. */
  cancelled?: boolean;
  indicatorFormat: 'domains' | 'hosts' | 'dnsmasq' | 'rpz' | 'stix' | 'misp';
  indicatorWildcards: boolean;
  watchlistName: string;
};

let lookupWorkflowState: LookupWorkflowState | null = null;
let bulkWorkflowState: BulkWorkflowState<unknown> | null = null;
let selectedCaseId: string | null = null;
type CaseNavigationContext = Readonly<{
  caseId: string;
  href: string;
  label: string;
  message: string;
}>;
let caseNavigationContext: CaseNavigationContext | null = null;
let caseSourcePin: Readonly<{ navigationId: string; source: InfrastructureSourcePin }> | null = null;
let watchlistHistoryReturn: Readonly<{ navigationId: string; name: string; domain: string }> | null = null;
const caseSelectionListeners = new Set<(id: string | null) => void>();

export type PinnedCaseCheckpoint = Readonly<{ caseId: string; snapshotId: string }>;
export type VisitedConsoleCase = Readonly<{ kind: 'case'; caseId: string; section: CaseWorkspaceSection }>;
export type InfrastructureNavigationState = {
  query: string; type: InfrastructureEntityType | ''; store: InvestigationStoreName | ''; since: string; page: number;
  historyPage: number; historyFilters: InvestigationHistoryFilters; relationshipPage: number; relationshipView: 'list' | 'topology'; relationshipQuery: string;
  focusedEntityId: string; highlightedEntityId: string;
};
export type VisitedConsoleInfrastructure = Readonly<{
  kind: 'infrastructure'; id: number; entityId: string; label: string; view: Readonly<InfrastructureNavigationState>;
}>;
export type VisitedConsoleContext = VisitedConsoleCase | VisitedConsoleInfrastructure;
export function initialInfrastructureNavigationState(): InfrastructureNavigationState {
  return { query: '', type: '', store: '', since: '', page: 1, historyPage: 1, historyFilters: {}, relationshipPage: 1,
    relationshipView: 'list', relationshipQuery: '', focusedEntityId: '', highlightedEntityId: '' };
}
export type ConsoleFavourite = Readonly<{ kind: 'case'; caseId: string; section: CaseWorkspaceSection } | { kind: 'destination'; href: string }>;
export const MAX_CONSOLE_FAVOURITES = 8;
export function consoleFavouriteDestinations(): readonly NavigationItem[] {
  const monitorViews: NavigationItem[] = monitorViewNavigation.flatMap(({ views }) => views.map(({ view, icon, label, detail }) => ({
    href: view === 'inbox' ? monitorNavigation.href : `${monitorNavigation.href}?view=${view}`,
    label: view === 'inbox' ? monitorNavigation.label : label,
    detail, icon, keywords: [view],
    activeQuery: { name: 'view', values: [view], ...(view === 'inbox' ? { defaultValue: view } : {}) },
  })));
  return [...new Map([...consoleNavigation, ...monitorViews, ...referenceNavigation, ...publicReferenceSectionNavigation].map(item => [item.href, item])).values()];
}
export type ConsoleReferenceView = Readonly<{
  workspaceId: string | null;
  revision: number;
  checkpoints: readonly PinnedCaseCheckpoint[];
  visits: readonly VisitedConsoleContext[];
  favourites: readonly ConsoleFavourite[];
}>;
let referenceView: ConsoleReferenceView = Object.freeze({ workspaceId: null, revision: 0, checkpoints: Object.freeze([]), visits: Object.freeze([]), favourites: Object.freeze([]) });
let referenceGeneration = 0;
let workspaceGeneration = 0;
export type ConsoleReferenceScope = Readonly<{ workspaceId: string | null; generation: number }>;
const referenceListeners = new Set<() => void>();
function publishReferenceView(checkpoints = referenceView.checkpoints, visits = referenceView.visits, workspaceId = referenceView.workspaceId, favourites = referenceView.favourites) {
  referenceView = Object.freeze({ workspaceId, revision: referenceView.revision + 1, checkpoints, visits, favourites });
  for (const listener of [...referenceListeners]) {
    try { void Promise.resolve(listener()).catch(() => {}); } catch { /* View observers cannot change reference ownership. */ }
  }
}
export function clearConsoleReferenceView(): void {
  workspaceGeneration++;
  clearConsoleNavigationHistory();
}

/** Clearing navigation cancels pending reference writes but does not end the investigation. */
export function clearConsoleNavigationHistory(): void {
  referenceGeneration++;
  caseSourcePin = null;
  watchlistHistoryReturn = null;
  if (referenceView.workspaceId !== null || referenceView.checkpoints.length || referenceView.visits.length || referenceView.favourites.length)
    publishReferenceView(Object.freeze([]), Object.freeze([]), null, Object.freeze([]));
}
function referenceWorkspace(): boolean {
  if (!inBrowser()) return false;
  let id: string;
  try { id = currentBrowserWorkspaceId(); }
  catch { clearConsoleReferenceView(); return false; }
  if (referenceView.workspaceId !== null && referenceView.workspaceId !== id) clearConsoleReferenceView();
  if (referenceView.workspaceId === null) referenceView = Object.freeze({ ...referenceView, workspaceId: id });
  return true;
}
export function readConsoleReferenceView(): ConsoleReferenceView {
  return referenceWorkspace() ? referenceView : Object.freeze({ workspaceId: null, revision: 0, checkpoints: Object.freeze([]), visits: Object.freeze([]), favourites: Object.freeze([]) });
}
export function captureConsoleReferenceScope(): ConsoleReferenceScope {
  return Object.freeze({ workspaceId: readConsoleReferenceView().workspaceId, generation: referenceGeneration });
}
export function captureInvestigationScope() {
  return { ...captureConsoleReferenceScope(), workspaceGeneration };
}
export function subscribeConsoleReferenceView(listener: () => void): () => void {
  if (!inBrowser()) return () => {};
  referenceListeners.add(listener);
  return () => { referenceListeners.delete(listener); };
}
function checkedCheckpoint(value: PinnedCaseCheckpoint): PinnedCaseCheckpoint {
  if (!value || typeof value.caseId !== 'string' || typeof value.snapshotId !== 'string'
    || normalizeOpaqueReferenceId(value.caseId) !== value.caseId || normalizeOpaqueReferenceId(value.snapshotId) !== value.snapshotId)
    throw new RangeError('An exact Case and checkpoint reference is required.');
  return Object.freeze({ caseId: value.caseId, snapshotId: value.snapshotId });
}
export function pinConsoleCaseCheckpoint(value: PinnedCaseCheckpoint): 'added' | 'already-pinned' | 'full' | 'unavailable' {
  if (!referenceWorkspace()) return 'unavailable';
  const checked = checkedCheckpoint(value);
  if (referenceView.checkpoints.some(item => item.caseId === checked.caseId && item.snapshotId === checked.snapshotId)) return 'already-pinned';
  if (referenceView.checkpoints.length >= 4) return 'full';
  publishReferenceView(Object.freeze([...referenceView.checkpoints, checked]));
  return 'added';
}
export function removeConsoleCaseCheckpoint(value: PinnedCaseCheckpoint): void {
  if (!referenceWorkspace()) return;
  const checked = checkedCheckpoint(value);
  const remaining = referenceView.checkpoints.filter(item => item.caseId !== checked.caseId || item.snapshotId !== checked.snapshotId);
  if (remaining.length !== referenceView.checkpoints.length) publishReferenceView(Object.freeze(remaining));
}
export function clearConsoleCaseCheckpoints(): void {
  if (referenceWorkspace() && referenceView.checkpoints.length) publishReferenceView(Object.freeze([]));
}
function checkedFavourite(value: ConsoleFavourite): ConsoleFavourite {
  if (value?.kind === 'case' && typeof value.caseId === 'string' && normalizeOpaqueReferenceId(value.caseId) === value.caseId && CASE_WORKSPACE_SECTIONS.some(item => item.id === value.section))
    return Object.freeze({ kind: 'case', caseId: value.caseId, section: value.section });
  if (value?.kind === 'destination' && consoleFavouriteDestinations().some(item => item.href === value.href))
    return Object.freeze({ kind: 'destination', href: value.href });
  throw new RangeError('Choose an exact Case section or an existing navigation destination.');
}
export function consoleFavouriteKey(value: ConsoleFavourite): string {
  return value.kind === 'case' ? JSON.stringify([value.kind, value.caseId, value.section]) : JSON.stringify([value.kind, value.href]);
}
export function addConsoleFavourite(value: ConsoleFavourite): 'added' | 'already-added' | 'full' | 'unavailable' {
  if (!referenceWorkspace()) return 'unavailable';
  const checked = checkedFavourite(value), key = consoleFavouriteKey(checked);
  if (referenceView.favourites.some(item => consoleFavouriteKey(item) === key)) return 'already-added';
  if (referenceView.favourites.length >= MAX_CONSOLE_FAVOURITES) return 'full';
  publishReferenceView(undefined, undefined, undefined, Object.freeze([...referenceView.favourites, checked]));
  return 'added';
}
export function removeConsoleFavourite(value: ConsoleFavourite): void {
  if (!referenceWorkspace()) return;
  const key = consoleFavouriteKey(checkedFavourite(value));
  const remaining = referenceView.favourites.filter(item => consoleFavouriteKey(item) !== key);
  if (remaining.length !== referenceView.favourites.length) publishReferenceView(undefined, undefined, undefined, Object.freeze(remaining));
}
export function clearConsoleFavourites(): void {
  if (referenceWorkspace() && referenceView.favourites.length) publishReferenceView(undefined, undefined, undefined, Object.freeze([]));
}
/** Successfully resolved navigation only; this never creates an evidence relationship. */
export function recordVisitedConsoleCase(caseId: string, section: CaseWorkspaceSection): void {
  if (!referenceWorkspace()) return;
  if (normalizeOpaqueReferenceId(caseId) !== caseId || !CASE_WORKSPACE_SECTIONS.some(item => item.id === section))
    throw new RangeError('A retained Case and supported section are required.');
  const latest = referenceView.visits.at(-1);
  if (latest?.kind === 'case' && latest.caseId === caseId && latest.section === section) return;
  const visited = Object.freeze({ kind: 'case' as const, caseId, section });
  publishReferenceView(referenceView.checkpoints, Object.freeze([
    ...(latest?.kind === 'case' && latest.caseId === caseId ? referenceView.visits.slice(0, -1) : referenceView.visits).slice(-7), visited,
  ]));
}

function navigationText(value: string): string {
  // Navigation retains bounded display/query text, never source records or arbitrary properties.
  if (typeof value !== 'string' || value.length > 2_000 || /[\x00-\x1f\x7f]/u.test(value))
    throw new RangeError('The navigation text is invalid.');
  return value;
}
function checkedInfrastructureView(value: InfrastructureNavigationState): Readonly<InfrastructureNavigationState> {
  const positivePage = (page: number) => {
    if (!Number.isSafeInteger(page) || page < 1) throw new RangeError('The navigation page is invalid.');
    return page;
  };
  if (value.relationshipView !== 'list' && value.relationshipView !== 'topology') throw new RangeError('The relationship view is invalid.');
  const history = value.historyFilters;
  const historyFilters = Object.freeze(history ? { since: navigationText(history.since ?? ''),
    until: navigationText(history.until ?? ''), source: navigationText(history.source ?? ''),
    store: history.store ?? '', kind: history.kind ?? '' } : {});
  return Object.freeze({ query: navigationText(value.query), type: navigationText(value.type) as InfrastructureNavigationState['type'],
    store: navigationText(value.store) as InfrastructureNavigationState['store'], since: navigationText(value.since),
    page: positivePage(value.page), historyPage: positivePage(value.historyPage), historyFilters, relationshipPage: positivePage(value.relationshipPage),
    relationshipView: value.relationshipView, relationshipQuery: navigationText(value.relationshipQuery),
    focusedEntityId: navigationText(value.focusedEntityId), highlightedEntityId: navigationText(value.highlightedEntityId) });
}
export function consoleInfrastructureHref(id: number): string {
  return `/dashboard?infrastructure=${id}#retained-infrastructure`;
}
/** Called only after the exact retained identity has successfully resolved. */
export function recordVisitedConsoleInfrastructure(entityId: string, label: string, view: InfrastructureNavigationState, scope: ConsoleReferenceScope): number | null {
  if (!referenceWorkspace()) return null;
  if (scope.workspaceId !== referenceView.workspaceId || scope.generation !== referenceGeneration) return null;
  if (!entityId) throw new RangeError('An exact retained identity is required.');
  const visit: VisitedConsoleInfrastructure = Object.freeze({ kind: 'infrastructure', id: referenceView.revision + 1,
    entityId: navigationText(entityId), label: navigationText(label), view: checkedInfrastructureView(view) });
  publishReferenceView(undefined, Object.freeze([...referenceView.visits.slice(-7), visit]));
  return visit.id;
}
/** Updates the visited view, not its source identity; evicted/cleared references cannot be resurrected. */
export function updateVisitedConsoleInfrastructure(id: number, view: InfrastructureNavigationState): void {
  if (!referenceWorkspace()) return;
  const visit = referenceView.visits.find((item): item is VisitedConsoleInfrastructure => item.kind === 'infrastructure' && item.id === id);
  if (!visit) return;
  const checked = checkedInfrastructureView(view);
  if (JSON.stringify(visit.view) === JSON.stringify(checked)) return;
  publishReferenceView(undefined, Object.freeze(referenceView.visits.map(item => item === visit ? Object.freeze({ ...visit, view: checked }) : item)));
}

function inBrowser(): boolean {
  return typeof window !== 'undefined';
}

export function readLookupWorkflowState(): LookupWorkflowState | null {
  return inBrowser() ? lookupWorkflowState : null;
}

export function writeLookupWorkflowState(state: LookupWorkflowState): void {
  if (inBrowser()) lookupWorkflowState = state;
}

export function readBulkWorkflowState<Result>(): BulkWorkflowState<Result> | null {
  return inBrowser() ? (bulkWorkflowState as BulkWorkflowState<Result> | null) : null;
}

export function writeBulkWorkflowState<Result>(state: BulkWorkflowState<Result>): void {
  if (inBrowser()) bulkWorkflowState = state as BulkWorkflowState<unknown>;
}

export function readSelectedConsoleCase(): string | null {
  return inBrowser() ? selectedCaseId : null;
}

export function setCaseNavigationContext(
  caseId: string,
  href: string,
  label: string,
  message = '',
): void {
  if (!inBrowser()) return;
  if (
    normalizeOpaqueReferenceId(caseId) !== caseId ||
    label.length > 80 ||
    message.length > 2_000
  ) {
    throw new RangeError('The Case navigation context is invalid.');
  }
  caseNavigationContext = Object.freeze({
    caseId,
    href: protectedReturnTarget(href, 'https://console.invalid'),
    label,
    message,
  });
}

export function readCaseNavigationContext(caseId: string | null): CaseNavigationContext | null {
  return inBrowser() && caseNavigationContext?.caseId === caseId ? caseNavigationContext : null;
}

/** One tab-only destination. Do not reuse a sequence that resets on reload or in other tabs. */
export function rememberConsoleCaseSourcePin(source: InfrastructureSourcePin, scope: ConsoleReferenceScope): string | null {
  if (!referenceWorkspace() || scope.workspaceId !== referenceView.workspaceId || scope.generation !== referenceGeneration
    || normalizeOpaqueReferenceId(source.caseId) !== source.caseId
    || normalizeOpaqueReferenceId(source.pinId) !== source.pinId
    || normalizeOpaqueReferenceId(source.snapshotId) !== source.snapshotId) return null;
  const navigationId = globalThis.crypto?.randomUUID?.();
  if (!navigationId) return null;
  caseSourcePin = Object.freeze({ navigationId, source: Object.freeze({ caseId: source.caseId, pinId: source.pinId, snapshotId: source.snapshotId }) });
  publishReferenceView();
  return navigationId;
}

export function readConsoleCaseSourcePin(caseId: string, navigationId: string): InfrastructureSourcePin | null {
  return referenceWorkspace() && caseSourcePin?.navigationId === navigationId && caseSourcePin.source.caseId === caseId
    ? caseSourcePin.source : null;
}

/** Only the latest destination is held, in memory; the URL carries no saved list or domain name. */
export function rememberWatchlistHistoryReturn(name: string, domain: string, scope: ConsoleReferenceScope): string | null {
  if (!referenceWorkspace() || scope.workspaceId !== referenceView.workspaceId || scope.generation !== referenceGeneration) return null;
  const navigationId = globalThis.crypto?.randomUUID?.();
  if (!navigationId) return null;
  watchlistHistoryReturn = Object.freeze({ navigationId, name: navigationText(name), domain: navigationText(domain) });
  return navigationId;
}

export function readWatchlistHistoryReturn(navigationId: string): typeof watchlistHistoryReturn {
  return referenceWorkspace() && watchlistHistoryReturn?.navigationId === navigationId ? watchlistHistoryReturn : null;
}

export function selectConsoleCase(id: string | null): void {
  if (!inBrowser()) return;
  if (id !== null && normalizeOpaqueReferenceId(id) !== id) {
    throw new RangeError('The selected Case identifier is invalid.');
  }
  if (caseNavigationContext?.caseId !== id) caseNavigationContext = null;
  if (caseSourcePin?.source.caseId !== id) caseSourcePin = null;
  if (selectedCaseId === id) return;
  selectedCaseId = id;
  for (const listener of [...caseSelectionListeners]) {
    try {
      void Promise.resolve(listener(id)).catch(() => {});
    } catch {
      /* A view observer cannot change the selection. */
    }
  }
}

export function subscribeSelectedConsoleCase(listener: (id: string | null) => void): () => void {
  listener(readSelectedConsoleCase());
  if (!inBrowser()) return () => {};
  caseSelectionListeners.add(listener);
  return () => {
    caseSelectionListeners.delete(listener);
  };
}

export function clearConsoleWorkflowState(): void {
  lookupWorkflowState = null;
  bulkWorkflowState = null;
  selectedCaseId = null;
  caseNavigationContext = null;
  clearMonitorChoiceKey();
  clearConsoleReferenceView();
  for (const listener of [...caseSelectionListeners]) {
    try {
      void Promise.resolve(listener(null)).catch(() => {});
    } catch {
      /* Clearing private state does not depend on a view. */
    }
  }
}
