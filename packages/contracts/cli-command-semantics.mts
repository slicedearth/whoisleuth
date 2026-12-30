export const CAPABILITY_IDS = Object.freeze({
  LOOKUP: 'lookup',
  RDAP: 'rdap',
  RDAP_NAMESERVER_SEARCH: 'rdap_nameserver_search',
  WHOIS: 'whois',
  AVAILABILITY: 'availability',
  DOMAIN_EVIDENCE: 'domain_evidence',
  DNS_INTELLIGENCE: 'dns_intelligence',
  RESOLVER_COMPARISON: 'resolver_comparison',
  WEB_ARCHIVE_HISTORY: 'web_archive_history',
  WEBSITE_PROBE: 'website_probe',
  TLS_INTELLIGENCE: 'tls_intelligence',
  CERTIFICATE_TRANSPARENCY: 'certificate_transparency',
  SECURITY_TXT: 'security_txt',
  EXTERNAL_INTELLIGENCE: 'external_intelligence',
  URLSCAN_SEARCH: 'urlscan_search',
  URLHAUS_HOST: 'urlhaus_host',
  THREATFOX_DOMAIN_IOC: 'threatfox_domain_ioc',
  DOMAIN_FEED_SEARCH: 'domain_feed_search',
  REGISTRAR_RDAP: 'registrar_rdap',
  NETWORK_CONTEXT: 'network_context',
  NETWORK_DIRECTORY: 'network_directory',
  REVERSE_DNS: 'reverse_dns',
  DOMAIN_POSTURE: 'domain_posture',
  DNSSEC_VALIDATION: 'dnssec_validation',
  MAIL_TRANSPORT_REVIEW: 'mail_transport_review',
  RENDERED_WEB_CAPTURE: 'rendered_web_capture',
  RENDERED_CAPTURE_COMPARISON: 'rendered_capture_comparison',
  IDN_CONFUSABLES: 'idn_confusables',
  ANALYST_CASES: 'analyst_cases',
  WATCHLISTS: 'watchlists',
  OFFLINE_REVIEW: 'offline_review',
  PORTABLE_EVIDENCE: 'portable_evidence',
  RUNTIME_DIAGNOSTICS: 'runtime_diagnostics',
  RETAINED_SOURCE_SYNC: 'retained_source_sync',
  WORKFLOW_EXECUTION: 'workflow_execution',
  SCHEDULED_MONITORING: 'scheduled_monitoring',
  DISTRIBUTED_BUDGETS: 'distributed_budgets',
} as const);

export const CLI_HELP_GROUP_ORDER = Object.freeze([
  'investigate',
  'respond',
  'assure',
  'utilities',
] as const);

export type CapabilityId = typeof CAPABILITY_IDS[keyof typeof CAPABILITY_IDS];
export type CliHelpGroup = typeof CLI_HELP_GROUP_ORDER[number];
export type CliCommand = keyof typeof CLI_COMMAND_SEMANTICS;

type CliCommandSemantic = Readonly<{
  group: CliHelpGroup;
  capabilityFamilyId: CapabilityId;
  /**
   * Plain-language jobs that people search for. Each one states what the
   * command does not do, and only a command that makes a new request may say
   * that something is still live.
   */
  tasks: readonly string[];
}>;

function semantic(group: CliHelpGroup, capabilityFamilyId: CapabilityId, tasks: readonly string[] = []): CliCommandSemantic {
  return Object.freeze({ group, capabilityFamilyId, tasks: Object.freeze([...tasks]) });
}

export const CLI_COMMAND_SEMANTICS = Object.freeze({
  completion: semantic('utilities', CAPABILITY_IDS.OFFLINE_REVIEW),
  doctor: semantic('utilities', CAPABILITY_IDS.RUNTIME_DIAGNOSTICS),
  commands: semantic('utilities', CAPABILITY_IDS.OFFLINE_REVIEW),
  manual: semantic('utilities', CAPABILITY_IDS.OFFLINE_REVIEW),
  sources: semantic('utilities', CAPABILITY_IDS.RETAINED_SOURCE_SYNC),
  manifest: semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'map-observations': semantic('respond', CAPABILITY_IDS.OFFLINE_REVIEW),
  'oam-export': semantic('respond', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  lookup: semantic('investigate', CAPABILITY_IDS.LOOKUP, [
    'Check with a new Deep Lookup whether a site is still live',
    'Read the current expiry date before a renewal; nothing is renewed',
  ]),
  bulk: semantic('investigate', CAPABILITY_IDS.LOOKUP, [
    'Check with a new Deep run which sites are still live',
    'Read expiry dates for a list before renewal; nothing is renewed',
  ]),
  'ct-search': semantic('investigate', CAPABILITY_IDS.CERTIFICATE_TRANSPARENCY),
  'ct-intake': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  discover: semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'Find lookalike names that a phishing site could use',
  ]),
  'discover-scan': semantic('investigate', CAPABILITY_IDS.LOOKUP),
  posture: semantic('investigate', CAPABILITY_IDS.DOMAIN_POSTURE),
  'resolver-compare': semantic('investigate', CAPABILITY_IDS.RESOLVER_COMPARISON),
  'peeringdb-context': semantic('investigate', CAPABILITY_IDS.NETWORK_DIRECTORY),
  'archive-history': semantic('investigate', CAPABILITY_IDS.WEB_ARCHIVE_HISTORY),
  http: semantic('investigate', CAPABILITY_IDS.WEBSITE_PROBE, [
    'Check with one new request whether a page is still live',
  ]),
  tls: semantic('investigate', CAPABILITY_IDS.TLS_INTELLIGENCE),
  'dnssec-validate': semantic('assure', CAPABILITY_IDS.DNSSEC_VALIDATION),
  'mail-transport': semantic('assure', CAPABILITY_IDS.MAIL_TRANSPORT_REVIEW),
  'registry-support': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'registry-doctor': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'registry-cohort': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'registrar-route': semantic('respond', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'Find where to send a takedown or phishing report; nothing is sent',
  ]),
  'registry-scaffold': semantic('utilities', CAPABILITY_IDS.OFFLINE_REVIEW),
  'risk-calibrate': semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW),
  'lookalike-calibrate': semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW),
  'verify-artifact': semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'interchange-report': semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'inspect-archive': semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'sign-artifact': semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'verify-signature': semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'source-report': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  compare: semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'page-compare': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'Compare the page evidence in two saved Lookups to see what changed; no new check is made',
  ]),
  'mail-review': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'mail-headers': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'Check the sender details of a suspected phishing message',
  ]),
  'verify-dkim': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  intake: semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'Review a suspected phishing message, file or link without opening it',
  ]),
  'review-evidence': semantic('investigate', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  brief: semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  case: semantic('respond', CAPABILITY_IDS.ANALYST_CASES, [
    'Record a takedown request, its replies and later checks; nothing is sent',
    'Keep the evidence and decisions for a phishing report',
  ]),
  'indicator-set': semantic('respond', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'case-pack': semantic('respond', CAPABILITY_IDS.PORTABLE_EVIDENCE, [
    'Package the evidence for a takedown or phishing report; nothing is sent',
  ]),
  'domain-control': semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'monitor-once': semantic('assure', CAPABILITY_IDS.LOOKUP, [
    'Check with new requests what changed on a domain you control',
  ]),
  'monitor-tick': semantic('assure', CAPABILITY_IDS.LOOKUP, [
    'Check, after approval, what changed on watched domains',
  ]),
  'monitor-review': semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'See what changed and what needs your review; no new check is made',
  ]),
  assurance: semantic('assure', CAPABILITY_IDS.PORTABLE_EVIDENCE, [
    'Review a change or retirement plan before a renewal decision; nothing is renewed',
  ]),
  'change-packet': semantic('respond', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'sharing-review': semantic('respond', CAPABILITY_IDS.PORTABLE_EVIDENCE),
  'workflow-plan': semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW),
  'watchlist-review': semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW),
  'domain-feed': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'workflow-run': semantic('assure', CAPABILITY_IDS.WORKFLOW_EXECUTION),
  diff: semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'Compare two saved Lookups or other results to see what changed; no new check is made',
  ]),
  view: semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  'certificate-editions': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  mcp: semantic('utilities', CAPABILITY_IDS.OFFLINE_REVIEW),
  reconcile: semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW),
  timeline: semantic('assure', CAPABILITY_IDS.OFFLINE_REVIEW, [
    'See what changed across saved Lookups, including a renewal; no new check is made',
  ]),
  'prior-registration': semantic('investigate', CAPABILITY_IDS.OFFLINE_REVIEW),
  export: semantic('respond', CAPABILITY_IDS.PORTABLE_EVIDENCE),
} as const satisfies Readonly<Record<string, CliCommandSemantic>>);
