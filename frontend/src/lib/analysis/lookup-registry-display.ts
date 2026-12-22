import type { LookupHttpResponse } from './lookup-response.ts';
import {
  boundedTechnologyText,
  datedRow,
  formatDate,
  rec,
  records,
  show,
  statusLabel,
  stringList,
  type JsonRecord,
  type PublicationComparison,
  type RegistryComparison,
  type SourceStatus,
} from './lookup-display-shared.ts';

function assessment(status: string, rdapStatus?: string, whoisStatus?: string): string {
  const protocol = status === 'rdap_unavailable' ? 'RDAP' : status === 'whois_unavailable' ? 'WHOIS' : null;
  const sourceStatus = protocol === 'RDAP' ? rdapStatus : whoisStatus;
  if (protocol && sourceStatus === 'unsupported') return `${protocol} not supported`;
  if (protocol && sourceStatus === 'skipped') return `${protocol} not queried`;
  if (protocol && sourceStatus === 'disabled') return `${protocol} disabled`;
  return (
    {
      equivalent: 'Equivalent',
      conflict: 'Conflict',
      rdap_only: 'RDAP only',
      whois_only: 'WHOIS only',
      rdap_redacted: 'RDAP redacted',
      whois_redacted: 'WHOIS redacted',
      rdap_unavailable: 'RDAP unavailable',
      whois_unavailable: 'WHOIS unavailable',
      rdap_incomplete: 'RDAP incomplete',
      whois_incomplete: 'WHOIS incomplete',
    } as Record<string, string>
  )[status] || status;
}

const DELEGATION_AND_STATUS_FIELDS = new Set(['DNSSEC', 'Name servers', 'Statuses']);

function publicationAssessment(status: string): string {
  return (
    {
      equivalent: 'Equivalent',
      conflict: 'Conflict',
      registry_only: 'Registry only',
      registrar_only: 'Registrar only',
      registry_redacted: 'Registry redacted',
      registrar_redacted: 'Registrar redacted',
      registry_unavailable: 'Registry unavailable',
      registrar_unavailable: 'Registrar unavailable',
      registry_incomplete: 'Registry incomplete',
      registrar_incomplete: 'Registrar incomplete',
    } as Record<string, string>
  )[status] || status;
}

function diagnosticLabel(source: SourceStatus): string {
  return source.status ? statusLabel(source.status) : 'unknown';
}

export type RegistrationTraceState =
  | 'complete'
  | 'partial'
  | 'unavailable'
  | 'not_found'
  | 'unsupported'
  | 'skipped'
  | 'disabled'
  | 'rate_limited'
  | 'error';

/** Neutral non-publication states; errors retain their separate failure display. */
export function registrationSourceNotice(source: 'RDAP' | 'WHOIS', state: unknown, detail?: unknown): string {
  const fallback = state === 'unsupported'
    ? `No ${source} service is published for this target. This is not a failed lookup or a domain-absence finding.`
    : state === 'skipped'
      ? `${source} was not queried for this lookup.`
      : state === 'disabled'
        ? `${source} is disabled by deployment policy.`
        : '';
  return fallback ? boundedTechnologyText(detail, 300) || fallback : '';
}

export function registrationTraceState(
  statusRaw: unknown,
  options: { hasPublication: boolean; partial?: boolean },
): RegistrationTraceState {
  const status = boundedTechnologyText(statusRaw, 40).toLowerCase().replaceAll(' ', '_');
  if (status === 'success' || status === 'complete' || status === 'completed') {
    return options.partial === true || !options.hasPublication ? 'partial' : 'complete';
  }
  if (['partial', 'incomplete', 'truncated', 'limited'].includes(status)) return 'partial';
  if (status === 'not_found') return 'not_found';
  if (status === 'unsupported') return 'unsupported';
  if (['skipped', 'omitted'].includes(status)) return 'skipped';
  if (status === 'disabled') return 'disabled';
  if (status === 'rate_limited') return 'rate_limited';
  if (['error', 'failed', 'failure', 'timeout', 'invalid_response'].includes(status)) return 'error';
  return 'unavailable';
}

function attemptSummary(source: SourceStatus): string | null {
  return Array.isArray(source.attempts) && source.attempts.length
    ? `attempts: ${source.attempts.slice(0, 3)
        .map((item) => statusLabel(boundedTechnologyText(item.outcome || 'unknown', 40)))
        .join(' → ')}`
    : null;
}

function diagnosticDetail(source: SourceStatus): string {
  return (
    [
      source.endpoint,
      source.transportSecurity === 'http' ? 'transport: cleartext HTTP' : null,
      source.httpStatus ? `HTTP ${source.httpStatus}` : null,
      attemptSummary(source),
      source.resultState ? `result: ${source.resultState}` : null,
      source.errorCode,
      source.authoritativeHop ? `authoritative: ${show(source.authoritativeHop)}` : null,
      source.failedHop ? `failed: ${show(source.failedHop)}` : null,
      source.fetchedAt ? `fetched ${formatDate(source.fetchedAt)}` : null,
      source.queriedAt ? `queried ${formatDate(source.queriedAt)}` : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'No additional source detail'
  );
}

function contactIdentity(contact: JsonRecord): string {
  return show(contact.name || contact.org || contact.handle);
}

function contactDetails(contact: JsonRecord): string[] {
  return [
    stringList(contact.organizations, 8, 300).length
      ? `Organisations: ${stringList(contact.organizations, 8, 300).join(', ')}`
      : null,
    stringList(contact.emails, 8, 320).length
      ? `Email: ${stringList(contact.emails, 8, 320).join(', ')}`
      : null,
    stringList(contact.phones, 8, 100).length
      ? `Phone: ${stringList(contact.phones, 8, 100).join(', ')}`
      : null,
    stringList(contact.addresses, 8, 1_000).length
      ? `Address: ${stringList(contact.addresses, 8, 1_000).join(' · ')}`
      : null,
    records(contact.publicIds, 20).length
      ? `IDs: ${records(contact.publicIds, 20)
          .map((item) => `${boundedTechnologyText(item.type, 160)}: ${boundedTechnologyText(item.identifier, 300)}`)
          .join(', ')}`
      : null,
    records(contact.links, 10).length
      ? `Links: ${records(contact.links, 10)
          .map((item) => boundedTechnologyText(item.href, 2_048))
          .filter(Boolean)
          .join(', ')}`
      : null,
  ].filter(Boolean) as string[];
}

export function buildLookupRegistryDisplay(input: {
  result: LookupHttpResponse | null;
  rdapParsed: JsonRecord;
  whoisParsed: JsonRecord;
  whoisContactsByRole: JsonRecord;
  populatedWhoisRoles: string[];
  comparison: RegistryComparison;
  registrarRdap: SourceStatus;
  registrarRdapParsed: JsonRecord;
  registrarPublicationComparison: PublicationComparison;
  rdapDiagnostic: SourceStatus;
  whoisDiagnostic: SourceStatus;
}) {
  const {
    result,
    rdapParsed,
    whoisParsed,
    whoisContactsByRole,
    populatedWhoisRoles,
    comparison,
    registrarRdap,
    registrarRdapParsed,
    registrarPublicationComparison,
    rdapDiagnostic,
    whoisDiagnostic,
  } = input;
  const hasRegistrarPublication = (registrarRdap.status === 'success' || registrarRdap.status === 'partial')
    && Object.keys(registrarRdapParsed).length > 0;
  const matrixTone = (sourceState: string | undefined, comparisonStatus: string): string => {
    if (sourceState === 'value') {
      if (comparisonStatus === 'equivalent') return 'equal';
      if (comparisonStatus === 'conflict') return 'conflict';
      return 'observed';
    }
    if (sourceState === 'redacted' || sourceState === 'incomplete') return 'partial';
    if (sourceState === 'unavailable') return 'unavailable';
    if (sourceState === 'absent') return 'not_collected';
    return comparisonStatus;
  };
  const comparisonRows = comparison.fields.map((field) => ({
    label: field.label,
    rdapValue: field.rdapDisplay,
    whoisValue: field.whoisDisplay,
    status: field.status,
    rdapState: field.rdapState || 'unknown',
    whoisState: field.whoisState || 'unknown',
    rdapMatrixTone: matrixTone(field.rdapState, field.status),
    whoisMatrixTone: matrixTone(field.whoisState, field.status),
    assessment: field.rdapState === 'incomplete' && field.whoisState === 'incomplete'
      ? 'RDAP and WHOIS incomplete' : assessment(field.status, rdapDiagnostic.status, whoisDiagnostic.status),
    tone:
      field.status === 'conflict'
        ? 'danger'
        : field.status === 'equivalent'
          ? 'good'
          : ['rdap_unavailable', 'whois_unavailable'].includes(field.status)
            ? 'unavailable'
            : ['rdap_incomplete', 'whois_incomplete'].includes(field.status)
              ? 'warn'
              : '',
  }));
  const publicationRows = registrarPublicationComparison.fields.map((field) => ({
    label: field.label,
    registryValue: field.registryDisplay,
    registrarValue: field.registrarDisplay,
    status: field.status,
    registryState: field.registryState || 'unknown',
    registrarState: field.registrarState || 'unknown',
    registryMatrixTone: matrixTone(field.registryState, field.status),
    registrarMatrixTone: matrixTone(field.registrarState, field.status),
    assessment: publicationAssessment(field.status),
    tone:
      field.status === 'conflict'
        ? 'danger'
        : field.status === 'equivalent'
          ? 'good'
          : ['registry_unavailable', 'registrar_unavailable'].includes(field.status)
            ? 'unavailable'
            : ['registry_incomplete', 'registrar_incomplete'].includes(field.status)
              ? 'warn'
              : '',
  }));
  const differingFields = publicationRows.filter((row) => row.status === 'conflict');
  const delegationAndStatusConflicts = differingFields
    .filter((row) => DELEGATION_AND_STATUS_FIELDS.has(row.label))
    .map((row) => row.label);
  const registrarLagHint = delegationAndStatusConflicts.length
    ? `Registry and registrar RDAP differ on ${delegationAndStatusConflicts.join(', ')}. This can reflect when each source updated. Compare the published values and observation times before drawing a conclusion.`
    : null;
  const registrarExpiryHint = differingFields.some((row) => row.label === 'Expires')
    ? 'The published expiry dates differ. A registry can extend its date automatically even if the registrant has not renewed. Confirm the renewal deadline with the registrar.'
    : null;
  const comparisonMetrics = [...comparisonRows, ...publicationRows].reduce(
    (counts, row) => {
      if (row.status === 'equivalent') counts.equivalent += 1;
      else if (row.status === 'conflict') counts.conflict += 1;
      else counts.limitedOrSourceOnly += 1;
      return counts;
    },
    { equivalent: 0, conflict: 0, limitedOrSourceOnly: 0 },
  );
  const rows: Array<{ label: string; value: string; datetime?: string }> = [];
  if (result?.type === 'ipv4' || result?.type === 'ipv6') {
    rows.push(
      { label: 'Handle', value: show(rdapParsed.handle) },
      { label: 'Name', value: show(rdapParsed.name) },
      {
        label: 'Range',
        value: `${show(rdapParsed.startAddress)} – ${show(rdapParsed.endAddress)}`,
      },
      {
        label: 'CIDRs',
        value: `${show(rdapParsed.cidrs)}${rdapParsed.cidrsTruncated ? ' (capped)' : ''}`,
      },
      { label: 'Country', value: show(rdapParsed.country) },
      { label: 'Type', value: show(rdapParsed.networkType) },
      {
        label: 'Status',
        value: `${show(rdapParsed.statuses)}${rdapParsed.statusesTruncated ? ' (capped)' : ''}`,
      },
      datedRow('Registered', rec(rdapParsed.lifecycle).createdDate),
      datedRow('Updated', rec(rdapParsed.lifecycle).updatedDate),
    );
  } else if (result?.type === 'asn') {
    rows.push(
      { label: 'Handle', value: show(rdapParsed.handle) },
      { label: 'Name', value: show(rdapParsed.name) },
      {
        label: 'AS range',
        value: `${show(rdapParsed.startAutnum)} – ${show(rdapParsed.endAutnum)}`,
      },
      { label: 'Country', value: show(rdapParsed.country) },
      { label: 'Type', value: show(rdapParsed.autnumType) },
      {
        label: 'Status',
        value: `${show(rdapParsed.statuses)}${rdapParsed.statusesTruncated ? ' (capped)' : ''}`,
      },
      datedRow('Registered', rec(rdapParsed.lifecycle).createdDate),
      datedRow('Updated', rec(rdapParsed.lifecycle).updatedDate),
    );
  }
  rows.push(
    { label: 'Object class', value: show(rdapParsed.objectClassName) },
    { label: 'Language', value: show(rdapParsed.language) },
    {
      label: 'Conformance',
      value: `${show(rdapParsed.conformance)}${rdapParsed.conformanceTruncated ? ' (capped)' : ''}`,
    },
    {
      label: 'Lifecycle events',
      value: `${Array.isArray(rdapParsed.events) ? rdapParsed.events.length : 0}${
        rdapParsed.eventsTruncated ? ' (capped)' : ''
      }`,
    },
    {
      label: 'RDAP database updated',
      value: formatDate(rec(rdapParsed.lifecycle).databaseUpdatedDate),
    },
    { label: 'Port 43', value: show(rdapParsed.port43) },
    { label: 'Parent handle', value: show(rdapParsed.parentHandle) },
  );

  return {
    registrationTrace: {
      registry: registrationTraceState(rdapDiagnostic.status, {
        hasPublication: Object.keys(rdapParsed).length > 0,
        partial: rdapParsed.serverTruncated === true,
      }),
      whois: registrationTraceState(whoisDiagnostic.status, {
        hasPublication: Object.keys(whoisParsed).length > 0,
      }),
    },
    comparisonMetrics,
    comparisonRows,
    rdapPartialDetail: rdapParsed.serverTruncated
      ? `The registry reported that some RDAP data was omitted.${
          stringList(rdapParsed.serverTruncationReasons).length
            ? ` ${stringList(rdapParsed.serverTruncationReasons).join(' · ')}.`
            : ''
        }`
      : '',
    rdapRows: rows,
    whoisRows: [
      { label: 'Domain', value: show(whoisParsed.domainName) },
      { label: 'Registry ID', value: show(whoisParsed.registryDomainId) },
      { label: 'Registrar', value: show(whoisParsed.registrar) },
      { label: 'Registrar ID', value: show(whoisParsed.registrarIanaId) },
      { label: 'Registrar WHOIS', value: show(whoisParsed.registrarWhoisServer) },
      { label: 'Reseller', value: show(whoisParsed.reseller) },
      { label: 'Created', value: formatDate(rec(whoisParsed.lifecycle).createdDate) },
      { label: 'Expires', value: formatDate(rec(whoisParsed.lifecycle).expiryDate) },
      { label: 'Updated', value: formatDate(rec(whoisParsed.lifecycle).updatedDate) },
      { label: 'DNSSEC', value: show(whoisParsed.dnssec) },
      { label: 'Status', value: show(whoisParsed.statuses) },
      { label: 'Nameservers', value: show(whoisParsed.nameservers) },
      { label: 'Chain', value: show(whoisParsed.chainStatus) },
    ],
    whoisContactRoles: populatedWhoisRoles.map((role) => ({
      role,
      contacts: records(whoisContactsByRole[role], 1).map((contact) => ({
        identity: contactIdentity(contact),
        details: contactDetails(contact),
      })),
    })),
    registrarRdap: {
      visible: Boolean(registrarRdap.status),
      traceState: registrationTraceState(registrarRdap.status, {
        hasPublication: hasRegistrarPublication,
        partial: registrarRdapParsed.serverTruncated === true || registrarRdapParsed.eventsTruncated === true,
      }),
      label: diagnosticLabel(registrarRdap),
      endpoint: boundedTechnologyText(registrarRdap.endpoint, 2_048),
      detail: [
        registrarRdap.upstreamStatus ? `HTTP ${registrarRdap.upstreamStatus}` : null,
        registrarRdap.fetchedAt ? `Fetched ${formatDate(registrarRdap.fetchedAt)}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      stateDetail: show(registrarRdap.detail),
      error: registrarRdap.status === 'error',
      hasPublication: hasRegistrarPublication,
      parsed: registrarRdapParsed,
      comparisonSummary: `Registry / registrar publication comparison · ${registrarPublicationComparison.counts.conflict} conflicts · ${
        registrarPublicationComparison.counts.registry_only +
        registrarPublicationComparison.counts.registrar_only
      } source-only · ${
        registrarPublicationComparison.counts.registry_redacted +
        registrarPublicationComparison.counts.registrar_redacted
      } redacted · ${
        registrarPublicationComparison.counts.registry_unavailable +
        registrarPublicationComparison.counts.registrar_unavailable +
        registrarPublicationComparison.counts.registry_incomplete +
        registrarPublicationComparison.counts.registrar_incomplete
      } unavailable/incomplete · ${registrarPublicationComparison.counts.equivalent} equivalent`,
      comparisonRows: publicationRows,
      lagHint: registrarLagHint,
      expiryHint: registrarExpiryHint,
    },
    diagnosticLabel,
    diagnosticDetail,
  };
}
