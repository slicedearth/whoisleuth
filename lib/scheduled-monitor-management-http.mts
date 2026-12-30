import { json } from './http.mts';
import { ScheduledMonitorStateUnreadableError } from './scheduled-monitor-crypto.mts';
import { type EnvironmentInput, scheduledMonitorRuntimeConfiguration } from './scheduled-monitor-configuration.mts';
import { createScheduledMonitorManager, MANAGEMENT_ERROR_CODES, ScheduledMonitorManagementError } from './scheduled-monitor-management.mts';
import { createScheduledMonitorRepository, SCHEDULED_MONITOR_UNAVAILABLE_CODE, ScheduledMonitorUnavailableError } from './scheduled-monitor-runtime.mts';
import type { VersionedTextStore } from './versioned-text-store.mts';
import {
  SCHEDULED_MONITOR_VERSION_MISMATCH, SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE, unwrapScheduledMonitorCommand,
} from '../packages/monitoring/scheduled-monitor-command.mts';

export const MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES = 1024 * 1024;
const MANAGEMENT_STORAGE_TIMEOUT_MS = 15_000;
export const SCHEDULED_MONITOR_NO_STORE = Object.freeze({ 'Cache-Control': 'no-store' });
const UPDATE_NOT_CONFIRMED = 'The hosted update was not confirmed. Refresh hosted monitoring before trying again.';
const MANAGEMENT_STATUS = Object.freeze({
  [MANAGEMENT_ERROR_CODES.INVALID_REQUEST]: 400,
  [MANAGEMENT_ERROR_CODES.NOT_FOUND]: 404,
  [MANAGEMENT_ERROR_CODES.NAME_CONFLICT]: 409,
  [MANAGEMENT_ERROR_CODES.LIMIT_REACHED]: 409,
  [MANAGEMENT_ERROR_CODES.CAPACITY_EXCEEDED]: 409,
  [MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]: 409,
  [MANAGEMENT_ERROR_CODES.VERSION_MISMATCH]: 409,
});

export type MonitorManagementOptions = Readonly<{
  env?: EnvironmentInput | null;
  openStore?: (signal: AbortSignal) => VersionedTextStore;
  now?: () => number;
  randomUUID?: () => string;
}>;

export function monitorManagementUnavailable(reason: string) {
  return json(503, { error: reason, errorCode: SCHEDULED_MONITOR_UNAVAILABLE_CODE }, SCHEDULED_MONITOR_NO_STORE);
}

export function monitorManagementBodyFailure(status: 'too_large' | 'invalid_encoding' | 'timed_out' | 'aborted') {
  if (status === 'too_large') return json(413, {
    error: 'Scheduled monitoring requests are limited to 1 MiB.', errorCode: 'REQUEST_TOO_LARGE',
  }, SCHEDULED_MONITOR_NO_STORE);
  if (status === 'invalid_encoding') return json(400, {
    error: 'Invalid request body', errorCode: MANAGEMENT_ERROR_CODES.INVALID_REQUEST,
  }, SCHEDULED_MONITOR_NO_STORE);
  return json(408, { error: 'Request body read timed out', errorCode: 'REQUEST_TIMEOUT' }, SCHEDULED_MONITOR_NO_STORE);
}

/** Executes one command only after the host admits method, session, origin and capacity. */
export async function executeScheduledMonitorManagement(
  method: 'GET' | 'POST', body: string, options: MonitorManagementOptions, requestSignal?: AbortSignal,
) {
  const deadline = AbortSignal.timeout(MANAGEMENT_STORAGE_TIMEOUT_MS);
  const signal = requestSignal ? AbortSignal.any([requestSignal, deadline]) : deadline;
  try {
    signal.throwIfAborted();
    let received: unknown;
    if (method === 'POST') {
      if (Buffer.byteLength(body, 'utf8') > MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES) return monitorManagementBodyFailure('too_large');
      try { received = JSON.parse(body); } catch { return monitorManagementBodyFailure('invalid_encoding'); }
    }
    const env = options.env === undefined ? process.env : options.env;
    const configuration = scheduledMonitorRuntimeConfiguration(env);
    if (configuration.status !== 'ready' || !options.openStore) {
      return monitorManagementUnavailable(configuration.reason || 'Scheduled monitoring storage is unavailable.');
    }
    // Every host reaches this check before storage is opened. The manager then validates the command itself.
    const command = method === 'POST' ? unwrapScheduledMonitorCommand(received) : null;
    if (method === 'POST' && !command) return json(409, {
      error: SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE, errorCode: SCHEDULED_MONITOR_VERSION_MISMATCH,
    }, SCHEDULED_MONITOR_NO_STORE);
    const repository = createScheduledMonitorRepository({ env, store: options.openStore(signal) });
    const manager = createScheduledMonitorManager({ repository,
      ...(options.now ? { now: options.now } : {}), ...(options.randomUUID ? { randomUUID: options.randomUUID } : {}),
    });
    return json(200, method === 'GET' ? await manager.read({ signal }) : await manager.execute(command, { signal }), SCHEDULED_MONITOR_NO_STORE);
  } catch (error) {
    if (signal.aborted) return monitorManagementUnavailable(method === 'GET'
      ? 'Hosted monitoring could not finish reading the stored watchlists.'
      : UPDATE_NOT_CONFIRMED);
    if (error instanceof ScheduledMonitorStateUnreadableError) return json(503, {
      error: 'Stored monitoring data cannot be opened with the current configuration. The deployment operator must check the data key and namespace or follow the recovery/reset procedure in the operations guide. No stored data was changed.',
      errorCode: 'SCHEDULED_MONITOR_STATE_UNREADABLE',
    }, SCHEDULED_MONITOR_NO_STORE);
    if (error instanceof ScheduledMonitorManagementError) return json(MANAGEMENT_STATUS[error.code] || 400, {
      error: error.message, errorCode: error.code,
    }, SCHEDULED_MONITOR_NO_STORE);
    if (error instanceof ScheduledMonitorUnavailableError) return monitorManagementUnavailable(error.message);
    // Storage can fail after it saved a change, so only a read can be reported as simply unavailable.
    return monitorManagementUnavailable(method === 'GET' ? 'Scheduled monitoring storage is temporarily unavailable.' : UPDATE_NOT_CONFIRMED);
  }
}
