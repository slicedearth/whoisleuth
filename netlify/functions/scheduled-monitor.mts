// Private scheduled entry point for the optional hosted-monitoring worker.
// Netlify scheduled functions have no production URL and this boundary does
// not construct a Blob client unless the complete opt-in configuration is
// valid.

import { getStore } from '@netlify/blobs';
import {
  createScheduledMonitorRuntime,
  scheduledMonitorRuntimeConfiguration,
} from '../../lib/scheduled-monitor-runtime.mts';
import {
  SCHEDULED_MONITOR_STORE_NAME,
} from '../../lib/scheduled-monitor-configuration.mts';
import { createNetlifyBlobVersionedTextStore, type NetlifyBlobStore } from '../../lib/scheduled-monitor-netlify-store.mts';
import type { MonitorWebhookCycleSummary } from '../../lib/monitor-webhook.mts';
import { boundedNetlifyBlobFetch } from '../../lib/netlify-versioned-text-store.mts';
import type { RuntimeOptions } from '../../lib/scheduled-monitor-runtime.mts';

type BlobStoreFactory = (name: string, options: { fetch: typeof globalThis.fetch }) => NetlifyBlobStore;
type ScheduledDeployContext = {
  context?: unknown;
  published?: unknown;
};
type ScheduledMonitorLogInput = {
  status: unknown;
  stopReason: unknown;
  processedDeliveries: unknown;
  lookupDeliveries: unknown;
  deferredDeliveries: unknown;
  alertWebhook?: MonitorWebhookCycleSummary;
  [key: string]: unknown;
};
type ScheduledMonitorInvocationResult = {
  status: string;
  stopReason: string;
  processedDeliveries: number;
  lookupDeliveries: number;
  deferredDeliveries: number;
  alertWebhook?: MonitorWebhookCycleSummary;
};
type ScheduledMonitorLogRecord = {
  schema: typeof SCHEDULED_MONITOR_LOG_SCHEMA;
  version: typeof SCHEDULED_MONITOR_LOG_VERSION;
  status: string | null;
  stopReason: string | null;
  processedDeliveries: number | null;
  lookupDeliveries: number | null;
  deferredDeliveries: number | null;
  deployContext: string | null;
  published: boolean | null;
  alertWebhook?: MonitorWebhookCycleSummary;
};
type ScheduledFunctionOptions = Omit<RuntimeOptions, 'openStore'> & {
  blobStoreFactory?: BlobStoreFactory;
};

const SCHEDULED_MONITOR_CRON = '*/5 * * * *';
const SCHEDULED_MONITOR_LOG_SCHEMA = 'whoisleuth.scheduled-monitor-cycle';
const SCHEDULED_MONITOR_LOG_VERSION = 1;
const MAX_LOG_STATUS_LENGTH = 40;
const MAX_LOG_COUNT = 100;
const LOG_CONTROL_RE = /[\u0000-\u001f\u007f]/u;

function boundedLogString(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_LOG_STATUS_LENGTH
    && !LOG_CONTROL_RE.test(value)
    ? value
    : null;
}

function boundedLogCount(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= MAX_LOG_COUNT
    ? Number(value)
    : null;
}

function boundedWebhookSummary(value: MonitorWebhookCycleSummary | undefined): MonitorWebhookCycleSummary | undefined {
  if (!value) return undefined;
  const { status, attempted, delivered, rejected, failed } = value;
  if ((status !== 'ready' && status !== 'disabled' && status !== 'unavailable')
    || [attempted, delivered, rejected, failed].some(count => boundedLogCount(count) === null)
    || delivered + rejected + failed > attempted
    || (status !== 'ready' && attempted > 0)) return undefined;
  return { status, attempted, delivered, rejected, failed };
}

function scheduledMonitorLogRecord(
  result: ScheduledMonitorLogInput,
  deploy: ScheduledDeployContext | null | undefined,
): ScheduledMonitorLogRecord {
  const alertWebhook = boundedWebhookSummary(result.alertWebhook);
  return {
    schema: SCHEDULED_MONITOR_LOG_SCHEMA,
    version: SCHEDULED_MONITOR_LOG_VERSION,
    status: boundedLogString(result.status),
    stopReason: boundedLogString(result.stopReason),
    processedDeliveries: boundedLogCount(result.processedDeliveries),
    lookupDeliveries: boundedLogCount(result.lookupDeliveries),
    deferredDeliveries: boundedLogCount(result.deferredDeliveries),
    deployContext: boundedLogString(deploy?.context),
    published: typeof deploy?.published === 'boolean' ? deploy.published : null,
    ...(alertWebhook ? { alertWebhook } : {}),
  };
}

async function runScheduledMonitorFunction(
  options: ScheduledFunctionOptions = {},
): Promise<ScheduledMonitorInvocationResult> {
  const env = options.env === undefined ? process.env : options.env;
  const configuration = scheduledMonitorRuntimeConfiguration(env);
  const runtimeOptions: RuntimeOptions = {
    env,
    ...(options.lookup ? { lookup: options.lookup } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.randomUUID ? { randomUUID: options.randomUUID } : {}),
    ...(options.deliverAlert ? { deliverAlert: options.deliverAlert } : {}),
  };
  if (configuration.status === 'ready') {
    const blobStoreFactory = options.blobStoreFactory || ((name, storeOptions) => getStore(name, storeOptions));
    runtimeOptions.openStore = (signal) => createNetlifyBlobVersionedTextStore(blobStoreFactory(SCHEDULED_MONITOR_STORE_NAME, {
      fetch: boundedNetlifyBlobFetch(signal),
    }));
  }
  return createScheduledMonitorRuntime(runtimeOptions).run();
}

async function runScheduledMonitorInvocation(
  context: { deploy?: ScheduledDeployContext } = {},
  options: ScheduledFunctionOptions = {},
): Promise<ScheduledMonitorInvocationResult> {
  // Scheduled invocations can report `published: false` even when the provider
  // runs the current production function. The provider-controlled deploy
  // context is the stable boundary: previews and branch deploys use distinct
  // context values. Missing or malformed provenance fails closed here, before
  // the private runtime can construct the site-wide Blob store.
  if (context.deploy?.context !== 'production') {
    return {
      status: 'skipped',
      stopReason: 'non_production_deploy',
      processedDeliveries: 0,
      lookupDeliveries: 0,
      deferredDeliveries: 0,
    };
  }
  return runScheduledMonitorFunction(options);
}

export default async function scheduledMonitorHandler(
  _request: Request,
  context: { deploy?: ScheduledDeployContext } = {},
): Promise<void> {
  const result = await runScheduledMonitorInvocation(context);
  console.info(JSON.stringify(scheduledMonitorLogRecord(result, context.deploy)));
}

export {
  runScheduledMonitorInvocation,
  scheduledMonitorLogRecord,
  SCHEDULED_MONITOR_CRON,
  SCHEDULED_MONITOR_LOG_SCHEMA,
  SCHEDULED_MONITOR_LOG_VERSION,
  SCHEDULED_MONITOR_STORE_NAME,
};
export type {
  BlobStoreFactory,
  ScheduledDeployContext,
  ScheduledFunctionOptions,
  ScheduledMonitorInvocationResult,
  ScheduledMonitorLogRecord,
};
