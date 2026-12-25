import {
  CAPABILITY_IDS,
  CLI_COMMAND_SEMANTICS,
  type CapabilityId,
  type CliCommand,
} from './cli-command-semantics.mts';
import { SCHEDULED_MONITOR_CYCLE_BUDGET } from './scheduled-monitor-bounds.mts';
import { INVESTIGATION_RUN_STATES } from './investigation-run.mts';

const CAPABILITY_MANIFEST_SCHEMA = 'whoisleuth.capability-manifest';
const CAPABILITY_MANIFEST_VERSION = 1 as const;
const MAX_CAPABILITY_MANIFEST_BYTES = 256 * 1024;

const EXECUTION_PLANES = Object.freeze([
  'browser_local',
  'hosted_bounded_passive',
  'local_cli_offline',
  'local_cli_network',
  'local_cli_authorised_active',
  'local_tool_offline',
  'local_tool_authorised_active',
  'optional_worker',
] as const);

const CAPABILITY_OUTCOME_STATES = Object.freeze([
  'complete',
  'partial',
  'blocked',
  'unsupported',
  'unavailable',
  'stale',
  'budget_exhausted',
] as const);

type ExecutionPlane = typeof EXECUTION_PLANES[number];
type CapabilityOutcomeState = typeof CAPABILITY_OUTCOME_STATES[number];
type CapabilityJob = 'investigate' | 'respond' | 'assure' | 'platform';
type CapabilityTrigger =
  | 'explicit_browser_action'
  | 'explicit_cli_command'
  | 'explicit_local_tool'
  | 'variant_specific'
  | 'authenticated_request'
  | 'derived_from_current_evidence'
  | 'derived_from_retained_evidence'
  | 'operator_schedule'
  | 'deployment_configuration';
type CapabilityNetworkMode =
  | 'none'
  | 'bounded_passive'
  | 'conditional_bounded_passive'
  | 'bounded_authorised_active';
type CapabilityDataClass =
  | 'none'
  | 'normalised_target'
  | 'normalised_registrable_domain'
  | 'registry_query'
  | 'whois_query'
  | 'dns_question'
  | 'public_ip_address'
  | 'homepage_request'
  | 'selected_url_request'
  | 'tls_handshake'
  | 'certificate_search_term'
  | 'selected_feed_search'
  | 'mail_transport_commands'
  | 'mta_sts_policy_request'
  | 'encrypted_compact_watchlist'
  | 'fixed_diagnostic_probe'
  | 'fixed_public_source_check'
  | 'operation_control_metadata'
  | 'admitted_resource_request'
  | 'monitor_alert_summary';
type CapabilityRecipientClass =
  | 'none'
  | 'registry_service'
  | 'dns_resolver'
  | 'target_public_service'
  | 'certificate_transparency_service'
  | 'configured_intelligence_provider'
  | 'selected_public_resolver'
  | 'selected_network_directory'
  | 'web_archive_service'
  | 'selected_mail_endpoint'
  | 'configured_worker_store'
  | 'configured_control_provider'
  | 'configured_alert_destination'
  | 'fixed_public_source_publisher';
type CapabilityRequestBudget =
  | 'none'
  | 'variant_specific'
  | 'registry_light'
  | 'registry_deep'
  | 'certificate_search'
  | 'posture_audit'
  | 'collector_specific'
  | 'authorised_dnssec'
  | 'authorised_mail_transport'
  | 'control_provider_specific'
  | 'worker_cycle'
  | 'authorised_rendered_capture'
  | 'workflow_step_specific';
type CapabilityResponseBudget =
  | 'none'
  | 'bounded_runtime_report'
  | 'collector_specific'
  | 'bounded_local_input'
  | 'bounded_portable_document'
  | 'bounded_rendered_capture'
  | 'bounded_compact_state';
type CapabilityConcurrency =
  | 'none'
  | 'registry_light'
  | 'registry_deep'
  | 'certificate_search'
  | 'posture_audit'
  | 'command_bounded'
  | 'single_capture'
  | 'worker_bounded';
type CapabilityCredentialModel =
  | 'none'
  | 'deployment_optional'
  | 'variant_specific'
  | 'required_public_trust_file'
  | 'optional_secret_passphrase_file'
  | 'required_secret_private_key_file'
  | 'optional_public_key_file'
  | 'worker_encryption_key';
type CapabilityRetention =
  | 'transient'
  | 'browser_deliberate'
  | 'local_output_deliberate'
  | 'worker_compact_encrypted'
  | 'control_only';
type CapabilityExport =
  | 'none'
  | 'deliberate_bounded'
  | 'metadata_only'
  | 'local_output';
type CapabilityScoringEffect =
  | 'none'
  | 'bounded_risk_input'
  | 'acquisition_only'
  | 'bounded_risk_and_acquisition_input';
type CapabilityAuthorisation =
  | 'explicit_action'
  | 'authenticated_request'
  | 'authenticated_explicit_action'
  | 'explicit_network_approval'
  | 'inherited_parent_action'
  | 'owned_or_authorised_acknowledgement'
  | 'authorised_capture_acknowledgement'
  | 'deployment_configuration'
  | 'worker_configuration';
type CapabilityCancellation =
  | 'not_applicable'
  | 'variant_specific'
  | 'client_stops_waiting'
  | 'cooperative'
  | 'step_stops_admission'
  | 'queue_stops_admission'
  | 'bounded_atomic';
type CapabilityPartialResults =
  | 'not_applicable'
  | 'variant_specific'
  | 'explicit_per_source'
  | 'explicit_per_item'
  | 'explicit_document'
  | 'explicit_step'
  | 'fail_closed'
  | 'all_or_nothing';
type LegacyCapabilityStatus = 'supported' | 'disabled' | 'unavailable' | 'local_only';
type LegacyCapabilityExecution = 'hosted' | 'browser' | 'worker';

type LegacyCapabilityProjection = Readonly<{
  status: LegacyCapabilityStatus;
  execution: LegacyCapabilityExecution;
  scanModes: readonly ('fast' | 'deep')[];
  reason?: string;
}>;

type OperationBudgetVariant = Readonly<{
  featureId: string;
  classId: 'registry_light' | 'registry_deep' | 'certificate_search' | 'posture_audit';
}>;

type WorkerCycleBudget = Readonly<{
  maxLookups: number;
  maxProcessedDeliveries: number;
  softCycleBudgetMs: number;
  minLookupWindowMs: number;
}>;

type RenderedCaptureBudget = Readonly<{
  maxRequests: number;
  maxHosts: number;
  maxUrlLength: number;
  maxTimeoutMs: number;
  maxResponseBytes: number;
  maxTransferBytes: number;
  maxManifestBytes: number;
  maxDomDigestBytes: number;
  maxScreenshotBytes: number;
  maxDomElements: number;
  maxDomProjectionCharacters: number;
  maxVisibleTextBytes: number;
}>;

type DistributedControlBudget = Readonly<{
  requestTimeoutMs: number;
  maxResponseBytes: number;
  providerUnavailableRetryAfterSeconds: number;
  maxRequestAttempts: number;
  automaticRetries: number;
  defaultLeaseTtlMs: number;
  minLeaseTtlMs: number;
  maxLeaseTtlMs: number;
  maxUsageCounter: number;
}>;

type CliExecutionVariant = Readonly<{
  id: string;
  planes: readonly ExecutionPlane[];
  trigger: CapabilityTrigger;
  networkMode: CapabilityNetworkMode;
  disclosedData: readonly CapabilityDataClass[];
  recipients: readonly CapabilityRecipientClass[];
  requestBudget: CapabilityRequestBudget;
  responseBudget: CapabilityResponseBudget;
  concurrency: CapabilityConcurrency;
  credentialModel: CapabilityCredentialModel;
  retention: CapabilityRetention;
  export: CapabilityExport;
  scoringEffect: CapabilityScoringEffect;
  authorisation: CapabilityAuthorisation;
  cancellation: CapabilityCancellation;
  partialResults: CapabilityPartialResults;
  outcomes: readonly CapabilityOutcomeState[];
  documentStates?: readonly string[];
}>;

type CapabilityDefinition = Readonly<{
  id: CapabilityId;
  title: string;
  job: CapabilityJob;
  planes: readonly ExecutionPlane[];
  trigger: CapabilityTrigger;
  networkMode: CapabilityNetworkMode;
  scanModes: readonly ('fast' | 'compact' | 'deep' | 'offline' | 'monitor' | 'active')[];
  disclosedData: readonly CapabilityDataClass[];
  recipients: readonly CapabilityRecipientClass[];
  requestBudget: CapabilityRequestBudget;
  responseBudget: CapabilityResponseBudget;
  concurrency: CapabilityConcurrency;
  credentialModel: CapabilityCredentialModel;
  retention: CapabilityRetention;
  export: CapabilityExport;
  scoringEffect: CapabilityScoringEffect;
  authorisation: CapabilityAuthorisation;
  cancellation: CapabilityCancellation;
  partialResults: CapabilityPartialResults;
  outcomes: readonly CapabilityOutcomeState[];
  documentStates?: readonly string[];
  privacyLimitations: readonly string[];
  featurePolicyId?: string;
  featurePolicyDependencies?: readonly string[];
  operationBudgetVariants?: readonly OperationBudgetVariant[];
  workerCycleBudget?: WorkerCycleBudget;
  renderedCaptureBudget?: RenderedCaptureBudget;
  distributedControlBudget?: DistributedControlBudget;
  legacyCapability?: LegacyCapabilityProjection;
}>;

type CapabilityManifest = Readonly<{
  schema: typeof CAPABILITY_MANIFEST_SCHEMA;
  version: typeof CAPABILITY_MANIFEST_VERSION;
  capabilities: readonly CapabilityDefinition[];
  cliOperations: readonly CliOperationDefinition[];
}>;

type CliOperationDefinition = Readonly<{
  recordId: `command.cli.${string}`;
  command: string;
  capabilityFamilyId: CapabilityId;
  collectionMode: 'offline' | 'network';
  planes: readonly ExecutionPlane[];
  trigger: CapabilityTrigger;
  networkMode: CapabilityNetworkMode;
  disclosedData: readonly CapabilityDataClass[];
  recipients: readonly CapabilityRecipientClass[];
  requestBudget: CapabilityRequestBudget;
  responseBudget: CapabilityResponseBudget;
  concurrency: CapabilityConcurrency;
  credentialModel: CapabilityCredentialModel;
  retention: CapabilityRetention;
  export: CapabilityExport;
  scoringEffect: CapabilityScoringEffect;
  authorisation: CapabilityAuthorisation;
  cancellation: CapabilityCancellation;
  partialResults: CapabilityPartialResults;
  outcomes: readonly CapabilityOutcomeState[];
  documentStates?: readonly string[];
  privacyLimitations: readonly string[];
  variants?: readonly CliExecutionVariant[];
}>;

const COMPLETE_OR_LIMITED = Object.freeze([
  'complete', 'partial', 'blocked', 'unsupported', 'unavailable', 'budget_exhausted',
] as const satisfies readonly CapabilityOutcomeState[]);
const LOCAL_OUTCOMES = Object.freeze([
  'complete', 'partial', 'blocked', 'unsupported', 'unavailable', 'stale',
] as const satisfies readonly CapabilityOutcomeState[]);
const STATIC_OUTCOMES = Object.freeze([
  'complete',
] as const satisfies readonly CapabilityOutcomeState[]);
const COMPLETE_OR_PARTIAL = Object.freeze([
  'complete', 'partial',
] as const satisfies readonly CapabilityOutcomeState[]);

type OfflineCliPolicy = Readonly<{
  kind: 'offline';
  cancellation: CapabilityCancellation;
  credentialModel: CapabilityCredentialModel;
  outcomes: readonly CapabilityOutcomeState[];
  partialResults: CapabilityPartialResults;
}>;
type CliOperationPolicy =
  | Readonly<{ kind: 'static' }>
  | OfflineCliPolicy
  | Readonly<{ kind: 'doctor' }>
  | Readonly<{ kind: 'lookup'; command: 'lookup' | 'bulk' | 'discover-scan' }>
  | Readonly<{ kind: 'monitor' }>
  | Readonly<{ kind: 'local_monitor' }>
  | Readonly<{ kind: 'ct_search' }>
  | Readonly<{ kind: 'posture' }>
  | Readonly<{ kind: 'resolver_comparison' }>
  | Readonly<{ kind: 'network_directory' }>
  | Readonly<{ kind: 'web_archive_history' }>
  | Readonly<{ kind: 'http' }>
  | Readonly<{ kind: 'tls' }>
  | Readonly<{ kind: 'dnssec_validate' }>
  | Readonly<{ kind: 'mail_transport' }>
  | Readonly<{ kind: 'workflow_run' }>
  | Readonly<{ kind: 'source_sync' }>;

function offlinePolicy(
  partialResults: CapabilityPartialResults,
  outcomes: readonly CapabilityOutcomeState[] = COMPLETE_OR_PARTIAL,
  credentialModel: CapabilityCredentialModel = 'none',
  cancellation: CapabilityCancellation = 'bounded_atomic',
): OfflineCliPolicy {
  return Object.freeze({ kind: 'offline', partialResults, outcomes, credentialModel, cancellation });
}

const OFFLINE_ALL_OR_NOTHING = offlinePolicy('all_or_nothing', STATIC_OUTCOMES);
const OFFLINE_PER_ITEM = offlinePolicy('explicit_per_item');
const OFFLINE_PER_SOURCE = offlinePolicy('explicit_per_source');
const OFFLINE_PASSPHRASE_DOCUMENT = offlinePolicy(
  'explicit_document', COMPLETE_OR_PARTIAL, 'optional_secret_passphrase_file',
);

const CLI_OPERATION_POLICY = Object.freeze({
  completion: Object.freeze({ kind: 'static' }),
  doctor: Object.freeze({ kind: 'doctor' }),
  commands: Object.freeze({ kind: 'static' }),
  manual: Object.freeze({ kind: 'static' }),
  sources: Object.freeze({ kind: 'source_sync' }),
  manifest: offlinePolicy('all_or_nothing', STATIC_OUTCOMES, 'optional_secret_passphrase_file'),
  'map-observations': OFFLINE_PER_ITEM,
  'oam-export': OFFLINE_PER_ITEM,
  lookup: Object.freeze({ kind: 'lookup', command: 'lookup' }),
  bulk: Object.freeze({ kind: 'lookup', command: 'bulk' }),
  'ct-search': Object.freeze({ kind: 'ct_search' }),
  'ct-intake': OFFLINE_PER_ITEM,
  discover: OFFLINE_PER_ITEM,
  'discover-scan': Object.freeze({ kind: 'lookup', command: 'discover-scan' }),
  posture: Object.freeze({ kind: 'posture' }),
  'resolver-compare': Object.freeze({ kind: 'resolver_comparison' }),
  'peeringdb-context': Object.freeze({ kind: 'network_directory' }),
  'archive-history': Object.freeze({ kind: 'web_archive_history' }),
  http: Object.freeze({ kind: 'http' }),
  tls: Object.freeze({ kind: 'tls' }),
  'dnssec-validate': Object.freeze({ kind: 'dnssec_validate' }),
  'mail-transport': Object.freeze({ kind: 'mail_transport' }),
  'registry-support': OFFLINE_ALL_OR_NOTHING,
  'registry-doctor': OFFLINE_PER_SOURCE,
  'registry-cohort': OFFLINE_PER_ITEM,
  'registrar-route': OFFLINE_ALL_OR_NOTHING,
  'registry-scaffold': offlinePolicy('all_or_nothing', STATIC_OUTCOMES, 'none', 'not_applicable'),
  'risk-calibrate': OFFLINE_ALL_OR_NOTHING,
  'lookalike-calibrate': OFFLINE_ALL_OR_NOTHING,
  'verify-artifact': OFFLINE_PASSPHRASE_DOCUMENT,
  'interchange-report': offlinePolicy(
    'explicit_document', ['complete', 'partial', 'unsupported', 'unavailable'], 'optional_secret_passphrase_file',
  ),
  'inspect-archive': offlinePolicy(
    'explicit_document', ['complete', 'partial', 'unavailable'], 'optional_secret_passphrase_file',
  ),
  'sign-artifact': offlinePolicy('all_or_nothing', STATIC_OUTCOMES, 'required_secret_private_key_file'),
  'verify-signature': offlinePolicy('explicit_document', ['complete', 'partial', 'unavailable'], 'optional_public_key_file'),
  'source-report': OFFLINE_PER_ITEM,
  compare: OFFLINE_PER_SOURCE,
  'page-compare': OFFLINE_PER_SOURCE,
  'mail-review': OFFLINE_PER_ITEM,
  'mail-headers': OFFLINE_PER_ITEM,
  'verify-dkim': OFFLINE_PER_ITEM,
  intake: OFFLINE_PER_ITEM,
  'review-evidence': offlinePolicy('explicit_document', ['complete', 'partial', 'blocked']),
  brief: OFFLINE_PER_SOURCE,
  case: OFFLINE_ALL_OR_NOTHING,
  'indicator-set': OFFLINE_ALL_OR_NOTHING,
  'case-pack': OFFLINE_ALL_OR_NOTHING,
  'domain-control': OFFLINE_PER_SOURCE,
  'monitor-once': Object.freeze({ kind: 'monitor' }),
  'monitor-tick': Object.freeze({ kind: 'local_monitor' }),
  'monitor-review': OFFLINE_ALL_OR_NOTHING,
  assurance: OFFLINE_PER_SOURCE,
  'change-packet': offlinePolicy('explicit_document', ['complete', 'partial', 'blocked']),
  'sharing-review': offlinePolicy('explicit_document', ['complete', 'partial', 'blocked']),
  'workflow-plan': offlinePolicy('all_or_nothing', STATIC_OUTCOMES, 'none', 'not_applicable'),
  'watchlist-review': OFFLINE_PER_ITEM,
  'domain-feed': offlinePolicy('explicit_per_item', COMPLETE_OR_PARTIAL, 'none', 'cooperative'),
  'workflow-run': Object.freeze({ kind: 'workflow_run' }),
  diff: OFFLINE_PER_SOURCE,
  view: OFFLINE_ALL_OR_NOTHING,
  'certificate-editions': OFFLINE_PER_SOURCE,
  mcp: OFFLINE_ALL_OR_NOTHING,
  reconcile: OFFLINE_PER_SOURCE,
  timeline: OFFLINE_PER_SOURCE,
  'prior-registration': OFFLINE_PER_SOURCE,
  export: OFFLINE_ALL_OR_NOTHING,
} as const satisfies Readonly<Record<CliCommand, CliOperationPolicy>>);

function freezeCapability(definition: CapabilityDefinition): CapabilityDefinition {
  return Object.freeze({
    ...definition,
    planes: Object.freeze([...definition.planes]),
    scanModes: Object.freeze([...definition.scanModes]),
    disclosedData: Object.freeze([...definition.disclosedData]),
    recipients: Object.freeze([...definition.recipients]),
    outcomes: Object.freeze([...definition.outcomes]),
    ...(definition.documentStates
      ? { documentStates: Object.freeze([...definition.documentStates]) }
      : {}),
    privacyLimitations: Object.freeze([...definition.privacyLimitations]),
    ...(definition.featurePolicyDependencies
      ? { featurePolicyDependencies: Object.freeze([...definition.featurePolicyDependencies]) }
      : {}),
    ...(definition.operationBudgetVariants
      ? {
          operationBudgetVariants: Object.freeze(definition.operationBudgetVariants.map((variant) => (
            Object.freeze({ ...variant })
          ))),
        }
      : {}),
    ...(definition.workerCycleBudget
      ? { workerCycleBudget: Object.freeze({ ...definition.workerCycleBudget }) }
      : {}),
    ...(definition.renderedCaptureBudget
      ? { renderedCaptureBudget: Object.freeze({ ...definition.renderedCaptureBudget }) }
      : {}),
    ...(definition.distributedControlBudget
      ? { distributedControlBudget: Object.freeze({ ...definition.distributedControlBudget }) }
      : {}),
    ...(definition.legacyCapability
      ? {
          legacyCapability: Object.freeze({
            ...definition.legacyCapability,
            scanModes: Object.freeze([...definition.legacyCapability.scanModes]),
          }),
        }
      : {}),
  });
}

const capabilities: readonly CapabilityDefinition[] = Object.freeze([
  freezeCapability({
    id: CAPABILITY_IDS.LOOKUP,
    title: 'Unified Lookup and bounded multi-target collection',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['fast', 'compact', 'deep', 'monitor'],
    disclosedData: ['normalised_target', 'registry_query', 'whois_query', 'dns_question', 'public_ip_address', 'homepage_request', 'selected_url_request', 'tls_handshake'],
    recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
    requestBudget: 'variant_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'variant_specific',
    partialResults: 'variant_specific',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Targets are disclosed only to the source families eligible for the selected mode.',
      'Fast, Compact, Deep and monitoring retain distinct request, evidence and storage boundaries.',
      'Only explicit selected-URL collection in a single full Deep Lookup sends a path and query; fragments are excluded.',
      'A source failure or omission remains explicit and never establishes absence or safety.',
    ],
    featurePolicyId: 'lookup',
    operationBudgetVariants: [
      { featureId: 'lookup_fast', classId: 'registry_light' },
      { featureId: 'lookup_deep', classId: 'registry_deep' },
      { featureId: 'bulk_fast', classId: 'registry_light' },
      { featureId: 'bulk_deep', classId: 'registry_deep' },
    ],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['fast', 'deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RDAP,
    title: 'RDAP registration and allocation evidence',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'bounded_passive',
    scanModes: ['fast', 'compact', 'deep', 'monitor'],
    disclosedData: ['normalised_target', 'registry_query'],
    recipients: ['registry_service'],
    requestBudget: 'registry_light',
    responseBudget: 'collector_specific',
    concurrency: 'registry_light',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Published registration and allocation data remains attributed to its RDAP service.',
      'Missing or redacted fields do not establish absence, ownership or operational control.',
    ],
    featurePolicyId: 'rdap',
    operationBudgetVariants: [{ featureId: 'rdap', classId: 'registry_light' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['fast', 'deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RDAP_NAMESERVER_SEARCH,
    title: 'Registry-scoped RDAP nameserver search',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_target', 'registry_query'],
    recipients: ['registry_service'],
    requestBudget: 'registry_light',
    responseBudget: 'collector_specific',
    concurrency: 'registry_light',
    credentialModel: 'none',
    retention: 'transient',
    export: 'none',
    scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'The query is limited to one selected registry and is not a global reverse-nameserver inventory.',
    ],
    featurePolicyId: 'rdap_nameserver_search',
    featurePolicyDependencies: ['rdap'],
    operationBudgetVariants: [{ featureId: 'rdap_nameserver_search', classId: 'registry_light' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: [] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.WHOIS,
    title: 'Referral-aware WHOIS publication evidence',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'bounded_passive',
    scanModes: ['deep', 'monitor'],
    disclosedData: ['normalised_target', 'whois_query'],
    recipients: ['registry_service'],
    requestBudget: 'registry_deep',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Registry and referral publications remain separately attributed and can disagree.',
      'Raw WHOIS payloads and expanded contact data are excluded from compact retention.',
    ],
    featurePolicyId: 'whois',
    operationBudgetVariants: [{ featureId: 'whois', classId: 'registry_deep' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.AVAILABILITY,
    title: 'Authority-aware registration availability',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['fast', 'compact', 'deep', 'monitor'],
    disclosedData: ['normalised_target', 'registry_query', 'dns_question'],
    recipients: ['registry_service', 'dns_resolver'],
    requestBudget: 'variant_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_light',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Authoritative registration publications take precedence. When they are inconclusive, positive authoritative DNS delegation can support registered status at medium confidence.',
      'Missing DNS never proves availability. Page, mail and heuristic evidence cannot decide registration existence.',
    ],
    featurePolicyId: 'availability',
    operationBudgetVariants: [
      { featureId: 'availability_fast', classId: 'registry_light' },
      { featureId: 'availability_deep', classId: 'registry_deep' },
    ],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['fast', 'deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.DOMAIN_EVIDENCE,
    title: 'Bounded domain evidence collection',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['fast', 'compact', 'deep', 'monitor'],
    disclosedData: ['normalised_target', 'dns_question', 'homepage_request', 'selected_url_request', 'tls_handshake'],
    recipients: ['dns_resolver', 'target_public_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Each source retains its own state, observation time, completeness and limitations.',
      'Fast and Compact never inherit the richer Deep request or storage contract.',
      'A URL path and query are sent only after separate selection in a full Deep Lookup.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.DNS_INTELLIGENCE,
    title: 'DNS intelligence',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'bounded_passive',
    scanModes: ['deep', 'monitor'],
    disclosedData: ['normalised_target', 'dns_question'],
    recipients: ['dns_resolver'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_input',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Resolver answers are point-in-time publications and do not prove provider ownership or control.',
    ],
    featurePolicyId: 'dns_intelligence',
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.WEBSITE_PROBE,
    title: 'Bounded homepage or selected static page evidence',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_target', 'dns_question', 'homepage_request', 'selected_url_request'],
    recipients: ['dns_resolver', 'target_public_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Static captured evidence is not a browser execution, vulnerability test or proof of page purpose.',
      'Selected-URL collection sends the path and query only after explicit selection; retained paths and page-derived text still require privacy review.',
      'Complete query-bearing URLs, cookies, credentials, scripts and raw page content are not retained.',
    ],
    featurePolicyId: 'website_probe',
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.TLS_INTELLIGENCE,
    title: 'Bounded TLS connection and certificate evidence',
    job: 'assure',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_target', 'dns_question', 'tls_handshake'],
    recipients: ['dns_resolver', 'target_public_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'PKIX, hostname, validity and connection states remain independent and point-in-time.',
      'A successful handshake is not a safety, ownership or intent verdict.',
    ],
    featurePolicyId: 'tls_intelligence',
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: ['deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.CERTIFICATE_TRANSPARENCY,
    title: 'Certificate Transparency search',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['certificate_search_term'],
    recipients: ['certificate_transparency_service'],
    requestBudget: 'certificate_search',
    responseBudget: 'collector_specific',
    concurrency: 'certificate_search',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Search results are lower-bound public log observations and do not prove current deployment or control.',
    ],
    featurePolicyId: 'certificate_transparency',
    operationBudgetVariants: [{ featureId: 'certificate_transparency', classId: 'certificate_search' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: [] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.SECURITY_TXT,
    title: 'Optional security.txt collection',
    job: 'respond',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_target', 'dns_question', 'homepage_request'],
    recipients: ['dns_resolver', 'target_public_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Publication is a source-attributed contact route, not proof that it is monitored or appropriate.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.EXTERNAL_INTELLIGENCE,
    title: 'Selected optional intelligence providers',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_registrable_domain'],
    recipients: ['configured_intelligence_provider'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'deployment_optional',
    retention: 'transient',
    export: 'none',
    scoringEffect: 'bounded_risk_input',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Optional providers remain off unless configured and selected for one Deep Lookup.',
      'A provider report or miss remains attributed and is not proof of maliciousness, safety or absence.',
    ],
  }),
  ...([
    [CAPABILITY_IDS.URLSCAN_SEARCH, 'Archived public scan verdict search', 'Archived scan history is searched without submitting a new scan.', 'Archived URLscan verdict search is not configured.'],
    [CAPABILITY_IDS.URLHAUS_HOST, 'Archived malware-host search', 'One exact host search is performed without submitting a URL, file or report.', 'Malware-host intelligence is not configured.'],
    [CAPABILITY_IDS.THREATFOX_DOMAIN_IOC, 'Retained malware-indicator search', 'One exact retained-indicator search is performed without submitting an indicator or sample.', 'Malware-IOC intelligence is not configured.'],
  ] as const).map(([id, title, limitation, reason]) => freezeCapability({
    id,
    title,
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_registrable_domain'],
    recipients: ['configured_intelligence_provider'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'deployment_optional',
    retention: 'transient',
    export: 'none',
    scoringEffect: 'bounded_risk_input',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [limitation],
    legacyCapability: { status: 'unavailable', execution: 'hosted', scanModes: ['deep'], reason },
  })),
  freezeCapability({
    id: CAPABILITY_IDS.DOMAIN_FEED_SEARCH,
    title: 'Optional cached domain-feed search',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: [],
    disclosedData: ['selected_feed_search'],
    recipients: ['configured_intelligence_provider'],
    requestBudget: 'certificate_search',
    responseBudget: 'bounded_runtime_report',
    concurrency: 'certificate_search',
    credentialModel: 'deployment_optional',
    retention: 'browser_deliberate',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'cooperative',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Disabled until operator configuration. Only explicit feed identifiers, exact hosts and literal terms are sent to the configured cache service; Brand and Case identities stay local.',
      'Queries do not contact candidate targets or enable monitoring. The service retains public feed snapshots, not search terms; refresh requests to fixed publishers contain no analyst selection.',
      'Manual browser and CLI file review remains available without this connection. Feed membership, file freshness and per-host observation times are separate; inclusion changes no score or availability decision.',
    ],
    operationBudgetVariants: [{ featureId: 'domain_feed_search', classId: 'certificate_search' }],
    legacyCapability: { status: 'disabled', execution: 'hosted', scanModes: [], reason: 'Optional domain feed service is not enabled for this deployment.' },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.REGISTRAR_RDAP,
    title: 'Eligible registrar RDAP follow-up',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_registrable_domain', 'registry_query'],
    recipients: ['registry_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'At most one eligible registry-advertised HTTPS service is followed and it never overwrites registry evidence.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.NETWORK_CONTEXT,
    title: 'Observed endpoint network context',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['public_ip_address', 'registry_query'],
    recipients: ['registry_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'One observed public endpoint does not establish an origin host, hosting control or ownership.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.REVERSE_DNS,
    title: 'Public-address reverse DNS',
    job: 'investigate',
    planes: ['hosted_bounded_passive'],
    trigger: 'authenticated_request',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['public_ip_address', 'dns_question'],
    recipients: ['dns_resolver'],
    requestBudget: 'collector_specific',
    responseBudget: 'collector_specific',
    concurrency: 'registry_deep',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_request',
    cancellation: 'bounded_atomic',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'PTR names are publisher-controlled context and do not prove ownership or service identity.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.NETWORK_DIRECTORY, title: 'Selected network directory', job: 'investigate',
    planes: ['local_cli_network'], trigger: 'explicit_cli_command', networkMode: 'bounded_passive', scanModes: [],
    disclosedData: ['normalised_target'], recipients: ['selected_network_directory'], requestBudget: 'collector_specific',
    responseBudget: 'collector_specific', concurrency: 'command_bounded', credentialModel: 'none', retention: 'transient', export: 'none',
    scoringEffect: 'none', authorisation: 'explicit_network_approval', cancellation: 'cooperative', partialResults: 'explicit_document', outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: ['One explicit ASN and minimal fields are sent to the fixed community-maintained directory. No contacts, bulk fetching, retries, cache, export file or hosted redistribution.',
      'The operator must acknowledge permitted operational use or existing provider permission. Membership and missing entries do not establish ownership, reachability or reputation.'],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.DOMAIN_POSTURE,
    title: 'Owned-domain posture review',
    job: 'assure',
    planes: ['hosted_bounded_passive'],
    trigger: 'explicit_browser_action',
    networkMode: 'bounded_passive',
    scanModes: ['deep'],
    disclosedData: ['normalised_target', 'registry_query', 'dns_question', 'mta_sts_policy_request'],
    recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
    requestBudget: 'posture_audit',
    responseBudget: 'collector_specific',
    concurrency: 'posture_audit',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Posture findings describe bounded public registry, DNS and MTA-STS publication evidence and never change configuration.',
      'Inherited DMARC and direct parent delegation require a separate opt-in: up to 32 additional TXT questions within ten seconds cover ancestor policies, reporting-destination boundaries and authorisation. One parent NS discovery and A/AAAA discovery for at most two parent servers precede one pinned public-address DNS/TCP question per server. No messages are sent; recursive policy and direct referral observations remain separate.',
    ],
    featurePolicyId: 'domain_posture',
    featurePolicyDependencies: ['dns_intelligence'],
    operationBudgetVariants: [{ featureId: 'domain_posture', classId: 'posture_audit' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: [] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RESOLVER_COMPARISON,
    title: 'Selected resolver comparison', job: 'assure',
    planes: ['hosted_bounded_passive'], trigger: 'explicit_browser_action', networkMode: 'bounded_passive', scanModes: ['deep'],
    disclosedData: ['normalised_target', 'dns_question'], recipients: ['selected_public_resolver'],
    requestBudget: 'posture_audit', responseBudget: 'collector_specific', concurrency: 'posture_audit',
    credentialModel: 'none', retention: 'transient', export: 'none', scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action', cancellation: 'client_stops_waiting', partialResults: 'explicit_per_source', outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: ['Explicitly selected HTTPS resolvers receive the hostname and A/AAAA questions. Four requests maximum; normal Lookup, Bulk and monitoring do not invoke this action.',
      'Resolver agreement is not authoritative truth or local DNSSEC validation. Provider retention policies apply.',
      'Off unless the deployment operator explicitly enables it; the emergency switch still disables it.'],
    featurePolicyId: 'resolver_comparison', featurePolicyDependencies: ['dns_intelligence'],
    operationBudgetVariants: [{ featureId: 'resolver_comparison', classId: 'posture_audit' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: [] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.WEB_ARCHIVE_HISTORY,
    title: 'Web archive history', job: 'investigate',
    planes: ['hosted_bounded_passive'], trigger: 'explicit_browser_action', networkMode: 'bounded_passive', scanModes: ['deep'],
    disclosedData: ['normalised_target'], recipients: ['web_archive_service'],
    requestBudget: 'certificate_search', responseBudget: 'collector_specific', concurrency: 'certificate_search',
    credentialModel: 'none', retention: 'transient', export: 'none', scoringEffect: 'none',
    authorisation: 'authenticated_explicit_action', cancellation: 'client_stops_waiting', partialResults: 'explicit_per_source', outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: ['The Internet Archive receives the registrable domain in two requests for its earliest and latest homepage captures. No page content, retries or automatic invocation by Lookup, Bulk or monitoring.',
      'Captures show when the archive recorded the homepage, not ownership or continuous operation. The archive\u2019s own terms and privacy policy apply.',
      'Off unless the deployment operator explicitly enables it; the emergency switch still disables it.'],
    featurePolicyId: 'web_archive_history',
    operationBudgetVariants: [{ featureId: 'web_archive_history', classId: 'certificate_search' }],
    legacyCapability: { status: 'supported', execution: 'hosted', scanModes: [] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.DNSSEC_VALIDATION,
    title: 'Explicit DNSSEC validation',
    job: 'assure',
    planes: ['local_cli_authorised_active'],
    trigger: 'explicit_cli_command',
    networkMode: 'bounded_authorised_active',
    scanModes: ['active'],
    disclosedData: ['normalised_target', 'dns_question'],
    recipients: ['selected_public_resolver'],
    requestBudget: 'authorised_dnssec',
    responseBudget: 'collector_specific',
    concurrency: 'command_bounded',
    credentialModel: 'required_public_trust_file',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'owned_or_authorised_acknowledgement',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_document',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'The selected resolver receives the bounded DNS questions for this explicitly authorised run.',
      'DNSSEC assurance remains separate from routing, DANE, PKIX and ownership claims.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.MAIL_TRANSPORT_REVIEW,
    title: 'Explicit mail transport review',
    job: 'assure',
    planes: ['local_cli_authorised_active'],
    trigger: 'explicit_cli_command',
    networkMode: 'bounded_authorised_active',
    scanModes: ['active'],
    disclosedData: ['normalised_target', 'dns_question', 'mail_transport_commands', 'tls_handshake'],
    recipients: ['selected_public_resolver', 'selected_mail_endpoint'],
    requestBudget: 'authorised_mail_transport',
    responseBudget: 'collector_specific',
    concurrency: 'command_bounded',
    credentialModel: 'required_public_trust_file',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'owned_or_authorised_acknowledgement',
    cancellation: 'client_stops_waiting',
    partialResults: 'explicit_per_source',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'The action never sends mail, authenticates, tests relay, enumerates recipients or retries automatically.',
      'DNSSEC, TLSA, DANE, PKIX, STARTTLS and SMTP states remain independently attributed.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RENDERED_WEB_CAPTURE,
    title: 'Explicit local rendered web capture',
    job: 'investigate',
    planes: ['local_tool_authorised_active'],
    trigger: 'explicit_local_tool',
    networkMode: 'bounded_authorised_active',
    scanModes: ['active'],
    disclosedData: ['admitted_resource_request', 'dns_question'],
    recipients: ['target_public_service', 'dns_resolver'],
    requestBudget: 'authorised_rendered_capture',
    responseBudget: 'bounded_rendered_capture',
    concurrency: 'single_capture',
    credentialModel: 'none',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'authorised_capture_acknowledgement',
    cancellation: 'cooperative',
    partialResults: 'explicit_document',
    outcomes: ['complete', 'partial', 'blocked', 'unavailable', 'budget_exhausted'],
    privacyLimitations: [
      'Each admitted resource request discloses its exact URL, including path and query, its GET or HEAD method, and ordinary allowlisted request headers to that public resource endpoint; DNS questions are disclosed to the configured resolver.',
      'Structured outputs exclude request paths, queries, headers and bodies, but the control-sanitised page title and screenshot retain page-controlled content that may reproduce a path or query.',
      'Rendered capture executes page JavaScript and remains separate from hosted Lookup and the distributable CLI.',
      'An optional local plan selects up to four subsequent URLs in fresh pages within the same total collection bounds; declared selection steps do not establish clicks, form submission or a redirect chain.',
    ],
    renderedCaptureBudget: {
      maxRequests: 100,
      maxHosts: 30,
      maxUrlLength: 2_048,
      maxTimeoutMs: 30_000,
      maxResponseBytes: 4 * 1024 * 1024,
      maxTransferBytes: 24 * 1024 * 1024,
      maxManifestBytes: 1024 * 1024,
      maxDomDigestBytes: 1024 * 1024,
      maxScreenshotBytes: 10 * 1024 * 1024,
      maxDomElements: 20_000,
      maxDomProjectionCharacters: 256 * 1024,
      maxVisibleTextBytes: 256 * 1024,
    },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RENDERED_CAPTURE_COMPARISON,
    title: 'Offline rendered capture comparison',
    job: 'investigate',
    planes: ['local_tool_offline'],
    trigger: 'explicit_local_tool',
    networkMode: 'none',
    scanModes: ['offline'],
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'bounded_local_input',
    concurrency: 'none',
    credentialModel: 'none',
    retention: 'transient',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'not_applicable',
    partialResults: 'explicit_document',
    outcomes: ['complete', 'partial', 'blocked', 'unsupported', 'unavailable'],
    privacyLimitations: [
      'The comparator reads only two selected bounded local capture sets and makes no network request.',
      'It reports independent verified components and never emits a combined similarity, intent or maliciousness score.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.IDN_CONFUSABLES,
    title: 'Browser-local IDN and confusable analysis',
    job: 'investigate',
    planes: ['browser_local'],
    trigger: 'derived_from_current_evidence',
    networkMode: 'none',
    scanModes: ['fast', 'deep', 'offline'],
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'none',
    concurrency: 'none',
    credentialModel: 'none',
    retention: 'transient',
    export: 'deliberate_bounded',
    scoringEffect: 'bounded_risk_input',
    authorisation: 'inherited_parent_action',
    cancellation: 'not_applicable',
    partialResults: 'explicit_document',
    outcomes: LOCAL_OUTCOMES,
    privacyLimitations: [
      'Local string similarity and script analysis do not establish impersonation, intent or maliciousness.',
    ],
    legacyCapability: { status: 'local_only', execution: 'browser', scanModes: ['fast', 'deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.ANALYST_CASES,
    title: 'Saved analyst Cases and Review Item lifecycle',
    job: 'respond',
    planes: ['browser_local'],
    trigger: 'explicit_browser_action',
    networkMode: 'none',
    scanModes: ['offline'],
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'bounded_local_input',
    concurrency: 'none',
    credentialModel: 'none',
    retention: 'browser_deliberate',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'not_applicable',
    partialResults: 'explicit_document',
    outcomes: LOCAL_OUTCOMES,
    privacyLimitations: [
      'Cases and Review Items remain in the selected workspace unless deliberately exported: the current browser profile for the browser deployment, or the selected filesystem folder in the standalone local application.',
      'Review decisions retain stable subject identity, the reviewed material fingerprint, rationale, timestamps, expiry and bounded associations; current titles, evidence summaries and source values remain derived.',
      'Analyst assertions, response actions and Review Item lifecycle decisions never rewrite their source evidence or start collection, reporting, monitoring or enforcement.',
      'Missing, partial, stale, truncated or unavailable evidence cannot resolve a Review Item; changed material evidence and expired decisions return it to review.',
    ],
    legacyCapability: { status: 'local_only', execution: 'browser', scanModes: [] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.WATCHLISTS,
    title: 'Saved watchlists and monitoring views',
    job: 'assure',
    planes: ['browser_local'],
    trigger: 'explicit_browser_action',
    networkMode: 'none',
    scanModes: ['fast', 'deep', 'offline', 'monitor'],
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'bounded_local_input',
    concurrency: 'none',
    credentialModel: 'none',
    retention: 'browser_deliberate',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'not_applicable',
    partialResults: 'explicit_per_source',
    outcomes: LOCAL_OUTCOMES,
    privacyLimitations: [
      'Saved monitoring state is not refreshed automatically unless a separately configured worker is used.',
      'A recorded change, its earlier value and up to four later values stay in the watchlist until they are reviewed or the domain or list is removed. A review states only that someone looked at the change.',
    ],
    legacyCapability: { status: 'local_only', execution: 'browser', scanModes: ['fast', 'deep'] },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.OFFLINE_REVIEW,
    title: 'Bounded local CLI review and derivation',
    job: 'investigate',
    planes: ['local_cli_offline'],
    trigger: 'explicit_cli_command',
    networkMode: 'none',
    scanModes: ['offline'],
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'bounded_local_input',
    concurrency: 'none',
    credentialModel: 'none',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'variant_specific',
    partialResults: 'variant_specific',
    outcomes: LOCAL_OUTCOMES,
    privacyLimitations: [
      'Offline commands read only selected bounded local inputs and make no network request.',
      'Generated output remains under the operator\'s local retention and deletion control.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.PORTABLE_EVIDENCE,
    title: 'Portable evidence, verification and reviewed hand-off',
    job: 'assure',
    planes: ['browser_local', 'local_cli_offline'],
    trigger: 'variant_specific',
    networkMode: 'none',
    scanModes: ['offline'],
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'bounded_portable_document',
    concurrency: 'none',
    credentialModel: 'variant_specific',
    retention: 'local_output_deliberate',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'variant_specific',
    partialResults: 'variant_specific',
    outcomes: LOCAL_OUTCOMES,
    privacyLimitations: [
      'Integrity, structure, signature and content assurance remain separate checks.',
      'Browser exports require an explicit browser action; CLI exports, verification and review require an explicit CLI command.',
      'Sharing a generated artefact is a deliberate action outside the collection runtime.',
      'Evidence packages retain selected JSON, screenshots and opaque file bytes unchanged, without redaction. Whole-package encryption is optional; ordinary ZIPs and folders remain unencrypted. Review uploads nothing and changes no saved records; workspace import requires a separate preview and confirmation.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RUNTIME_DIAGNOSTICS,
    title: 'CLI runtime diagnostics',
    job: 'platform',
    planes: ['local_cli_offline', 'local_cli_network'],
    trigger: 'explicit_cli_command',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['offline'],
    disclosedData: ['fixed_diagnostic_probe'],
    recipients: ['dns_resolver', 'target_public_service', 'registry_service'],
    requestBudget: 'collector_specific',
    responseBudget: 'bounded_runtime_report',
    concurrency: 'command_bounded',
    credentialModel: 'none',
    retention: 'local_output_deliberate',
    export: 'metadata_only',
    scoringEffect: 'none',
    authorisation: 'explicit_network_approval',
    cancellation: 'variant_specific',
    partialResults: 'variant_specific',
    outcomes: COMPLETE_OR_LIMITED,
    privacyLimitations: [
      'Network diagnostics run only with the explicit network option and use fixed diagnostic targets.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.RETAINED_SOURCE_SYNC,
    title: 'Bounded public source editions',
    job: 'platform',
    planes: ['local_cli_network', 'hosted_bounded_passive', 'optional_worker'],
    trigger: 'variant_specific',
    networkMode: 'conditional_bounded_passive',
    scanModes: [],
    disclosedData: ['fixed_public_source_check'],
    recipients: ['fixed_public_source_publisher', 'configured_worker_store'],
    requestBudget: 'collector_specific',
    responseBudget: 'bounded_portable_document',
    concurrency: 'command_bounded',
    credentialModel: 'variant_specific',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'cooperative',
    partialResults: 'fail_closed',
    outcomes: ['complete', 'blocked', 'unavailable', 'stale'],
    privacyLimitations: [
      'Refreshes use fixed publishers and do not receive investigation targets, evidence or workspace data.',
      'An explicitly configured hosted worker retains public candidates, controls and active editions separately. The campaign reader is authenticated and reads one fixed active slot without fetching from publishers.',
      'The CLI writes only the selected local cache or review file and does not install a schedule. Explicit Lookup cache selection does not contact the publisher.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.WORKFLOW_EXECUTION,
    title: 'Approved local CLI workflow execution',
    job: 'investigate',
    planes: ['local_cli_offline', 'local_cli_network'],
    trigger: 'explicit_cli_command',
    networkMode: 'conditional_bounded_passive',
    scanModes: ['offline', 'fast', 'deep'],
    disclosedData: ['normalised_target', 'registry_query', 'whois_query', 'dns_question', 'public_ip_address', 'homepage_request', 'tls_handshake', 'mta_sts_policy_request'],
    recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
    requestBudget: 'variant_specific',
    responseBudget: 'bounded_local_input',
    concurrency: 'command_bounded',
    credentialModel: 'none',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'none',
    authorisation: 'explicit_network_approval',
    cancellation: 'step_stops_admission',
    partialResults: 'explicit_step',
    outcomes: ['complete', 'partial', 'blocked'],
    documentStates: INVESTIGATION_RUN_STATES,
    privacyLimitations: [
      'Only installed fixed-recipe steps can run, and each network invocation requires explicit approval.',
      'Analyst-selection placeholders pause without interpretation or collection.',
    ],
  }),
  freezeCapability({
    id: CAPABILITY_IDS.SCHEDULED_MONITORING,
    title: 'Optional scheduled monitoring worker',
    job: 'assure',
    planes: ['optional_worker'],
    trigger: 'operator_schedule',
    networkMode: 'bounded_passive',
    scanModes: ['fast', 'compact', 'monitor'],
    disclosedData: ['normalised_target', 'registry_query', 'dns_question', 'encrypted_compact_watchlist', 'monitor_alert_summary'],
    recipients: ['registry_service', 'dns_resolver', 'configured_worker_store', 'configured_alert_destination'],
    requestBudget: 'worker_cycle',
    responseBudget: 'bounded_compact_state',
    concurrency: 'worker_bounded',
    credentialModel: 'worker_encryption_key',
    retention: 'worker_compact_encrypted',
    export: 'deliberate_bounded',
    scoringEffect: 'none',
    authorisation: 'worker_configuration',
    cancellation: 'queue_stops_admission',
    partialResults: 'explicit_per_source',
    outcomes: ['complete', 'partial', 'blocked', 'unavailable', 'budget_exhausted'],
    privacyLimitations: [
      'The worker retains only the documented compact encrypted projection and is not general evidence custody.',
      'Recorded changes stay in that projection until they are reviewed or the domain or list is removed. One shared review applies to everyone signed in to the deployment and does not name its author.',
      'Disabling collection does not delete retained ciphertext; deletion remains deliberate.',
      'An optional operator-configured alert receives only a generated watchlist ID, run status, change count and check time with fixed schema and explanation. Names, domains and evidence are excluded; delivery stops with the monitoring cycle.',
    ],
    workerCycleBudget: SCHEDULED_MONITOR_CYCLE_BUDGET,
    legacyCapability: {
      status: 'unavailable', execution: 'worker', scanModes: ['fast'],
      reason: 'Scheduled monitoring is not configured.',
    },
  }),
  freezeCapability({
    id: CAPABILITY_IDS.DISTRIBUTED_BUDGETS,
    title: 'Optional distributed operation budgets',
    job: 'platform',
    planes: ['hosted_bounded_passive'],
    trigger: 'deployment_configuration',
    networkMode: 'conditional_bounded_passive',
    scanModes: [],
    disclosedData: ['operation_control_metadata'],
    recipients: ['configured_control_provider'],
    requestBudget: 'control_provider_specific',
    responseBudget: 'bounded_runtime_report',
    concurrency: 'none',
    credentialModel: 'deployment_optional',
    retention: 'control_only',
    export: 'metadata_only',
    scoringEffect: 'none',
    authorisation: 'deployment_configuration',
    cancellation: 'not_applicable',
    partialResults: 'fail_closed',
    outcomes: ['complete', 'budget_exhausted', 'unavailable'],
    privacyLimitations: [
      'Budget records contain operation classes and bounded counters, not targets or evidence contents.',
      'Unavailable distributed controls make configured network-heavy operations fail closed.',
    ],
    distributedControlBudget: {
      requestTimeoutMs: 4_000,
      maxResponseBytes: 16 * 1024,
      providerUnavailableRetryAfterSeconds: 5,
      maxRequestAttempts: 1,
      automaticRetries: 0,
      defaultLeaseTtlMs: 5 * 60 * 1000,
      minLeaseTtlMs: 30_000,
      maxLeaseTtlMs: 15 * 60 * 1000,
      maxUsageCounter: 1_000_000_000,
    },
    legacyCapability: {
      status: 'unavailable', execution: 'hosted', scanModes: [],
      reason: 'Distributed counters are not configured.',
    },
  }),
]);

const CLI_CAPABILITY_BINDINGS = Object.freeze(Object.fromEntries(
  Object.entries(CLI_COMMAND_SEMANTICS).map(([command, semantic]) => [
    command,
    semantic.capabilityFamilyId,
  ]),
)) as Readonly<Record<keyof typeof CLI_COMMAND_SEMANTICS, CapabilityId>>;

const CAPABILITY_SOURCE_ALIASES = Object.freeze({
  malware_host_intelligence: CAPABILITY_IDS.URLHAUS_HOST,
  malware_ioc_intelligence: CAPABILITY_IDS.THREATFOX_DOMAIN_IOC,
} as const satisfies Readonly<Record<string, CapabilityId>>);

function freezeCliOperation(definition: CliOperationDefinition): CliOperationDefinition {
  return Object.freeze({
    ...definition,
    planes: Object.freeze([...definition.planes]),
    disclosedData: Object.freeze([...definition.disclosedData]),
    recipients: Object.freeze([...definition.recipients]),
    outcomes: Object.freeze([...definition.outcomes]),
    ...(definition.documentStates
      ? { documentStates: Object.freeze([...definition.documentStates]) }
      : {}),
    privacyLimitations: Object.freeze([...definition.privacyLimitations]),
    ...(definition.variants
      ? {
          variants: Object.freeze(definition.variants.map((variant) => Object.freeze({
            ...variant,
            planes: Object.freeze([...variant.planes]),
            disclosedData: Object.freeze([...variant.disclosedData]),
            recipients: Object.freeze([...variant.recipients]),
            outcomes: Object.freeze([...variant.outcomes]),
            ...(variant.documentStates
              ? { documentStates: Object.freeze([...variant.documentStates]) }
              : {}),
          }))),
        }
      : {}),
  });
}

function offlineCliOperation(
  command: CliCommand,
  capabilityId: CapabilityId,
  policy: Readonly<{ kind: 'static' }> | OfflineCliPolicy,
): CliOperationDefinition {
  if (policy.kind === 'static') {
    return freezeCliOperation({
      recordId: `command.cli.${command}`,
      command,
      capabilityFamilyId: capabilityId,
      collectionMode: 'offline',
      planes: ['local_cli_offline'],
      trigger: 'explicit_cli_command',
      networkMode: 'none',
      disclosedData: ['none'],
      recipients: ['none'],
      requestBudget: 'none',
      responseBudget: 'bounded_runtime_report',
      concurrency: 'none',
      credentialModel: 'none',
      retention: 'local_output_deliberate',
      export: 'metadata_only',
      scoringEffect: 'none',
      authorisation: 'explicit_action',
      cancellation: 'not_applicable',
      partialResults: 'all_or_nothing',
      outcomes: STATIC_OUTCOMES,
      privacyLimitations: [
        'The command emits fixed installed metadata and makes no network request or local evidence read.',
      ],
    });
  }
  const portable = capabilityId === CAPABILITY_IDS.PORTABLE_EVIDENCE;
  return freezeCliOperation({
    recordId: `command.cli.${command}`,
    command,
    capabilityFamilyId: capabilityId,
    collectionMode: 'offline',
    planes: ['local_cli_offline'],
    trigger: 'explicit_cli_command',
    networkMode: 'none',
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: portable ? 'bounded_portable_document' : 'bounded_local_input',
    concurrency: 'none',
    credentialModel: policy.credentialModel,
    retention: 'local_output_deliberate',
    export: portable ? 'deliberate_bounded' : 'local_output',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: policy.cancellation,
    partialResults: policy.partialResults,
    outcomes: policy.outcomes,
    privacyLimitations: [
      'The command reads only selected bounded local input and makes no network request.',
      'Output remains under the operator\'s local retention and deletion control.',
    ],
  });
}

function passiveCliOperation(
  command: string,
  capabilityId: CapabilityId,
  options: Readonly<{
    recipients: readonly CapabilityRecipientClass[];
    scoringEffect?: CapabilityScoringEffect;
    networkMode?: CapabilityNetworkMode;
    planes?: readonly ExecutionPlane[];
    authorisation?: CapabilityAuthorisation;
    requestBudget?: CapabilityRequestBudget;
    responseBudget?: CapabilityResponseBudget;
    credentialModel?: CapabilityCredentialModel;
    export?: CapabilityExport;
    cancellation?: CapabilityCancellation;
    partialResults?: CapabilityPartialResults;
    outcomes?: readonly CapabilityOutcomeState[];
    documentStates?: readonly string[];
    privacyLimitations: readonly string[];
  } & (
    | { variants: readonly CliExecutionVariant[]; disclosedData?: never }
    | { variants?: undefined; disclosedData: readonly CapabilityDataClass[] }
  )>,
): CliOperationDefinition {
  const disclosures = options.variants
    ? [...new Set(options.variants.flatMap(variant => variant.disclosedData))]
    : options.disclosedData;
  return freezeCliOperation({
    recordId: `command.cli.${command}`,
    command,
    capabilityFamilyId: capabilityId,
    collectionMode: 'network',
    planes: options.planes ?? ['local_cli_network'],
    trigger: 'explicit_cli_command',
    networkMode: options.networkMode ?? 'bounded_passive',
    disclosedData: disclosures.length > 1 ? disclosures.filter(value => value !== 'none') : disclosures,
    recipients: options.recipients,
    requestBudget: options.requestBudget ?? 'collector_specific',
    responseBudget: options.responseBudget ?? 'collector_specific',
    concurrency: 'command_bounded',
    credentialModel: options.credentialModel ?? 'none',
    retention: 'local_output_deliberate',
    export: options.export ?? 'local_output',
    scoringEffect: options.scoringEffect ?? 'none',
    authorisation: options.authorisation ?? 'explicit_action',
    cancellation: options.cancellation ?? 'client_stops_waiting',
    partialResults: options.partialResults ?? 'explicit_per_source',
    outcomes: options.outcomes ?? COMPLETE_OR_PARTIAL,
    ...(options.documentStates ? { documentStates: options.documentStates } : {}),
    privacyLimitations: options.privacyLimitations,
    ...(options.variants ? { variants: options.variants } : {}),
  });
}

function lookupCliVariants(command: 'lookup' | 'bulk' | 'discover-scan'): readonly CliExecutionVariant[] {
  const cancellation: CapabilityCancellation = command === 'lookup'
    ? 'client_stops_waiting'
    : 'queue_stops_admission';
  const plan = (mode: 'fast' | 'deep'): CliExecutionVariant => ({
    id: `plan_${mode}`,
    planes: ['local_cli_offline'],
    trigger: 'explicit_cli_command',
    networkMode: 'none',
    disclosedData: ['none'],
    recipients: ['none'],
    requestBudget: 'none',
    responseBudget: 'bounded_runtime_report',
    concurrency: 'none',
    credentialModel: 'none',
    retention: 'local_output_deliberate',
    export: 'metadata_only',
    scoringEffect: 'none',
    authorisation: 'explicit_action',
    cancellation: 'bounded_atomic',
    partialResults: 'all_or_nothing',
    outcomes: STATIC_OUTCOMES,
  });
  const collect = (mode: 'fast' | 'deep'): CliExecutionVariant => ({
    id: `collect_${mode}`,
    planes: ['local_cli_network'],
    trigger: 'explicit_cli_command',
    networkMode: 'bounded_passive',
    disclosedData: mode === 'fast'
      ? ['normalised_target', 'registry_query', 'dns_question']
      : [
          'normalised_target', 'registry_query', 'whois_query', 'dns_question',
          'homepage_request', 'tls_handshake',
          ...(command === 'lookup' ? ['public_ip_address' as const, 'selected_url_request' as const] : []),
        ],
    recipients: mode === 'fast'
      ? ['registry_service', 'dns_resolver']
      : ['registry_service', 'dns_resolver', 'target_public_service'],
    requestBudget: mode === 'fast' ? 'registry_light' : 'registry_deep',
    responseBudget: 'collector_specific',
    concurrency: 'command_bounded',
    credentialModel: 'none',
    retention: 'local_output_deliberate',
    export: 'local_output',
    scoringEffect: 'bounded_risk_and_acquisition_input',
    authorisation: 'explicit_action',
    cancellation,
    partialResults: command === 'lookup' ? 'explicit_per_source' : 'explicit_per_item',
    outcomes: COMPLETE_OR_PARTIAL,
  });
  return [plan('fast'), plan('deep'), collect('fast'), collect('deep')];
}

function cliOperation(command: CliCommand, capabilityId: CapabilityId): CliOperationDefinition {
  const policy = CLI_OPERATION_POLICY[command];
  if (policy.kind === 'static' || policy.kind === 'offline') {
    return offlineCliOperation(command, capabilityId, policy);
  }
  if (policy.kind === 'doctor') {
    return passiveCliOperation(command, capabilityId, {
      planes: ['local_cli_offline', 'local_cli_network'],
      networkMode: 'conditional_bounded_passive',
      recipients: ['dns_resolver', 'target_public_service', 'registry_service'],
      requestBudget: 'variant_specific',
      responseBudget: 'bounded_runtime_report',
      export: 'metadata_only',
      authorisation: 'explicit_network_approval',
      variants: [
        {
          id: 'default_local',
          planes: ['local_cli_offline'],
          trigger: 'explicit_cli_command',
          networkMode: 'none',
          disclosedData: ['none'],
          recipients: ['none'],
          requestBudget: 'none',
          responseBudget: 'bounded_runtime_report',
          concurrency: 'none',
          credentialModel: 'none',
          retention: 'local_output_deliberate',
          export: 'metadata_only',
          scoringEffect: 'none',
          authorisation: 'explicit_action',
          cancellation: 'not_applicable',
          partialResults: 'all_or_nothing',
          outcomes: STATIC_OUTCOMES,
        },
        {
          id: 'network_opt_in',
          planes: ['local_cli_network'],
          trigger: 'explicit_cli_command',
          networkMode: 'bounded_passive',
          disclosedData: ['fixed_diagnostic_probe'],
          recipients: ['dns_resolver', 'target_public_service', 'registry_service'],
          requestBudget: 'collector_specific',
          responseBudget: 'bounded_runtime_report',
          concurrency: 'command_bounded',
          credentialModel: 'none',
          retention: 'local_output_deliberate',
          export: 'metadata_only',
          scoringEffect: 'none',
          authorisation: 'explicit_network_approval',
          cancellation: 'client_stops_waiting',
          partialResults: 'explicit_per_source',
          outcomes: ['complete', 'partial'],
        },
      ],
      privacyLimitations: [
        'Network diagnostics are opt-in and use only fixed public diagnostic destinations.',
      ],
    });
  }
  if (policy.kind === 'lookup') {
    const lookupCommand = policy.command;
    const cancellation: CapabilityCancellation = lookupCommand === 'lookup'
      ? 'client_stops_waiting'
      : 'queue_stops_admission';
    return passiveCliOperation(command, capabilityId, {
      planes: ['local_cli_offline', 'local_cli_network'],
      networkMode: 'conditional_bounded_passive',
      recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
      requestBudget: 'variant_specific',
      scoringEffect: 'bounded_risk_and_acquisition_input',
      cancellation,
      partialResults: lookupCommand === 'lookup' ? 'explicit_per_source' : 'explicit_per_item',
      outcomes: COMPLETE_OR_PARTIAL,
      variants: lookupCliVariants(lookupCommand),
      privacyLimitations: [
        'Only the source families eligible for the selected command and mode receive the bounded target representation.',
        'The plan variant is request-free; collection retains the selected command and mode\'s evidence and persistence contract.',
      ],
    });
  }
  if (policy.kind === 'source_sync') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['fixed_public_source_check'], recipients: ['fixed_public_source_publisher'],
      responseBudget: 'bounded_portable_document', cancellation: 'cooperative', partialResults: 'fail_closed',
      outcomes: ['complete', 'blocked', 'unavailable'],
      privacyLimitations: [
        'Each explicit invocation fetches only the selected public catalogue and reads or writes only its selected local file and transient lock.',
        'No lookup target, local file content or credentials are sent. Review candidates are not applied automatically.',
      ],
    });
  }
  if (policy.kind === 'local_monitor') {
    return passiveCliOperation(command, capabilityId, {
      planes: ['local_cli_offline', 'local_cli_network'], networkMode: 'conditional_bounded_passive',
      recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
      authorisation: 'explicit_network_approval', cancellation: 'queue_stops_admission', partialResults: 'explicit_per_item',
      variants: [
        { id: 'preview', planes: ['local_cli_offline'], trigger: 'explicit_cli_command', networkMode: 'none', disclosedData: ['none'], recipients: ['none'],
          requestBudget: 'none', responseBudget: 'bounded_local_input', concurrency: 'none', credentialModel: 'none', retention: 'local_output_deliberate',
          export: 'local_output', scoringEffect: 'none', authorisation: 'explicit_action', cancellation: 'bounded_atomic', partialResults: 'explicit_document', outcomes: COMPLETE_OR_PARTIAL },
        { id: 'approved_cycle', planes: ['local_cli_network'], trigger: 'explicit_cli_command', networkMode: 'bounded_passive',
          disclosedData: ['normalised_target', 'registry_query', 'whois_query', 'dns_question', 'homepage_request', 'tls_handshake'],
          recipients: ['registry_service', 'dns_resolver', 'target_public_service'], requestBudget: 'collector_specific', responseBudget: 'collector_specific',
          concurrency: 'command_bounded', credentialModel: 'none', retention: 'local_output_deliberate', export: 'local_output', scoringEffect: 'none',
          authorisation: 'explicit_network_approval', cancellation: 'queue_stops_admission', partialResults: 'explicit_per_item', outcomes: COMPLETE_OR_PARTIAL },
      ],
      privacyLimitations: ['A selected private local file retains compact evidence, quota counters and the existing dispatcher cursor; no hosted schedule is enabled.',
        'The plan selects collection purpose and cadence independently from review priority. No Brand-based risk score is calculated.'],
    });
  }
  if (policy.kind === 'monitor') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target', 'registry_query', 'whois_query', 'dns_question', 'public_ip_address', 'homepage_request', 'tls_handshake'],
      recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
      scoringEffect: 'none',
      cancellation: 'queue_stops_admission',
      partialResults: 'explicit_per_item',
      privacyLimitations: [
        'The one-shot monitor reads selected local control state and performs only the bounded scheduled review collection.',
        'Its checkpoint and review evidence do not calculate Risk or Opportunity scores.',
      ],
    });
  }
  if (policy.kind === 'ct_search') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['certificate_search_term'],
      recipients: ['certificate_transparency_service'],
      requestBudget: 'certificate_search',
      partialResults: 'explicit_document',
      privacyLimitations: [
        'The bounded search term is sent to the fixed Certificate Transparency search service.',
      ],
    });
  }
  if (policy.kind === 'posture') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target', 'registry_query', 'dns_question', 'mta_sts_policy_request'],
      recipients: ['registry_service', 'dns_resolver', 'target_public_service'],
      requestBudget: 'posture_audit',
      privacyLimitations: [
        'The posture review performs bounded RDAP, DNS and MTA-STS publication checks without changing configuration.',
      ],
    });
  }
  if (policy.kind === 'resolver_comparison') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target', 'dns_question'], recipients: ['selected_public_resolver'],
      requestBudget: 'collector_specific', partialResults: 'explicit_per_source',
      privacyLimitations: ['The explicitly selected resolvers receive four bounded A/AAAA questions over HTTPS. No target connection, retry or automatic invocation by other commands.'],
    });
  }
  if (policy.kind === 'web_archive_history') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target'], recipients: ['web_archive_service'],
      requestBudget: 'collector_specific', partialResults: 'explicit_per_source',
      privacyLimitations: ['The Internet Archive receives the registrable domain in two bounded requests for its earliest and latest homepage captures. No page content, retry or automatic invocation by other commands.'],
    });
  }
  if (policy.kind === 'network_directory') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target'], recipients: ['selected_network_directory'],
      export: 'none', authorisation: 'explicit_network_approval', cancellation: 'cooperative', partialResults: 'explicit_document',
      privacyLimitations: ['One ASN is sent to the selected fixed directory for acknowledged permitted operational use or existing provider permission. No contact expansion, cache, output file or automatic invocation. Provider terms still apply.'],
    });
  }
  if (policy.kind === 'http') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target', 'dns_question', 'homepage_request'],
      recipients: ['dns_resolver', 'target_public_service'],
      partialResults: 'explicit_document',
      privacyLimitations: [
        'The target public service receives one bounded SSRF-guarded homepage workflow.',
      ],
    });
  }
  if (policy.kind === 'tls') {
    return passiveCliOperation(command, capabilityId, {
      disclosedData: ['normalised_target', 'dns_question', 'tls_handshake'],
      recipients: ['dns_resolver', 'target_public_service'],
      partialResults: 'explicit_document',
      privacyLimitations: [
        'The selected public endpoint receives one bounded certificate connection.',
      ],
    });
  }
  if (policy.kind === 'dnssec_validate') {
    return freezeCliOperation({
      ...passiveCliOperation(command, capabilityId, {
        planes: ['local_cli_authorised_active'],
        networkMode: 'bounded_authorised_active',
        disclosedData: ['normalised_target', 'dns_question'],
        recipients: ['selected_public_resolver'],
        requestBudget: 'authorised_dnssec',
        authorisation: 'owned_or_authorised_acknowledgement',
        partialResults: 'explicit_document',
        privacyLimitations: [
          'The selected resolver receives the bounded questions only after the owned-or-authorised acknowledgement.',
          'The local trust anchor is read from the selected file and is never transmitted.',
        ],
      }),
      credentialModel: 'required_public_trust_file',
    });
  }
  if (policy.kind === 'mail_transport') {
    return freezeCliOperation({
      ...passiveCliOperation(command, capabilityId, {
        planes: ['local_cli_authorised_active'],
        networkMode: 'bounded_authorised_active',
        disclosedData: ['normalised_target', 'dns_question', 'mail_transport_commands', 'tls_handshake'],
        recipients: ['selected_public_resolver', 'selected_mail_endpoint'],
        requestBudget: 'authorised_mail_transport',
        authorisation: 'owned_or_authorised_acknowledgement',
        partialResults: 'explicit_per_source',
        privacyLimitations: [
          'The command requires both owned-or-authorised and active-probe acknowledgements.',
          'It never sends mail, authenticates, tests relay, enumerates recipients or retries automatically.',
        ],
      }),
      credentialModel: 'required_public_trust_file',
    });
  }
  if (policy.kind === 'workflow_run') {
    const disclosedData = ['normalised_target', 'registry_query', 'whois_query', 'dns_question', 'public_ip_address', 'homepage_request', 'tls_handshake', 'mta_sts_policy_request', 'certificate_search_term'] as const;
    const recipients = ['registry_service', 'dns_resolver', 'target_public_service', 'certificate_transparency_service'] as const;
    return passiveCliOperation(command, capabilityId, {
      planes: ['local_cli_offline', 'local_cli_network'],
      networkMode: 'conditional_bounded_passive',
      recipients,
      requestBudget: 'variant_specific',
      authorisation: 'explicit_network_approval',
      cancellation: 'step_stops_admission',
      partialResults: 'explicit_step',
      outcomes: ['complete', 'partial', 'blocked'],
      documentStates: INVESTIGATION_RUN_STATES,
      variants: [
        {
          id: 'unapproved_run',
          planes: ['local_cli_offline'],
          trigger: 'explicit_cli_command',
          networkMode: 'none',
          disclosedData: ['none'],
          recipients: ['none'],
          requestBudget: 'none',
          responseBudget: 'bounded_local_input',
          concurrency: 'command_bounded',
          credentialModel: 'none',
          retention: 'local_output_deliberate',
          export: 'local_output',
          scoringEffect: 'none',
          authorisation: 'explicit_action',
          cancellation: 'step_stops_admission',
          partialResults: 'explicit_step',
          outcomes: ['complete', 'partial', 'blocked'],
          documentStates: INVESTIGATION_RUN_STATES,
        },
        {
          id: 'approved_run',
          planes: ['local_cli_offline', 'local_cli_network'],
          trigger: 'explicit_cli_command',
          networkMode: 'conditional_bounded_passive',
          disclosedData,
          recipients,
          requestBudget: 'workflow_step_specific',
          responseBudget: 'collector_specific',
          concurrency: 'command_bounded',
          credentialModel: 'none',
          retention: 'local_output_deliberate',
          export: 'local_output',
          scoringEffect: 'none',
          authorisation: 'explicit_network_approval',
          cancellation: 'step_stops_admission',
          partialResults: 'explicit_step',
          outcomes: ['complete', 'partial', 'blocked'],
          documentStates: INVESTIGATION_RUN_STATES.filter((state) => state !== 'awaiting_network_approval'),
        },
      ],
      privacyLimitations: [
        'Only fixed installed recipe steps can run, and every network invocation requires explicit approval.',
      ],
    });
  }
  const unhandledPolicy: never = policy;
  throw new Error(`CLI operation policy is not implemented: ${JSON.stringify(unhandledPolicy)}`);
}

const cliOperations: readonly CliOperationDefinition[] = Object.freeze(
  (Object.keys(CLI_CAPABILITY_BINDINGS) as CliCommand[]).map((command) => (
    cliOperation(command, CLI_CAPABILITY_BINDINGS[command])
  )),
);

const CAPABILITY_MANIFEST: CapabilityManifest = Object.freeze({
  schema: CAPABILITY_MANIFEST_SCHEMA,
  version: CAPABILITY_MANIFEST_VERSION,
  capabilities,
  cliOperations,
});

function capabilityDefinition(id: string): CapabilityDefinition | null {
  return CAPABILITY_MANIFEST.capabilities.find((item) => item.id === id) ?? null;
}

function capabilityForSourceId(sourceId: string): CapabilityDefinition | null {
  const direct = capabilityDefinition(sourceId);
  if (direct) return direct;
  const alias = (CAPABILITY_SOURCE_ALIASES as Readonly<Record<string, CapabilityId>>)[sourceId];
  return alias ? capabilityDefinition(alias) : null;
}

function cliOperationForCommand(command: string): CliOperationDefinition | null {
  return CAPABILITY_MANIFEST.cliOperations.find((item) => item.command === command) ?? null;
}

export {
  CAPABILITY_IDS,
  CAPABILITY_MANIFEST,
  CAPABILITY_MANIFEST_SCHEMA,
  CAPABILITY_MANIFEST_VERSION,
  MAX_CAPABILITY_MANIFEST_BYTES,
  CAPABILITY_OUTCOME_STATES,
  CAPABILITY_SOURCE_ALIASES,
  CLI_CAPABILITY_BINDINGS,
  EXECUTION_PLANES,
  capabilityDefinition,
  capabilityForSourceId,
  cliOperationForCommand,
};

export type {
  CapabilityDefinition,
  DistributedControlBudget,
  CapabilityId,
  CapabilityManifest,
  CapabilityNetworkMode,
  CapabilityOutcomeState,
  CliExecutionVariant,
  CliOperationDefinition,
  ExecutionPlane,
  LegacyCapabilityProjection,
  RenderedCaptureBudget,
  WorkerCycleBudget,
};
