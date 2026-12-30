import { buildBulkComparisonEvidence } from '../lib/bulk-comparison-evidence.mts';
import { lookupRegistrationDateFacts } from '../lib/lookup-key-facts.mts';
import { sourceEligibility } from '../packages/evidence/evidence-eligibility.mts';
import { recordOrEmpty } from '../lib/bounded-contract-normalizers.mts';
import {
  compareProjectedBulkDomains,
  projectBulkDomainComparison,
  projectBulkDnsQueryStates,
  type BulkDomainComparison,
} from '../packages/investigation/bulk-domain-comparison.mts';
import { relationshipObservation } from '../packages/comparison/relationship-observation.mts';
import { CliUsageError } from './errors.mts';
import { canonicalSavedLookup, parseSavedLookupDocument, type SavedLookupDocument, type UnknownRecord } from './saved-lookup.mts';
import { clockQualifiedDns, dnsCollectionState, lookupMxObservation } from '../packages/evidence/dns-query-outcome.mts';
import { lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import {
  AMBIGUOUS_REGISTRAR, completePublishedNameservers, publishedValueLimited, registrationPublications,
} from '../packages/evidence/registration-nameservers.mts';
import { DATE_ONLY_ORDER_UNKNOWN, registrationDate } from '../packages/evidence/registry-dates.mts';
import { formatSavedLookupFreshness, safeTerminalValue } from './formatters/terminal-shared.mts';
import { fieldPair } from './terminal-presentation.mts';

export const CLI_LOOKUP_DIFF_SCHEMA = 'whoisleuth.cli.lookup-diff';
export const CLI_LOOKUP_DIFF_VERSION = 1;

type CliLookupDiffDocument = Readonly<{
  schema: typeof CLI_LOOKUP_DIFF_SCHEMA;
  version: typeof CLI_LOOKUP_DIFF_VERSION;
  generatedAt: string;
  left: Readonly<{ domain: string; generatedAt: string; mode: 'deep' | 'fast' }>;
  right: Readonly<{ domain: string; generatedAt: string; mode: 'deep' | 'fast' }>;
  freshnessReference?: Readonly<{ basis: 'right_saved_lookup'; at: string }>;
  comparison: BulkDomainComparison;
  limitations: readonly string[];
}>;
type LookupDiffOptions = Readonly<{
  domainMode?: 'different' | 'same' | 'auto';
}>;

function text(value: unknown, maximum = 300): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\x00-\x1f\x7f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, maximum);
  return normalized || null;
}

function stringList(value: unknown, maximum = 100): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.slice(0, maximum * 2).flatMap((candidate) => {
    const normalized = text(candidate, 253)?.toLowerCase().replace(/\.$/u, '');
    return normalized ? [normalized] : [];
  }))].slice(0, maximum);
}

const MAX_COMPARISON_NAMESERVERS = 20;

function registrarLabel(parsed: UnknownRecord): string | null {
  const registrar = parsed.registrar;
  if (typeof registrar === 'string') return text(registrar);
  const source = recordOrEmpty(registrar);
  return text(source.name ?? source.org ?? source.handle);
}

function sourceState(value: unknown): 'complete' | 'error' | 'not_found' | 'partial' | 'skipped' | 'unavailable' | 'unsupported' {
  const normalized = text(value, 40)?.toLowerCase() || 'unavailable';
  if (normalized === 'success' || normalized === 'complete') return 'complete';
  if (normalized === 'not_found') return 'not_found';
  if (normalized === 'partial') return 'partial';
  if (normalized === 'skipped' || normalized === 'disabled' || normalized === 'not_applicable') return 'skipped';
  if (normalized === 'unsupported') return 'unsupported';
  if (normalized === 'error' || normalized === 'failed' || normalized === 'timeout' || normalized === 'rate_limited') return 'error';
  return 'unavailable';
}

function sourceCoverage(document: SavedLookupDocument, availability: UnknownRecord) {
  const diagnostics = recordOrEmpty(document.diagnostics);
  const entries = [
    ['rdap', recordOrEmpty(diagnostics.rdap).status],
    ['whois', recordOrEmpty(diagnostics.whois).status],
    ['availability', recordOrEmpty(diagnostics.availability).status],
    ['dns', dnsCollectionState(availability.dns)],
    ['http', recordOrEmpty(availability.http).status],
    ['tls', recordOrEmpty(availability.tls).status],
  ] as const;
  return entries.map(([source, status]) => ({ source, state: sourceState(status) }));
}

export function projectLookupComparison(saved: SavedLookupDocument) {
  const document = canonicalSavedLookup(saved);
  const retained = recordOrEmpty(document.availability);
  const availability: UnknownRecord = { ...retained, dns: clockQualifiedDns(retained.dns, recordOrEmpty(document.diagnostics).clockIssues) };
  const registrationAssessmentSource = availability.source === 'rdap' || availability.source === 'whois' || availability.source === 'dns'
    ? availability.source : null;
  const publications = registrationPublications(document);
  const registrySource = !publications.whoisLeads && (Object.keys(publications.rdap.parsed).length
    || (!Object.keys(publications.whois.parsed).length && availability.source === 'rdap')) ? 'rdap' : 'whois';
  const { parsed: preferredRegistry, name, source, label, registrarAmbiguous } = publications[registrySource];
  // A not-found or failed answer has no publication to identify. A successful one without content cannot support a comparison.
  const unidentified = (id: 'rdap' | 'whois') => {
    const { parsed, source: { state }, identified, mismatched } = publications[id];
    return mismatched || !identified && parsed.registrationStatus !== 'not_found' && ['complete', 'partial'].includes(sourceState(state))
      ? 'The registration publication does not identify this domain.' : undefined;
  };
  // Dates must belong to the publication named by this projection. An
  // incomplete value is unavailable, not evidence that a field is absent.
  const dates = (key: 'createdDate' | 'expiryDate') => lookupRegistrationDateFacts(document, key)
    .find(item => item.source === label);
  const created = dates('createdDate'), expires = dates('expiryDate');
  const limited = (item: typeof created) => item != null
    && !sourceEligibility({ state: item.sourceState, complete: item.complete }).eligible;
  const attributedAvailability = availability.source === registrySource ? availability : {};
  const publishedNameservers = preferredRegistry.nameservers ?? attributedAvailability.nameservers;
  const completeSet = completePublishedNameservers(preferredRegistry, source, document.registrableDomain, name);
  const registrar = registrarLabel(preferredRegistry);
  const dnssec = text(preferredRegistry.dnssec ?? attributedAvailability.dnssec, 40);
  const incomplete = (field: 'registrar' | 'dnssec', value: string | null) => publishedValueLimited(preferredRegistry, field)
    || value !== null && !sourceEligibility(source).eligible ? 'Incomplete registration publication.' : undefined;
  const unmatched = unidentified(registrySource);
  // The decision can repeat a value, but only the publication supports it.
  const unsupported = (value: unknown, published: unknown) => value != null && published == null
    ? 'The registration publication does not state this value.' : undefined;
  const incompleteDate = 'Incomplete or inconsistent registration date evidence.';
  const relationship = relationshipObservation(availability);
  const dns = recordOrEmpty(availability.dns);
  const hostname = lookupObservationHostname(availability);
  const mx = lookupMxObservation(availability, document.registrableDomain);
  const comparisonEvidence = buildBulkComparisonEvidence(availability);
  const credentialInputs = recordOrEmpty(recordOrEmpty(availability.credentialSurfaceProfile).inputs);
  const passwordCount = recordOrEmpty(credentialInputs.categories).password;
  const hasPasswordField = typeof availability.hasPasswordField === 'boolean' ? availability.hasPasswordField
    : typeof passwordCount === 'number' && Number.isSafeInteger(passwordCount) && passwordCount >= 0
      ? passwordCount > 0 : null;
  const comparison = projectBulkDomainComparison({
    domain: document.registrableDomain,
    status: 'complete',
    availability: text(availability.state, 40) || 'unknown',
    confidence: text(availability.confidence, 40) || 'unknown',
    registrar: registrar || '—',
    activity: text(availability.activityStatus) || '—',
    risk: null,
    opportunity: null,
    mutationTypes: [],
    trusted: null,
    error: '',
    scanDepth: document.mode,
    webCollectionQuality: availability.webCollectionQuality,
    createdDate: created?.value ?? null,
    expiryDate: expires?.value ?? null,
    nameservers: stringList(publishedNameservers, MAX_COMPARISON_NAMESERVERS),
    hasMx: typeof availability.hasMx === 'boolean' ? availability.hasMx : null,
    hasNullMx: typeof availability.hasNullMx === 'boolean' ? availability.hasNullMx : null,
    hasSpf: typeof availability.hasSpf === 'boolean' ? availability.hasSpf : null,
    hasDmarc: typeof availability.hasDmarc === 'boolean' ? availability.hasDmarc : null,
    activityStatus: text(availability.activityStatus, 40),
    pageTitle: text(availability.pageTitle),
    faviconHash: relationship.faviconHash,
    faviconPHash: relationship.faviconPHash,
    faviconMatch: null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    idnReferenceMatch: null,
    pageBaselineMatch: null,
    hasActiveBrandProfile: false,
    hasPasswordField,
    hasExternalFormAction: null,
    phishingLanguageMatch: null,
    riskModelVersion: null,
    riskFactors: [],
    dns: availability.dns,
    dnssec,
    comparisonEvidence,
    relationship,
    sourceCoverage: sourceCoverage(document, availability),
    profileContext: {
      sourceState: 'ready',
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: '',
    },
  }, {
    registrySource,
    registrationAssessmentSource,
    registrationLimitations: {
      registration: registrationAssessmentSource === 'rdap' || registrationAssessmentSource === 'whois'
        ? unidentified(registrationAssessmentSource) : undefined,
      registrar: unmatched ?? (registrarAmbiguous ? AMBIGUOUS_REGISTRAR : incomplete('registrar', registrar)),
      created: unmatched ?? (created?.dateOnlyOrderUnknown ? DATE_ONLY_ORDER_UNKNOWN
        : limited(created) ? incompleteDate : unsupported(created?.value, registrationDate(preferredRegistry, 'createdDate').value)),
      expires: unmatched ?? (limited(expires) ? incompleteDate : unsupported(expires?.value, registrationDate(preferredRegistry, 'expiryDate').value)),
      dnssec: unmatched ?? incomplete('dnssec', dnssec) ?? unsupported(dnssec, preferredRegistry.dnssec),
    },
    nameserversTruncated: !completeSet || completeSet.length > MAX_COMPARISON_NAMESERVERS
      || Array.isArray(publishedNameservers) && publishedNameservers.length > MAX_COMPARISON_NAMESERVERS,
    savedLookupDns: dns,
    savedMx: mx,
    dnsQueryStates: projectBulkDnsQueryStates(availability, document.registrableDomain, new Set(), hostname, mx),
  });
  if (!comparison) throw new CliUsageError('Lookup documents could not be compared.');
  return {
    domain: document.registrableDomain,
    savedDomain: saved.registrableDomain,
    generatedAt: document.generatedAt,
    mode: document.mode,
    hostname,
    selectedPage: availability.webObservationMode === 'selected_url',
    comparison,
  };
}

type LookupComparisonProjection = ReturnType<typeof projectLookupComparison>;

/** Identity within one registrable domain; selected URLs do not retain exact page identity. */
export function lookupFieldScopeKey(item: LookupComparisonProjection, field: LookupComparisonProjection['comparison']['fields'][number]): string | null {
  if (field.scope === 'page' && item.selectedPage) return null;
  if (field.scope === 'page' || field.scope === 'hostname') return item.hostname;
  return field.scope === 'registration' ? field.source : item.domain;
}

function buildCliLookupDiff(
  leftText: string,
  rightText: string,
  generatedAt = new Date().toISOString(),
  options: LookupDiffOptions = {},
): CliLookupDiffDocument {
  return compareSavedLookupDocuments(
    parseSavedLookupDocument(leftText, { label: 'Left lookup input' }),
    parseSavedLookupDocument(rightText, { label: 'Right lookup input' }),
    generatedAt, options,
  );
}

export function compareSavedLookupDocuments(
  left: SavedLookupDocument, right: SavedLookupDocument, generatedAt: string, options: LookupDiffOptions,
): CliLookupDiffDocument {
  return compareLookupProjections(projectLookupComparison(left), projectLookupComparison(right), generatedAt, options);
}

export function compareLookupProjections(
  left: LookupComparisonProjection,
  right: LookupComparisonProjection,
  generatedAt: string,
  options: LookupDiffOptions = {},
): CliLookupDiffDocument {
  const domainMode = options.domainMode === 'auto'
    ? left.domain === right.domain ? 'same' : 'different'
    : options.domainMode ?? 'different';
  if (domainMode === 'different' && left.domain === right.domain) {
    throw new CliUsageError('Lookup diff requires documents for two different domains.');
  }
  if (domainMode === 'same' && left.domain !== right.domain) {
    throw new CliUsageError('Lookup history requires observations for the same domain.');
  }
  const sameHostname = left.hostname !== null && left.hostname === right.hostname;
  const selectedPage = left.selectedPage || right.selectedPage;
  const comparison = compareProjectedBulkDomains(
    left.comparison, right.comparison,
    domainMode === 'same' ? right.generatedAt : null,
    {
      allowSameDomain: domainMode === 'same',
      scope: {
        sameHostname: domainMode === 'different' || sameHostname,
        sameHomepage: domainMode === 'different' || (sameHostname && !selectedPage),
        selectedPage,
      },
      ...(domainMode === 'same' ? { now: Date.parse(right.generatedAt) } : {}),
    },
  );
  if (!comparison) throw new CliUsageError('Lookup documents could not be compared.');
  return {
    schema: CLI_LOOKUP_DIFF_SCHEMA,
    version: CLI_LOOKUP_DIFF_VERSION,
    generatedAt,
    left: { domain: left.savedDomain, generatedAt: left.generatedAt, mode: left.mode },
    right: { domain: right.savedDomain, generatedAt: right.generatedAt, mode: right.mode },
    ...(comparison.observedAt ? {
      freshnessReference: { basis: 'right_saved_lookup' as const, at: comparison.observedAt },
    } : {}),
    comparison,
    limitations: [
      domainMode === 'same'
        ? 'This comparison uses bounded observations already present in two saved Lookup documents for the same domain and makes no network request.'
        : 'This command compares bounded observations already present in two saved Lookup documents and makes no network request.',
      'A missing value remains distinct from unavailable collection and from an observed difference.',
      ...(domainMode === 'same' ? [
        `Comparison freshness is relative to the right-hand saved Lookup (${right.generatedAt}), not the time this command ran.`,
      ] : []),
      domainMode === 'same'
        ? 'An observed difference can reflect a domain change or changed collection conditions and does not by itself establish current state, intent, safety, or maliciousness.'
        : 'Shared infrastructure or matching values do not establish common ownership, control, intent, safety, or maliciousness.',
    ],
  };
}

function formatCliLookupDiff(document: CliLookupDiffDocument, observations: readonly string[] = [], plain = false, width: number | null = null): string {
  const { rows, counts } = document.comparison;
  if (plain) return [
    `left: ${safeTerminalValue(document.left.domain)} (${document.left.mode})`,
    `left generated: ${safeTerminalValue(document.left.generatedAt)}`,
    `right: ${safeTerminalValue(document.right.domain)} (${document.right.mode})`,
    `right generated: ${safeTerminalValue(document.right.generatedAt)}`,
    ...observations,
    ...Object.entries(counts).map(([state, count]) => `${state}: ${count}`),
  ].join('\n') + '\n';
  const unchanged = rows.filter(row => row.state === 'equal');
  const unavailable = rows.filter(row => row.state === 'unavailable' || row.state === 'not_recorded');
  const observed = rows.filter(row => row.state === 'different' || row.state === 'conflicting' || row.state === 'missing');
  const output = [
    'Domain evidence diff',
    `Left             ${safeTerminalValue(document.left.domain)} · ${document.left.mode}`,
    `Left generated   ${safeTerminalValue(document.left.generatedAt)}`,
    `Right            ${safeTerminalValue(document.right.domain)} · ${document.right.mode}`,
    `Right generated  ${safeTerminalValue(document.right.generatedAt)}`,
    ...observations,
    ...(document.freshnessReference ? [`Freshness clock  ${formatSavedLookupFreshness(document.comparison.freshness)}`] : []),
    `Changed          ${counts.different}`,
    `Conflicting      ${counts.conflicting}`,
    `One-sided        ${counts.missing}`,
    `Unchanged        ${counts.equal}`,
    `Unavailable      ${unavailable.length}`,
    '',
  ];
  if (!observed.length) output.push('No bounded differences were observed in the comparable fields.');
  if (unchanged.length) output.push(`Unchanged fields: ${unchanged.map(row => safeTerminalValue(row.label)).join(', ')}`, '');
  for (const row of [...observed, ...unavailable]) {
    output.push(`${safeTerminalValue(row.label)} [${safeTerminalValue(row.state).replaceAll('_', ' ')}]`);
    output.push(...fieldPair(`  Left:  ${safeTerminalValue(row.left)}`, `  Right: ${safeTerminalValue(row.right)}`,
      row.state === 'different' ? width : null).flat());
    output.push(`  Source: ${safeTerminalValue(row.source)}`);
  }
  output.push('', 'Limitations:');
  for (const limitation of document.limitations) output.push(`  - ${safeTerminalValue(limitation)}`);
  return `${output.join('\n')}\n`;
}

export { buildCliLookupDiff, formatCliLookupDiff };
export type { CliLookupDiffDocument, LookupDiffOptions };
