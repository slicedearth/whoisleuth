// Provider-neutral authenticated-management contract for optional hosted
// monitoring. HTTP/authentication and Blob construction remain at deployment
// boundaries; this module owns strict commands, optimistic state updates,
// capacity admission, and public-state projection without exposing ciphertext,
// storage versions, leases, or encryption material.

import { randomUUID } from 'node:crypto';
import { MAX_CYCLE_LOOKUPS } from './scheduled-monitor-cycle.mts';
import { SCHEDULED_MONITOR_TRIGGER_INTERVAL_MINUTES } from './scheduled-monitor-configuration.mts';
import type { ScheduledMonitorOperationOptions } from './scheduled-monitor-repository.mts';
import {
  ALLOWED_SCHEDULE_INTERVAL_HOURS,
  assertScheduledMonitorStaticBudget,
  createScheduledWatchlist,
  isScheduledMonitorId,
  MAX_SCHEDULED_DOMAINS,
  MAX_SCHEDULED_RECOVERY_COUNT,
  MAX_SCHEDULED_WATCHLISTS,
  nextScheduledMonitorRevision,
  normalizeScheduledMonitorState,
  normalizeScheduledWatchlistName,
  reviewScheduledWatchlistChanges,
  ScheduledMonitorCapacityError,
  type ScheduledMonitorRecoveryReport,
  type ScheduledWatchlist,
} from '../packages/monitoring/scheduled-monitor-model.mts';
import { retainOutstandingMembers } from '../packages/workspace/watchlist-outstanding.mts';
import { watchlistOutstanding } from '../packages/workspace/watchlist-history.mts';
import {
  SCHEDULED_MONITOR_VERSION_MISMATCH,
  SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE,
} from '../packages/monitoring/scheduled-monitor-command.mts';
import {
  hostedWatchlistCommandEntry,
  isScheduledWatchlistContentPrecondition,
  MAX_SCHEDULED_MONITOR_REPLY_BYTES,
  publicHostedWatchlist,
  publicScheduledMonitorRecovery,
  readHostedMonitorState,
  ScheduledMonitorProtocolError,
  scheduledMonitorPublicState,
  type HostedMonitorState,
} from '../packages/monitoring/scheduled-monitor-protocol.mts';

type ScheduledMonitorState = ReturnType<typeof normalizeScheduledMonitorState>;
type RepositoryUpdate<Result> = {
  state: ScheduledMonitorState;
  result: Result;
  changed?: boolean;
};
type ScheduledMonitorRepositoryContract = {
  read: (options?: ScheduledMonitorOperationOptions) => Promise<ScheduledMonitorState>;
  readWithRecovery?: (options?: ScheduledMonitorOperationOptions) => Promise<{
    state: ScheduledMonitorState;
    recovery: ScheduledMonitorRecoveryReport | null;
  }>;
  update: <Result>(mutator: (
    state: ScheduledMonitorState,
  ) => RepositoryUpdate<Result> | Promise<RepositoryUpdate<Result>>, options?: ScheduledMonitorOperationOptions) => Promise<{
    state: ScheduledMonitorState;
    result: Result;
    recovery?: ScheduledMonitorRecoveryReport | null;
  }>;
};
type ScheduledMonitorManagerOptions = {
  repository: ScheduledMonitorRepositoryContract;
  now?: () => number;
  randomUUID?: () => string;
};
type ScheduledMonitorCommand = Record<string, unknown>;
type ScheduledMonitorCommandResult = {
  action: 'created' | 'updated' | 'deleted' | 'unchanged' | 'reviewed';
  id: string;
};
type CapacityReport = {
  version: 1;
  triggerIntervalMinutes: number;
  lookupLimitPerInvocation: number;
  theoreticalLookupsPerWeek: number;
  admittedLookupsPerWeek: number;
  projectedLookupsPerWeek: number;
  remainingLookupsPerWeek: number;
  utilizationPercent: number;
  reservePercent: number;
};

const CAPACITY_VERSION = 1;
const CAPACITY_RESERVE_PERCENT = 25;
const MINUTES_PER_WEEK = 7 * 24 * 60;
const THEORETICAL_LOOKUPS_PER_WEEK = Math.floor(
  MINUTES_PER_WEEK / SCHEDULED_MONITOR_TRIGGER_INTERVAL_MINUTES,
) * MAX_CYCLE_LOOKUPS;
const ADMITTED_LOOKUPS_PER_WEEK = Math.floor(
  THEORETICAL_LOOKUPS_PER_WEEK * (100 - CAPACITY_RESERVE_PERCENT) / 100,
);
const INTERVALS = new Set(ALLOWED_SCHEDULE_INTERVAL_HOURS);
/** The longest recovery report. It is not known before a change is saved, so the size check assumes it. */
const FULL_RECOVERY: ScheduledMonitorRecoveryReport = {
  version: 1,
  recoveredItems: 8 * MAX_SCHEDULED_RECOVERY_COUNT,
  categories: {
    invalidWatchlists: MAX_SCHEDULED_RECOVERY_COUNT,
    duplicateIdentifiers: MAX_SCHEDULED_RECOVERY_COUNT,
    duplicateNames: MAX_SCHEDULED_RECOVERY_COUNT,
    truncatedInputs: MAX_SCHEDULED_RECOVERY_COUNT,
    normalisedWatchlists: MAX_SCHEDULED_RECOVERY_COUNT,
    invalidActiveRuns: MAX_SCHEDULED_RECOVERY_COUNT,
    releasedMalformedLeases: MAX_SCHEDULED_RECOVERY_COUNT,
    resetInconsistentStatuses: MAX_SCHEDULED_RECOVERY_COUNT,
  },
};
const CREATE_KEYS = new Set(['action', 'name', 'entry', 'intervalHours']);
// expectedContent names the reviewed copy. Only an update that leaves the entry alone may omit it.
const UPDATE_KEYS = new Set(['action', 'id', 'name', 'entry', 'intervalHours', 'enabled', 'expectedContent']);
const DELETE_KEYS = new Set(['action', 'id', 'expectedContent']);
const REVIEW_KEYS = new Set(['action', 'id', 'reviews']);
const REVIEW_ITEM_KEYS = new Set(['domain', 'token']);

const MANAGEMENT_ERROR_CODES = Object.freeze({
  INVALID_REQUEST: 'SCHEDULED_MONITOR_INVALID_REQUEST',
  NOT_FOUND: 'SCHEDULED_MONITOR_NOT_FOUND',
  NAME_CONFLICT: 'SCHEDULED_MONITOR_NAME_CONFLICT',
  LIMIT_REACHED: 'SCHEDULED_MONITOR_LIMIT_REACHED',
  CAPACITY_EXCEEDED: 'SCHEDULED_MONITOR_CAPACITY_EXCEEDED',
  PRECONDITION_FAILED: 'SCHEDULED_MONITOR_PRECONDITION_FAILED',
  VERSION_MISMATCH: SCHEDULED_MONITOR_VERSION_MISMATCH,
});

type ManagementErrorCode = typeof MANAGEMENT_ERROR_CODES[keyof typeof MANAGEMENT_ERROR_CODES];

class ScheduledMonitorManagementError extends Error {
  code: ManagementErrorCode;

  constructor(code: ManagementErrorCode, message: string) {
    super(message);
    this.name = 'ScheduledMonitorManagementError';
    this.code = code;
  }
}

function managementError(code: ManagementErrorCode, message: string): never {
  throw new ScheduledMonitorManagementError(code, message);
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function repositoryContract(value: unknown): value is ScheduledMonitorRepositoryContract {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<ScheduledMonitorRepositoryContract>;
  return typeof candidate.read === 'function' && typeof candidate.update === 'function';
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(value).every((key) => allowed.has(key));
}

function normalizedTimestamp(now: () => number): string {
  const value = now();
  if (!Number.isFinite(value)) {
    throw new Error('Scheduled monitoring management clock returned an invalid time.');
  }
  return new Date(Math.trunc(value)).toISOString();
}

function generatedId(source: () => string): string {
  const value = source();
  if (!isScheduledMonitorId(value)) {
    throw new Error('Scheduled monitoring management identifier source returned an invalid value.');
  }
  return value;
}

function weeklyLookups(watchlist: ScheduledMonitorState['watchlists'][number]): number {
  if (!watchlist.enabled) return 0;
  return watchlist.sources.length * (7 * 24 / watchlist.intervalHours);
}

function scheduledMonitorCapacity(value: unknown): CapacityReport {
  const state = normalizeScheduledMonitorState(value);
  const projectedLookupsPerWeek = state.watchlists.reduce(
    (total, watchlist) => total + weeklyLookups(watchlist),
    0,
  );
  const remainingLookupsPerWeek = Math.max(0, ADMITTED_LOOKUPS_PER_WEEK - projectedLookupsPerWeek);
  return {
    version: CAPACITY_VERSION,
    triggerIntervalMinutes: SCHEDULED_MONITOR_TRIGGER_INTERVAL_MINUTES,
    lookupLimitPerInvocation: MAX_CYCLE_LOOKUPS,
    theoreticalLookupsPerWeek: THEORETICAL_LOOKUPS_PER_WEEK,
    admittedLookupsPerWeek: ADMITTED_LOOKUPS_PER_WEEK,
    projectedLookupsPerWeek,
    remainingLookupsPerWeek,
    utilizationPercent: Number((projectedLookupsPerWeek / ADMITTED_LOOKUPS_PER_WEEK * 100).toFixed(2)),
    reservePercent: CAPACITY_RESERVE_PERCENT,
  };
}

function assertScheduledMonitorCapacity(value: unknown): CapacityReport {
  const capacity = scheduledMonitorCapacity(value);
  if (capacity.projectedLookupsPerWeek > capacity.admittedLookupsPerWeek) {
    managementError(
      MANAGEMENT_ERROR_CODES.CAPACITY_EXCEEDED,
      'This schedule exceeds the hosted monitoring capacity. Pause a watchlist, reduce its domains, or choose a longer interval.',
    );
  }
  return capacity;
}

function normalizeCommand(value: unknown): ScheduledMonitorCommand {
  const command = plainRecord(value);
  if (!command || typeof command.action !== 'string') {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'A scheduled monitoring action is required.');
  }
  if (command.action === 'create') {
    if (!hasOnlyKeys(command, CREATE_KEYS)) {
      managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'The create action contains unsupported fields.');
    }
    return command;
  }
  if (command.action === 'update') {
    if (!hasOnlyKeys(command, UPDATE_KEYS)
      || !Object.hasOwn(command, 'id')
      || !['name', 'entry', 'intervalHours', 'enabled'].some((key) => Object.hasOwn(command, key))) {
      managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'The update action is incomplete or contains unsupported fields.');
    }
    return command;
  }
  if (command.action === 'delete') {
    if (!hasOnlyKeys(command, DELETE_KEYS) || !Object.hasOwn(command, 'id')) {
      managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'The delete action is incomplete or contains unsupported fields.');
    }
    return command;
  }
  if (command.action === 'review') {
    if (!hasOnlyKeys(command, REVIEW_KEYS) || !Object.hasOwn(command, 'id') || !Array.isArray(command.reviews)
      || !command.reviews.length || command.reviews.length > MAX_SCHEDULED_DOMAINS
      || command.reviews.some((item) => {
        const review = plainRecord(item);
        return !review || !hasOnlyKeys(review, REVIEW_ITEM_KEYS) || typeof review.domain !== 'string' || typeof review.token !== 'string';
      })) {
      managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'The review action is incomplete or contains unsupported fields.');
    }
    return command;
  }
  managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'The scheduled monitoring action is unsupported.');
}

/**
 * Checked against the stored state inside the repository's atomic update, so a
 * scheduler write between review and save is detected even without a revision change.
 */
function assertReviewedContent(
  state: ScheduledMonitorState,
  command: ScheduledMonitorCommand,
  watchlist: ScheduledWatchlist,
  refusal: Readonly<{ unnamed: string | null; changed: string }>,
): void {
  if (!Object.hasOwn(command, 'expectedContent')) {
    if (refusal.unnamed) managementError(MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED, refusal.unnamed);
    return;
  }
  if (!isScheduledWatchlistContentPrecondition(command.expectedContent)) {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'The reviewed-content precondition is unsupported.');
  }
  if (inProtocol(() => publicHostedWatchlist(state, watchlist)).contentToken !== command.expectedContent) {
    managementError(MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED, refusal.changed);
  }
}

/** Only for a read, or for work before a write. Both refusals say that nothing was changed. */
function inProtocol<Result>(work: () => Result, refusal = SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE): Result {
  try {
    return work();
  } catch (error) {
    if (error instanceof ScheduledMonitorProtocolError) {
      managementError(MANAGEMENT_ERROR_CODES.VERSION_MISMATCH, refusal);
    }
    throw error;
  }
}

/** Refuses a change before it is saved when the caller could not read the reply that would confirm it. */
function assertReadableResult(state: ScheduledMonitorState, result: ScheduledMonitorCommandResult): void {
  const reply = JSON.stringify(inProtocol(() => publicResult(state, result, FULL_RECOVERY)));
  if (Buffer.byteLength(reply, 'utf8') > MAX_SCHEDULED_MONITOR_REPLY_BYTES) {
    managementError(
      MANAGEMENT_ERROR_CODES.LIMIT_REACHED,
      'The hosted watchlists would be too large to send back. Nothing was changed. Remove or reduce a scheduled watchlist first.',
    );
  }
  const read = readHostedMonitorState((JSON.parse(reply) as { state: unknown }).state);
  if (read?.watchlists.length !== state.watchlists.length) {
    managementError(MANAGEMENT_ERROR_CODES.VERSION_MISMATCH, SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE);
  }
}

function assertUniqueName(
  state: ScheduledMonitorState,
  name: string,
  ignoredId: string | null = null,
): void {
  const key = name.toLowerCase();
  if (state.watchlists.some((watchlist) => watchlist.id !== ignoredId && watchlist.name.toLowerCase() === key)) {
    managementError(
      MANAGEMENT_ERROR_CODES.NAME_CONFLICT,
      'A scheduled watchlist with this name already exists.',
    );
  }
}

function publicResult(
  state: ScheduledMonitorState,
  result: ScheduledMonitorCommandResult,
  recovery: ScheduledMonitorRecoveryReport | null,
) {
  return {
    ...result,
    state: scheduledMonitorPublicState(state),
    capacity: scheduledMonitorCapacity(state),
    recovery: publicScheduledMonitorRecovery(recovery),
  };
}

function normalizedManagedWatchlist(options: Parameters<typeof createScheduledWatchlist>[0]) {
  try {
    return createScheduledWatchlist({ ...options, entry: inProtocol(() => hostedWatchlistCommandEntry(options.entry)) });
  } catch (error) {
    if (error instanceof ScheduledMonitorManagementError) throw error;
    managementError(
      MANAGEMENT_ERROR_CODES.INVALID_REQUEST,
      'The scheduled watchlist contains invalid or over-limit evidence.',
    );
  }
}

function boundedStaticState(value: unknown): ScheduledMonitorState {
  try {
    return assertScheduledMonitorStaticBudget(value);
  } catch {
    managementError(
      MANAGEMENT_ERROR_CODES.LIMIT_REACHED,
      'Hosted monitoring storage is full. Remove or reduce a scheduled watchlist before saving more.',
    );
  }
}

function nextManagedRevision(value: number): number {
  try {
    return nextScheduledMonitorRevision(value);
  } catch {
    managementError(
      MANAGEMENT_ERROR_CODES.LIMIT_REACHED,
      'This scheduled watchlist cannot be revised again. Delete and recreate it to continue.',
    );
  }
}

function applyCreate(
  state: ScheduledMonitorState,
  command: ScheduledMonitorCommand,
  timestamp: string,
  id: string,
): RepositoryUpdate<ScheduledMonitorCommandResult> {
  if (state.watchlists.length >= MAX_SCHEDULED_WATCHLISTS) {
    managementError(
      MANAGEMENT_ERROR_CODES.LIMIT_REACHED,
      `Hosted monitoring is limited to ${MAX_SCHEDULED_WATCHLISTS} scheduled watchlists.`,
    );
  }
  const name = normalizeScheduledWatchlistName(command.name);
  if (!name) {
    managementError(
      MANAGEMENT_ERROR_CODES.INVALID_REQUEST,
      'Scheduled watchlist names must be 1–100 characters without control characters.',
    );
  }
  assertUniqueName(state, name);
  const intervalHours = command.intervalHours === undefined ? 24 : command.intervalHours;
  if (typeof intervalHours !== 'number' || !INTERVALS.has(intervalHours)) {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'Unsupported scheduled scan interval.');
  }
  const watchlist = normalizedManagedWatchlist({
    name,
    entry: command.entry,
    intervalHours,
    now: timestamp,
    id,
  });
  const next = boundedStaticState({
    ...state,
    watchlists: [...state.watchlists, watchlist],
  });
  assertScheduledMonitorCapacity(next);
  return {
    state: next,
    result: { action: 'created', id: watchlist.id },
  };
}

function applyUpdate(
  state: ScheduledMonitorState,
  command: ScheduledMonitorCommand,
  timestamp: string,
): RepositoryUpdate<ScheduledMonitorCommandResult> {
  if (!isScheduledMonitorId(command.id)) {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'Scheduled watchlist identifier is invalid.');
  }
  const index = state.watchlists.findIndex((watchlist) => watchlist.id === command.id);
  if (index === -1) {
    managementError(MANAGEMENT_ERROR_CODES.NOT_FOUND, 'The scheduled watchlist was not found.');
  }
  const current = state.watchlists[index];
  if (!current) {
    managementError(MANAGEMENT_ERROR_CODES.NOT_FOUND, 'The scheduled watchlist was not found.');
  }
  const entryChanged = Object.hasOwn(command, 'entry');
  // Replacing the entry discards hosted evidence, so it needs the reviewed copy whatever else the command changes.
  assertReviewedContent(state, command, current, {
    unnamed: entryChanged
      ? 'The request did not say which version of the hosted copy was reviewed. Nothing was changed. Reload the page to refresh hosted monitoring, then review the replacement again.'
      : null,
    changed: 'The hosted watchlist changed after review. Preview the replacement again; nothing was changed.',
  });
  const name = Object.hasOwn(command, 'name')
    ? normalizeScheduledWatchlistName(command.name)
    : current.name;
  if (!name) {
    managementError(
      MANAGEMENT_ERROR_CODES.INVALID_REQUEST,
      'Scheduled watchlist names must be 1–100 characters without control characters.',
    );
  }
  assertUniqueName(state, name, current.id);
  const intervalHours = Object.hasOwn(command, 'intervalHours')
    ? command.intervalHours
    : current.intervalHours;
  if (typeof intervalHours !== 'number' || !INTERVALS.has(intervalHours)) {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'Unsupported scheduled scan interval.');
  }
  const enabled = Object.hasOwn(command, 'enabled') ? command.enabled : current.enabled;
  if (typeof enabled !== 'boolean') {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'Scheduled watchlist enabled state must be true or false.');
  }
  const replacement = entryChanged
    ? normalizedManagedWatchlist({
        name,
        entry: command.entry,
        intervalHours,
        now: timestamp,
        id: current.id,
      })
    : null;
  const relevantChange = name !== current.name
    || intervalHours !== current.intervalHours
    || enabled !== current.enabled
    || entryChanged;
  if (!relevantChange) {
    return { state, result: { action: 'unchanged', id: current.id }, changed: false };
  }

  const nextWatchlist: ScheduledWatchlist = {
    ...current,
    name,
    enabled,
    intervalHours,
    revision: nextManagedRevision(current.revision),
    updatedAt: timestamp,
    nextRunAt: enabled
      ? (entryChanged || intervalHours !== current.intervalHours || current.enabled === false
          ? timestamp
          : current.nextRunAt || timestamp)
      : null,
    status: enabled ? 'idle' : 'paused',
    // New evidence does not review the changes that still wait on the domains that remain.
    ...(replacement ? { sources: replacement.sources, entry: { ...replacement.entry,
      outstanding: retainOutstandingMembers(watchlistOutstanding(current.entry), new Set(replacement.sources.map((source) => source.domain)), () => [null]) } } : {}),
  };
  const watchlists = [...state.watchlists];
  watchlists[index] = nextWatchlist;
  const next = boundedStaticState({
    ...state,
    watchlists,
    activeRun: state.activeRun?.watchlistId === current.id ? null : state.activeRun,
  });
  assertScheduledMonitorCapacity(next);
  return {
    state: next,
    result: { action: 'updated', id: current.id },
  };
}

/** One review shared by everyone signed in here. It covers only the changes that were shown and never a later one. */
function applyReview(
  state: ScheduledMonitorState,
  command: ScheduledMonitorCommand,
  timestamp: string,
): RepositoryUpdate<ScheduledMonitorCommandResult> {
  if (!isScheduledMonitorId(command.id)) {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'Scheduled watchlist identifier is invalid.');
  }
  const id = command.id;
  if (!state.watchlists.some((watchlist) => watchlist.id === id)) {
    managementError(MANAGEMENT_ERROR_CODES.NOT_FOUND, 'The scheduled watchlist was not found.');
  }
  try {
    const reviews = command.reviews as readonly { domain: string; token: string }[];
    return { state: reviewScheduledWatchlistChanges(state, id, reviews, timestamp), result: { action: 'reviewed', id } };
  } catch (error) {
    if (error instanceof ScheduledMonitorCapacityError) {
      managementError(MANAGEMENT_ERROR_CODES.LIMIT_REACHED, 'Hosted monitoring storage is full. No review was recorded.');
    }
    if (error instanceof TypeError) managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, error.message);
    managementError(MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED,
      'These changes were updated or reviewed after they were opened. Refresh them; no review was recorded.');
  }
}

function applyDelete(
  state: ScheduledMonitorState,
  command: ScheduledMonitorCommand,
): RepositoryUpdate<ScheduledMonitorCommandResult> {
  if (!isScheduledMonitorId(command.id)) {
    managementError(MANAGEMENT_ERROR_CODES.INVALID_REQUEST, 'Scheduled watchlist identifier is invalid.');
  }
  const existing = state.watchlists.find((watchlist) => watchlist.id === command.id);
  if (!existing) {
    managementError(MANAGEMENT_ERROR_CODES.NOT_FOUND, 'The scheduled watchlist was not found.');
  }
  assertReviewedContent(state, command, existing, {
    unnamed: 'The request did not say which version of the hosted copy was confirmed. Nothing was deleted. Reload the page to refresh hosted monitoring, review the current copy, then confirm the deletion again.',
    changed: 'The hosted copy changed after it was shown. Nothing was deleted. Review the current copy before deleting it.',
  });
  return {
    state: normalizeScheduledMonitorState({
      ...state,
      watchlists: state.watchlists.filter((watchlist) => watchlist.id !== command.id),
      activeRun: state.activeRun?.watchlistId === command.id ? null : state.activeRun,
    }),
    result: { action: 'deleted', id: existing.id },
  };
}

function applyScheduledMonitorCommand(
  value: unknown,
  commandInput: unknown,
  options: { now: () => number; randomUUID: () => string },
): RepositoryUpdate<ScheduledMonitorCommandResult> {
  const update = applyCommand(normalizeScheduledMonitorState(value), normalizeCommand(commandInput), options);
  assertReadableResult(update.state, update.result);
  return update;
}

function applyCommand(
  state: ScheduledMonitorState,
  command: ScheduledMonitorCommand,
  options: { now: () => number; randomUUID: () => string },
): RepositoryUpdate<ScheduledMonitorCommandResult> {
  if (command.action === 'delete') return applyDelete(state, command);
  const timestamp = normalizedTimestamp(options.now);
  if (command.action === 'create') {
    return applyCreate(state, command, timestamp, generatedId(options.randomUUID));
  }
  if (command.action === 'review') return applyReview(state, command, timestamp);
  return applyUpdate(state, command, timestamp);
}

/**
 * Whether the stored copy can already hold an attempt that storage reported as refused. A resent write is also refused
 * when its first copy was saved, and another writer can change the state before it is read again.
 */
function mayHoldAttempt(state: ScheduledMonitorState, attempt: RepositoryUpdate<ScheduledMonitorCommandResult>, command: unknown): boolean {
  const { action, id } = attempt.result;
  const stored = state.watchlists.find((watchlist) => watchlist.id === id);
  const tried = attempt.state.watchlists.find((watchlist) => watchlist.id === id);
  // The new list may already have been deleted. A second create would silently undo that decision.
  if (action === 'created' || !stored) return true;
  if (!tried) return false;
  if (action === 'reviewed') {
    if (stored.revision > tried.revision) return true;
    const requests = normalizeCommand(command).reviews as readonly { domain: string }[];
    const attempted = reviewsByMember(tried), retained = reviewsByMember(stored);
    return requests.some(({ domain }) => {
      const review = attempted.get(domain), current = retained.get(domain);
      // A later review can replace the receipt. An unrelated member with the same time cannot.
      return !!review && !!current && (current.through > review.through ||
        (current.through === review.through && current.mark === review.mark && current.reviewedAt === review.reviewedAt));
    });
  }
  // A scheduled check keeps the revision and the settings. Another person's change advances the revision.
  return stored.revision > tried.revision
    || (stored.revision === tried.revision && managedSettings(stored) === managedSettings(tried));
}

const managedSettings = ({ name, enabled, intervalHours, sources }: ScheduledWatchlist): string => (
  JSON.stringify([name, enabled, intervalHours, sources])
);
const reviewsByMember = (watchlist: ScheduledWatchlist) => new Map(watchlistOutstanding(watchlist.entry).members
  .map(({ domain, reviews }) => [domain, reviews.find(review => review.brandProfileId === null)] as const));

/** Not a refusal, so it carries no management code. The host reports it as an update that was not confirmed. */
function unconfirmed(): never {
  throw new Error('An earlier attempt of this scheduled monitoring update may have been saved.');
}

function createScheduledMonitorManager(options: ScheduledMonitorManagerOptions) {
  if (!options || !repositoryContract(options.repository)) {
    throw new Error('A scheduled monitoring repository is required for management.');
  }
  if (options.now !== undefined && typeof options.now !== 'function') {
    throw new Error('A scheduled monitoring management clock is required.');
  }
  if (options.randomUUID !== undefined && typeof options.randomUUID !== 'function') {
    throw new Error('A scheduled monitoring management identifier source is required.');
  }
  const now = options.now || Date.now;
  const idSource = options.randomUUID || randomUUID;
  return {
    async read(operation?: ScheduledMonitorOperationOptions): Promise<{
      state: HostedMonitorState;
      capacity: CapacityReport;
      recovery: ScheduledMonitorRecoveryReport | null;
    }> {
      const inspected = options.repository.readWithRecovery
        ? await options.repository.readWithRecovery(operation)
        : { state: await options.repository.read(operation), recovery: null };
      const state = normalizeScheduledMonitorState(inspected.state);
      return {
        state: inProtocol(() => scheduledMonitorPublicState(state),
          'The saved hosted watchlists cannot be shown to this version of the page. Nothing was changed. Reload the page. If this continues, the deployment operator must update the site.'),
        capacity: scheduledMonitorCapacity(state),
        recovery: publicScheduledMonitorRecovery(inspected.recovery),
      };
    },
    async execute(command: unknown, operation?: ScheduledMonitorOperationOptions) {
      let attempt: RepositoryUpdate<ScheduledMonitorCommandResult> | null = null;
      const outcome = await options.repository.update((state) => {
        const uncertain = attempt !== null && mayHoldAttempt(state, attempt, command);
        // Creating the list again would schedule it twice.
        if (uncertain && attempt?.result.action === 'created') unconfirmed();
        try {
          attempt = applyScheduledMonitorCommand(state, command, { now, randomUUID: idSource });
          // A later writer may have reversed the change. A no-op can confirm the requested settings;
          // a review still has to name outstanding evidence with its original, single-use token.
          if (uncertain && attempt.changed !== false && attempt.result.action !== 'reviewed') unconfirmed();
          return attempt;
        } catch (error) {
          // A refusal says that nothing was changed, which this one cannot know.
          if (uncertain) unconfirmed();
          throw error;
        }
      }, operation);
      return publicResult(outcome.state, outcome.result, outcome.recovery ?? null);
    },
  };
}

export {
  ADMITTED_LOOKUPS_PER_WEEK,
  applyScheduledMonitorCommand,
  assertScheduledMonitorCapacity,
  CAPACITY_RESERVE_PERCENT,
  createScheduledMonitorManager,
  MANAGEMENT_ERROR_CODES,
  ScheduledMonitorManagementError,
  scheduledMonitorCapacity,
  THEORETICAL_LOOKUPS_PER_WEEK,
};
export type {
  CapacityReport,
  ManagementErrorCode,
  ScheduledMonitorManagerOptions,
  ScheduledMonitorRepositoryContract,
};
