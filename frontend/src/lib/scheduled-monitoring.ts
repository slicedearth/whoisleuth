import { isScheduledMonitorId, MAX_SCHEDULED_RECOVERY_COUNT, normalizeScheduledWatchlistName } from './analysis/scheduled-monitor-model.ts';
import { recordOrNull } from '../../../lib/json-record.mts';
import { operationOutcome, type OperationOutcome } from '../../../packages/contracts/operation-outcome.mts';
import {
  MANAGEMENT_ERROR_CODES,
  MANAGEMENT_STATUS,
  SCHEDULED_MONITOR_PROTOCOL_VERSION,
  SCHEDULED_MONITOR_VERSION_MISMATCH,
  SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE,
  wrapScheduledMonitorCommand,
} from '../../../packages/monitoring/scheduled-monitor-command.mts';
import {
  confirmsHostedEntry,
  hostedWatchlistCommandEntry,
  readHostedMonitorState,
  SCHEDULED_MONITOR_PROTOCOL_SCHEMA,
  type HostedMonitorState,
  type HostedWatchlist,
  type HostedWatchlistEntry,
} from '../../../packages/monitoring/scheduled-monitor-protocol.mts';
import type { WatchlistEntry } from './watchlists.ts';
import {
  requestJsonCapped,
  STANDARD_JSON_RESPONSE_BYTES,
} from './bounded-json-response.ts';

export type ScheduledWatchlist = HostedWatchlist;
export type ScheduledWatchlistStatus = ScheduledWatchlist['status'];
export type ScheduledMonitoringCapacity = {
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
export type ScheduledMonitoringState = HostedMonitorState;
export type ScheduledMonitoringRecoveryCategories = {
  invalidWatchlists: number;
  duplicateIdentifiers: number;
  duplicateNames: number;
  truncatedInputs: number;
  normalisedWatchlists: number;
  invalidActiveRuns: number;
  releasedMalformedLeases: number;
  resetInconsistentStatuses: number;
};
export type ScheduledMonitoringRecoveryReport = {
  version: 1;
  /** Deployed field name; the value is the sum of recovery-category corrections. */
  recoveredItems: number;
  categories: ScheduledMonitoringRecoveryCategories;
};
export type ScheduledMonitoringResponse = {
  state: ScheduledMonitoringState;
  capacity: ScheduledMonitoringCapacity;
  action: 'created' | 'updated' | 'deleted' | 'unchanged' | 'reviewed' | null;
  id: string | null;
  recovery: ScheduledMonitoringRecoveryReport | null;
};
export type ScheduledMonitoringCommand =
  | { action: 'create'; name: string; entry: WatchlistEntry; intervalHours: number }
  | { action: 'update'; id: string; name?: string; entry?: undefined; intervalHours?: number; enabled?: boolean; expectedContent?: string }
  /** A replacement sends the content token of the copy that was reviewed, so later hosted evidence is never replaced unseen. */
  | { action: 'update'; id: string; name?: string; entry: WatchlistEntry | Omit<WatchlistEntry, 'domainMetadata'>; intervalHours?: number; enabled?: boolean; expectedContent: string }
  /** The content token of the copy whose deletion was confirmed, so a later check is never deleted unseen. */
  | { action: 'delete'; id: string; expectedContent: string }
  /** One review shared by everyone signed in to this deployment. Each token names exactly the changes that were shown. */
  | { action: 'review'; id: string; reviews: readonly { domain: string; token: string }[] };

const ENDPOINT = '/api/scheduled-monitor';
const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const ACTIONS = new Set(['created', 'updated', 'deleted', 'unchanged', 'reviewed']);
const RECOVERY_CATEGORIES = Object.freeze([
  'invalidWatchlists',
  'duplicateIdentifiers',
  'duplicateNames',
  'truncatedInputs',
  'normalisedWatchlists',
  'invalidActiveRuns',
  'releasedMalformedLeases',
  'resetInconsistentStatuses',
] as const);

const record = recordOrNull;

function integer(value: unknown, minimum: number, maximum: number): number | null {
  return Number.isSafeInteger(value) && (value as number) >= minimum && (value as number) <= maximum
    ? value as number
    : null;
}

function boundedText(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || CONTROL_RE.test(value)) return null;
  const normalized = value.replace(/\s+/gu, ' ').trim();
  return normalized && normalized.length <= maximum ? normalized : null;
}

function normalizeCapacity(value: unknown, state: ScheduledMonitoringState): ScheduledMonitoringCapacity | null {
  const input = record(value);
  if (!input || input.version !== 1) return null;
  const triggerIntervalMinutes = integer(input.triggerIntervalMinutes, 1, 60);
  const lookupLimitPerInvocation = integer(input.lookupLimitPerInvocation, 1, 10);
  const reservePercent = integer(input.reservePercent, 0, 90);
  if (triggerIntervalMinutes === null || lookupLimitPerInvocation === null || reservePercent === null) return null;
  const theoretical = Math.floor(7 * 24 * 60 / triggerIntervalMinutes) * lookupLimitPerInvocation;
  const admitted = Math.floor(theoretical * (100 - reservePercent) / 100);
  const projected = state.watchlists.reduce((total, watchlist) => (
    total + (watchlist.enabled ? watchlist.domainCount * (7 * 24 / watchlist.intervalHours) : 0)
  ), 0);
  const remaining = Math.max(0, admitted - projected);
  const utilization = Number((projected / admitted * 100).toFixed(2));
  if (input.theoreticalLookupsPerWeek !== theoretical
    || input.admittedLookupsPerWeek !== admitted
    || input.projectedLookupsPerWeek !== projected
    || input.remainingLookupsPerWeek !== remaining
    || input.utilizationPercent !== utilization) return null;
  return {
    version: 1,
    triggerIntervalMinutes,
    lookupLimitPerInvocation,
    theoreticalLookupsPerWeek: theoretical,
    admittedLookupsPerWeek: admitted,
    projectedLookupsPerWeek: projected,
    remainingLookupsPerWeek: remaining,
    utilizationPercent: utilization,
    reservePercent,
  };
}

function normalizeRecovery(value: unknown): ScheduledMonitoringRecoveryReport | null {
  if (value === undefined || value === null) return null;
  const input = record(value);
  const categoriesInput = record(input?.categories);
  if (!input || input.version !== 1 || !categoriesInput) return null;
  if (JSON.stringify(Object.keys(categoriesInput).sort()) !== JSON.stringify([...RECOVERY_CATEGORIES].sort())) {
    return null;
  }
  const categories = {} as ScheduledMonitoringRecoveryCategories;
  let total = 0;
  for (const category of RECOVERY_CATEGORIES) {
    const count = integer(categoriesInput[category], 0, MAX_SCHEDULED_RECOVERY_COUNT);
    if (count === null) return null;
    categories[category] = count;
    total += count;
  }
  return total > 0 && input.recoveredItems === total
    ? { version: 1, recoveredItems: total, categories }
    : null;
}

export function normalizeScheduledMonitoringResponse(value: unknown): ScheduledMonitoringResponse | null {
  const input = record(value);
  if (!input) return null;
  const state = readHostedMonitorState(input.state);
  if (!state) return null;
  const capacity = normalizeCapacity(input.capacity, state);
  if (!capacity) return null;
  const action = input.action === undefined || input.action === null
    ? null
    : typeof input.action === 'string' && ACTIONS.has(input.action)
      ? input.action as ScheduledMonitoringResponse['action']
      : null;
  if (input.action !== undefined && input.action !== null && action === null) return null;
  const id = input.id === undefined || input.id === null
    ? null
    : typeof input.id === 'string' && isScheduledMonitorId(input.id) ? input.id : null;
  if (input.id !== undefined && input.id !== null && id === null) return null;
  if ((action === null) !== (id === null)) return null;
  const recovery = normalizeRecovery(input.recovery);
  if (input.recovery !== undefined && input.recovery !== null && recovery === null) return null;
  return { state, capacity, action, id, recovery };
}

/** A failed hosted request, keeping only the server's bounded error code. */
export class ScheduledMonitoringRequestError extends Error {
  readonly code: string | null;
  /** The host answered in another version, so this page must be reloaded. The code alone shows a refusal. */
  readonly otherVersion: boolean;
  constructor(message: string, code: string | null, otherVersion = false) {
    super(message);
    this.name = 'ScheduledMonitoringRequestError';
    this.code = code;
    this.otherVersion = otherVersion;
  }
}

export const SCHEDULED_MONITOR_PRECONDITION_FAILED = MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED;
export { SCHEDULED_MONITOR_VERSION_MISMATCH };

function isManagementRefusal(code: string | null): code is keyof typeof MANAGEMENT_STATUS {
  return code !== null && Object.hasOwn(MANAGEMENT_STATUS, code);
}

export type ScheduledMutationResult = Readonly<{ outcome: OperationOutcome; code: string | null }>;

/** Only the local projection can issue this refusal. A TypeError from fetch may follow a write. */
class LocalScheduleRefusal extends TypeError {}

function projectEntry(command: ScheduledMonitoringCommand): HostedWatchlistEntry | null {
  if (command.action !== 'create' && (command.action !== 'update' || command.entry === undefined)) return null;
  let projected: HostedWatchlistEntry | null;
  try {
    projected = hostedWatchlistCommandEntry(command.entry);
  } catch (cause) {
    const reason = cause instanceof Error && boundedText(cause.message, 300);
    throw new LocalScheduleRefusal(reason || 'This watchlist could not be prepared for hosted monitoring. Nothing was sent.');
  }
  if (!projected) throw new LocalScheduleRefusal('Hosted monitoring needs observed domains; candidate-only metadata cannot enable collection.');
  return projected;
}

/** A missing code is not a confirmation. Only the validated reply can settle a change as saved. */
export function scheduledMutationResult(
  result: 'accepted' | 'busy' | 'superseded' | { cause: unknown },
): ScheduledMutationResult {
  if (result === 'accepted') return { outcome: 'committed', code: null };
  const code = typeof result === 'string' ? result
    : result.cause instanceof ScheduledMonitoringRequestError ? result.cause.code : null;
  const refused = result === 'busy' || isManagementRefusal(code)
    || (typeof result === 'object' && result.cause instanceof LocalScheduleRefusal);
  return { outcome: operationOutcome({ acknowledged: refused ? false : null }), code };
}

/** A successful reply in another protocol version. After a change it may have been saved, so this carries no refusal code. */
const STATE_VERSION_MESSAGE = 'This page and hosted monitoring are different versions. Reload the page, then check the current watchlists before you change anything.';
const UNCONFIRMED_VERSION_MESSAGE = 'This page and hosted monitoring are different versions, so it is not known whether the change was saved. Reload the page, then check the current watchlists before you change anything.';

const UNCONFIRMED_CHANGE_MESSAGE = 'Hosted monitoring answered without confirming this change. Refresh hosted monitoring before trying again.';

/** A readable reply is not enough. It must name this action and this list before the page says that the change was saved. */
function confirms(reply: ScheduledMonitoringResponse, command: ScheduledMonitoringCommand, projected: HostedWatchlistEntry | null): boolean {
  if (command.action !== 'create' && reply.id !== command.id) return false;
  const list = reply.state.watchlists.find(item => item.id === reply.id);
  if (command.action === 'delete') return reply.action === 'deleted' && !list;
  if (!list) return false;
  if (command.action === 'review') return reply.action === 'reviewed';
  if (command.name !== undefined && list.name !== normalizeScheduledWatchlistName(command.name)) return false;
  if (command.intervalHours !== undefined && list.intervalHours !== command.intervalHours) return false;
  if (command.action === 'create') return reply.action === 'created' && projected !== null && confirmsHostedEntry(projected, list);
  if (command.enabled !== undefined && list.enabled !== command.enabled) return false;
  if (!projected) return reply.action === 'updated' || reply.action === 'unchanged';
  // An entry replacement always advances the reviewed copy, even if its members stayed the same.
  return reply.action === 'updated' && list.contentToken !== command.expectedContent && confirmsHostedEntry(projected, list);
}

/** This release's version refusal, and how earlier hosts refuse the envelope. */
function refusedForVersion(status: number, code: string | null, message: string | null): boolean {
  return status === MANAGEMENT_STATUS[SCHEDULED_MONITOR_VERSION_MISMATCH] ? code === SCHEDULED_MONITOR_VERSION_MISMATCH
    : status === 400 && code === MANAGEMENT_ERROR_CODES.INVALID_REQUEST && message === 'A scheduled monitoring action is required.';
}

function responseError(response: Response, raw: unknown, request: 'read' | 'change'): Error {
  const body = record(raw);
  const message = boundedText(body?.error, 300);
  const code = typeof body?.errorCode === 'string' && /^[A-Z_]{1,64}$/u.test(body.errorCode) ? body.errorCode : null;
  if (refusedForVersion(response.status, code, message)) {
    return new ScheduledMonitoringRequestError(request === 'change' ? SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE : STATE_VERSION_MESSAGE, SCHEDULED_MONITOR_VERSION_MISMATCH, true);
  }
  const failed = `Hosted monitoring request failed (${response.status}).`;
  // With any other status, the refusal code does not show that nothing was saved.
  if (code === SCHEDULED_MONITOR_VERSION_MISMATCH
    || (request === 'change' && isManagementRefusal(code) && MANAGEMENT_STATUS[code] !== response.status)) {
    return new ScheduledMonitoringRequestError(failed, null);
  }
  return new ScheduledMonitoringRequestError(message || failed, code);
}

function parseResponse(response: Response, body: unknown, request: 'read' | 'change'): ScheduledMonitoringResponse {
  if (!response.ok) throw responseError(response, body, request);
  const normalized = normalizeScheduledMonitoringResponse(body);
  if (normalized) return normalized;
  const state = record(record(body)?.state);
  if (state?.schema === SCHEDULED_MONITOR_PROTOCOL_SCHEMA && Number.isInteger(state.version) && state.version !== SCHEDULED_MONITOR_PROTOCOL_VERSION) {
    throw new ScheduledMonitoringRequestError(request === 'change' ? UNCONFIRMED_VERSION_MESSAGE : STATE_VERSION_MESSAGE, null, true);
  }
  throw new Error('Hosted monitoring returned an invalid response.');
}

export async function fetchScheduledMonitoring(
  fetcher: typeof fetch = fetch,
): Promise<ScheduledMonitoringResponse> {
  const result = await requestJsonCapped(ENDPOINT, {
    credentials: 'same-origin',
    cache: 'no-store',
  }, {
    fetchImpl: fetcher,
    maximumBytes: STANDARD_JSON_RESPONSE_BYTES,
    timeoutMs: 20_000,
  });
  return parseResponse(result.response, result.body, 'read');
}

export async function mutateScheduledMonitoring(
  command: ScheduledMonitoringCommand,
  fetcher: typeof fetch = fetch,
): Promise<ScheduledMonitoringResponse> {
  // The write projection keeps a list's own changes awaiting review in this workspace.
  const projected = projectEntry(command);
  const payload = projected ? { ...command, entry: projected } : command;
  const result = await requestJsonCapped(ENDPOINT, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(wrapScheduledMonitorCommand(payload)),
  }, {
    fetchImpl: fetcher,
    maximumBytes: STANDARD_JSON_RESPONSE_BYTES,
    timeoutMs: 20_000,
  });
  const next = parseResponse(result.response, result.body, 'change');
  if (!confirms(next, command, projected)) throw new ScheduledMonitoringRequestError(UNCONFIRMED_CHANGE_MESSAGE, null);
  return next;
}
