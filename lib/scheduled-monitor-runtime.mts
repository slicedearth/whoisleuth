// Fail-closed runtime composition for optional hosted monitoring. This module
// wires the already-bounded configuration, storage, state, cycle, policy and
// lookup contracts together without constructing a provider client itself.

import { randomUUID } from 'node:crypto';
import { classifyQuery } from './classify.mts';
import { networkFeaturePolicy, featureDecision } from './feature-policy.mts';
import { runUnifiedLookup } from './lookup.mts';
import { createNetlifyBlobVersionedTextStore } from './scheduled-monitor-netlify-store.mts';
import { ScheduledMonitorRepository } from './scheduled-monitor-repository.mts';
import {
  ENABLE_ENV,
  KEY_ENV,
  NAMESPACE_ENV,
  scheduledMonitorRuntimeConfiguration,
} from './scheduled-monitor-configuration.mts';
import { runScheduledMonitorCycle } from './scheduled-monitor-cycle.mts';
import {
  buildMonitorAlert, deliverMonitorAlert, monitorWebhookConfiguration,
  type MonitorWebhookCycleSummary,
  type MonitorWebhookOutcome,
} from './monitor-webhook.mts';
import {
  emptyScheduledMonitorState,
  normalizeScheduledMonitorState,
  normalizeScheduledMonitorStateWithRecovery,
  type ScheduledMonitorRecoveryReport,
  type ScheduledMonitorState,
} from '../packages/monitoring/scheduled-monitor-model.mts';
import type { NetlifyBlobStore } from './scheduled-monitor-netlify-store.mts';
import type { ScheduledMonitorLookupOptions } from '../packages/monitoring/scheduled-monitor-dispatcher.mts';
import type {
  EnvironmentInput,
  RuntimeConfiguration,
  RuntimeStatus,
} from './scheduled-monitor-configuration.mts';

type RuntimeOptions = {
  env?: EnvironmentInput | null;
  blobStore?: NetlifyBlobStore | ((signal: AbortSignal) => NetlifyBlobStore);
  lookup?: (domain: string, options: ScheduledMonitorLookupOptions) => Promise<unknown>;
  now?: () => number;
  randomUUID?: () => string;
  /** Test seam for the optional alert transport. */
  deliverAlert?: typeof deliverMonitorAlert;
};
type RepositoryRuntimeOptions = Pick<RuntimeOptions, 'env'> & { blobStore?: NetlifyBlobStore };

const SCHEDULED_MONITOR_UNAVAILABLE_CODE = 'SCHEDULED_MONITOR_UNAVAILABLE';

class ScheduledMonitorUnavailableError extends Error {
  code = SCHEDULED_MONITOR_UNAVAILABLE_CODE;

  constructor(message: string) {
    super(message);
    this.name = 'ScheduledMonitorUnavailableError';
  }
}

function unavailableRun(reason: string) {
  return async () => {
    throw new ScheduledMonitorUnavailableError(reason);
  };
}

function createScheduledMonitorRepository(options: RepositoryRuntimeOptions = {}) {
  const env = options.env === undefined ? process.env : options.env;
  const configuration = scheduledMonitorRuntimeConfiguration(env);
  if (configuration.status !== 'ready') {
    throw new ScheduledMonitorUnavailableError(
      configuration.reason || 'Scheduled monitoring is unavailable.',
    );
  }
  if (!options.blobStore) {
    throw new ScheduledMonitorUnavailableError('Scheduled monitoring Blob storage is unavailable.');
  }
  const source = env as EnvironmentInput;
  return new ScheduledMonitorRepository<ScheduledMonitorState, ScheduledMonitorRecoveryReport>({
    rawStore: createNetlifyBlobVersionedTextStore(options.blobStore),
    encryptionKey: String(source[KEY_ENV]),
    namespace: String(source[NAMESPACE_ENV]),
    emptyState: emptyScheduledMonitorState,
    normalizeState: normalizeScheduledMonitorState,
    inspectState: normalizeScheduledMonitorStateWithRecovery,
  });
}

function createScheduledMonitorRuntime(options: RuntimeOptions = {}) {
  const env = options.env === undefined ? process.env : options.env;
  const configuration = scheduledMonitorRuntimeConfiguration(env);
  if (configuration.status === 'disabled') {
    return {
      ...configuration,
      run: async () => ({
        status: 'disabled',
        stopReason: 'disabled',
        processedDeliveries: 0,
        lookupDeliveries: 0,
        deferredDeliveries: 0,
      }),
    };
  }
  if (configuration.status === 'unavailable') {
    return { ...configuration, run: unavailableRun(configuration.reason || 'Scheduled monitoring is unavailable.') };
  }
  if (!options.blobStore) {
    const reason = 'Scheduled monitoring Blob storage is unavailable.';
    return {
      status: 'unavailable' as const,
      enabled: true,
      configured: false,
      reason,
      run: unavailableRun(reason),
    };
  }

  const source = env as EnvironmentInput;
  const featurePolicy = networkFeaturePolicy(source);
  const lookup = options.lookup || (async (domain, requestOptions) => {
    if (requestOptions.fast !== true || requestOptions.compact !== true) {
      throw new Error('Scheduled monitoring requires the fast compact lookup contract.');
    }
    const decision = featureDecision('lookup', featurePolicy);
    if (!decision.enabled) throw new Error(decision.reason);
    const classified = classifyQuery(domain);
    if (classified.type !== 'domain' || classified.value !== domain) {
      throw new Error('Scheduled monitoring received an invalid canonical domain.');
    }
    return runUnifiedLookup(classified, {
      fast: true,
      compact: true,
      featurePolicy,
      ...(requestOptions.signal ? { signal: requestOptions.signal } : {}),
    });
  });
  const blobStore = options.blobStore;
  const webhook = monitorWebhookConfiguration(source);
  const deliverAlert = options.deliverAlert ?? deliverMonitorAlert;
  return {
    ...configuration,
    run: async () => {
      const counts = { attempted: 0, delivered: 0, rejected: 0, failed: 0 };
      const result = await runScheduledMonitorCycle({
        repository: (signal: AbortSignal) => createScheduledMonitorRepository({
          env, blobStore: typeof blobStore === 'function' ? blobStore(signal) : blobStore,
        }),
        lookup,
        ...(options.now ? { now: options.now } : {}),
        randomUUID: options.randomUUID || randomUUID,
        ...(webhook.status === 'ready' ? { onRunCompleted: async (summary, signal) => {
          counts.attempted += 1;
          let outcome: MonitorWebhookOutcome = 'failed';
          try {
            outcome = await deliverAlert(webhook, buildMonitorAlert(summary), {
              ...(signal ? { signal } : {}), ...(options.now ? { now: options.now } : {}),
            }) ?? 'failed';
          } catch { /* Keep preparation or transport errors out of the log. */ }
          if (!signal?.aborted) counts[outcome] += 1;
        } } : {}),
      });
      // A cycle can end before an attempted delivery settles. Snapshot its
      // counts so late completion cannot change the operator's observation.
      const alertWebhook: MonitorWebhookCycleSummary = { status: webhook.status, ...counts };
      return { ...result, alertWebhook };
    },
  };
}

export {
  createScheduledMonitorRuntime,
  createScheduledMonitorRepository,
  ENABLE_ENV,
  KEY_ENV,
  NAMESPACE_ENV,
  scheduledMonitorRuntimeConfiguration,
  SCHEDULED_MONITOR_UNAVAILABLE_CODE,
  ScheduledMonitorUnavailableError,
};
export type { RepositoryRuntimeOptions, RuntimeConfiguration, RuntimeOptions, RuntimeStatus };
