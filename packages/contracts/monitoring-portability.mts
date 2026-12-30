export const MONITORING_CONTRACT_OWNER = 'packages/contracts/monitoring-portability.mts';
export const SCHEDULED_MONITOR_SCHEMA = 'whoisleuth.scheduled-monitor';
export const SCHEDULED_MONITOR_SCHEMA_VERSION = 2;
/** Version 1 did not record changes awaiting review. It is read in place and saved as the current version. */
export const SCHEDULED_MONITOR_SUPPORTED_VERSIONS: readonly number[] = Object.freeze([1, SCHEDULED_MONITOR_SCHEMA_VERSION]);
/** Changes awaiting review across every list, inside the static budget. */
export const MAX_SCHEDULED_MONITOR_OUTSTANDING_BYTES = 192 * 1024;
export const MAX_SCHEDULED_MONITOR_STORE_BYTES = 1536 * 1024;
export const SCHEDULED_MONITOR_DELIVERY_SCHEMA = 'whoisleuth.scheduled-monitor-delivery';
export const SCHEDULED_MONITOR_DELIVERY_VERSION = 1;
/** A requested note that compares one interrupted hosted choice with the current lists. It cannot make a change. */
export const MONITOR_CHOICE_NOTE_SCHEMA = 'whoisleuth.monitor-choice-note';
export const MONITOR_CHOICE_NOTE_VERSION = 1;
export const MAX_MONITOR_CHOICE_NOTE_BYTES = 4 * 1024;

export function serialiseMonitoringPortableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
