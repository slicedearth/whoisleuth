/**
 * The version of the hosted monitoring replies and commands. The stored state has its own version, and neither follows the
 * other. Change this one only when a version 2 page could misread a reply, or a version 2 host could misread a command.
 */
export const SCHEDULED_MONITOR_PROTOCOL_VERSION = 2;

export const SCHEDULED_MONITOR_VERSION_MISMATCH = 'SCHEDULED_MONITOR_VERSION_MISMATCH';
/** Within the 300 characters that every released page shows from a refused change. */
export const SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE = 'This page and hosted monitoring are different versions, so nothing was changed. Reload the page, check the current watchlists, then make the change again.';

/** The manager reports a refusal only before a write or when it can rule out an earlier commit. */
export const MANAGEMENT_ERROR_CODES = Object.freeze({
  INVALID_REQUEST: 'SCHEDULED_MONITOR_INVALID_REQUEST',
  NOT_FOUND: 'SCHEDULED_MONITOR_NOT_FOUND',
  NAME_CONFLICT: 'SCHEDULED_MONITOR_NAME_CONFLICT',
  LIMIT_REACHED: 'SCHEDULED_MONITOR_LIMIT_REACHED',
  CAPACITY_EXCEEDED: 'SCHEDULED_MONITOR_CAPACITY_EXCEEDED',
  PRECONDITION_FAILED: 'SCHEDULED_MONITOR_PRECONDITION_FAILED',
  VERSION_MISMATCH: SCHEDULED_MONITOR_VERSION_MISMATCH,
});

export const MANAGEMENT_STATUS = Object.freeze({
  [MANAGEMENT_ERROR_CODES.INVALID_REQUEST]: 400,
  [MANAGEMENT_ERROR_CODES.NOT_FOUND]: 404,
  [MANAGEMENT_ERROR_CODES.NAME_CONFLICT]: 409,
  [MANAGEMENT_ERROR_CODES.LIMIT_REACHED]: 409,
  [MANAGEMENT_ERROR_CODES.CAPACITY_EXCEEDED]: 409,
  [MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]: 409,
  [MANAGEMENT_ERROR_CODES.VERSION_MISMATCH]: 409,
});

export type ScheduledMonitorCommandEnvelope<Command extends object = Record<string, unknown>> = {
  stateVersion: typeof SCHEDULED_MONITOR_PROTOCOL_VERSION;
  command: Command;
};

/**
 * Names the protocol version that the sender can read, so a host never saves a change
 * whose result the sender would reject. `action` stays inside `command`: hosts released
 * before the envelope require it at the top level and refuse the request before writing.
 */
export function wrapScheduledMonitorCommand<Command extends object>(command: Command): ScheduledMonitorCommandEnvelope<Command> {
  return { stateVersion: SCHEDULED_MONITOR_PROTOCOL_VERSION, command };
}

/** Returns the command only from an exact envelope for this protocol version. The command itself is still unchecked. */
export function unwrapScheduledMonitorCommand(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('stateVersion') || !keys.includes('command')) return null;
  const { stateVersion, command } = value as { stateVersion: unknown; command: unknown };
  if (stateVersion !== SCHEDULED_MONITOR_PROTOCOL_VERSION) return null;
  return command && typeof command === 'object' && !Array.isArray(command) ? command as Record<string, unknown> : null;
}
