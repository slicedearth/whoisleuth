import { registryAccessProfileLabel } from './registry-access.mts';
import { replayRegistrationTime } from './lookup-registration-times.mts';
import { lookupEvidenceScope, UNRELATED_DECISION_NOTE } from './lookup-evidence-scope.mts';
import { clockIssueSummary, qualifyLookupObservations } from './lookup-observation-times.mts';
import { isSupportedRegistryInsightsVersion } from '../packages/contracts/registry-insights.mts';
import { clockQualifiedDns, dnsAddressFamilyEvidence, dnsMailFlags } from '../packages/evidence/dns-query-outcome.mts';
import { AMBIGUOUS_REGISTRAR, hasMultipleRegistrars } from '../packages/evidence/registration-nameservers.mts';
import { DATE_ONLY_ORDER_UNKNOWN, registrationDate, type RegistrationDateField } from '../packages/evidence/registry-dates.mts';
import { retainedPageFieldEligibility } from '../packages/evidence/evidence-eligibility.mts';
import { isWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import {
  buildPortableGeneratorMetadata,
  portableGeneratorAttribution,
} from '../packages/analysis/portable-generator.mts';
import {
  technologyEvidenceRoles,
  type TechnologyEvidenceRole,
} from './technology-evidence-role.mts';

const MAX_REPORT_VALUE_LENGTH = 300;
const MAX_REPORT_LIST_ITEMS = 50;
const MAX_REPORT_COMPARISON_FIELDS = 20;
const MAX_REPORT_RISK_FACTORS = 20;

export const REPORT_READING_NOTE = 'Source status describes collection, not safety. The “Generated” time marks the export. Check each source for its own observation time and limitations.';

type UnknownRecord = Record<string, unknown>;
type ReportField = { label: string; value: string };
type ReportGroup = { title: string; fields: ReportField[] };
type ComparisonField = { label: string; status: string; rdap: string; whois: string };
type PublicationComparisonField = { label: string; status: string; registry: string; registrar: string };
type LookupEvidenceReportOptions = {
  includeAttribution?: boolean;
  registrarRdap?: unknown;
  registryRegistrarAmbiguous?: boolean;
  risk?: unknown;
};
type LookupEvidenceReport = {
  title: string;
  notice: string;
  metadata: ReportField[];
  query: ReportField[];
  assessment: ReportField[];
  registryGroups: ReportGroup[];
  registrarStanding: ReportField[];
  registryInterpretation: ReportField[];
  comparison: { health: ReportField[]; fields: ComparisonField[]; omitted: number };
  registrarComparison: { health: ReportField[]; fields: PublicationComparisonField[]; omitted: number };
  networkGroups: ReportGroup[];
  diagnostics: ReportField[];
  limitations: string[];
  attribution: string | null;
};

function objectOrEmpty(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function reportTechnologyNames(findings: unknown[], role: TechnologyEvidenceRole): string {
  return listText(findings
    .filter((finding) => technologyEvidenceRoles(finding).includes(role))
    .map((finding) => objectOrEmpty(finding).name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0));
}

function cleanReportText(value: unknown, fallback = 'Not reported'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const text = String(value)
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REPORT_VALUE_LENGTH);
  return text || fallback;
}

function displayLabel(value: unknown): string {
  return cleanReportText(value, 'Unknown')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function yesNoUnknown(value: unknown): string {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return 'Unknown';
}

function pageBoolean(availability: UnknownRecord, field: 'hasPasswordField' | 'hasExternalPasswordForm'): string {
  const value = availability[field];
  return yesNoUnknown(value === false && !retainedPageFieldEligibility(field, availability).eligible ? null : value);
}

function riskReport(value: unknown) {
  const source = objectOrEmpty(value);
  const score = Number.isInteger(source.score) && Number(source.score) >= 0 && Number(source.score) <= 100
    ? Number(source.score)
    : null;
  const modelVersion = Number.isInteger(source.modelVersion)
    && Number(source.modelVersion) > 0
    && Number(source.modelVersion) <= 10_000
    ? Number(source.modelVersion)
    : null;
  const factors = (Array.isArray(source.factors) ? source.factors : [])
    .slice(0, MAX_REPORT_RISK_FACTORS)
    .map((value) => {
      const factor = objectOrEmpty(value);
      const label = cleanReportText(factor.label, '');
      const deltaValue = factor.delta ?? factor.points;
      const delta = Number.isInteger(deltaValue) && Math.abs(Number(deltaValue)) <= 100
        ? Number(deltaValue)
        : null;
      if (!label || delta === null) return null;
      return `${label} (${delta > 0 ? '+' : ''}${delta})`;
    })
    .filter((value): value is string => value !== null);
  return { score, modelVersion, factors };
}

function listText(value: unknown): string {
  if (!Array.isArray(value) || !value.length) return 'Not reported';
  const candidates = value
    .slice(0, MAX_REPORT_LIST_ITEMS)
    .map((item) => cleanReportText(item).slice(0, 120));
  const retained: string[] = [];
  for (const candidate of candidates) {
    const next = [...retained, candidate].join(', ');
    // Reserve enough room for the omission suffix so it is never hidden by
    // the per-value display boundary.
    if (next.length > MAX_REPORT_VALUE_LENGTH - 40) break;
    retained.push(candidate);
  }
  const omitted = value.length - retained.length;
  return `${retained.join(', ')}${omitted > 0 ? ` (and ${omitted} more)` : ''}`;
}

function entityName(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const entity = value as UnknownRecord;
  return entity.name || entity.org || entity.handle || null;
}

function lifecycleValue(source: UnknownRecord, field: RegistrationDateField, observedAt: string | null): unknown {
  const date = registrationDate(source, field, observedAt);
  if (date.dateOnlyOrderUnknown) return `${date.value} · ${DATE_ONLY_ORDER_UNKNOWN}`;
  const lifecycle = objectOrEmpty(source.lifecycle);
  return lifecycle[`${field}Iso`] || lifecycle[field] || source[`${field}Iso`] || source[field] || null;
}

function reportField(label: string, value: unknown, fallback = 'Not reported'): ReportField {
  return { label, value: cleanReportText(value, fallback) };
}

function buildLookupEvidenceReport(
  document: unknown,
  options: LookupEvidenceReportOptions = {},
): LookupEvidenceReport {
  const report = objectOrEmpty(document);
  const application = objectOrEmpty(report.application);
  const generator = buildPortableGeneratorMetadata(application.version);
  const query = objectOrEmpty(report.query);
  const diagnostics = objectOrEmpty(report.diagnostics);
  const rdapDiagnostics = objectOrEmpty(diagnostics.rdap);
  const whoisDiagnostics = objectOrEmpty(diagnostics.whois);
  const availabilityDiagnostics = objectOrEmpty(diagnostics.availability);
  const registrarRdapDiagnostics = objectOrEmpty(rdapDiagnostics.registrar);
  const registryAccess = objectOrEmpty(diagnostics.registryAccess);
  const exportedAt = typeof report.generatedAt === 'string' ? report.generatedAt : '';
  const analysis = objectOrEmpty(report.analysis);
  const scope = lookupEvidenceScope(report.schemaVersion, query, objectOrEmpty(analysis.availability), objectOrEmpty(report.sources));
  if (scope === 'refused') throw new Error('Lookup evidence observation hostname does not match its collection contract.');
  const { sources, availability, issues } = qualifyLookupObservations({
    sources: objectOrEmpty(report.sources), diagnostics, availability: objectOrEmpty(scope === 'withheld' ? null : analysis.availability),
  }, { exportedAt, portable: true });
  const rdap = objectOrEmpty(sources.rdap);
  const whois = objectOrEmpty(sources.whois);
  const registryTime = replayRegistrationTime('rdap', rdap, rdapDiagnostics, exportedAt);
  const directoryTime = replayRegistrationTime('whois', whois, whoisDiagnostics, exportedAt);
  const displayTime = (clock: ReturnType<typeof replayRegistrationTime>) => clock.afterExport
    ? clock.afterExport + ' (later than the export clock; not used for chronology)' : clock.observedAt;
  const networkContext = objectOrEmpty(sources.network);
  const networkEndpoint = objectOrEmpty(networkContext.endpoint);
  const networkRdap = objectOrEmpty(networkContext.rdap);
  const networkRegistration = objectOrEmpty(networkContext.network);
  const rdapParsed = objectOrEmpty(rdap.parsed);
  const whoisParsed = objectOrEmpty(whois.parsed);
  const quality = isWebCollectionQuality(availability.webCollectionQuality) ? availability.webCollectionQuality : null;
  const comparison = objectOrEmpty(analysis.registryComparison);
  const registryInsights = objectOrEmpty(analysis.registryInsights);
  const registryLifecycle = objectOrEmpty(registryInsights.lifecycle);
  const registryLocks = objectOrEmpty(registryLifecycle.locks);
  const contactDisclosure = objectOrEmpty(registryInsights.contactDisclosure);
  const registryDisclosure = objectOrEmpty(contactDisclosure.registryRdap);
  const whoisDisclosure = objectOrEmpty(contactDisclosure.whois);
  const registryReconciliation = objectOrEmpty(registryInsights.reconciliation);
  const registryPublications = Array.isArray(registryInsights.publications)
    ? registryInsights.publications.map(objectOrEmpty)
    : [];
  const comparisonHealth = objectOrEmpty(comparison.sourceHealth);
  const rdapComparisonHealth = objectOrEmpty(comparisonHealth.rdap);
  const whoisComparisonHealth = objectOrEmpty(comparisonHealth.whois);
  const registrarComparison = objectOrEmpty(analysis.registrarPublicationComparison);
  const registrarStanding = objectOrEmpty(analysis.registrarStanding);
  const registrarAccreditation = objectOrEmpty(registrarStanding.accreditation);
  const registrarCompliance = objectOrEmpty(registrarStanding.compliance);
  const registrarStandingAssessment = objectOrEmpty(registrarStanding.assessment);
  const registrarActions = Array.isArray(registrarCompliance.actions)
    ? registrarCompliance.actions.slice(0, 5).map(objectOrEmpty)
    : [];
  const registrarNoticeSummary = registrarCompliance.state === 'reviewed_no_match'
    ? `None in the reviewed ${cleanReportText(registrarCompliance.catalogueYear, 'current-year')} catalogue`
    : registrarCompliance.state === 'not_applicable'
      ? 'Not assessed without one unambiguous registrar IANA ID'
      : registrarCompliance.state === 'stale'
        ? 'No matching action retained; the reviewed catalogue is stale'
        : registrarCompliance.state === 'unavailable'
          ? 'Unavailable because the retained catalogue could not be validated'
          : 'No matching action was represented';
  const registrarComparisonHealth = objectOrEmpty(registrarComparison.sourceHealth);
  const registryPublicationHealth = objectOrEmpty(registrarComparisonHealth.registry);
  const registrarPublicationHealth = objectOrEmpty(registrarComparisonHealth.registrar);
  const registrarRdap = objectOrEmpty(options.registrarRdap);
  const includeRegistrarPublication = Object.keys(registrarRdap).length > 0;
  const registrarClock = replayRegistrationTime('rdap', registrarRdap, registrarRdapDiagnostics, exportedAt);
  const registrarTime = displayTime(registrarClock);
  const registrarRdapParsed = objectOrEmpty(registrarRdap.parsed);
  const registryAmbiguous = options.registryRegistrarAmbiguous || hasMultipleRegistrars(rdapParsed);
  const registrarAmbiguous = registrarRdapParsed.registrarAmbiguous === true || hasMultipleRegistrars(registrarRdapParsed);
  const dns = objectOrEmpty(availability.dns);
  const mail = dnsMailFlags(clockQualifiedDns(dns, { ...objectOrEmpty(diagnostics.clockIssues), ...issues }), availability);
  const dnsRecords = objectOrEmpty(dns.records);
  const soa = objectOrEmpty(Array.isArray(dnsRecords.soa) ? dnsRecords.soa[0] : null);
  const http = objectOrEmpty(availability.http);
  const httpResponse = objectOrEmpty(http.response);
  const tls = objectOrEmpty(availability.tls);
  const tlsAuthorization = objectOrEmpty(tls.authorization);
  const tlsHostname = objectOrEmpty(tls.hostname);
  const tlsValidity = objectOrEmpty(tls.validity);
  const tlsCertificate = objectOrEmpty(tls.certificate);
  const technology = objectOrEmpty(availability.technologyProfile);
  const technologyFindings = Array.isArray(technology.findings) ? technology.findings : [];
  const risk = riskReport(options.risk);
  const titleTarget = query.registrableDomain || query.submitted || 'Unknown domain';
  const registryAccessSuffix = [5, 6, 7, 8].includes(Number(diagnostics.version)) && registryAccess.authority === 'context_only'
    && typeof registryAccess.suffix === 'string'
    ? cleanReportText(registryAccess.suffix, '')
    : '';
  const registryAccessFields: ReportField[] = registryAccessSuffix ? [
    reportField('Registry access suffix', `.${registryAccessSuffix}`),
    reportField('WHOIS access', registryAccessProfileLabel(registryAccess.whoisAccessProfile)),
    reportField('RDAP access', registryAccessProfileLabel(registryAccess.rdapAccessProfile)),
    reportField('Registry access note', registryAccess.limitation),
  ] : [];

  const groups = {
    registryRdap: {
      title: 'Registry RDAP',
      fields: [
        reportField('Source status', displayLabel(rdapDiagnostics.status || rdap.status)),
        reportField('Endpoint', rdap.endpoint),
        reportField('HTTP status', rdap.httpStatus),
        reportField('Fetched', displayTime(registryTime)),
        reportField('Domain', rdapParsed.domain),
        reportField('Registry object ID', rdapParsed.handle),
        reportField('Registrar', registryAmbiguous ? AMBIGUOUS_REGISTRAR : entityName(rdapParsed.registrar)),
        reportField('Registrar IANA ID', rdapParsed.registrarIanaId),
        reportField('Created', lifecycleValue(rdapParsed, 'createdDate', registryTime.observedAt)),
        reportField('Expires', lifecycleValue(rdapParsed, 'expiryDate', registryTime.observedAt)),
        reportField('Last updated', lifecycleValue(rdapParsed, 'updatedDate', registryTime.observedAt)),
        reportField('DNSSEC', rdapParsed.dnssec),
        reportField('Statuses', listText(rdapParsed.statuses)),
        reportField('Name servers', listText(rdapParsed.nameservers)),
        reportField('Server-declared truncation', yesNoUnknown(rdapParsed.serverTruncated)),
      ],
    },
    registrarRdap: {
      title: 'Registrar RDAP',
      fields: [
        reportField('Source status', displayLabel(registrarRdapDiagnostics.status || registrarRdap.status)),
        reportField('Endpoint', registrarRdap.endpoint),
        reportField('Transport', displayLabel(registrarRdap.transportSecurity)),
        reportField('HTTP status', registrarRdap.upstreamStatus),
        reportField('Fetched', registrarTime),
        reportField('Domain', registrarRdapParsed.domain),
        reportField('Registrar', registrarAmbiguous ? AMBIGUOUS_REGISTRAR : entityName(registrarRdapParsed.registrar)),
        reportField('Registrar IANA ID', registrarRdapParsed.registrarIanaId),
        reportField('Created', lifecycleValue(registrarRdapParsed, 'createdDate', registrarClock.observedAt)),
        reportField('Expires', lifecycleValue(registrarRdapParsed, 'expiryDate', registrarClock.observedAt)),
        reportField('Last updated', lifecycleValue(registrarRdapParsed, 'updatedDate', registrarClock.observedAt)),
        reportField('DNSSEC', registrarRdapParsed.dnssec),
        reportField('Statuses', listText(registrarRdapParsed.statuses)),
        reportField('Name servers', listText(registrarRdapParsed.nameservers)),
        reportField('Server-declared truncation', yesNoUnknown(registrarRdapParsed.serverTruncated)),
      ],
    },
    whois: {
      title: 'WHOIS',
      fields: [
        reportField('Source status', displayLabel(whoisDiagnostics.status || whois.status)),
        reportField('Queried', displayTime(directoryTime)),
        reportField('Authoritative hop', whois.authoritativeHop),
        reportField('Failed hop', whois.failedHop),
        reportField('Domain', whoisParsed.domainName),
        reportField('Registry object ID', whoisParsed.registryDomainId),
        reportField('Registrar', entityName(whoisParsed.registrar)),
        reportField('Registrar IANA ID', whoisParsed.registrarIanaId),
        reportField('Created', lifecycleValue(whoisParsed, 'createdDate', directoryTime.observedAt)),
        reportField('Expires', lifecycleValue(whoisParsed, 'expiryDate', directoryTime.observedAt)),
        reportField('Last updated', lifecycleValue(whoisParsed, 'updatedDate', directoryTime.observedAt)),
        reportField('DNSSEC', whoisParsed.dnssec),
        reportField('Statuses', listText(whoisParsed.statuses)),
        reportField('Name servers', listText(whoisParsed.nameservers)),
      ],
    },
    dns: {
      title: 'DNS and mail',
      fields: [
        reportField('DNS status', displayLabel(dns.status)),
        reportField('A address result', dnsAddressFamilyEvidence(dns, 'a').value),
        reportField('AAAA address result', dnsAddressFamilyEvidence(dns, 'aaaa').value),
        reportField('Observed', dns.observedAt),
        reportField('Name servers', listText(availability.nameservers)),
        reportField('MX hosts', listText(availability.mxHosts)),
        reportField('SOA primary server', soa.nsname),
        reportField('SOA hostmaster', soa.hostmaster),
        reportField('SOA serial', soa.serial),
        reportField('SOA refresh', soa.refresh),
        reportField('SOA retry', soa.retry),
        reportField('SOA expire', soa.expire),
        reportField('SOA minimum TTL', soa.minttl),
      ],
    },
    website: {
      title: 'Website',
      fields: [
        reportField('Probe status', displayLabel(http.status || availability.websiteProbeStatus)),
        reportField('Observed', http.observedAt),
        reportField('Final URL', http.finalUrl),
        reportField('HTTP response', httpResponse.status),
        reportField('Content type', httpResponse.contentType),
        reportField('Redirects', http.redirectCount),
        reportField('Page title', availability.pageTitle),
        reportField('Password field observed', pageBoolean(availability, 'hasPasswordField')),
        reportField('Password form declares external destination', pageBoolean(availability, 'hasExternalPasswordForm')),
        reportField('Authoritative nameserver evidence', listText(availability.nameservers)),
        reportField('Observed edge, CDN, reverse proxy or WAF', reportTechnologyNames(technologyFindings, 'observed_edge')),
        reportField('Application-platform indicators', reportTechnologyNames(technologyFindings, 'application_platform')),
        reportField('Framework or runtime indicators', reportTechnologyNames(technologyFindings, 'framework_runtime')),
        reportField('Embedded or third-party dependencies', reportTechnologyNames(technologyFindings, 'embedded_dependency')),
        reportField('Origin host', 'Not established from retained evidence'),
      ],
    },
    tls: {
      title: 'TLS',
      fields: [
        reportField('TLS status', displayLabel(tls.status)),
        reportField('Observed', tls.observedAt),
        reportField('Protocol', tls.protocol),
        reportField('Runtime trust', yesNoUnknown(tlsAuthorization.authorized)),
        reportField('Hostname match', yesNoUnknown(tlsHostname.matches)),
        reportField('Certificate validity', displayLabel(tlsValidity.status)),
        reportField('Certificate fingerprint', tlsCertificate.fingerprintSha256),
      ],
    },
    networkRegistration: {
      title: 'Observed network registration',
      fields: [
        reportField('Source status', displayLabel(networkContext.status)),
        reportField('Selected address', networkEndpoint.address),
        reportField('Selected from', displayLabel(networkEndpoint.selectedFrom)),
        reportField('IP RDAP endpoint', networkRdap.endpoint),
        reportField('IP RDAP fetched', networkRdap.fetchedAt),
        reportField('Registered network', networkRegistration.name),
        reportField('Network holder', networkRegistration.holder),
        reportField('Network handle', networkRegistration.handle),
        reportField('CIDR ranges', listText(networkRegistration.cidrs)),
        reportField('Address range', networkRegistration.startAddress && networkRegistration.endAddress
          ? `${networkRegistration.startAddress} to ${networkRegistration.endAddress}` : null),
        reportField('Country', networkRegistration.country),
        reportField('Network type', networkRegistration.networkType),
        reportField('RDAP database updated', networkRegistration.databaseUpdatedAt),
        reportField('Complete response', yesNoUnknown(networkContext.complete)),
        reportField('Truncated response', yesNoUnknown(networkContext.truncated)),
        reportField('Limitations', listText(networkContext.limitations)),
      ],
    },
  } satisfies Record<string, ReportGroup>;

  const comparisonFields: ComparisonField[] = Array.isArray(comparison.fields)
    ? comparison.fields.slice(0, MAX_REPORT_COMPARISON_FIELDS).map((value) => {
      const item = objectOrEmpty(value);
      // The portable comparison has no contact inventory. A readable report can still explain the omission.
      const ambiguous = registryAmbiguous && item.label === 'Registrar';
      return {
        label: cleanReportText(item.label),
        status: ambiguous ? 'Not comparable' : displayLabel(item.status),
        rdap: ambiguous ? AMBIGUOUS_REGISTRAR : cleanReportText(item.rdapDisplay),
        whois: cleanReportText(item.whoisDisplay),
      };
    })
    : [];
  const registrarComparisonFields: PublicationComparisonField[] = Array.isArray(registrarComparison.fields)
    ? registrarComparison.fields.slice(0, MAX_REPORT_COMPARISON_FIELDS).map((value) => {
      const item = objectOrEmpty(value);
      const registrar = item.label === 'Registrar';
      return {
        label: cleanReportText(item.label),
        status: registrar && (registryAmbiguous || registrarAmbiguous) ? 'Not comparable' : displayLabel(item.status),
        registry: registrar && registryAmbiguous ? AMBIGUOUS_REGISTRAR : cleanReportText(item.registryDisplay),
        registrar: registrar && registrarAmbiguous ? AMBIGUOUS_REGISTRAR : cleanReportText(item.registrarDisplay),
      };
    })
    : [];

  return {
    title: cleanReportText(titleTarget),
    notice: 'Human-readable summary of the bounded, privacy-minimised JSON evidence package. Raw RDAP JSON, WHOIS response bodies, contact records, and other excluded collection data are not included in either artefact.',
    metadata: [
      reportField('Generated', report.generatedAt),
      reportField('Generator', application.version ? `${application.name || 'WHOISleuth'} ${application.version}` : application.name || 'WHOISleuth'),
      reportField('Project', application.projectUrl),
      reportField('Report contract', `${cleanReportText(report.schema)} v${cleanReportText(report.schemaVersion)}`),
    ],
    query: [
      reportField('Submitted', query.submitted),
      reportField('Type', displayLabel(query.type)),
      reportField('Input hostname', query.inputHostname),
      reportField('Registrable domain', query.registrableDomain),
      reportField('Subdomain input', yesNoUnknown(query.isSubdomain)),
    ],
    assessment: [
      reportField('Availability', displayLabel(availability.state)),
      reportField('Confidence', displayLabel(availability.confidence)),
      reportField('Risk score', risk.score === null ? null : `${risk.score}/100`),
      reportField('Risk model', risk.modelVersion === null ? null : `v${risk.modelVersion}`),
      reportField('Risk factors', risk.factors.length ? listText(risk.factors) : risk.score === null ? null : 'None observed'),
      reportField('Detail', availability.detail === 'Domain is registered and shows no for-sale signals.' && quality?.page !== 'complete'
        ? 'The domain is registered. A complete website observation was not recorded.' : availability.detail),
      reportField('Website activity', displayLabel(availability.activityStatus)),
      reportField('Website observation', availability.websiteProbeDetail),
      reportField('Core Deep sources enabled', yesNoUnknown(availability.deepScanComplete)),
      reportField('Page and favicon collection', displayLabel(quality?.combined)),
      reportField('MX observed', yesNoUnknown(mail.hasMx)),
      reportField('SPF observed', yesNoUnknown(mail.hasSpf)),
      reportField('DMARC observed', yesNoUnknown(mail.hasDmarc)),
    ],
    registryGroups: [
      groups.registryRdap,
      ...(includeRegistrarPublication ? [groups.registrarRdap] : []),
      groups.whois,
    ],
    registrarStanding: registrarStanding.version === 1 ? [
      reportField('Assessment', displayLabel(registrarStandingAssessment.label || registrarStandingAssessment.state)),
      reportField('Detail', registrarStandingAssessment.detail),
      reportField('Registrar IANA ID', registrarStanding.ianaId),
      reportField('IANA accreditation', displayLabel(registrarAccreditation.state)),
      reportField('IANA source health', displayLabel(registrarAccreditation.sourceHealth)),
      reportField('IANA source', registrarAccreditation.sourceUrl),
      reportField('IANA catalogue reviewed', registrarAccreditation.observedAt),
      reportField('ICANN notice state', displayLabel(registrarCompliance.state)),
      reportField('ICANN source health', displayLabel(registrarCompliance.sourceHealth)),
      reportField('ICANN source', registrarCompliance.sourceUrl),
      reportField('ICANN catalogue reviewed', registrarCompliance.reviewedAt),
      ...(registrarActions.length
        ? registrarActions.map((action, index) => reportField(
            `Official notice ${index + 1}`,
            `${displayLabel(action.type)} issued ${cleanReportText(action.issuedOn)}; source ${cleanReportText(action.sourceUrl)}${action.indexOutcome ? `; index outcome ${cleanReportText(action.indexOutcome)}` : ''}`,
          ))
        : [reportField('Matching official notices', registrarNoticeSummary)]),
      reportField('Standing limitations', listText(registrarStanding.limitations)),
      reportField('Review steps', listText(registrarStanding.nextActions)),
    ] : [],
    registryInterpretation: isSupportedRegistryInsightsVersion(registryInsights.version) ? [
      reportField('Lifecycle', displayLabel(registryLifecycle.label)),
      reportField('Raw lifecycle statuses', listText(registryLifecycle.rawStatuses)),
      reportField('Client registration lock observed', yesNoUnknown(registryLocks.client)),
      reportField('Server registration lock observed', yesNoUnknown(registryLocks.server)),
      reportField('Registry RDAP disclosure', displayLabel(registryDisclosure.state)),
      reportField('WHOIS disclosure', displayLabel(whoisDisclosure.state)),
      reportField('Reconciliation', displayLabel(registryReconciliation.state)),
      reportField('Reconciliation summary', registryReconciliation.summary),
      reportField('Complete publications', registryPublications.filter((item) => item.state === 'complete').length),
      reportField('Partial publications', registryPublications.filter((item) => item.state === 'partial').length),
      reportField('Unavailable publications', registryPublications.filter((item) => item.state === 'unavailable').length),
      reportField('Published escalation routes', Array.isArray(registryInsights.abuseRouting)
        ? registryInsights.abuseRouting.length
        : 'Excluded from this privacy-minimised report; publication count unavailable'),
      reportField('Interpretation limit', contactDisclosure.limitation),
    ] : [],
    comparison: {
      health: [
        reportField('RDAP health', displayLabel(rdapComparisonHealth.status)),
        reportField('WHOIS health', displayLabel(whoisComparisonHealth.status)),
      ],
      fields: comparisonFields,
      omitted: Math.max(0, (Array.isArray(comparison.fields) ? comparison.fields.length : 0) - comparisonFields.length),
    },
    registrarComparison: {
      health: [
        reportField('Registry RDAP health', displayLabel(registryPublicationHealth.status)),
        reportField('Registrar RDAP health', displayLabel(registrarPublicationHealth.status)),
      ],
      fields: registrarComparisonFields,
      omitted: Math.max(0, (Array.isArray(registrarComparison.fields) ? registrarComparison.fields.length : 0) - registrarComparisonFields.length),
    },
    networkGroups: [
      groups.dns,
      groups.website,
      groups.tls,
      ...(networkContext.contextVersion === 1 ? [groups.networkRegistration] : []),
    ],
    diagnostics: [
      reportField('Diagnostics version', diagnostics.version),
      reportField('RDAP', displayLabel(rdapDiagnostics.status)),
      reportField('Registrar RDAP', displayLabel(registrarRdapDiagnostics.status)),
      ...(!includeRegistrarPublication && registrarTime ? [reportField('Registrar RDAP fetched', registrarTime)] : []),
      reportField('WHOIS', displayLabel(whoisDiagnostics.status)),
      reportField('Availability', displayLabel(availabilityDiagnostics.status)),
      ...(networkContext.contextVersion === 1 ? [reportField('Observed network context', displayLabel(networkContext.status))] : []),
      ...registryAccessFields,
    ],
    limitations: [
      ...(scope === 'withheld' ? [UNRELATED_DECISION_NOTE] : []),
      ...clockIssueSummary({ ...objectOrEmpty(diagnostics.clockIssues), ...issues }),
      'This report summarises point-in-time observations and registry publications. It does not prove ownership, activity, availability, or maliciousness.',
      'Missing, skipped, partial, unsupported, or failed sources are inconclusive rather than negative evidence.',
      'The Risk score is a versioned heuristic review priority, not a probability or determination of maliciousness. Review its listed factors and the underlying source states.',
      'The JSON evidence package is a bounded, privacy-minimised projection. It excludes raw registry and WHOIS payloads, contact records, authentication and session material, and unreviewed fields.',
      ...(networkContext.contextVersion === 1 ? [
        'Observed network registration describes one point-in-time public endpoint. It may identify an edge or shared network rather than the origin host and does not prove control, ownership, intent, or maliciousness.',
      ] : []),
      'Nameserver identity does not establish operator or web-host ownership. Edge and application-platform indicators do not establish concealed origin infrastructure.',
      ...(registryAccessFields.length ? [
        'Registry access constraints describe collection reachability only. They do not decide registration, availability, ownership, safety, or maliciousness.',
      ] : []),
    ],
    attribution: options.includeAttribution === false
      ? null
      : portableGeneratorAttribution(generator),
  };
}

export {
  MAX_REPORT_COMPARISON_FIELDS,
  MAX_REPORT_LIST_ITEMS,
  MAX_REPORT_RISK_FACTORS,
  MAX_REPORT_VALUE_LENGTH,
  buildLookupEvidenceReport,
  cleanReportText,
};
export type {
  ComparisonField,
  LookupEvidenceReport,
  LookupEvidenceReportOptions,
  PublicationComparisonField,
  ReportField,
  ReportGroup,
  UnknownRecord,
};
