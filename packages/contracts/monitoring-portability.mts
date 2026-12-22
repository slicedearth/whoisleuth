export const MONITORING_CONTRACT_OWNER = 'packages/contracts/monitoring-portability.mts';
export const SCHEDULED_MONITOR_SCHEMA = 'whoisleuth.scheduled-monitor';
export const SCHEDULED_MONITOR_SCHEMA_VERSION = 1;
export const MAX_SCHEDULED_MONITOR_STORE_BYTES = 1536 * 1024;
export const SCHEDULED_MONITOR_DELIVERY_SCHEMA = 'whoisleuth.scheduled-monitor-delivery';
export const SCHEDULED_MONITOR_DELIVERY_VERSION = 1;

export function serialiseMonitoringPortableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
