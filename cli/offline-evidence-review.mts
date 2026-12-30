import { Buffer } from 'node:buffer';

import { scanBoundedJson } from '../packages/analysis/bounded-json.mts';
import { CONTEXT_INPUT_SCHEMAS, reviewContextInput } from '../packages/investigation/context-review.mts';
import { CONTEXT_REVIEW_KINDS, DOMAIN_HISTORY_INPUT_SCHEMA, DOMAIN_HISTORY_INPUT_VERSION, type ContextReviewKind } from '../packages/contracts/context-review.mts';

import {
  normalizeEncryptedDnsAdapter,
  planEncryptedDnsQuery,
} from '../lib/encrypted-dns-contract.mts';
import { validateDnssecEvidence } from '../lib/dnssec-evidence-validation.mts';
import { reviewDomainChange } from '../lib/domain-change-review.mts';
import { reviewDomainPortfolio } from '../lib/domain-portfolio-review.mts';
import { reviewNameserverPreflight } from '../lib/nameserver-preflight-review.mts';
import { nameserverAddressSummary, nameserverParentSummary, type NameserverDependencies } from '../packages/analysis/nameserver-dependencies.mts';
import {
  buildLocalGeoIpDatabase,
  lookupLocalGeoIp,
} from '../lib/local-geoip-evidence.mts';
import {
  inspectRdapReverseSearchResponse,
  normalizeRdapSearchHelp,
  planRdapReverseSearch,
} from '../lib/rdap-search-workbench.mts';
import { reviewRpkiRoute } from '../lib/rpki-evidence.mts';
import { analyzeTlsaEvidence } from '../lib/tlsa-evidence.mts';
import {
  CRYPTOGRAPHIC_ASSURANCE_INPUT_SCHEMA,
  buildCryptographicAssuranceReview,
} from '../lib/cryptographic-assurance.mts';
import { reviewZoneIntent } from '../lib/zone-intent-review.mts';
import { reviewDnsConvergence } from '../lib/dns-convergence-review.mts';
import { compareTrustStoreEvidence } from '../lib/trust-store-comparison.mts';
import { CliUsageError } from './errors.mts';
import { safeTerminalValue } from './formatters/terminal.mts';
import { LOCAL_MMDB_QUERY_SCHEMA, LOCAL_MMDB_QUERY_VERSION, LOCAL_MMDB_REVIEW_SCHEMA, LOCAL_MMDB_REVIEW_VERSION, reviewLocalMmdb } from './local-mmdb-review.mts';
import { INFRASTRUCTURE_OBSERVATION_SCHEMA, MAX_INFRASTRUCTURE_OBSERVATION_BYTES, infrastructureObservationFacts, compareInfrastructureObservations } from '../packages/investigation/infrastructure-observation.mts';
import { exact } from '../packages/evidence/artifact-structure.mts';
import { INFRASTRUCTURE_COMPARISON_INPUT_SCHEMA, MAX_INFRASTRUCTURE_COMPARISON_INPUT_BYTES } from '../packages/contracts/external-observation-interchange.mts';
import { CASE_CONTAINMENT_INPUT_SCHEMA, readCaseContainmentInput, formatCaseContainmentHandoff, type CaseContainmentHandoff } from '../packages/cases/case-containment-handoff.mts';
import { DNSSEC_ROLLOVER_SCHEMA } from '../packages/contracts/dnssec-rollover.mts';
import { RELEASE_INPUT_SCHEMA, RELEASE_INPUT_LIMIT, RECOVERY_INPUT_SCHEMA, RECOVERY_INPUT_LIMIT } from '../packages/contracts/release-dependencies.mts';
import { rehearseDnssecRollover, formatRollover } from '../lib/dnssec-rollover.mts';
import { recoveryDrill, formatRecoveryDrill } from '../packages/investigation/recovery-drill.mts';
import { reviewReleaseDependencies, formatReleaseReview, type ReleaseReview } from '../packages/investigation/release-dependencies.mts';
import { CONTAINMENT_REHEARSAL_INPUT_SCHEMA, readContainmentRehearsalInput, formatContainmentRehearsal, type ContainmentRehearsal } from '../packages/cases/case-containment-rehearsal.mts';
import { BIMI_CERTIFICATE_INPUT_SCHEMA } from '../packages/contracts/bimi-certificate.mts';
import { MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_SUPPORTED_VERSIONS } from '../packages/contracts/monitoring-plan.mts';
import { buildMonitoringPlan, reviewMonitoringCapacity } from '../packages/monitoring/monitoring-plan.mts';
import { CT_INCLUSION_INPUT_SCHEMA, STATIC_CT_INCLUSION_PROTOCOL } from '../packages/contracts/ct-inclusion-proof.mts';
import { TIMESTAMP_TOKEN_INPUT_SCHEMA } from '../packages/contracts/timestamp-token.mts';
import { SELECTED_SERVICE_CONTEXT_INPUT_SCHEMA } from '../packages/contracts/selected-service-context.mts';
import { reviewSelectedServiceContext } from '../packages/relationships/selected-service-context.mts';

const OFFLINE_EVIDENCE_REVIEW_SCHEMA = 'whoisleuth.cli.offline-evidence-review';
const OFFLINE_EVIDENCE_REVIEW_VERSION = 1;
const MAX_OFFLINE_EVIDENCE_INPUT_BYTES = 16 * 1024 * 1024;
const RDAP_SEARCH_INPUT_SCHEMA = 'whoisleuth.rdap-search-input';
const DNSSEC_EVIDENCE_INPUT_SCHEMA = 'whoisleuth.dnssec-evidence-input';
const TLSA_EVIDENCE_INPUT_SCHEMA = 'whoisleuth.tlsa-evidence-input';
const RPKI_ROUTE_INPUT_SCHEMA = 'whoisleuth.rpki-route-input';
const LOCAL_GEOIP_QUERY_SCHEMA = 'whoisleuth.local-geoip-query';
const ENCRYPTED_DNS_PLAN_INPUT_SCHEMA = 'whoisleuth.encrypted-dns-plan-input';
const OFFLINE_EVIDENCE_INPUT_VERSION = 1;

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function parseInput(value: unknown): UnknownRecord {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_OFFLINE_EVIDENCE_INPUT_BYTES) {
    throw new CliUsageError(`Offline evidence input is limited to ${MAX_OFFLINE_EVIDENCE_INPUT_BYTES} bytes.`);
  }
  const normalized = value.replace(/^\uFEFF/u, '');
  let parsed: unknown;
  try {
    scanBoundedJson(normalized);
    parsed = JSON.parse(normalized);
  } catch {
    throw new CliUsageError('Offline evidence review requires one valid bounded JSON document without duplicate keys.');
  }
  const document = record(parsed);
  if (typeof document.schema !== 'string' || document.version !== 1
    && !(document.schema === LOCAL_MMDB_QUERY_SCHEMA && document.version === LOCAL_MMDB_QUERY_VERSION)
    && !(document.schema === MONITORING_PLAN_INPUT_SCHEMA && MONITORING_PLAN_SUPPORTED_VERSIONS.includes(document.version as number))
    && !(document.schema === DOMAIN_HISTORY_INPUT_SCHEMA && document.version === DOMAIN_HISTORY_INPUT_VERSION)) {
    throw new CliUsageError('Offline evidence review requires a supported versioned input schema.');
  }
  return document;
}

function buildOfflineEvidenceReview(value: unknown, generatedAt = new Date().toISOString()) {
  return buildOfflineEvidenceReviewInput(value, generatedAt, parseInput(value));
}

function buildOfflineEvidenceReviewInput(value: unknown, generatedAt: string, input: UnknownRecord) {
  if (input.schema === LOCAL_MMDB_QUERY_SCHEMA) throw new CliUsageError('Local MMDB review requires --mmdb <database-file>.');
  let kind: 'selected_service_context' | 'monitoring_plan' | 'bimi_certificate' | 'internal_containment' | 'dnssec_rollover' | 'release_dependencies' | 'recovery_drill' | 'containment_rehearsal' | 'infrastructure' | 'infrastructure_comparison' | 'rdap_search' | 'dnssec' | 'tlsa' | 'rpki' | 'cryptographic_assurance' | 'geoip' | 'encrypted_dns' | 'zone_intent' | 'domain_portfolio' | 'domain_change' | 'dns_convergence' | 'nameserver_preflight' | 'trust_store' | ContextReviewKind;
  let result: unknown;
  if (input.schema === SELECTED_SERVICE_CONTEXT_INPUT_SCHEMA) {
    kind = 'selected_service_context'; result = reviewSelectedServiceContext(input, generatedAt);
  } else if (input.schema === MONITORING_PLAN_INPUT_SCHEMA) {
    kind = 'monitoring_plan'; result = buildMonitoringPlan(input, generatedAt);
  } else if (input.schema === CASE_CONTAINMENT_INPUT_SCHEMA) {
    kind = 'internal_containment'; result = readCaseContainmentInput(input, generatedAt);
  } else if (input.schema === DNSSEC_ROLLOVER_SCHEMA) {
    kind = 'dnssec_rollover';
    result = rehearseDnssecRollover(input);
  } else if (input.schema === RECOVERY_INPUT_SCHEMA) {
    if (typeof value !== 'string' || Buffer.byteLength(value) > RECOVERY_INPUT_LIMIT) throw new TypeError('Recovery inventory exceeds 128 KiB.');
    kind = 'recovery_drill';
    result = recoveryDrill(input, generatedAt);
  } else if (input.schema === RELEASE_INPUT_SCHEMA) {
    if (typeof value !== 'string' || Buffer.byteLength(value) > RELEASE_INPUT_LIMIT) throw new TypeError('Release inventory exceeds 512 KiB.');
    kind = 'release_dependencies';
    result = reviewReleaseDependencies(input, generatedAt);
  } else if (input.schema === CONTAINMENT_REHEARSAL_INPUT_SCHEMA) {
    kind = 'containment_rehearsal'; result = readContainmentRehearsalInput(input, generatedAt);
  } else if (input.schema === INFRASTRUCTURE_OBSERVATION_SCHEMA) {
    if (typeof value === 'string' && new TextEncoder().encode(value).byteLength > MAX_INFRASTRUCTURE_OBSERVATION_BYTES) throw new TypeError('Infrastructure snapshot input exceeds its byte bound.');
    kind = 'infrastructure';
    const retained = infrastructureObservationFacts(input);
    result = { ...retained, state: retained.snapshot.coverage.state === 'complete' && !retained.snapshot.coverage.truncated ? 'complete' : 'partial' };
  } else if (input.schema === INFRASTRUCTURE_COMPARISON_INPUT_SCHEMA) {
    if (typeof value === 'string' && new TextEncoder().encode(value).byteLength > MAX_INFRASTRUCTURE_COMPARISON_INPUT_BYTES) throw new TypeError('Infrastructure comparison input exceeds its byte bound.');
    const pair = exact(input, ['schema', 'version', 'earlier', 'later'], 'Infrastructure comparison input');
    if (new TextEncoder().encode(JSON.stringify(pair)).byteLength > MAX_INFRASTRUCTURE_COMPARISON_INPUT_BYTES) throw new TypeError('Infrastructure comparison input exceeds its byte bound.');
    kind = 'infrastructure_comparison';
    result = compareInfrastructureObservations(pair.earlier, pair.later);
  } else if ((CONTEXT_INPUT_SCHEMAS as readonly string[]).includes(input.schema as string)) {
    const review = reviewContextInput(input, generatedAt);
    kind = review.kind;
    result = review;
  } else if (input.schema === RDAP_SEARCH_INPUT_SCHEMA) {
    kind = 'rdap_search';
    const request = record(input.request);
    const help = normalizeRdapSearchHelp(input.help);
    const plan = planRdapReverseSearch(help, {
      searchableResourceType: String(request.searchableResourceType ?? ''),
      relatedResourceType: String(request.relatedResourceType ?? ''),
      property: String(request.property ?? ''),
      value: request.value,
    });
    result = Object.freeze({
      help,
      plan,
      responseInspection: input.response === undefined
        ? null
        : inspectRdapReverseSearchResponse(input.response, [request.property]),
    });
  } else if (input.schema === DNSSEC_EVIDENCE_INPUT_SCHEMA) {
    kind = 'dnssec';
    result = validateDnssecEvidence({
      ownerName: input.ownerName,
      delegationSigned: input.delegationSigned,
      dsRecords: input.dsRecords,
      dnskeyRecords: input.dnskeyRecords,
      rrSigRecords: input.rrSigRecords,
      observedAt: input.observedAt,
    });
  } else if (input.schema === TLSA_EVIDENCE_INPUT_SCHEMA) {
    kind = 'tlsa';
    result = analyzeTlsaEvidence({
      serviceName: input.serviceName,
      dnssecState: 'unavailable',
      pkixValidationState: 'unavailable',
      records: input.records,
      certificateDerBase64: input.certificateDerBase64,
      spkiDerBase64: input.spkiDerBase64,
      authorityMaterials: input.authorityMaterials,
    });
  } else if (input.schema === RPKI_ROUTE_INPUT_SCHEMA) {
    kind = 'rpki';
    result = reviewRpkiRoute({
      routePrefix: input.routePrefix,
      originAsn: input.originAsn,
      authorizations: input.authorizations,
    });
  } else if (input.schema === CRYPTOGRAPHIC_ASSURANCE_INPUT_SCHEMA) {
    kind = 'cryptographic_assurance';
    result = buildCryptographicAssuranceReview(input, generatedAt);
  } else if (input.schema === LOCAL_GEOIP_QUERY_SCHEMA) {
    kind = 'geoip';
    result = lookupLocalGeoIp(buildLocalGeoIpDatabase(input.database), input.address);
  } else if (input.schema === ENCRYPTED_DNS_PLAN_INPUT_SCHEMA) {
    kind = 'encrypted_dns';
    const query = record(input.query);
    result = planEncryptedDnsQuery(
      normalizeEncryptedDnsAdapter(input.adapter),
      { name: query.name, type: query.type },
    );
  } else if (input.schema === 'whoisleuth.zone-intent.input') {
    kind = 'zone_intent';
    result = reviewZoneIntent(input, generatedAt);
  } else if (input.schema === 'whoisleuth.domain-portfolio.input') {
    kind = 'domain_portfolio';
    result = reviewDomainPortfolio(input, generatedAt);
  } else if (input.schema === 'whoisleuth.domain-change.input') {
    kind = 'domain_change';
    result = reviewDomainChange(input, generatedAt);
  } else if (input.schema === 'whoisleuth.dns-convergence.input') {
    kind = 'dns_convergence';
    result = reviewDnsConvergence(input, generatedAt);
  } else if (input.schema === 'whoisleuth.nameserver-preflight.input') {
    kind = 'nameserver_preflight';
    result = reviewNameserverPreflight(input, generatedAt);
  } else if (input.schema === 'whoisleuth.trust-store-comparison.input') {
    kind = 'trust_store';
    result = compareTrustStoreEvidence(input, generatedAt);
  } else {
    throw new CliUsageError('Offline evidence review does not recognise this input schema.');
  }
  return Object.freeze({
    schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA,
    version: OFFLINE_EVIDENCE_REVIEW_VERSION,
    generatedAt,
    kind,
    result,
    limitations: Object.freeze([
      'The review is local and uses only the supplied document. It does not refresh, transmit, or independently establish the current completeness of the evidence.',
    ]),
  });
}

async function buildOfflineEvidenceReviewWithLocalResources(
  value: unknown,
  generatedAt = new Date().toISOString(),
  options: Readonly<{ mmdbPath?: string | null; signal?: AbortSignal }> = {},
) {
  const input = parseInput(value);
  if (input.schema === TIMESTAMP_TOKEN_INPUT_SCHEMA) {
    const { reviewTimestampToken } = await import('../packages/evidence/timestamp-token.mts');
    return Object.freeze({ schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA, version: OFFLINE_EVIDENCE_REVIEW_VERSION,
      generatedAt, kind: 'timestamp_token' as const, result: await reviewTimestampToken(input, generatedAt, options.signal),
      limitations: Object.freeze(['Only selected artefact, token, policy, anchors and revocation evidence is checked. No authority request occurs.']) });
  }
  if (input.schema === CT_INCLUSION_INPUT_SCHEMA && (input as { protocol?: unknown }).protocol === STATIC_CT_INCLUSION_PROTOCOL) {
    const { reviewStaticCtInclusionInput } = await import('../packages/evidence/static-ct-proof.mts');
    const review = await reviewStaticCtInclusionInput(input, generatedAt, options.signal);
    return Object.freeze({ schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA, version: OFFLINE_EVIDENCE_REVIEW_VERSION,
      generatedAt, kind: 'ct_inclusion' as const, result: review.proof,
      limitations: Object.freeze([
        'Only the supplied leaf, checkpoint, hash tiles or path, and deliberately selected origin, log key and log ID are checked. No log request occurs.',
        review.limitation,
        'Inclusion in one log is not certificate trust, hostname control, current deployment or a safety verdict, and says nothing about other logs.',
      ]) });
  }
  if (input.schema === CT_INCLUSION_INPUT_SCHEMA) {
    const { reviewCtInclusionProof } = await import('../packages/evidence/ct-inclusion-proof.mts');
    return Object.freeze({ schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA, version: OFFLINE_EVIDENCE_REVIEW_VERSION,
      generatedAt, kind: 'ct_inclusion' as const, result: await reviewCtInclusionProof(input, generatedAt, options.signal),
      limitations: Object.freeze(['Only supplied leaf, proof, signed tree head and deliberately selected log-key material is checked. No log request occurs.']) });
  }
  if (input.schema === BIMI_CERTIFICATE_INPUT_SCHEMA) {
    const { reviewBimiCertificate } = await import('../packages/evidence/bimi-certificate-review.mts');
    return Object.freeze({ schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA, version: OFFLINE_EVIDENCE_REVIEW_VERSION,
      generatedAt, kind: 'bimi_certificate' as const,
      result: await reviewBimiCertificate(input, generatedAt, options.signal),
      limitations: Object.freeze(['Only selected certificate, anchor and logo material is checked; no network request or ambient trust-store access occurs.']) });
  }
  if (input.schema !== LOCAL_MMDB_QUERY_SCHEMA) return buildOfflineEvidenceReviewInput(value, generatedAt, input);
  if (!options.mmdbPath) throw new CliUsageError('Local MMDB review requires --mmdb <database-file>.');
  return Object.freeze({
    schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA,
    version: OFFLINE_EVIDENCE_REVIEW_VERSION,
    generatedAt,
    kind: 'geoip' as const,
    result: await reviewLocalMmdb(input, options.mmdbPath, generatedAt, options.signal ? { signal: options.signal } : {}),
    limitations: Object.freeze([
      'The review is local and uses only the supplied query metadata and analyst-supplied database. It does not transmit the address or refresh the database.',
    ]),
  });
}

function formatOfflineEvidenceReview(document: Awaited<ReturnType<typeof buildOfflineEvidenceReviewWithLocalResources>>): string {
  if (document.kind === 'internal_containment') return formatCaseContainmentHandoff(document.result as CaseContainmentHandoff);
  if (document.kind === 'dnssec_rollover') return formatRollover(document.result as ReturnType<typeof rehearseDnssecRollover>);
  if (document.kind === 'recovery_drill') return formatRecoveryDrill(document.result as ReturnType<typeof recoveryDrill>);
  if (document.kind === 'release_dependencies') return formatReleaseReview(document.result as ReleaseReview);
  if (document.kind === 'containment_rehearsal') return formatContainmentRehearsal(document.result as ContainmentRehearsal);
  const result = record(document.result);
  if (document.kind === 'geoip' && result.schema === LOCAL_MMDB_REVIEW_SCHEMA && result.version !== LOCAL_MMDB_REVIEW_VERSION) {
    throw new CliUsageError('Offline evidence review does not support this MMDB result version.');
  }
  const gate = record(result.gate);
  const counts = record(result.counts);
  const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const listLength = (value: unknown): number => Array.isArray(value) ? value.length : 0;
  const state = typeof result.state === 'string'
    ? result.state
    : document.kind === 'zone_intent'
      ? result.complete === true
        && ['different', 'missing', 'unexpected', 'incomplete'].every((key) => count(counts[key]) === 0)
        ? 'aligned'
        : 'review'
      : typeof gate.pass === 'boolean'
        ? gate.pass ? 'ready' : 'review'
        : document.kind === 'domain_portfolio' ? 'inventory'
          : document.kind === 'cryptographic_assurance' ? 'separate' : 'reviewed';
  const lines = [
    'Offline evidence review',
    `Kind   ${document.kind.replaceAll('_', ' ')}`,
    `State  ${state.replaceAll('_', ' ')}`,
  ];
  if (document.kind === 'selected_service_context') {
    const source = record(result.source);
    lines.push(`Source ${safeTerminalValue(source.name)} · ${safeTerminalValue(source.sourceHealth)} · SHA-256 ${safeTerminalValue(source.digestSha256)}`);
    for (const value of Array.isArray(result.results) ? result.results : []) {
      const row = record(value);
      lines.push(`${safeTerminalValue(row.target)}: ${listLength(row.matches)} selected-list matches${row.truncated ? ' (additional matches omitted)' : ''}`);
      for (const value of Array.isArray(row.matches) ? row.matches : []) {
        const match = record(value);
        lines.push(`  ${safeTerminalValue(match.entry, '', 254)} · ${safeTerminalValue(match.basis).replaceAll('_', ' ')}`);
      }
    }
    lines.push('Selected-list context only; no evidence or Risk changes.');
  } else if (document.kind === 'monitoring_plan') {
    const capacity = reviewMonitoringCapacity(document.result as ReturnType<typeof buildMonitoringPlan>);
    lines.push(`Targets ${count(counts.distinctTargets)} · planned Lookups per week ${count(counts.plannedLookupsPerWeek)}`,
      `Mode ${safeTerminalValue(result.mode)} · interval ${safeTerminalValue(result.intervalHours)} hours`,
      `Local quota: ${capacity.dailyQuota} attempts per UTC day · ${capacity.weeklyQuota} per week.`,
      `Nominal recurring attempts per day: ${capacity.recurringDaily}. Weekly checks: ${capacity.weeklyTargets}. Attempts if all weekly checks align: ${capacity.alignedDay}.`,
      ...(capacity.weeklyShortfall ? [`Nominal weekly shortfall: ${capacity.weeklyShortfall} attempts.`] : []),
      ...(capacity.alignedDayShortfall ? [`Aligned day shortfall: ${capacity.alignedDayShortfall} attempts.`] : []),
      'This is a capacity scenario, not a due-time or catch-up estimate.',
      'Requests, storage and cost: not estimated. No collection or schedule change.');
  } else if (document.kind === 'bimi_certificate' || document.kind === 'ct_inclusion' || document.kind === 'timestamp_token') {
    if (document.kind === 'bimi_certificate') lines.push(`Domain ${safeTerminalValue(result.domain)}`);
    else if (document.kind === 'timestamp_token') lines.push(`Signed time ${safeTerminalValue(result.generatedAt)} · policy ${safeTerminalValue(result.policyOid)}`);
    else {
      const tree = record(result.tree);
      lines.push(`Tree size ${safeTerminalValue(tree.size)} · leaf index ${safeTerminalValue(tree.leafIndex)}`,
        `Signed tree time ${safeTerminalValue(tree.timestamp)}`);
    }
    for (const value of Array.isArray(result.checks) ? result.checks : []) {
      const check = record(value);
      lines.push(`${safeTerminalValue(check.label ?? check.id)}: ${safeTerminalValue(check.state).replaceAll('_', ' ')}`,
        `  ${safeTerminalValue(check.detail, '', 600)}`);
    }
    for (const limitation of Array.isArray(result.limitations) ? result.limitations : []) lines.push(`Scope: ${safeTerminalValue(limitation, '', 600)}`);
  } else if (document.kind === 'infrastructure') {
    const snapshot = record(result.snapshot), scope = record(snapshot.scope), coverage = record(snapshot.coverage);
    lines.push(`Snapshot ${safeTerminalValue(snapshot.id, '')} · ${safeTerminalValue(snapshot.target, '')} · ${safeTerminalValue(snapshot.observedAt, '')}`,
      `Coverage ${safeTerminalValue(coverage.state, 'unknown')} · ${safeTerminalValue(coverage.detail, '')}`, `Selected hosts ${listLength(scope.hostnames)}`);
    for (const item of Array.isArray(result.facts) ? result.facts : []) {
      const row = record(item), source = record(row.source);
      lines.push(`${safeTerminalValue(row.hostname, '')} · ${safeTerminalValue(row.family, '')}: ${safeTerminalValue(row.value, '')} · ${safeTerminalValue(source.name, '')} (${safeTerminalValue(source.evidenceClass, '')}) · ${safeTerminalValue(row.observedAt, '')}`);
    }
    lines.push('Wildcard patterns are not enumerated hosts. DNS failure, missing values and history do not establish current absence. No requests or watchlist changes were made.');
  } else if (document.kind === 'infrastructure_comparison') {
    for (const item of Array.isArray(result.rows) ? result.rows : []) {
      const row = record(item), source = record(row.source);
      // Bound individual identities, not the combined label: a valid DNS query
      // and owner may each occupy all 253 hostname characters.
      const cohort = Object.entries(record(row.cohort)).map(([key, value]) => `${safeTerminalValue(key)}=${safeTerminalValue(value, '', 253)}`).join(' · ');
      const times = (value: unknown): string => Array.isArray(value) ? value.map(time => safeTerminalValue(time, '')).join(', ') : '';
      lines.push(`${safeTerminalValue(row.hostname, '')} · ${safeTerminalValue(row.family, '')} · ${safeTerminalValue(source.name, '')} (${safeTerminalValue(source.evidenceClass, '')}) · ${safeTerminalValue(row.state, '')}`,
        `  Cohort: ${cohort}`,
        `  Earlier observations: ${times(row.beforeTimes)}; later observations: ${times(row.afterTimes)}`,
        `  ${safeTerminalValue(JSON.stringify(row.before), '')} → ${safeTerminalValue(JSON.stringify(row.after), '')}`, `  ${safeTerminalValue(row.detail, '')}`);
    }
  } else if ((CONTEXT_REVIEW_KINDS as readonly string[]).includes(document.kind)) {
    lines.push(safeTerminalValue(result.summary, ''));
    for (const item of Array.isArray(result.observations) ? result.observations : []) {
      const row = record(item);
      lines.push('', `${safeTerminalValue(row.label, 'Observation')} [${safeTerminalValue(row.state, 'unknown')}]`,
        `  ${safeTerminalValue(row.detail, '')}`, `  Source: ${safeTerminalValue(row.source, '')} · ${safeTerminalValue(row.observedAt, 'time unknown')}`);
    }
    for (const step of Array.isArray(result.nextSteps) ? result.nextSteps : []) lines.push(`Next: ${safeTerminalValue(step, '')}`);
  } else if (document.kind === 'rdap_search') {
    const help = record(result.help);
    const plan = record(result.plan);
    const responseInspection = record(result.responseInspection);
    lines.push(`Help   ${String(help.state ?? 'unavailable').replaceAll('_', ' ')}`);
    lines.push(`Plan   ${String(plan.state ?? 'unavailable').replaceAll('_', ' ')}`);
    if (result.responseInspection !== null) lines.push(`Result ${String(responseInspection.state ?? 'invalid').replaceAll('_', ' ')}`);
  } else if (document.kind === 'geoip' && result.schema === LOCAL_MMDB_REVIEW_SCHEMA && result.version === LOCAL_MMDB_REVIEW_VERSION) {
    const database = record(result.database), metadata = record(database.metadata), binaryFormat = record(metadata.binaryFormat);
    const freshness = record(result.freshness), policy = record(freshness.policy), source = record(result.source), match = record(result.match);
    lines.push(`Outcome ${safeTerminalValue(result.reason, 'unknown').replaceAll('_', ' ')}`,
      `Coverage ${safeTerminalValue(result.completeness, 'unavailable')}`,
      `Database SHA-256 ${safeTerminalValue(database.sha256, 'unavailable')}`,
      `Database bytes ${safeTerminalValue(database.byteLength, 'unavailable')}`,
      `Intrinsic type ${safeTerminalValue(metadata.databaseType, 'unavailable')}`,
      `Built ${safeTerminalValue(metadata.builtAt, 'unavailable')}`,
      `Binary format ${safeTerminalValue(binaryFormat.major, '?')}.${safeTerminalValue(binaryFormat.minor, '?')} · IP version ${safeTerminalValue(metadata.ipVersion, '?')}`,
      `Freshness ${safeTerminalValue(freshness.state, 'unknown')} · checked ${safeTerminalValue(freshness.checkedAt, 'unknown')}`,
      `Age policy ${safeTerminalValue(policy.maxAgeDays, '?')} days · ${safeTerminalValue(policy.rationale, '')}`,
      `Declared source ${safeTerminalValue(source.label, 'unknown')} · version ${safeTerminalValue(source.version, 'unknown')} · licence ${safeTerminalValue(source.license, 'unknown')}`);
    if (result.match !== null) {
      lines.push(`Matched network ${safeTerminalValue(match.network, 'unknown')}`,
        `Country ${safeTerminalValue(match.countryCode, 'unknown')} · region ${safeTerminalValue(match.region, 'unknown')} · city ${safeTerminalValue(match.city, 'unknown')}`,
        `ASN ${safeTerminalValue(match.asn, 'unknown')} · network label ${safeTerminalValue(match.asName, 'unknown')}`);
    }
  } else if (document.kind === 'geoip') {
    lines.push('Intrinsic MMDB freshness is not assessed by this result. A version-2 MMDB query can assess a selected local database against an explicit age policy.');
  } else if (document.kind === 'zone_intent') {
    const desired = record(result.desired);
    lines.push(`Desired ${listLength(desired.records)}`);
    lines.push(`Compared ${listLength(result.comparisons)}`);
    lines.push(`Aligned ${count(counts.aligned)}`);
    lines.push(`Changed ${count(counts.different) + count(counts.missing) + count(counts.unexpected)}`);
    lines.push(`Partial ${count(counts.incomplete)}`);
    lines.push(`Rejected ${listLength(desired.rejected)}`);
  } else if (document.kind === 'domain_change') {
    lines.push(`Authority ${listLength(result.authoritativeRecordMatrix)} rows`);
    lines.push(`Resolvers ${listLength(result.resolverDivergenceMatrix)} rows`);
  } else if (document.kind === 'dns_convergence') {
    lines.push(`Observers ${listLength(result.observers)}`);
    lines.push(`Snapshots ${listLength(result.snapshots)}`);
    lines.push(`Record sets ${listLength(result.rows)}`);
  } else if (document.kind === 'nameserver_preflight') {
    const rows = Array.isArray(result.rows) ? result.rows : [];
    lines.push(`Servers ${rows.length}`);
    lines.push(`Ready  ${rows.filter((item) => record(item).ready === true).length}`);
    const dependencies = result.dependencies as NameserverDependencies;
    lines.push('What the names share, from the supplied evidence (not part of readiness)');
    lines.push(`  Parent names  ${safeTerminalValue(nameserverParentSummary(dependencies), '', 600)}`);
    lines.push(`  Addresses     ${safeTerminalValue(nameserverAddressSummary(dependencies))}`);
    for (const shared of dependencies.sharedAddresses) lines.push(`    ${safeTerminalValue(shared.address)}: ${shared.nameservers.map((name) => safeTerminalValue(name, '', 253)).join(', ')}`);
  } else if (document.kind === 'trust_store') {
    lines.push(`Stores ${count(counts.stores)}`);
    lines.push(`Matched ${count(counts.anchorObserved)}`);
    lines.push(`Not observed ${count(counts.notObserved)}`);
    lines.push(`Inconclusive ${count(counts.inconclusive)}`);
  } else if (document.kind === 'domain_portfolio') {
    const unknownCounts = record(result.unknownCounts);
    lines.push(`Assets ${listLength(result.assets)}`);
    lines.push(`Dependencies ${listLength(result.simulations)}`);
    lines.push(`Renewals ${listLength(result.renewalQueue)}`);
    lines.push(`Recovery ${listLength(result.recoveryCycles)}`);
    lines.push(`Unknown ${Object.values(unknownCounts).reduce<number>((total, value) => total + count(value), 0)}`);
  } else if (document.kind === 'cryptographic_assurance') {
    const cards = Array.isArray(result.cards) ? result.cards : [];
    for (const value of cards) {
      const card = record(value);
      lines.push(`${safeTerminalValue(card.label ?? card.family, 'Evidence')}  ${safeTerminalValue(card.state, 'unavailable').replaceAll('_', ' ')} (${safeTerminalValue(card.completeness, 'unavailable')})`);
      lines.push(`  Source ${safeTerminalValue(card.source, 'not supplied')}`);
      lines.push(`  Authority ${safeTerminalValue(card.authority, 'not supplied')}`);
      const cardLimitations = Array.isArray(card.limitations) ? card.limitations : [];
      for (const limitation of cardLimitations) {
        if (typeof limitation === 'string') lines.push(`  Limitation: ${safeTerminalValue(limitation)}`);
      }
    }
  } else {
    for (const [label, key] of [
      ['Records', 'records'],
      ['Rejected', 'rejectedCount'],
      ['Matches', 'matchingAuthorizationCount'],
    ] as const) {
      const candidate = result[key];
      if (Array.isArray(candidate)) lines.push(`${label.padEnd(7)}${candidate.length}`);
      else if (typeof candidate === 'number') lines.push(`${label.padEnd(7)}${candidate}`);
    }
  }
  const reasons = Array.isArray(gate.reasons) ? gate.reasons : [];
  if (reasons.length) {
    lines.push('', 'Review reasons:');
    for (const reason of reasons.slice(0, 8)) {
      if (typeof reason === 'string') lines.push(`  - ${safeTerminalValue(reason)}`);
    }
    if (reasons.length > 8) lines.push(`  - ${reasons.length - 8} more reason(s) omitted.`);
  }
  lines.push('', 'Limitations:');
  for (const limitation of document.limitations) lines.push(`  - ${limitation}`);
  const nestedLimitations = Array.isArray(result.limitations) ? result.limitations : [];
  for (const limitation of nestedLimitations) {
    if (typeof limitation === 'string') lines.push(`  - ${safeTerminalValue(limitation)}`);
  }
  return `${lines.join('\n')}\n`;
}

export {
  DNSSEC_EVIDENCE_INPUT_SCHEMA,
  ENCRYPTED_DNS_PLAN_INPUT_SCHEMA,
  LOCAL_GEOIP_QUERY_SCHEMA,
  MAX_OFFLINE_EVIDENCE_INPUT_BYTES,
  OFFLINE_EVIDENCE_INPUT_VERSION,
  OFFLINE_EVIDENCE_REVIEW_SCHEMA,
  OFFLINE_EVIDENCE_REVIEW_VERSION,
  RDAP_SEARCH_INPUT_SCHEMA,
  RPKI_ROUTE_INPUT_SCHEMA,
  TLSA_EVIDENCE_INPUT_SCHEMA,
  buildOfflineEvidenceReview,
  buildOfflineEvidenceReviewWithLocalResources,
  formatOfflineEvidenceReview,
};
