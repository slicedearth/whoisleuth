import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { buildExtractedLifecycleFamily } from './extracted-domain-lifecycle.mts';
import { defineSchemaLifecycleFamily } from './schema-lifecycle.mts';
import {
  MONITORING_CONTRACT_OWNER,
  SCHEDULED_MONITOR_SCHEMA,
  SCHEDULED_MONITOR_SCHEMA_VERSION,
  SCHEDULED_MONITOR_SUPPORTED_VERSIONS,
  MAX_SCHEDULED_MONITOR_STORE_BYTES,
  SCHEDULED_MONITOR_DELIVERY_SCHEMA,
  SCHEDULED_MONITOR_DELIVERY_VERSION,
} from './monitoring-portability.mts';

const MONITORING_PORTABILITY_LIFECYCLE_OWNER = 'packages/contracts/monitoring-portability-lifecycle.mts';

const SCHEDULED_MONITOR_COMPATIBILITY = defineSchemaCompatibility({
  id: 'hosted.scheduled-monitor', kind: 'hosted_store', schema: SCHEDULED_MONITOR_SCHEMA,
  currentVersion: SCHEDULED_MONITOR_SCHEMA_VERSION, supportedVersions: SCHEDULED_MONITOR_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'optimistic_replace', byteBudget: MAX_SCHEDULED_MONITOR_STORE_BYTES,
  owner: MONITORING_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Compact authority-aware evidence only. Version 2 adds changes awaiting review and one shared review marker per domain. Baselines may retain one other supplier per comparable registration field; raw responses and expanded contacts are excluded.',
});
const SCHEDULED_MONITOR_DELIVERY_COMPATIBILITY = defineSchemaCompatibility({
  id: 'hosted.scheduled-monitor-delivery', kind: 'hosted_store', schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
  currentVersion: SCHEDULED_MONITOR_DELIVERY_VERSION, supportedVersions: [SCHEDULED_MONITOR_DELIVERY_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'ephemeral_replace', byteBudget: null, owner: MONITORING_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Opaque bounded queue message with an allowlisted key set.',
});

export const MONITORING_PORTABILITY_LIFECYCLE_FAMILY = defineSchemaLifecycleFamily(buildExtractedLifecycleFamily({
  id: 'monitoring-portability',
  owner: MONITORING_PORTABILITY_LIFECYCLE_OWNER,
  serializerModule: MONITORING_CONTRACT_OWNER,
  serializerExportName: 'serialiseMonitoringPortableJson',
  plane: 'node',
  projection: 'bounded_passive_monitor',
  retention: 'none',
  includedCategories: ['compact-authority-evidence', 'changes-awaiting-review', 'source-health', 'observation-times', 'delivery-cursor'],
  excludedCategories: ['raw-upstream-responses', 'expanded-contacts', 'credentials', 'cookies', 'message-content'],
  formats: [
    {
      descriptor: SCHEDULED_MONITOR_COMPATIBILITY,
      schema: SCHEDULED_MONITOR_SCHEMA,
      requiredKeys: ['schema', 'version', 'watchlists', 'activeRun'],
      optionalKeys: [],
      hook: { module: 'packages/monitoring/scheduled-monitor-model.mts', exportName: 'normalizeScheduledMonitorState', role: 'normaliser', runtime: 'shared' },
      fixtures: [{ id: 'scheduled-monitor-v1', path: 'test/fixtures/extracted-domain-lifecycle/scheduled-monitor-v1.json', bytes: 87, sha256: '1136a246c0483a3f352b7974ebc2f269050ffb1c86e259bf39040db5c762ba25', version: 1, expectedOutputFixtureId: 'scheduled-monitor-v2' },
        { id: 'scheduled-monitor-v2', path: 'test/fixtures/extracted-domain-lifecycle/scheduled-monitor-v2.json', bytes: 87, sha256: 'a9df0428ac69d284b0a9dd3f1bdde1a8df0bc3f31e78793875b17c905010262a', version: SCHEDULED_MONITOR_SCHEMA_VERSION }],
    },
    {
      descriptor: SCHEDULED_MONITOR_DELIVERY_COMPATIBILITY,
      schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
      requiredKeys: ['schema', 'version', 'kind'],
      optionalKeys: ['runId', 'cursor'],
      hook: { module: 'packages/monitoring/scheduled-monitor-dispatcher.mts', exportName: 'normalizeScheduledMonitorDelivery', role: 'normaliser', runtime: 'shared' },
      fixtures: [{ id: 'scheduled-monitor-delivery-v1', path: 'test/fixtures/extracted-domain-lifecycle/scheduled-monitor-delivery-v1.json', bytes: 77, sha256: '0330d694f47f9c1941597402767e7db9a2170b4918da8b93b0c31c3bbda6da2c', version: SCHEDULED_MONITOR_DELIVERY_VERSION }],
    },
  ],
}));
