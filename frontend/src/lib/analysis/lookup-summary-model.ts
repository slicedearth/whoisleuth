import { formatDate } from './lookup-display-shared.ts';
import type { LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';
import {
  AMBIGUOUS_REGISTRAR, registrationPublications, registrationValueLimited,
} from '../../../../packages/evidence/registration-nameservers.mts';
import { DATE_ONLY_ORDER_UNKNOWN, registryDateIso } from '../../../../packages/evidence/registry-dates.mts';
import { decisionWithLifecycleDates } from './lookup-lifecycle-display.ts';
import { registrationSourceNotice } from './lookup-registry-display.ts';
import {
  fmtAge,
  fmtExpiresIn,
  formatActivityCell,
  formatPrivacyCell,
} from './scoring.ts';

export type LookupSummarySignal = Readonly<{
  label: string;
  tone: 'danger' | 'good' | 'neutral' | 'warn';
  detail?: string;
}>;

export type LookupSummaryFact = Readonly<{
  label: string;
  value: string;
  detail: string;
  provenance: LookupFactProvenance;
}>;

export type LookupFactProvenance = Readonly<{
  sources: readonly string[];
  observedAt: string;
  fieldFamilies: readonly string[];
  normalization: string;
  completeness: string;
  limitations: readonly string[];
  conflicts: readonly string[];
  decisionImpact: string;
}>;

export type LookupDiagnosticAttempt = Readonly<{
  endpoint: string;
  outcome: string;
  detail: string;
}>;

export type LookupSourceDiagnostic = Readonly<{
  source: string;
  status: string;
  label: string;
  detail: string;
  endpoint: string;
  route: string;
  observedAt: string;
  conformance: readonly string[];
  limitations: readonly string[];
  attempts: readonly LookupDiagnosticAttempt[];
}>;

export type LookupSummaryModel = Readonly<{
  signals: readonly LookupSummarySignal[];
  facts: readonly LookupSummaryFact[];
  diagnostics: readonly LookupSourceDiagnostic[];
}>;

type LifecycleFact = Pick<LookupKeyFact, 'value' | 'source' | 'sourceState' | 'observedAt' | 'unidentified' | 'dateOnlyOrderUnknown'>;

export type LookupSummaryInput = Readonly<{
  availability?: unknown;
  diagnostics?: unknown;
  domain?: unknown;
  lifecycle?: Readonly<Record<'created' | 'expires' | 'updated', LifecycleFact | undefined>>;
  idnAnalysis?: unknown;
  profileSignals?: unknown;
  rdap?: unknown;
  rdapParsed?: unknown;
  registrarRdap?: unknown;
  registrarStanding?: unknown;
  registryComparison?: unknown;
  registrarPublicationComparison?: unknown;
  observationTimes?: Readonly<Record<string, unknown>>;
  whois?: unknown;
  whoisParsed?: unknown;
}>;

type JsonRecord = Record<string, unknown>;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/gu;
const MAX_SIGNALS = 12;
const MAX_PROVENANCE_ITEMS = 8;
const MAX_PROVENANCE_TEXT = 320;

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function boundedText(value: unknown, maximum = 320): string {
  return String(value ?? '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maximum);
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) {
    return value.slice(0, 16).map((item) => boundedText(item, 120)).filter(Boolean).join(', ') || '—';
  }
  if (typeof value === 'object') {
    const item = record(value);
    return display(item.name || item.org || item.handle || item.domain);
  }
  return boundedText(value) || '—';
}

function textOrNull(value: unknown): string | null {
  const valueText = typeof value === 'string' ? boundedText(value) : '';
  return valueText || null;
}

function sameRegistrar(left: unknown, right: unknown): boolean {
  const name = display(left).toLowerCase();
  return name !== '—' && display(right).toLowerCase() === name;
}

function registrarSelection(availability: JsonRecord, rdap: JsonRecord, whois: JsonRecord) {
  const value = availability.registrar || rdap.registrar || whois.registrar;
  const registryMatch = sameRegistrar(value, rdap.registrar);
  const whoisMatch = sameRegistrar(value, whois.registrar);
  // Equal names do not override the source named in the registration decision.
  if (registryMatch !== whoisMatch) return { value, source: registryMatch ? 'rdap' : 'whois' };
  if (availability.registrar) return { value, source: availability.source };
  return { value, source: registryMatch ? 'rdap' : undefined };
}

/**
 * The registrar for this domain. A publication for another domain supplies none, whether read directly or
 * repeated by the decision, and an unnamed RDAP publication gives way to WHOIS that names the domain.
 */
function registrarPublication(availability: JsonRecord, { rdap, whois, whoisLeads, decisionRegistrar }: ReturnType<typeof registrationPublications>) {
  const publications = [{ ...rdap, excluded: rdap.mismatched || rdap.notFound || whoisLeads }, { ...whois, excluded: whois.mismatched || whois.notFound }];
  const named = publications.filter(item => item.id === availability.source);
  const origins = named.length ? named : publications.filter(item => sameRegistrar(decisionRegistrar, item.parsed.registrar));
  const repeatsExcluded = origins.length > 0 && origins.every(item => item.excluded);
  const [registry, directory] = publications.map(item => item.excluded ? {} : item.parsed) as [JsonRecord, JsonRecord];
  const selected = registrarSelection(repeatsExcluded ? {} : { registrar: decisionRegistrar, source: availability.source }, registry, directory);
  if (!selected.value && rdap.registrarAmbiguous && !publications[0]!.excluded) {
    return { value: AMBIGUOUS_REGISTRAR, source: 'rdap', website: null, limited: true };
  }
  const origin = publications.find(item => item.id === selected.source);
  return { ...selected, website: directory.registrarUrl,
    limited: origin !== undefined && registrationValueLimited(origin, 'registrar') };
}

function matchingDays(fact: LifecycleFact | undefined, decisionIso: unknown, days: unknown): number | null {
  if (!fact?.value || typeof decisionIso !== 'string' || typeof days !== 'number') return null;
  return registryDateIso(fact.value) === decisionIso ? days : null;
}

function records(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.slice(0, 24).map(record).filter((item) => Object.keys(item).length > 0)
    : [];
}

function textList(value: unknown, maximum = MAX_PROVENANCE_ITEMS): string[] {
  if (!Array.isArray(value)) return [];
  const output: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = boundedText(item, MAX_PROVENANCE_TEXT);
    if (!text || seen.has(text)) continue;
    output.push(text);
    seen.add(text);
    if (output.length >= maximum) break;
  }
  return output;
}

function statusLabel(value: unknown): string {
  return boundedText(value, 64).replaceAll('_', ' ') || 'unknown';
}

function diagnosticDetail(value: unknown, observedAt: unknown): string {
  const source = record(value);
  const attempts = Array.isArray(source.attempts)
    ? source.attempts.slice(0, 8).map((attempt) => (
      statusLabel(record(attempt).outcome)
    )).join(' → ')
    : '';
  const parts = [
    boundedText(source.endpoint, 2_048),
    source.transportSecurity === 'http' ? 'transport: cleartext HTTP' : '',
    typeof source.httpStatus === 'number' ? `HTTP ${source.httpStatus}` : '',
    attempts ? `attempts: ${attempts}` : '',
    source.resultState ? `result: ${boundedText(source.resultState, 80)}` : '',
    boundedText(source.errorCode, 120),
    source.authoritativeHop ? `authoritative: ${display(source.authoritativeHop)}` : '',
    source.failedHop ? `failed: ${display(source.failedHop)}` : '',
    observedAt && source.fetchedAt ? `fetched ${formatDate(observedAt)}` : '',
    observedAt && source.queriedAt ? `queried ${formatDate(observedAt)}` : '',
  ].filter(Boolean);
  return boundedText(parts.join(' · '), 2_400) || 'No additional source detail';
}

function sourceLabel(value: unknown): string {
  return {
    dns: 'Authoritative DNS delegation',
    rdap: 'Registry RDAP',
    whois: 'WHOIS',
  }[boundedText(value, 32)] || 'No conclusive registration source';
}

function registryLimitations(
  availability: JsonRecord,
  rdapParsed: JsonRecord,
  whoisParsed: JsonRecord,
): string[] {
  const output = [
    ...textList(availability.limitations),
    ...textList(whoisParsed.limitations),
  ];
  if (rdapParsed.serverTruncated === true) {
    output.push('The registry declared that the RDAP response omitted some data.');
    output.push(...textList(rdapParsed.serverTruncationReasons));
  }
  return textList(output);
}

function comparisonConflicts(value: unknown, labels: readonly string[]): string[] {
  const accepted = new Set(labels);
  return records(record(value).fields)
    .filter((field) => accepted.has(boundedText(field.label, 120)))
    .filter((field) => boundedText(field.status, 64) === 'conflict')
    .map((field) => boundedText(
      field.assessment
        || `${display(field.rdapDisplay || field.registryDisplay)} differs from ${display(field.whoisDisplay || field.registrarDisplay)}`,
      MAX_PROVENANCE_TEXT,
    ))
    .filter(Boolean)
    .slice(0, MAX_PROVENANCE_ITEMS);
}

type PublicationOrigin =
  | { date: LifecycleFact | undefined; limited?: boolean }
  | { source: unknown; diagnostics: readonly LookupSourceDiagnostic[]; limited?: boolean };

function publicationOrigin(input: PublicationOrigin) {
  const gap = input.limited ? ' · incomplete field' : '';
  if ('date' in input) return {
    sources: [input.date?.source ?? 'Date source unavailable'],
    observedAt: formatDate(input.date?.observedAt),
    completeness: `${statusLabel(input.date?.sourceState)}${gap}`,
  };
  const id = input.source === 'dns' ? 'availability' : input.source;
  const diagnostic = input.diagnostics.find(item => item.source === id);
  return {
    sources: [sourceLabel(input.source)],
    observedAt: diagnostic?.observedAt ?? '—',
    completeness: `${diagnostic?.label ?? 'unknown'}${gap}`,
  };
}

function factProvenance(input: Readonly<PublicationOrigin & {
  fields: readonly string[];
  normalization: string;
  limitations: readonly string[];
  conflicts?: readonly string[];
  decisionImpact: string;
}>): LookupFactProvenance {
  return {
    ...publicationOrigin(input),
    fieldFamilies: input.fields.map((item) => boundedText(item, 160)).filter(Boolean),
    normalization: boundedText(input.normalization, MAX_PROVENANCE_TEXT),
    limitations: textList(input.limitations),
    conflicts: textList(input.conflicts),
    decisionImpact: boundedText(input.decisionImpact, MAX_PROVENANCE_TEXT),
  };
}

function pushSignal(
  signals: LookupSummarySignal[],
  signal: LookupSummarySignal | null,
): void {
  if (signal && signals.length < MAX_SIGNALS) signals.push(signal);
}

function buildSignals(
  availability: JsonRecord,
  profileSignals: JsonRecord,
  idnAnalysis: JsonRecord,
  registrarStanding: JsonRecord,
): LookupSummarySignal[] {
  const signals: LookupSummarySignal[] = [];
  const trusted = boundedText(profileSignals.trusted, 80);
  if (trusted) pushSignal(signals, { label: `Trusted ${trusted}`, tone: 'good' });
  if (profileSignals.faviconMatch === true) {
    pushSignal(signals, { label: 'Favicon match', tone: 'danger' });
  } else if (profileSignals.faviconNearMatch === true) {
    pushSignal(signals, { label: 'Favicon near-match', tone: 'warn' });
  }
  if (profileSignals.reusesOfficialAssets === true) {
    pushSignal(signals, { label: 'Reuses official assets', tone: 'danger' });
  }
  if (availability.hasPasswordField === true) {
    pushSignal(signals, { label: 'Password field', tone: 'warn' });
  }
  const phishingLanguage = textOrNull(availability.phishingLanguageMatch);
  if (phishingLanguage) {
    pushSignal(signals, {
      label: 'Phishing language',
      tone: 'danger',
      detail: phishingLanguage,
    });
  }
  if (idnAnalysis.mixedScript === true) {
    pushSignal(signals, {
      label: 'Mixed-script IDN',
      tone: 'warn',
      detail: 'The Unicode label combines writing scripts.',
    });
  }
  if (Array.isArray(idnAnalysis.referenceMatches) && idnAnalysis.referenceMatches.length > 0) {
    pushSignal(signals, {
      label: 'Official-domain skeleton match',
      tone: 'warn',
      detail: 'A bounded visual skeleton matches an official domain in the active brand profile.',
    });
  }

  const standingAssessment = record(registrarStanding.assessment);
  const standingState = boundedText(standingAssessment.state, 64);
  if (['notice_present', 'terminated'].includes(standingState)) {
    const label = boundedText(standingAssessment.label, 80);
    const detail = boundedText(standingAssessment.detail, MAX_PROVENANCE_TEXT);
    pushSignal(signals, {
      label: label || 'Registrar standing requires review',
      tone: 'warn',
      detail: `${detail || 'Official registrar standing context requires review.'} Provider standing does not classify this domain.`,
    });
  }

  const domainAgeDays = typeof availability.domainAgeDays === 'number'
    ? availability.domainAgeDays
    : null;
  const age = fmtAge(domainAgeDays);
  if (age) pushSignal(signals, { label: `Domain age: ${age}`, tone: 'neutral' });

  const expiresInDays = typeof availability.expiresInDays === 'number'
    ? availability.expiresInDays
    : null;
  const expiry = fmtExpiresIn(expiresInDays);
  if (expiry && expiresInDays !== null) {
    pushSignal(signals, {
      label: `Registration ${expiry}`,
      tone: expiresInDays <= 60 ? 'warn' : 'neutral',
    });
  }

  if (typeof availability.privacyProtected === 'boolean') {
    pushSignal(signals, {
      label: formatPrivacyCell(availability.privacyProtected),
      tone: 'neutral',
    });
  }

  const activityStatus = textOrNull(availability.activityStatus);
  if (activityStatus) {
    const detail = textOrNull(availability.websiteProbeDetail);
    pushSignal(signals, {
      label: formatActivityCell(
        activityStatus,
        availability.hasMx === true,
        availability.hasSpf === true,
        availability.hasDmarc === true,
      ),
      tone: 'neutral',
      ...(detail ? { detail } : {}),
    });
  }
  return signals;
}

function diagnosticAttempts(value: unknown): LookupDiagnosticAttempt[] {
  return records(value).slice(0, 8).map((attempt) => ({
    endpoint: boundedText(attempt.endpoint, 2_048) || 'Endpoint not recorded',
    outcome: statusLabel(attempt.outcome),
    detail: boundedText(
      typeof attempt.status === 'number'
        ? `HTTP ${attempt.status}${attempt.detail ? ` · ${boundedText(attempt.detail, 240)}` : ''}`
        : attempt.detail,
      MAX_PROVENANCE_TEXT,
    ) || 'No additional attempt detail',
  }));
}

function buildDiagnostics(
  diagnostics: JsonRecord,
  rdapParsed: JsonRecord,
  whoisParsed: JsonRecord,
  registrarRdap: JsonRecord,
  times: LookupSummaryInput['observationTimes'],
): LookupSourceDiagnostic[] {
  // An explicitly withheld time must not fall back to the unqualified reply.
  const clock = (id: string, fallback: unknown) => times ? times[id] : fallback;
  const sources: LookupSourceDiagnostic[] = ['rdap', 'whois', 'availability'].map((source) => {
    const item = record(diagnostics[source]);
    const observedAt = clock(source, item.fetchedAt ?? item.queriedAt ?? item.observedAt);
    const status = boundedText(item.status, 64);
    const isRdap = source === 'rdap';
    const isWhois = source === 'whois';
    return {
      source,
      status,
      label: statusLabel(status),
      detail: (isRdap || isWhois ? registrationSourceNotice(isRdap ? 'RDAP' : 'WHOIS', status, item.detail) : '') || diagnosticDetail(item, observedAt),
      endpoint: boundedText(item.endpoint, 2_048),
      route: isRdap
        ? 'IANA RDAP bootstrap discovery and bounded endpoint failover determine the available service. Source status records whether a publication was obtained.'
        : isWhois
          ? 'WHOIS collection uses registry access policy and a bounded IANA referral chain. Source status records whether a query was issued and a publication obtained.'
          : 'This derived state applies the authority-aware availability rules to the collected registration evidence.',
      observedAt: formatDate(observedAt),
      conformance: isRdap ? textList(rdapParsed.conformance) : [],
      limitations: isRdap
        ? registryLimitations({}, rdapParsed, {})
        : isWhois
          ? textList(whoisParsed.limitations)
          : [],
      attempts: diagnosticAttempts(item.attempts),
    };
  });
  if (registrarRdap.status) {
    const registrarDiagnostic = record(record(diagnostics.rdap).registrar);
    const observedAt = clock('registrar-rdap', registrarRdap.fetchedAt ?? registrarDiagnostic.fetchedAt);
    const status = boundedText(registrarRdap.status || registrarDiagnostic.status, 64);
    sources.push({
      source: 'registrar RDAP',
      status,
      label: statusLabel(status),
      detail: diagnosticDetail(registrarDiagnostic, observedAt),
      endpoint: boundedText(registrarRdap.endpoint || registrarDiagnostic.endpoint, 2_048),
      route: 'This is a separately attributed registrar publication discovered from the registry RDAP response.',
      observedAt: formatDate(observedAt),
      conformance: textList(record(registrarRdap.parsed).conformance),
      limitations: textList(registrarRdap.limitations),
      attempts: diagnosticAttempts(
        registrarRdap.attempt ? [registrarRdap.attempt] : registrarDiagnostic.attempts,
      ),
    });
  }
  const reverseDns = record(diagnostics.reverseDns);
  if (reverseDns.status) {
    const observedAt = clock('reverse-dns', reverseDns.observedAt);
    const status = boundedText(reverseDns.status, 64);
    sources.push({
      source: 'reverse DNS',
      status,
      label: statusLabel(status),
      detail: diagnosticDetail(reverseDns, observedAt),
      endpoint: '',
      route: 'PTR evidence is non-authoritative context published by the address operator.',
      observedAt: formatDate(observedAt),
      conformance: [],
      limitations: [],
      attempts: [],
    });
  }
  return sources;
}

export function buildLookupSummaryModel(input: LookupSummaryInput): LookupSummaryModel {
  const availability = record(input.availability);
  const rdapParsed = record(input.rdapParsed);
  const whoisParsed = record(input.whoisParsed);
  const diagnostics = buildDiagnostics(
    record(input.diagnostics), rdapParsed, whoisParsed, record(input.registrarRdap), input.observationTimes,
  );
  const source = availability.source;
  const { created, expires, updated } = input.lifecycle ?? {};
  const dated = (date: LifecycleFact | undefined) => ({ date, limited: Boolean(date?.unidentified || date?.dateOnlyOrderUnknown) });
  const supportedDate = (date: LifecycleFact | undefined) => dated(date).limited ? null : date?.value ?? null;
  const publications = registrationPublications({
    registrableDomain: input.domain, availability, diagnostics: input.diagnostics,
    rdap: { ...record(input.rdap), parsed: rdapParsed }, whois: { ...record(input.whois), parsed: whoisParsed },
  });
  const registrar = registrarPublication(availability, publications);
  const limitations = registryLimitations(availability, rdapParsed, whoisParsed);
  const registryComparison = input.registryComparison;
  const registrarPublicationComparison = input.registrarPublicationComparison;
  return {
    signals: buildSignals(
      decisionWithLifecycleDates(availability, publications,
        input.lifecycle && { created: supportedDate(created), expires: supportedDate(expires) }),
      record(input.profileSignals),
      record(input.idnAnalysis),
      record(input.registrarStanding),
    ),
    facts: [
      {
        label: 'Registration',
        value: display(availability.state || whoisParsed.registrationStatus),
        detail: `${display(availability.confidence)} confidence`,
        provenance: factProvenance({
          source,
          diagnostics,
          fields: ['RDAP object state', 'WHOIS registration status', 'authoritative DNS delegation'],
          normalization: 'Authority-aware registration evidence is normalised into a stable availability state while inconclusive sources remain unknown.',
          limitations,
          conflicts: comparisonConflicts(registryComparison, ['Statuses']),
          decisionImpact: 'This is the authority-aware input to the availability result. This inspector does not recalculate or override that decision.',
        }),
      },
      {
        label: 'Registrar',
        value: display(registrar.value),
        detail: display(registrar.website),
        provenance: factProvenance({
          source: registrar.source,
          limited: registrar.limited,
          diagnostics,
          fields: ['RDAP registrar entity', 'WHOIS Registrar', 'registrar RDAP registrar entity'],
          normalization: 'Structured registrar identities are reduced to a bounded display name while each registry, registrar, and WHOIS publication remains separate.',
          limitations,
          conflicts: [
            ...comparisonConflicts(registryComparison, ['Registrar', 'Registrar IANA ID']),
            ...comparisonConflicts(registrarPublicationComparison, ['Registrar', 'Registrar IANA ID']),
          ],
          decisionImpact: 'Registrar identity is investigative and contact context. It does not decide whether the domain exists or establish ownership.',
        }),
      },
      {
        label: 'Created',
        value: formatDate(created?.value),
        detail: created?.dateOnlyOrderUnknown ? DATE_ONLY_ORDER_UNKNOWN : fmtAge(matchingDays(created, availability.createdDateIso, availability.domainAgeDays))
          || 'Registry lifecycle date',
        provenance: factProvenance({
          ...dated(created),
          fields: ['RDAP registration event or lifecycle', 'WHOIS creation-date family'],
          normalization: 'Recognised lifecycle dates are parsed into an ISO-compatible instant when possible; the original source publication remains authoritative.',
          limitations,
          conflicts: comparisonConflicts(registryComparison, ['Created']),
          decisionImpact: 'Domain age may contribute to an explainable score factor. It does not prove intent, ownership, or continuous operation.',
        }),
      },
      {
        label: 'Expires',
        value: formatDate(expires?.value),
        detail: fmtExpiresIn(matchingDays(expires, availability.expiryDateIso, availability.expiresInDays))
          || 'Registry lifecycle date',
        provenance: factProvenance({
          ...dated(expires),
          fields: ['RDAP expiration event or lifecycle', 'WHOIS expiry-date family'],
          normalization: 'Recognised expiry dates are parsed into an ISO-compatible instant when possible without predicting deletion or release.',
          limitations,
          conflicts: comparisonConflicts(registryComparison, ['Expires']),
          decisionImpact: 'Expiry proximity may contribute to an explainable opportunity factor. It does not predict renewal, deletion, release, price, or eligibility.',
        }),
      },
      {
        label: 'Updated',
        value: formatDate(updated?.value),
        detail: updated?.dateOnlyOrderUnknown ? DATE_ONLY_ORDER_UNKNOWN : 'Most recent registry change',
        provenance: factProvenance({
          ...dated(updated),
          fields: ['RDAP last-changed event or lifecycle', 'WHOIS updated-date family'],
          normalization: 'Recognised update dates are parsed into an ISO-compatible instant when possible and remain a source-reported lifecycle observation.',
          limitations,
          conflicts: comparisonConflicts(registryComparison, ['Last updated']),
          decisionImpact: 'The update date is contextual evidence only and does not establish what changed or whether a website is active.',
        }),
      },
      {
        label: 'Website',
        value: display(availability.activityStatus),
        detail: display(availability.websiteProbeDetail),
        provenance: {
          sources: ['Bounded page and favicon observation'],
          observedAt: formatDate(input.observationTimes ? input.observationTimes.http : record(availability.http).observedAt),
          fieldFamilies: ['HTTP response', 'redirect chain', 'bounded page body', 'favicon response'],
          normalization: 'Observed responses are classified into active, parked, inactive, or unknown context without executing page scripts.',
          completeness: record(availability.http).status === 'success' && record(availability.http).complete === true
            ? 'complete'
            : record(availability.http).status === 'partial' ? 'partial' : 'unknown',
          limitations: textList(record(availability.http).limitations),
          conflicts: [],
          decisionImpact: 'Website activity can inform explainable analysis. A failed or missing response never implies inactivity, safety, or domain availability.',
        },
      },
    ],
    diagnostics,
  };
}
