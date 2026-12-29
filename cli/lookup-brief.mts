import { parseSavedLookupDocument, type SavedLookupDocument, type UnknownRecord } from './saved-lookup.mts';
import { safeTerminalValue } from './formatters/terminal.mts';
import { compareRdapPublications, compareRegistrySources } from '../lib/registry-comparison.mts';
import { CLI_LOOKUP_BRIEF_SCHEMA, CLI_LOOKUP_BRIEF_VERSION } from '../packages/contracts/cli-lookup-brief.mts';
import { isWebCollectionQuality, webCollectionAllowsComparison, webCollectionQualityForCapture } from '../packages/evidence/collection-quality.mts';
import { clockQualifiedDns, dnsCollectionState, dnsMailFlags } from '../packages/evidence/dns-query-outcome.mts';
import { lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import { normalizeExplicitIsoTimestamp, qualifyPublishedTime } from '../packages/evidence/observation.mts';
import { clockIssueSummary } from '../lib/lookup-observation-times.mts';
import { eligibleLookupDate, lookupRegistrationCreatedObservations, registrationObservationClocks } from '../lib/lookup-key-facts.mts';
import { DATE_ONLY_ORDER_UNKNOWN } from '../packages/evidence/registry-dates.mts';
import {
  AMBIGUOUS_REGISTRAR, publishedRegistration, registrationPublications, registrationSourceState, registrationValueLimited, type RegistrationPublication,
} from '../packages/evidence/registration-nameservers.mts';

export { CLI_LOOKUP_BRIEF_SCHEMA, CLI_LOOKUP_BRIEF_VERSION };

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function text(value: unknown, maximum = 300): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(/[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maximum);
  return normalized || null;
}

function sourceState(value: unknown): string {
  return text(value, 40)?.toLowerCase() ?? 'unavailable';
}

function joinedText(value: unknown, maximumItems = 8): string | null {
  if (!Array.isArray(value)) return null;
  const retained = value.slice(0, maximumItems).flatMap((item) => {
    const normalized = text(item, 253);
    return normalized ? [normalized] : [];
  });
  if (!retained.length) return null;
  return `${retained.join(', ')}${value.length > retained.length ? ` (+${value.length - retained.length} more)` : ''}`;
}

function observedBoolean(value: unknown, positive: string, negative: string): string | null {
  return value === true ? positive : value === false ? negative : null;
}

type BriefSource = Readonly<{
  id: string;
  label: string;
  state: string;
  observedAt: string | null;
}>;

const LATE_LOOKUP = 'The saved Lookup time is later than this brief. Only sources observed by both times are dated.';

function contradictionRows(
  value: unknown,
  left: BriefSource,
  right: BriefSource,
  leftStateKey: string,
  rightStateKey: string,
  leftDisplayKey: string,
  rightDisplayKey: string,
) {
  const fields = Array.isArray(record(value).fields) ? record(value).fields as unknown[] : [];
  return fields.flatMap((fieldValue) => {
    const field = record(fieldValue);
    if (field.status !== 'conflict') return [];
    const label = text(field.label, 120) ?? 'Registration publication field';
    const observations = [
      Object.freeze({
        source: left,
        state: sourceState(field[leftStateKey] ?? left.state),
        value: text(field[leftDisplayKey], 300) ?? 'Value not retained',
      }),
      Object.freeze({
        source: right,
        state: sourceState(field[rightStateKey] ?? right.state),
        value: text(field[rightDisplayKey], 300) ?? 'Value not retained',
      }),
    ];
    return [Object.freeze({
      field: label,
      detail: `${left.label} and ${right.label} publish different values for ${label}.`,
      observations: Object.freeze(observations),
    })];
  });
}

export function buildCliLookupBrief(input: string, generatedAt = new Date().toISOString()) {
  return buildCliLookupBriefFromDocument(parseSavedLookupDocument(input, { label: 'Lookup brief input' }), generatedAt);
}

export function buildCliLookupBriefFromDocument(document: SavedLookupDocument, generatedAt: string) {
  const diagnostics = record(document.diagnostics);
  const availability = record(document.availability);
  const observationHostname = lookupObservationHostname(availability);
  const retainedQuality = availability.webCollectionQuality;
  const webQuality = webCollectionQualityForCapture(
    isWebCollectionQuality(retainedQuality) ? retainedQuality : undefined,
    document.mode,
  );
  const rdapDiagnostics = record(diagnostics.rdap);
  const registrarRdapDiagnostics = record(rdapDiagnostics.registrar);
  const whoisDiagnostics = record(diagnostics.whois);
  const availabilityDiagnostics = record(diagnostics.availability);
  const registrarAnswer = record(record(document.rdap).registrarRdap);
  const clocks = registrationObservationClocks(document);
  const { rdap, whois, decision, whoisLeads } = registrationPublications(document);
  const rdapLeads = Object.keys(rdap.parsed).length > 0 && !whoisLeads;
  const preferred = rdapLeads ? rdap : whois;
  const rdapStatus = registrationSourceState(rdapDiagnostics, record(document.rdap));
  const registrarStatus = registrationSourceState(registrarRdapDiagnostics, registrarAnswer);
  const whoisStatus = registrationSourceState(whoisDiagnostics, record(document.whois));
  function sourceObservation(
    id: string,
    label: string,
    stateValue: unknown,
    ...timeValues: unknown[]
  ): BriefSource {
    const times = timeValues.filter(value => value != null)
      .map(value => qualifyPublishedTime(value, document.generatedAt, generatedAt).observedAt);
    const observedAt = times.length && times.every(time => time === times[0]) ? times[0] ?? null : null;
    const state = sourceState(stateValue);
    // A source keeps its values when its time cannot be used, but not as a complete answer.
    const limited = times.includes(null) && ['success', 'complete', 'not_found'].includes(state);
    return Object.freeze({ id, label, state: limited ? 'partial' : state, observedAt });
  }
  const savedLater = qualifyPublishedTime(document.generatedAt, undefined, generatedAt).timeStatus === 'after_export';
  const rdapSource = sourceObservation('rdap', 'Registry RDAP', rdapStatus, clocks.rdapFetchedAt);
  const registrarRdapSource = sourceObservation('registrar_rdap', 'Registrar RDAP', registrarStatus, clocks.registrarFetchedAt);
  const whoisSource = sourceObservation('whois', 'WHOIS', whoisStatus, clocks.whoisQueriedAt);
  // The file records which times were refused. An unusable time stands in for one of those, and not for one that was never recorded.
  const issues = record(diagnostics.clockIssues);
  const clock = (family: string, value: unknown) => value ?? (issues[family] == null ? null : '');
  const availabilitySource = sourceObservation('availability', 'Authority-aware availability', availabilityDiagnostics.status ?? availability.status, clock('availability', availabilityDiagnostics.observedAt), availability.observedAt);
  const dns = clockQualifiedDns(availability.dns, issues);
  const http = record(availability.http);
  const tls = record(availability.tls);
  const dnsSource = sourceObservation('dns', 'DNS', dnsCollectionState(dns) ?? dns.state, clock('dns', dns.observedAt), dns.checkedAt);
  // An answer from after this review cannot show an absence either.
  const mail = dnsMailFlags(dns.observedAt != null && !dnsSource.observedAt ? { ...dns, observedAt: null, complete: false } : dns, availability);
  const httpSource = sourceObservation('http', 'HTTP and static page identity', http.status ?? http.state, clock('http', http.observedAt), http.checkedAt);
  const tlsSource = sourceObservation('tls', 'TLS', tls.status ?? tls.state, clock('tls', tls.observedAt), tls.checkedAt);
  const pageIdentity = record(availability.pageIdentity);
  const technology = record(availability.technologyProfile);
  const sslbl = record(document.sslbl);
  const pageAnalysisSource = sourceObservation(
    'page_analysis',
    'Static page analysis',
    webQuality.page,
    clock('page-identity', pageIdentity.observedAt),
    clock('technology', technology.observedAt),
  );
  const sslblSource = sourceObservation(
    'sslbl',
    'Local SSLBL certificate snapshot',
    sslbl.status,
    clock('sslbl', sslbl.observedAt),
  );
  const sources = [
    rdapSource,
    registrarRdapSource,
    whoisSource,
    availabilitySource,
    dnsSource,
    httpSource,
    tlsSource,
    pageAnalysisSource,
    ...(Object.keys(sslbl).length ? [sslblSource] : []),
  ];
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const preferredRegistrationSource = rdapLeads ? rdapSource : whoisSource;
  const created = eligibleLookupDate(document, 'createdDate');
  const creationNotes = created ? [] : lookupRegistrationCreatedObservations(document)
    .filter(item => item.dateOnlyOrderUnknown)
    .map(item => `${item.source} creation date ${item.value}: ${DATE_ONLY_ORDER_UNKNOWN}`);
  const expires = eligibleLookupDate(document, 'expiryDate');
  // The registration lookup retains this publication; it is not a service-host DNS check.
  const dnssecPublicationSource = availability.source === 'rdap' ? rdapSource
    : availability.source === 'whois' ? whoisSource : availabilitySource;
  const registrar = record(preferred.parsed.registrar).name ?? preferred.parsed.registrar, nameservers = joinedText(preferred.parsed.nameservers);
  // A publication supplies a fact only if it names this domain and no recorded limit can affect the value.
  const omitted = (publication: RegistrationPublication, field: 'registrar' | 'nameservers' | 'dnssec') =>
    !publication.identified || registrationValueLimited(publication, field);
  const registrarOmitted = omitted(preferred, 'registrar'), nameserversOmitted = omitted(preferred, 'nameservers');
  // A decision that names RDAP or WHOIS only repeats that publication, so the value is read from there.
  const dnssec = decision ? decision.parsed.dnssec : availability.dnssec;
  const dnssecOmitted = decision !== null && (dnssec == null || omitted(decision, 'dnssec'));
  const externalFormActions = record(pageIdentity.forms).externalActionOrigins;
  const passwordField = availability.hasPasswordField === true
    || webCollectionAllowsComparison('hasPasswordField', webQuality, document.mode)
    ? availability.hasPasswordField : null;
  const facts = [
    ['registration-state', 'Registration state', availability.state, availabilitySource.id],
    ['registrar', 'Registrar', registrarOmitted ? null : registrar, preferredRegistrationSource.id],
    ['created', 'Created', created?.value, created?.source === 'WHOIS' ? whoisSource.id : rdapSource.id],
    ['expires', 'Expires', expires?.value, expires?.source === 'WHOIS' ? whoisSource.id : rdapSource.id],
    ['name-servers', 'Name servers', nameserversOmitted ? null : nameservers, preferredRegistrationSource.id],
    ['dnssec', 'DNSSEC publication', dnssecOmitted ? null : dnssec, dnssecPublicationSource.id],
    ['website-activity', 'Website activity', availability.activityStatus, httpSource.id],
    ['page-title', 'Page title', availability.pageTitle, httpSource.id],
    ['mail-exchanger', 'Mail exchanger', observedBoolean(mail.hasMx, 'Observed', 'Not observed in retained DNS evidence'), dnsSource.id],
    ['spf', 'SPF publication', observedBoolean(mail.hasSpf, 'Observed', 'Not observed in retained DNS evidence'), dnsSource.id],
    ['dmarc', 'DMARC publication', observedBoolean(mail.hasDmarc, 'Observed', 'Not observed in retained DNS evidence'), dnsSource.id],
    ['password-input', 'Password input', observedBoolean(passwordField, 'Observed in static HTML', 'Not observed in retained static HTML'), pageAnalysisSource.id],
    ['external-form-actions', 'External form actions', Array.isArray(externalFormActions)
      && (externalFormActions.length > 0 || webCollectionAllowsComparison('hasExternalFormAction', webQuality, document.mode))
      ? `${externalFormActions.length} retained origin${externalFormActions.length === 1 ? '' : 's'}`
      : null, pageAnalysisSource.id],
    ['page-role', 'Page role', record(availability.pageRoleProfile).primaryRole, pageAnalysisSource.id],
    ['technology-indicators', 'Technology indicators', joinedText(
      Array.isArray(technology.findings)
        ? technology.findings.map((finding) => record(finding).name ?? record(finding).id)
        : null,
    ), pageAnalysisSource.id],
    ['certificate-warning-data', 'Certificate warning data', sslbl.verdict === 'listed'
      ? sslbl.status === 'stale' ? 'Historical fingerprint match' : 'Listed certificate review lead'
      : sslbl.verdict === 'not_listed' && sslbl.status === 'success' && sslbl.complete === true
        ? 'No match in retained local snapshot'
        : Object.keys(sslbl).length
          ? 'Inconclusive'
          : null, sslblSource.id],
  ].flatMap(([id, label, value, sourceId]) => {
    const normalized = text(value);
    const source = sourceById.get(String(sourceId));
    return normalized && source ? [Object.freeze({ id: String(id), label: String(label), value: normalized, source })] : [];
  });
  const incomplete = sources.filter((item) => !['complete', 'success'].includes(item.state));
  const registryComparison = compareRegistrySources(rdap.parsed, whois.parsed, {
    rdapFetchedAt: clocks.rdapFetchedAt, whoisQueriedAt: clocks.whoisQueriedAt, generatedAt: document.generatedAt,
    rdapStatus,
    whoisStatus,
  });
  const registrarComparison = compareRdapPublications(rdap.parsed, publishedRegistration(registrarRdapDiagnostics, registrarAnswer), {
    registryFetchedAt: clocks.rdapFetchedAt, registrarFetchedAt: clocks.registrarFetchedAt, generatedAt: document.generatedAt,
    registryStatus: rdapStatus,
    registrarStatus,
  });
  const contradictions = [
    ...contradictionRows(registryComparison, rdapSource, whoisSource, 'rdapState', 'whoisState', 'rdapDisplay', 'whoisDisplay'),
    ...contradictionRows(registrarComparison, rdapSource, registrarRdapSource, 'registryState', 'registrarState', 'registryDisplay', 'registrarDisplay'),
  ].slice(0, 16);
  const actionPlan = [
    ...(contradictions.length ? [{
      id: 'registration-publication-review',
      action: 'Review the separately attributed registration publications before relying on the conflicting fields.',
      reason: `${contradictions.length} conflicting publication field${contradictions.length === 1 ? '' : 's'} were retained with separate source values.`,
      expectedOutcome: 'Establish which observation is current, authoritative, or still unresolved.',
      evidence: 'registry publication comparison',
    }] : []),
    ...(incomplete.length ? [{
      id: 'source-state-review',
      action: `Refresh or explain the ${incomplete.map((item) => item.id).join(', ')} source state before treating missing values as meaningful.`,
      reason: 'At least one source was not complete in the saved observation.',
      expectedOutcome: 'Determine whether each limitation is transient, persistent, or expected for that source.',
      evidence: 'source health',
    }] : []),
    ...(document.mode === 'fast' ? [{
      id: 'collection-depth-review',
      action: 'Run a deliberate Deep lookup if DNS, HTTP, TLS, page, or network evidence is required.',
      reason: 'The saved observation used the intentionally narrower Fast contract.',
      expectedOutcome: 'Collect the explicitly selected additional source classes without implying that unavailable evidence is absent.',
      evidence: 'collection mode',
    }] : []),
    ...(sslbl.verdict === 'listed' ? [{
      id: 'certificate-warning-review',
      action: 'Review the matching certificate fingerprint alongside current TLS, page, and infrastructure evidence.',
      reason: 'The fingerprint appears in a historical certificate list that is no longer updated.',
      expectedOutcome: 'Assess the historical match against current evidence without treating it alone as a maliciousness verdict.',
      evidence: 'local SSLBL certificate snapshot',
    }] : []),
    {
      id: 'case-evidence-review',
      action: 'Pin only the facts needed for the decision and keep analyst hypotheses separate from observations.',
      reason: 'The brief organises one observation but does not create an analyst decision.',
      expectedOutcome: 'Preserve a reviewable boundary between observed facts, hypotheses, unknowns, and decisions.',
      evidence: 'case workflow',
    },
  ].slice(0, 6).map((item) => Object.freeze(item));
  const recommendedActions = actionPlan.map((item) => item.action);
  return Object.freeze({
    schema: CLI_LOOKUP_BRIEF_SCHEMA,
    version: CLI_LOOKUP_BRIEF_VERSION,
    generatedAt,
    target: document.registrableDomain,
    observationHostname,
    observedAt: document.generatedAt,
    mode: document.mode,
    facts: Object.freeze(facts),
    sourceHealth: Object.freeze(sources),
    contradictions: Object.freeze(contradictions),
    unknowns: Object.freeze([
      ...incomplete.map((item) => `${item.id}: ${item.state}`),
      ...(preferred.identified && preferred.registrarAmbiguous ? [`${preferred.label}: ${AMBIGUOUS_REGISTRAR}.`] : []),
      ...creationNotes,
    ]),
    actionPlan: Object.freeze(actionPlan),
    recommendedActions: Object.freeze(recommendedActions.slice(0, 6)),
    limitations: Object.freeze([
      ...(savedLater ? [LATE_LOOKUP] : []),
      ...clockIssueSummary(diagnostics.clockIssues),
      ...(registrarOmitted && registrar || nameserversOmitted && nameservers || dnssecOmitted && (dnssec ?? availability.dnssec)
        ? ['Some registration values are left out because no complete publication for this domain states them.'] : []),
      'This brief is derived from one saved Lookup and makes no request.',
      'It organises bounded facts and uncertainty but does not create an analyst assertion, decide maliciousness, or establish current state.',
      'Raw registry, provider, HTTP and page payloads are excluded.',
    ]),
  });
}

export function formatCliLookupBrief(document: ReturnType<typeof buildCliLookupBrief>): string {
  const sourceFacts = document.sourceHealth.flatMap((source) => {
    const facts = document.facts.filter((item) => item.source.id === source.id);
    return [
      `  ${safeTerminalValue(source.label)} [${safeTerminalValue(source.state)}; ${source.observedAt ? `observed ${safeTerminalValue(source.observedAt)}` : 'source time not recorded'}]`,
      ...(facts.length
        ? facts.map((item) => `    ${safeTerminalValue(item.label)}: ${safeTerminalValue(item.value)}`)
        : ['    No fact selected for this brief.']),
    ];
  });
  return [
    `Lookup brief: ${safeTerminalValue(document.target)}`,
    `Service hostname: ${safeTerminalValue(document.observationHostname, 'Not recorded', 253)}`,
    ...(document.limitations.includes(LATE_LOOKUP)
      ? [`Saved     ${safeTerminalValue(document.observedAt)}`, LATE_LOOKUP]
      : [`Observed  ${safeTerminalValue(document.observedAt)}`]),
    `Mode      ${safeTerminalValue(document.mode)}`,
    '',
    'Source-attributed facts',
    ...sourceFacts,
    // Source states already appear beside their labels. Show only the field-level gaps here.
    ...document.unknowns.filter(item => !document.sourceHealth.some(source => item === `${source.id}: ${source.state}`))
      .map(item => `  ${safeTerminalValue(item)}`),
    '',
    'Contradictions',
    ...(document.contradictions.length ? document.contradictions.flatMap((item) => [
      `  ${safeTerminalValue(item.field)}: ${safeTerminalValue(item.detail)}`,
      ...item.observations.map((observation) => `    ${safeTerminalValue(observation.source.label)}: ${safeTerminalValue(observation.value)} (value state: ${safeTerminalValue(observation.state)}; source state: ${safeTerminalValue(observation.source.state)}; ${observation.source.observedAt ? `observed ${safeTerminalValue(observation.source.observedAt)}` : 'source time not recorded'})`),
    ]) : ['  No conflicting publication field was retained.']),
    '',
    'Recommended manual actions',
    ...document.actionPlan.flatMap((item, index) => [
      `  ${index + 1}. ${safeTerminalValue(item.action)}`,
      `     Expected outcome: ${safeTerminalValue(item.expectedOutcome)}`,
    ]),
    '',
  ].join('\n');
}
