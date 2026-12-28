// Owned-domain email/DNS posture audit. DNS and HTTPS collection lives here
// so Express and Netlify expose the same result shape; the parsers and report
// builder are pure, keeping policy interpretation independently testable.

import { promises as dns } from 'node:dns';

import { fetchRdapRecord } from './rdap.mts';
import { nonEmptyErrorMessage } from './error-detail.mts';
import { safeFetch, readTextCapped } from './safe-fetch.mts';
import { partialHttpRepresentation } from '../packages/analysis/http-evidence-bounds.mts';
import { whoisleuthRequestHeaders } from './outbound-identity.mts';
import { classifyMxRecords } from './dns-mx.mts';
import { collectDnsInheritanceReview } from './dns-inheritance-review.mts';
import type { MxRecord } from './dns-mx.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { publishedValueLimited, registrationPublicationMatchesDomain, registrationSource } from '../packages/evidence/registration-nameservers.mts';
import { DOMAIN_POSTURE_COMPARISON_VERSION, MAX_POSTURE_CHECK_RECORDS, MAX_POSTURE_RECORD_LENGTH, POSTURE_CHECK_SOURCES, type DomainPostureCheck } from '../packages/evidence/domain-posture-context.mts';
import { canonicalPostureRecords, normalizeResolverCaaRecord, normalizeResolverMxRecord } from '../packages/evidence/domain-control-runtime.mts';
import {
  hasDmarcVersion,
  hasSpfVersion,
  parseSpfRecords,
  parseDmarcRecords,
  parseMtaStsDnsRecords,
  parseMtaStsPolicy,
  parseTlsRptRecords,
  parseBimiRecords,
  parseDkimRecords,
} from './domain-posture-parsers.mts';
import {
  SPF_PERMISSIVE_PATH_ISSUE,
  buildExternalDependencies,
  expandSpfPolicy,
  validateDmarcExternalReporting,
} from './domain-posture-analysis.mts';
import type {
  DmarcExternalAuthorization,
  ExternalDependency,
  SpfExpansion,
} from './domain-posture-analysis.mts';

const DNS_TIMEOUT_MS = 6000;
const POLICY_TIMEOUT_MS = 7000;
const MAX_POLICY_BYTES = 64 * 1024;
const MAX_DKIM_SELECTORS = 10;
const POSTURE_ENRICHMENT_DEADLINE_MS = 6500;
const MISSING_DNS_CODES = new Set(['ENODATA', 'ENOTFOUND', 'ENONAME']);

type DnsQuery = {
  records: unknown[];
  error: string | null;
  observedAt?: string | null;
};

type DnssecQuery = {
  value: unknown;
  error: string | null;
};

type MtaStsPolicyFetch = {
  text: string;
  contentType: string | null;
  error: string | null;
};

type DomainPostureTimerHandle = unknown;
type DomainPostureCollectorDependencies = Readonly<{
  resolveTxt: (name: string) => Promise<unknown[]>;
  resolveMx: (name: string) => Promise<unknown[]>;
  resolveNs: (name: string) => Promise<unknown[]>;
  resolveCaa: (name: string) => Promise<unknown[]>;
  fetchRdapRecord: typeof fetchRdapRecord;
  fetchMtaStsPolicy: (domain: string, signal?: AbortSignal) => Promise<MtaStsPolicyFetch>;
  now: () => Date;
  setTimer: (callback: () => void, milliseconds: number) => DomainPostureTimerHandle;
  clearTimer: (handle: DomainPostureTimerHandle) => void;
  collectDnsInheritanceReview?: typeof collectDnsInheritanceReview;
}>;

type DomainPostureOptions = {
  dkimSelectors?: unknown[];
  retiredDkimSelectors?: unknown[];
  mailProtectionProfile?: unknown;
  signal?: AbortSignal;
  includeInheritedDns?: true;
};

type DkimQuery = DnsQuery & { selector: string; retired?: boolean };
type MailProtectionProfile = 'defensive_no_mail' | 'parked' | 'standard';
type RegistryPostureEvidence = {
  statuses: string[];
  nameservers: string[];
  nameserversTruncated?: boolean;
  dsRecordCount: number;
  dsDataTruncated?: boolean;
  error: string | null;
  observedAt?: string | null;
  statusesComplete?: boolean;
};
type PostureCheck = DomainPostureCheck;
type CheckStatus = DomainPostureCheck['status'];
type CheckOptions = { detail?: string; records?: string[]; remediation?: string };
type PostureInput = {
  spf: DnsQuery;
  dmarc: DnsQuery;
  mx: DnsQuery;
  dnssec: DnssecQuery;
  caa: DnsQuery;
  mtaStsDns: DnsQuery;
  mtaStsPolicy: MtaStsPolicyFetch | null;
  tlsRpt: DnsQuery;
  bimi: DnsQuery;
  dkim: DkimQuery[];
  spfExpansion?: SpfExpansion;
  dmarcAuthorizations?: DmarcExternalAuthorization[];
  nameservers?: DnsQuery;
  registry?: RegistryPostureEvidence;
  mailProtectionProfile?: MailProtectionProfile;
};

function errorRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function completeMxRecords(records: unknown[]): MxRecord[] | null {
  const normalized: MxRecord[] = [];
  for (const raw of records) {
    const record = normalizeResolverMxRecord(raw);
    if (!record || (record.exchange === '.' && (record.priority !== 0 || records.length !== 1))) return null;
    normalized.push(record);
  }
  return normalized;
}

function trimTerminalDots(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 46) end -= 1;
  return end === value.length ? value : value.slice(0, end);
}

function trimEdgeDots(value: string): string {
  let start = 0;
  const withoutTerminalDots = trimTerminalDots(value);
  while (start < withoutTerminalDots.length && withoutTerminalDots.charCodeAt(start) === 46) start += 1;
  return start === 0 ? withoutTerminalDots : withoutTerminalDots.slice(start);
}

function normalizeAuditDomain(raw: unknown): string | null {
  try {
    const input = trimTerminalDots(String(raw || '').trim());
    const hostname = new URL(`https://${input}`).hostname.toLowerCase();
    if (!hostname.includes('.') || hostname.length > 253) return null;
    if (!hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
    return hostname;
  } catch {
    return null;
  }
}

function normalizeDkimSelectors(rawSelectors: unknown): string[] {
  if (!Array.isArray(rawSelectors)) return [];
  return [...new Set(rawSelectors
    .map((selector) => trimEdgeDots(String(selector || '').trim().toLowerCase()))
    .filter((selector) => selector.length > 0 && selector.length <= 253)
    .filter((selector) => selector.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))))]
    .slice(0, MAX_DKIM_SELECTORS);
}

export function normalizeDkimSelectorGroups(active: unknown, retired: unknown) {
  const dkimSelectors = normalizeDkimSelectors(active);
  const retiredDkimSelectors = normalizeDkimSelectors(retired)
    .filter(selector => !dkimSelectors.includes(selector))
    .slice(0, MAX_DKIM_SELECTORS - dkimSelectors.length);
  return { dkimSelectors, retiredDkimSelectors };
}

function normalizeMailProtectionProfile(value: unknown): MailProtectionProfile {
  return value === 'defensive_no_mail' || value === 'parked' ? value : 'standard';
}

function withTimeout<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs = DNS_TIMEOUT_MS,
  timers: Pick<DomainPostureCollectorDependencies, 'setTimer' | 'clearTimer'> = {
    setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = timers.setTimer(() => reject(new Error(`${label} timed out`)), timeoutMs);
    promise.then(
      (value) => { timers.clearTimer(timeout); resolve(value); },
      (err) => { timers.clearTimer(timeout); reject(err); }
    );
  });
}

// Check the chunks before joining. A subset of a policy answer cannot establish validity or absence.
function policyAnswer(records: unknown[], matches?: (text: string) => boolean): DnsQuery {
  const selected: string[] = [];
  const incomplete = { records: [], error: 'TXT policy evidence is incomplete: invalid data or record limits exceeded.' };
  for (const raw of records) {
    const chunks = Array.isArray(raw) ? raw : [raw];
    let length = 0;
    for (const chunk of chunks) {
      if (typeof chunk !== 'string') return incomplete;
      length += chunk.length;
      if (length > MAX_POSTURE_RECORD_LENGTH) return incomplete;
    }
    const value = chunks.join('');
    if (matches && !matches(value.trim())) continue;
    if (selected.length >= MAX_POSTURE_CHECK_RECORDS) return incomplete;
    selected.push(value);
  }
  return { records: selected, error: null };
}

async function resolveDns(
  label: string,
  factory: () => Promise<unknown[]>,
  timeoutMs = DNS_TIMEOUT_MS,
  timers?: Pick<DomainPostureCollectorDependencies, 'setTimer' | 'clearTimer'> & Partial<Pick<DomainPostureCollectorDependencies, 'now'>>,
  matches?: (text: string) => boolean,
): Promise<DnsQuery> {
  const completed = (result: DnsQuery): DnsQuery => {
    let observedAt: string | null = null;
    try { const at = timers?.now?.(); observedAt = at instanceof Date && Number.isFinite(at.getTime()) ? at.toISOString() : null; } catch { /* Unknown source time remains explicit. */ }
    return { ...result, observedAt };
  };
  try {
    const records = await withTimeout(factory(), label, timeoutMs, timers);
    return completed(label.startsWith('TXT ') ? policyAnswer(records, matches) : { records, error: null });
  } catch (err) {
    const error = errorRecord(err);
    if (typeof error.code === 'string' && MISSING_DNS_CODES.has(error.code)) return completed({ records: [], error: null });
    return completed({ records: [], error: nonEmptyErrorMessage(err, String(err)) });
  }
}

function check(id: string, label: string, status: CheckStatus, summary: string, { detail = '', records = [], remediation = '' }: CheckOptions = {}): PostureCheck {
  // Some checks combine several selectors or append the lines of a fetched policy.
  if (records.some(value => value.length > MAX_POSTURE_RECORD_LENGTH)
    || (records.length > MAX_POSTURE_CHECK_RECORDS && !Object.hasOwn(POSTURE_CHECK_SOURCES, id))) {
    return queryFailureCheck(id, label, 'Evidence is incomplete: the combined policy exceeds the report limits.');
  }
  return { id, label, status, summary, detail, records, remediation };
}

function queryFailureCheck(id: string, label: string, error: string): PostureCheck {
  return check(id, label, 'info', 'Check could not be completed', {
    detail: error,
    remediation: 'Retry the audit before changing DNS; a resolver failure is not evidence that the policy is absent.',
  });
}

function spfCheck(query: DnsQuery, expansion?: SpfExpansion): PostureCheck {
  if (query.error) return queryFailureCheck('spf', 'SPF', query.error);
  const parsed = parseSpfRecords(query.records);
  if (parsed.records.length === 0) {
    return check('spf', 'SPF', 'warning', 'No SPF policy published', {
      remediation: 'Publish one SPF TXT record that authorises every legitimate sender and ends in -all once verified.',
    });
  }
  if (!parsed.valid) {
    return check('spf', 'SPF', 'danger', 'SPF policy is invalid', {
      detail: parsed.issues.join(' '), records: parsed.records,
      remediation: 'Consolidate the policy into exactly one v=spf1 TXT record and validate its syntax.',
    });
  }

  const expansionDetails = expansion
    ? [
        `Expanded policy: ${expansion.state}.`,
        `Policy queries: ${expansion.lookupsUsed}/${expansion.lookupLimit}.`,
        `DNS-querying terms observed: ${expansion.dnsLookupTerms}.`,
        `Void answers: ${expansion.voidLookups}/${expansion.voidLookupLimit}.`,
        ...expansion.issues,
      ]
    : [];
  const details = [
    `Terminal policy: ${parsed.terminalPolicy}.`,
    `Top-level DNS-querying terms: ${parsed.dnsLookupTerms}.`,
    ...expansionDetails,
    ...parsed.issues,
  ];
  if (parsed.terminalPolicy === 'pass') {
    return check('spf', 'SPF', 'danger', 'Policy authorises every sender (+all)', {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Replace +all with an explicit sender allowlist and a restrictive terminal policy.',
    });
  }
  const permissiveExpansion = expansion?.issues.includes(SPF_PERMISSIVE_PATH_ISSUE) ?? false;
  if (parsed.terminalPolicy === 'fail' && parsed.issues.length === 0 && !permissiveExpansion && (!expansion || expansion.state === 'complete')) {
    return check('spf', 'SPF', 'pass', 'Restrictive fail-all policy', { detail: details.join(' '), records: parsed.records });
  }
  if (expansion && expansion.state !== 'complete') {
    return check('spf', 'SPF', expansion.state === 'invalid' ? 'danger' : 'warning', 'SPF expansion is incomplete', {
      detail: details.join(' '),
      records: parsed.records,
      remediation: 'Review unresolved, invalid, cyclic, or budget-limited include and redirect branches before treating the policy as complete.',
    });
  }
  if (permissiveExpansion) {
    return check('spf', 'SPF', 'warning', 'SPF authorisation needs review', {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Review the positive include or redirect path containing +all; complete collection does not establish restrictive sender authorisation.',
    });
  }
  if (parsed.terminalPolicy === 'redirect') {
    return check('spf', 'SPF', 'info', 'Policy delegates evaluation with redirect', {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Confirm the redirect target exists, remains under trusted control, and resolves within SPF lookup limits.',
    });
  }
  return check('spf', 'SPF', 'warning', `Policy ends in ${parsed.terminalPolicy || 'an unknown result'}`, {
    detail: details.join(' '), records: parsed.records,
    remediation: parsed.terminalPolicy === 'softfail'
      ? 'Move from ~all to -all after confirming every legitimate sending service is authorised.'
      : 'Add a restrictive -all terminal policy after confirming every legitimate sending service.',
  });
}

function dmarcCheck(query: DnsQuery, authorizations: DmarcExternalAuthorization[] = []): PostureCheck {
  if (query.error) return queryFailureCheck('dmarc', 'DMARC', query.error);
  const parsed = parseDmarcRecords(query.records);
  if (parsed.records.length === 0) {
    return check('dmarc', 'DMARC', 'danger', 'No DMARC policy published', {
      remediation: 'Publish _dmarc as a single v=DMARC1 record, begin with reporting, then move to quarantine or reject enforcement.',
    });
  }
  if (!parsed.valid) {
    return check('dmarc', 'DMARC', 'danger', 'DMARC policy is invalid', {
      detail: parsed.issues.join(' '), records: parsed.records,
      remediation: 'Publish one syntactically valid DMARC record and remove duplicate or unsupported tags.',
    });
  }

  const details = [
    `Domain policy: ${parsed.policy}.`,
    `Subdomain policy: ${parsed.subdomainPolicy}.`,
    `Non-existent subdomain policy: ${parsed.nonexistentSubdomainPolicy}.`,
    parsed.aggregateReporting ? 'Aggregate reporting is configured.' : 'No aggregate reporting destination is configured.',
    parsed.failureReporting ? 'Failure reporting is configured; unlike aggregate reports, which carry counts, failure reports can contain message header fields or content, including personal information.' : 'No failure reporting destination is configured.',
    ...parsed.issues,
  ];
  const unresolvedExternal = authorizations.filter((authorization) => !['self', 'authorized'].includes(authorization.state));
  const intendedDestinations = parsed.aggregateDestinations.length + parsed.failureDestinations.length;
  const omittedDestinations = Math.max(0, intendedDestinations - authorizations.length);
  if (omittedDestinations) {
    details.push(`Reporting authorisation coverage: ${authorizations.length} of ${intendedDestinations} destinations reviewed; ${omittedDestinations} not checked within the bounded collection. Omitted destinations are not assumed authorised.`);
  }
  if (authorizations.length > 0) {
    details.push(
      `${authorizations.length} reporting destination${authorizations.length === 1 ? '' : 's'} reviewed; `
      + `${unresolvedExternal.length} need further evidence.`,
    );
  }
  if (unresolvedExternal.some(item => item.state === 'unavailable')) {
    details.push('An unknown organisational boundary or unavailable query does not establish a missing authorisation requirement.');
  }
  if (parsed.testMode && parsed.policy !== 'none') {
    // t=y applies one level below the published policy and does not change reporting.
    const applied = parsed.policy === 'reject' ? 'quarantine' : 'none';
    return check('dmarc', 'DMARC', 'warning', `Policy is in test mode (t=y): p=${parsed.policy} applies as ${applied}`, {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Remove t=y once reports confirm legitimate mail passes alignment.',
    });
  }
  if (parsed.policy === 'none') {
    return check('dmarc', 'DMARC', 'warning', 'Monitoring only (p=none)', {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Use aggregate reports to fix alignment, then move to p=quarantine or p=reject.',
    });
  }
  if (parsed.subdomainPolicy === 'none' || parsed.nonexistentSubdomainPolicy === 'none') {
    return check('dmarc', 'DMARC', 'warning', `Domain enforced at p=${parsed.policy}; subdomain coverage is weaker`, {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Set sp and np to quarantine or reject unless weaker subdomain treatment is intentional.',
    });
  }
  if (unresolvedExternal.length > 0 || omittedDestinations > 0) {
    return check('dmarc', 'DMARC', 'warning', `Enforced at p=${parsed.policy}; reporting authorisation is incomplete`, {
      detail: `${details.join(' ')} ${unresolvedExternal.map((authorization) => `${authorization.destination}: ${authorization.state}.`).join(' ')}`,
      records: parsed.records,
      remediation: 'Review unresolved destinations and their organisational boundaries, then confirm any required external reporting authorisation before relying on delivery.',
    });
  }
  if (!parsed.aggregateReporting) {
    return check('dmarc', 'DMARC', 'warning', `Enforced at p=${parsed.policy}; aggregate reporting is not configured`, {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Add a monitored rua destination so authentication failures and abuse trends remain visible.',
    });
  }
  if (parsed.legacyPct !== null) {
    return check('dmarc', 'DMARC', 'warning', `Enforced at p=${parsed.policy}; legacy pct tag is still published`, {
      detail: details.join(' '), records: parsed.records,
      remediation: 'Remove the historic pct tag and use the current DMARC test-mode/enforcement controls.',
    });
  }
  return check('dmarc', 'DMARC', 'pass', `Enforced at p=${parsed.policy}`, { detail: details.join(' '), records: parsed.records });
}

function mxCheck(query: DnsQuery): PostureCheck {
  if (query.error) return queryFailureCheck('mx', 'Mail exchange', query.error);
  const mxRecords = completeMxRecords(query.records);
  if (!mxRecords) return queryFailureCheck('mx', 'Mail exchange', 'MX evidence is incomplete or inconsistent.');
  const classified = classifyMxRecords(mxRecords);
  const records = mxRecords.map((record) => `${record.priority} ${record.exchange || '.'}`);
  if (classified.hasNullMx) {
    return check('mx', 'Mail exchange', 'pass', 'Null MX explicitly declines inbound mail', {
      records,
      detail: 'This is appropriate only if the domain is intentionally unable to receive email.',
    });
  }
  if (classified.hasMx) {
    return check('mx', 'Mail exchange', 'pass', `${classified.mxHosts.length} mail exchanger${classified.mxHosts.length === 1 ? '' : 's'} configured`, { records });
  }
  return check('mx', 'Mail exchange', 'warning', 'No explicit MX record', {
    remediation: 'Publish valid MX records for a receiving domain, or a null MX if the domain intentionally accepts no mail.',
  });
}

function dnssecCheck(input: DnssecQuery): PostureCheck {
  if (input.error) return queryFailureCheck('dnssec', 'DNSSEC', input.error);
  const value = String(input.value || '').toLowerCase();
  if (value === 'signed') return check('dnssec', 'DNSSEC', 'pass', 'Registry reports a signed delegation');
  if (value === 'unsigned') {
    return check('dnssec', 'DNSSEC', 'warning', 'Registry reports an unsigned delegation', {
      remediation: 'Enable DNSSEC with the DNS provider and publish the DS record through the registrar.',
    });
  }
  return check('dnssec', 'DNSSEC', 'info', 'Delegation status is unavailable', {
    detail: 'The registry record did not expose a conclusive DNSSEC delegation state.',
  });
}

function dnssecDelegationConsistencyCheck(
  input: DnssecQuery,
  registry: RegistryPostureEvidence,
): PostureCheck {
  if (registry.error) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'info', 'Registry evidence is unavailable', {
      detail: 'DNSSEC delegation and retained DS records could not be compared because normalised registry evidence was unavailable.',
    });
  }
  if (input.error) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'info', 'DNSSEC state is unavailable', {
      detail: 'The registry DNSSEC state and retained DS record count could not be compared.',
    });
  }

  const value = String(input.value || '').toLowerCase();
  const hasDsRecords = registry.dsRecordCount > 0;
  if (registry.dsDataTruncated) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'info', 'Retained DS evidence is incomplete', {
      detail: 'The normalised registry response reported truncated DS data, so delegation consistency is inconclusive.',
    });
  }
  if (value === 'signed' && hasDsRecords) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'pass', 'Signed state and retained DS records agree', {
      detail: `${registry.dsRecordCount} registry DS record${registry.dsRecordCount === 1 ? '' : 's'} retained.`,
    });
  }
  if (value === 'unsigned' && !hasDsRecords) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'pass', 'Unsigned state and no retained DS records agree', {
      detail: 'This is a consistency result, not a recommendation to leave DNSSEC disabled.',
    });
  }
  if (value === 'signed' && !hasDsRecords) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'info', 'Signed state reported without retained DS records', {
      detail: 'A registry may publish keys instead of DS records. The signed state alone does not establish the DS set.',
      remediation: 'Confirm the intended DS publication with the registrar, registry, and authoritative DNS provider.',
    });
  }
  if (value === 'unsigned' && hasDsRecords) {
    return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'warning', 'Retained DS records conflict with the unsigned state', {
      detail: `${registry.dsRecordCount} registry DS record${registry.dsRecordCount === 1 ? '' : 's'} retained. The difference can be transient or source-limited.`,
      remediation: 'Confirm the live delegation and DS publication before changing DNSSEC configuration.',
    });
  }
  return check('dnssec_delegation_consistency', 'DNSSEC delegation consistency', 'info', 'DNSSEC consistency is inconclusive', {
    detail: `${registry.dsRecordCount} registry DS record${registry.dsRecordCount === 1 ? '' : 's'} retained, but the registry DNSSEC state was not conclusive.`,
  });
}

function caaDisplay(caa: ReturnType<typeof normalizeResolverCaaRecord>): string {
  return caa ? `${caa.critical} ${caa.tag} "${caa.value}"` : '';
}

function caaCheck(query: DnsQuery): PostureCheck {
  if (query.error) return queryFailureCheck('caa', 'CAA', query.error);
  const parsed = query.records.map(record => normalizeResolverCaaRecord(record));
  const records = parsed.map(caaDisplay).filter(Boolean);
  if (records.length !== query.records.length) {
    return check('caa', 'CAA', 'info', 'The CAA answer could not be fully read', { records });
  }
  if (parsed.some(record => record?.tag === 'issue' || record?.tag === 'issuewild')) {
    return check('caa', 'CAA', 'pass', 'Certificate issuance rules published', { records });
  }
  if (records.length) return check('caa', 'CAA', 'warning', 'No TLS issuance rule in the returned CAA records', {
    detail: 'Reporting and contact records alone do not restrict TLS certificate issuance.', records,
  });
  return check('caa', 'CAA', 'warning', 'No CAA policy published', {
    detail: 'No CAA record was returned for this exact name; a subdomain can still inherit policy from a parent name.',
    remediation: 'Publish CAA issue/issuewild records to restrict which certificate authorities may issue for the domain.',
  });
}

function matchesMtaPattern(host: unknown, pattern: unknown): boolean {
  const normalizedHost = String(host || '').toLowerCase().replace(/\.+$/, '');
  const normalizedPattern = String(pattern || '').toLowerCase().replace(/\.+$/, '');
  if (normalizedPattern.startsWith('*.')) {
    const suffix = normalizedPattern.slice(1);
    if (!normalizedHost.endsWith(suffix)) return false;
    const label = normalizedHost.slice(0, -suffix.length);
    // MTA-STS permits a wildcard for exactly one leftmost DNS label.
    return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label);
  }
  return normalizedHost === normalizedPattern;
}

function mailPolicyApplicability(mxQuery: DnsQuery): { hasMx: boolean; detail: string } {
  if (mxQuery.error) return { hasMx: false, detail: 'Receiving-mail applicability is unknown because the MX lookup failed.' };
  const records = completeMxRecords(mxQuery.records);
  if (!records) return { hasMx: false, detail: 'Receiving-mail applicability is unknown because the MX evidence is incomplete.' };
  const { hasMx, hasNullMx } = classifyMxRecords(records);
  return { hasMx, detail: hasMx ? '' : hasNullMx
    ? 'Null MX explicitly declares that this domain does not accept inbound mail.'
    : 'No MX records were observed. This alone does not establish that the domain cannot receive mail.' };
}

function mtaStsCheck(dnsQuery: DnsQuery, policyFetch: MtaStsPolicyFetch | null, mxQuery: DnsQuery): PostureCheck {
  if (dnsQuery.error) return queryFailureCheck('mta_sts', 'MTA-STS', dnsQuery.error);
  const dnsPolicy = parseMtaStsDnsRecords(dnsQuery.records);
  if (dnsPolicy.records.length === 0) {
    const { hasMx, detail } = mailPolicyApplicability(mxQuery);
    return check('mta_sts', 'MTA-STS', hasMx ? 'warning' : 'info', 'No MTA-STS policy advertised', {
      detail,
      remediation: hasMx ? 'Publish _mta-sts and serve a valid policy over HTTPS to require authenticated TLS for inbound mail.' : '',
    });
  }
  if (!dnsPolicy.valid) {
    return check('mta_sts', 'MTA-STS', 'danger', 'MTA-STS DNS record is invalid', {
      detail: dnsPolicy.issues.join(' '), records: dnsPolicy.records,
      remediation: 'Publish exactly one v=STSv1 DNS record with a non-empty id tag.',
    });
  }
  if (!policyFetch || policyFetch.error) {
    return check('mta_sts', 'MTA-STS', 'danger', 'Policy is advertised but cannot be validated', {
      detail: policyFetch?.error || 'The HTTPS policy was not fetched.', records: dnsPolicy.records,
      remediation: 'Serve a text/plain policy with a valid certificate at https://mta-sts.<domain>/.well-known/mta-sts.txt.',
    });
  }

  const policy = parseMtaStsPolicy(policyFetch.text);
  const records = [...dnsPolicy.records, ...String(policyFetch.text || '').trim().split(/\r?\n/).filter(Boolean)];
  if (!policy.valid) {
    return check('mta_sts', 'MTA-STS', 'danger', 'HTTPS policy is invalid', {
      detail: policy.issues.join(' '), records,
      remediation: 'Fix the STSv1 policy fields, max_age, mode, and MX patterns at the well-known HTTPS location.',
    });
  }
  if (!policyFetch.contentType || !/^text\/plain(?:\s*;|$)/i.test(policyFetch.contentType)) {
    return check('mta_sts', 'MTA-STS', 'danger', 'HTTPS policy has the wrong content type', {
      detail: `${policyFetch.contentType ? `Received ${policyFetch.contentType}` : 'No Content-Type header was returned'}; MTA-STS policies should be served as text/plain.`, records,
      remediation: 'Configure the policy host to return Content-Type: text/plain.',
    });
  }

  if (mxQuery.error) {
    return check('mta_sts', 'MTA-STS', 'info', 'Policy is valid but MX coverage could not be evaluated', {
      detail: mxQuery.error,
      records,
      remediation: 'Retry the MX lookup before concluding that the policy covers every current mail exchanger.',
    });
  }
  const reviewedMx = completeMxRecords(mxQuery.records);
  if (!reviewedMx) {
    return check('mta_sts', 'MTA-STS', 'info', 'Policy is valid but MX coverage is incomplete', {
      detail: 'One or more MX records were malformed or outside the bounded hostname and priority contract.',
      records,
      remediation: 'Retry and review the MX evidence before concluding that the policy covers every current mail exchanger.',
    });
  }
  const mxHosts = classifyMxRecords(reviewedMx).mxHosts;
  const unmatched = mxHosts.filter((host) => !policy.mx.some((pattern) => matchesMtaPattern(host, pattern)));
  if (unmatched.length) {
    return check('mta_sts', 'MTA-STS', 'danger', 'Policy does not cover every published MX host', {
      detail: `Unmatched MX: ${unmatched.join(', ')}.`, records,
      remediation: 'Add each legitimate MX host (or an appropriate wildcard) to the HTTPS policy before enforcing it.',
    });
  }
  if (policy.mode === 'enforce') return check('mta_sts', 'MTA-STS', 'pass', 'Authenticated TLS is enforced', { detail: `Policy max_age: ${policy.maxAge} seconds.`, records });
  if (policy.mode === 'testing') {
    return check('mta_sts', 'MTA-STS', 'warning', 'Policy is in testing mode', {
      detail: `Policy max_age: ${policy.maxAge} seconds.`, records,
      remediation: 'Review TLS reports and move the policy to mode: enforce once every legitimate MX is covered.',
    });
  }
  return check('mta_sts', 'MTA-STS', 'warning', 'Policy explicitly disables enforcement (mode: none)', {
    records, remediation: 'Use testing, then enforce, if this domain receives mail and its providers support authenticated TLS.',
  });
}

function tlsRptCheck(query: DnsQuery, mxQuery: DnsQuery): PostureCheck {
  if (query.error) return queryFailureCheck('tls_rpt', 'TLS-RPT', query.error);
  const parsed = parseTlsRptRecords(query.records);
  if (parsed.records.length === 0) {
    const { hasMx, detail } = mailPolicyApplicability(mxQuery);
    return check('tls_rpt', 'TLS-RPT', hasMx ? 'warning' : 'info', 'No SMTP TLS reporting policy', {
      detail,
      remediation: hasMx ? 'Publish a v=TLSRPTv1 record at _smtp._tls with a monitored rua destination.' : '',
    });
  }
  if (!parsed.valid) {
    return check('tls_rpt', 'TLS-RPT', 'danger', 'TLS reporting policy is invalid', {
      detail: parsed.issues.join(' '), records: parsed.records,
      remediation: 'Publish exactly one v=TLSRPTv1 record with at least one valid rua destination.',
    });
  }
  return check('tls_rpt', 'TLS-RPT', 'pass', `${parsed.rua.length} report destination${parsed.rua.length === 1 ? '' : 's'} configured`, { records: parsed.records });
}

function bimiCheck(query: DnsQuery, dmarcQuery: DnsQuery): PostureCheck {
  if (query.error) return queryFailureCheck('bimi', 'BIMI', query.error);
  const parsed = parseBimiRecords(query.records);
  if (parsed.records.length === 0) return check('bimi', 'BIMI', 'info', 'No default-selector BIMI record', { detail: 'BIMI is optional and does not affect mail authentication.' });
  if (!parsed.valid) {
    return check('bimi', 'BIMI', 'warning', 'Default-selector BIMI record is invalid', {
      detail: parsed.issues.join(' '), records: parsed.records,
      remediation: 'Publish one v=BIMI1 record with an HTTPS SVG logo location.',
    });
  }

  if (!parsed.logo) return check('bimi', 'BIMI', 'info', 'The domain declines to publish a logo', { records: parsed.records });
  const dmarc = dmarcQuery.error ? null : parseDmarcRecords(dmarcQuery.records);
  const enforcementReady = dmarc?.valid
    && !dmarc.testMode
    && typeof dmarc.policy === 'string'
    && ['quarantine', 'reject'].includes(dmarc.policy)
    && typeof dmarc.subdomainPolicy === 'string'
    && ['quarantine', 'reject'].includes(dmarc.subdomainPolicy)
    && (dmarc.legacyPct === null || dmarc.legacyPct === 100);
  if (!enforcementReady) {
    return check('bimi', 'BIMI', 'warning', 'Record exists but DMARC is not BIMI-ready', {
      detail: 'BIMI display generally requires enforced DMARC for the organisational domain and subdomains. Mailbox providers apply additional requirements.',
      records: parsed.records,
      remediation: 'Enforce DMARC at quarantine or reject for the domain and subdomains before relying on BIMI.',
    });
  }
  return check('bimi', 'BIMI', 'pass', parsed.authority ? 'Logo and authority evidence published' : 'Logo published; provider-specific evidence may still be required', {
    detail: 'Mailbox providers decide independently whether to display a logo.', records: parsed.records,
  });
}

function dkimCheck(selectorQueries: DkimQuery[]): PostureCheck {
  selectorQueries = selectorQueries.filter((query) => query.retired !== true);
  if (selectorQueries.length === 0) {
    return check('dkim', 'DKIM', 'info', 'Not checked: no selectors configured', {
      detail: 'DKIM selectors cannot be discovered reliably from DNS; configure the selectors used by each legitimate sending platform in the Brand Profile.',
    });
  }

  const results = selectorQueries.map(({ selector, records, error }) => error
    ? {
        selector,
        valid: false,
        records: [],
        keyType: null,
        keyBits: null,
        keyParseState: 'not_checked' as const,
        revoked: false,
        testing: false,
        issues: [error],
      }
    : parseDkimRecords(selector, records));
  const valid = results.filter((result) => result.valid);
  const records = results.flatMap((result) => result.records.map((record) => `${result.selector}: ${record}`));
  if (valid.length === results.length) {
    const testing = results.filter((result) => result.testing).map((result) => result.selector);
    const weakRsa = results.filter((result) => result.keyType === 'rsa' && result.keyBits !== null && result.keyBits < 2048);
    const unknownStrength = results.filter((result) => result.keyBits === null);
    const needsReview = testing.length > 0 || weakRsa.length > 0 || unknownStrength.length > 0;
    const detail = [
      testing.length ? `Testing flag is enabled for: ${testing.join(', ')}.` : '',
      weakRsa.length ? `RSA keys below 2048 bits: ${weakRsa.map((result) => `${result.selector} (${result.keyBits} bits)`).join(', ')}.` : '',
      unknownStrength.length ? `Key strength could not be determined for: ${unknownStrength.map((result) => result.selector).join(', ')}.` : '',
      ...results.filter((result) => result.keyBits !== null).map((result) => `${result.selector}: ${result.keyType} ${result.keyBits}-bit key.`),
    ].filter(Boolean).join(' ');
    return check('dkim', 'DKIM', needsReview ? 'warning' : 'pass', `${valid.length} configured selector${valid.length === 1 ? '' : 's'} publish valid keys`, {
      detail, records,
      remediation: testing.length
        ? 'Remove the DKIM t=y testing flag after validation.'
        : weakRsa.length
          ? 'Rotate RSA DKIM keys below 2048 bits and verify the replacement selector before retirement.'
          : unknownStrength.length
            ? 'Confirm the published public key can be parsed and meets the sending platform policy.'
            : '',
    });
  }
  const failed = results.filter((result) => !result.valid);
  return check('dkim', 'DKIM', 'warning', `${failed.length} configured selector${failed.length === 1 ? '' : 's'} could not be validated`, {
    detail: failed.map((result) => `${result.selector}: ${result.issues.join(' ')}`).join(' '), records,
    remediation: 'Confirm each selector is current, publish its public key, or remove retired selectors from the Brand Profile.',
  });
}

function retiredDkimCheck(selectorQueries: DkimQuery[]): PostureCheck | null {
  const retired = selectorQueries.filter((query) => query.retired === true);
  if (retired.length === 0) return null;
  const unavailable = retired.filter((query) => Boolean(query.error));
  const published = retired.filter((query) => !query.error && query.records.length > 0);
  const records = published.flatMap((query) => query.records.map((record) => `${query.selector}: ${String(Array.isArray(record) ? record.join('') : record || '')}`));
  if (unavailable.length > 0) {
    return check('dkim_retired', 'Retired DKIM selectors', 'info', 'Retired-selector review is incomplete', {
      detail: unavailable.map((query) => `${query.selector}: ${query.error}`).join(' '),
      records,
      remediation: 'Retry before concluding that retired keys are no longer published.',
    });
  }
  if (published.length > 0) {
    return check('dkim_retired', 'Retired DKIM selectors', 'warning', `${published.length} retired selector${published.length === 1 ? '' : 's'} remain published`, {
      detail: 'Continued publication is not proof that a key is still used, but it should be confirmed with the sending platform.',
      records,
      remediation: 'Confirm mail has moved to the active selector, then remove obsolete public keys according to the provider rotation plan.',
    });
  }
  return check('dkim_retired', 'Retired DKIM selectors', 'pass', `${retired.length} retired selector${retired.length === 1 ? '' : 's'} are no longer published`);
}

function defensiveMailProfileCheck(profile: MailProtectionProfile, input: PostureInput): PostureCheck | null {
  if (profile === 'standard') return null;
  const spf = input.spf.error ? null : parseSpfRecords(input.spf.records);
  const dmarc = input.dmarc.error ? null : parseDmarcRecords(input.dmarc.records);
  const records = input.mx.error ? null : completeMxRecords(input.mx.records);
  const mx = records && classifyMxRecords(records);
  const requirements = {
    nullMx: mx?.hasNullMx === true,
    restrictiveSpf: spf?.valid === true && spf.terminalPolicy === 'fail' && spf.authorizingTerms.length === 0,
    rejectingDmarc: dmarc?.valid === true
      && dmarc.policy === 'reject'
      && dmarc.subdomainPolicy === 'reject'
      && dmarc.nonexistentSubdomainPolicy === 'reject'
      && !dmarc.testMode,
  };
  const unavailable = Boolean(input.spf.error || input.dmarc.error || !mx);
  const passed = Object.values(requirements).filter(Boolean).length;
  return check('defensive_mail_profile', profile === 'parked' ? 'Parked-domain mail posture' : 'Defensive no-mail posture', unavailable
    ? 'info'
    : passed === 3
      ? 'pass'
      : 'warning', unavailable
    ? 'The defensive mail profile could not be fully evaluated'
    : passed === 3
      ? 'Null MX, restrictive SPF, and rejecting DMARC are observed'
      : `${passed}/3 defensive mail controls are observed`, {
    detail: `Null MX: ${requirements.nullMx ? 'observed' : 'not observed'}. Restrictive SPF without sender dependencies: ${requirements.restrictiveSpf ? 'observed' : 'not observed'}. Rejecting DMARC for domain and subdomains: ${requirements.rejectingDmarc ? 'observed' : 'not observed'}.`,
    remediation: unavailable || passed === 3
      ? ''
      : 'For a domain that should not send or receive mail, review null MX, v=spf1 -all, and enforced DMARC reject policy.',
  });
}

function registrationLockCheck(registry: RegistryPostureEvidence): PostureCheck {
  if (registry.error) return queryFailureCheck('registration_lock', 'Registration controls', registry.error);
  const statuses = canonicalPostureRecords('registration_lock', registry.statuses) ?? [];
  if (registry.statusesComplete === false) {
    return check('registration_lock', 'Registration controls', 'info', 'Registry status evidence is incomplete', {
      detail: 'The retained statuses cannot establish the full set of registry restrictions.',
      records: registry.statuses,
    });
  }
  if (statuses.length === 0) {
    return check('registration_lock', 'Registration controls', 'info', 'Registry lock state is unavailable', {
      detail: 'No normalised EPP status was returned. This does not describe registrar account security.',
      records: registry.statuses,
    });
  }
  const transferLocks = statuses.filter((status) => ['clienttransferprohibited', 'servertransferprohibited'].includes(status));
  const changeLocks = statuses.filter((status) => [
    'clientupdateprohibited',
    'serverupdateprohibited',
    'clientdeleteprohibited',
    'serverdeleteprohibited',
  ].includes(status));
  if (transferLocks.length === 0) {
    return check('registration_lock', 'Registration controls', 'warning', 'No transfer restriction observed in registry status', {
      detail: 'EPP status is point-in-time registry evidence and does not reveal registrar MFA, registry-lock enrolment, account recovery controls, or every registrar-side lock.',
      records: registry.statuses,
      remediation: 'Confirm the registrar transfer lock, MFA, recovery controls, and registry-lock options directly with the account owner.',
    });
  }
  return check('registration_lock', 'Registration controls', 'pass', 'Transfer restriction observed in registry status', {
    detail: `${changeLocks.length} update or delete restriction${changeLocks.length === 1 ? '' : 's'} also observed. EPP status does not prove registrar account security.`,
    records: registry.statuses,
  });
}

function nameserverCheck(query: DnsQuery, registry: RegistryPostureEvidence): PostureCheck {
  if (query.error) return queryFailureCheck('nameservers', 'Nameserver delegation', query.error);
  const records = [...new Set(query.records
    .map((record) => String(record || '').toLowerCase().replace(/\.+$/u, ''))
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
  if (records.length === 0) {
    return check('nameservers', 'Nameserver delegation', 'warning', 'No nameserver delegation returned', {
      detail: 'A missing answer may reflect resolver or publication state and is not proof that a provider account or zone is absent.',
      remediation: 'Confirm delegation at the registry and DNS provider before making a change.',
    });
  }
  const registryNameservers = new Set(registry.nameservers.map((value) => value.toLowerCase().replace(/\.+$/u, '')));
  const comparable = !registry.error && !registry.nameserversTruncated && registryNameservers.size > 0;
  const differs = comparable
    && (records.some((record) => !registryNameservers.has(record)) || registryNameservers.size !== records.length);
  const dsDetail = registry.error || registry.dsDataTruncated
    ? 'Registry DS count unavailable.'
    : `${registry.dsRecordCount} registry DS record${registry.dsRecordCount === 1 ? '' : 's'} observed.`;
  return check('nameservers', 'Nameserver delegation', differs ? 'warning' : 'pass', differs
    ? 'DNS and registry nameserver sets differ'
    : `${records.length} nameserver${records.length === 1 ? '' : 's'} observed`, {
    detail: (comparable ? '' : 'Registry nameserver comparison unavailable. ') + dsDetail
      + (differs ? ' The difference may be transient or publication-limited and should be reviewed before changing delegation.' : ''),
    records,
    remediation: differs ? 'Verify the intended delegation with both the registry and authoritative DNS provider.' : '',
  });
}

function buildPostureReport(domain: string, input: PostureInput) {
  const retiredDkim = retiredDkimCheck(input.dkim);
  const defensiveMail = defensiveMailProfileCheck(input.mailProtectionProfile || 'standard', input);
  const checks = [
    spfCheck(input.spf, input.spfExpansion),
    dmarcCheck(input.dmarc, input.dmarcAuthorizations),
    mxCheck(input.mx),
    dnssecCheck(input.dnssec),
    ...(input.registry ? [dnssecDelegationConsistencyCheck(input.dnssec, input.registry)] : []),
    caaCheck(input.caa),
    mtaStsCheck(input.mtaStsDns, input.mtaStsPolicy, input.mx),
    tlsRptCheck(input.tlsRpt, input.mx),
    bimiCheck(input.bimi, input.dmarc),
    dkimCheck(input.dkim),
    ...(retiredDkim ? [retiredDkim] : []),
    ...(defensiveMail ? [defensiveMail] : []),
    ...(input.registry ? [registrationLockCheck(input.registry)] : []),
    ...(input.registry && input.nameservers ? [nameserverCheck(input.nameservers, input.registry)] : []),
  ];
  const summary = { pass: 0, warning: 0, danger: 0, info: 0 };
  for (const item of checks) {
    summary[item.status] += 1;
    const source = POSTURE_CHECK_SOURCES[item.id as keyof typeof POSTURE_CHECK_SOURCES];
    const query = item.id === 'nameservers' ? input.nameservers : item.id === 'mx' ? input.mx : item.id === 'caa' ? input.caa : undefined;
    const registry = item.id === 'registration_lock' ? input.registry : undefined;
    if (!source || (!query && !registry)) continue;
    const omittedRecords = Math.max(0, item.records.length - MAX_POSTURE_CHECK_RECORDS);
    const records = item.records.slice(0, MAX_POSTURE_CHECK_RECORDS);
    const error = query?.error ?? registry?.error;
    const retained = canonicalPostureRecords(item.id, records);
    const rawRecords = query?.records ?? registry?.statuses ?? [];
    const raw = item.id === 'caa'
      ? canonicalPostureRecords(item.id, rawRecords.map(record => caaDisplay(normalizeResolverCaaRecord(record))))
      : canonicalPostureRecords(item.id, rawRecords);
    const complete = !error && omittedRecords === 0 && retained !== null && raw !== null
      && retained.length === raw.length && retained.every((value, index) => value === raw[index])
      && (!registry || (registry.statusesComplete === true && records.length > 0));
    item.sourceContext = {
      version: DOMAIN_POSTURE_COMPARISON_VERSION, source,
      observedAt: normalizeExplicitIsoTimestamp(query?.observedAt ?? registry?.observedAt),
      state: error ? 'unavailable' : complete ? 'complete' : 'partial',
      omittedRecords: complete ? 0 : omittedRecords || null,
    };
    item.records = records;
  }
  return { domain, summary, checks };
}

async function fetchMtaStsPolicy(
  domain: string,
  fetcher: typeof safeFetch = safeFetch,
  signal?: AbortSignal,
): Promise<MtaStsPolicyFetch> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), POLICY_TIMEOUT_MS);
  try {
    const url = `https://mta-sts.${domain}/.well-known/mta-sts.txt`;
    // RFC 8461 section 3.3 requires a direct HTTPS 200 response and forbids
    // following HTTP redirects for policy discovery. A zero-hop safe fetch
    // also keeps the returned body bound to the required policy host/path.
    const res = await fetcher(url, {
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      headers: whoisleuthRequestHeaders({ Accept: 'text/plain' }),
    }, 0);
    if (res.status !== 200 || partialHttpRepresentation(res)) {
      // Not reading this body - release it explicitly instead of leaving an
      // unconsumed stream (and the connection it's tied to) open until
      // undici's own idle-timeout eventually notices.
      await res.body?.cancel().catch(() => {});
      return { text: '', contentType: res.headers.get('content-type'),
        error: res.status === 200 ? 'Policy endpoint returned a partial response.' : `Policy endpoint returned HTTP ${res.status}.` };
    }
    const body = await readTextCapped(res, MAX_POLICY_BYTES);
    signal?.throwIfAborted();
    if (body.truncated) return { text: '', contentType: res.headers.get('content-type'), error: `Policy exceeds ${MAX_POLICY_BYTES} bytes.` };
    return { text: body.text, contentType: res.headers.get('content-type'), error: null };
  } catch (err) {
    signal?.throwIfAborted();
    return {
      text: '',
      contentType: null,
      error: errorRecord(err).name === 'AbortError'
        ? 'Policy fetch timed out.'
        : nonEmptyErrorMessage(err, String(err)),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function collectDomainPosture(
  domain: string,
  {
    dkimSelectors = [],
    retiredDkimSelectors = [],
    mailProtectionProfile = 'standard',
    includeInheritedDns,
    signal,
  }: DomainPostureOptions,
  dependencies: DomainPostureCollectorDependencies,
) {
  signal?.throwIfAborted();
  const normalizedDomain = normalizeAuditDomain(domain);
  if (!normalizedDomain) throw new Error('Invalid domain name for posture audit.');
  domain = normalizedDomain;
  const { dkimSelectors: selectors, retiredDkimSelectors: retiredSelectors } = normalizeDkimSelectorGroups(dkimSelectors, retiredDkimSelectors);
  const normalizedMailProfile = normalizeMailProtectionProfile(mailProtectionProfile);
  const [spf, dmarc, mx, nameservers, caa, mtaStsDns, tlsRpt, bimi, dkim, rdap] = await Promise.all([
    resolveDns(`TXT ${domain}`, () => dependencies.resolveTxt(domain), DNS_TIMEOUT_MS, dependencies, hasSpfVersion),
    resolveDns(`TXT _dmarc.${domain}`, () => dependencies.resolveTxt(`_dmarc.${domain}`), DNS_TIMEOUT_MS, dependencies, hasDmarcVersion),
    resolveDns(`MX ${domain}`, () => dependencies.resolveMx(domain), DNS_TIMEOUT_MS, dependencies),
    resolveDns(`NS ${domain}`, () => dependencies.resolveNs(domain), DNS_TIMEOUT_MS, dependencies),
    resolveDns(`CAA ${domain}`, () => dependencies.resolveCaa(domain), DNS_TIMEOUT_MS, dependencies),
    resolveDns(`TXT _mta-sts.${domain}`, () => dependencies.resolveTxt(`_mta-sts.${domain}`), DNS_TIMEOUT_MS, dependencies),
    resolveDns(`TXT _smtp._tls.${domain}`, () => dependencies.resolveTxt(`_smtp._tls.${domain}`), DNS_TIMEOUT_MS, dependencies),
    resolveDns(`TXT default._bimi.${domain}`, () => dependencies.resolveTxt(`default._bimi.${domain}`), DNS_TIMEOUT_MS, dependencies),
    Promise.all([
      ...selectors.map(async (selector) => ({
        selector,
        retired: false,
        ...await resolveDns(`TXT ${selector}._domainkey.${domain}`, () => dependencies.resolveTxt(`${selector}._domainkey.${domain}`), DNS_TIMEOUT_MS, dependencies),
      })),
      ...retiredSelectors.map(async (selector) => ({
        selector,
        retired: true,
        ...await resolveDns(`TXT ${selector}._domainkey.${domain}`, () => dependencies.resolveTxt(`${selector}._domainkey.${domain}`), DNS_TIMEOUT_MS, dependencies),
      })),
    ]),
    dependencies.fetchRdapRecord('domain', domain, signal ? { signal } : {}).catch((err: unknown) => ({
      error: nonEmptyErrorMessage(err, String(err)),
    })),
  ]);
  signal?.throwIfAborted();

  const parsedMtaDns = mtaStsDns.error ? null : parseMtaStsDnsRecords(mtaStsDns.records);
  const enrichmentStartedAt = dependencies.now();
  if (!(enrichmentStartedAt instanceof Date) || !Number.isFinite(enrichmentStartedAt.getTime())) {
    throw new TypeError('Domain-posture collection time must be valid.');
  }
  const enrichmentDeadline = enrichmentStartedAt.getTime() + POSTURE_ENRICHMENT_DEADLINE_MS;
  const resolveEnrichmentTxt = (name: string) => {
    signal?.throwIfAborted();
    const observedAt = dependencies.now();
    if (!(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) {
      return Promise.resolve({ records: [], error: 'The bounded posture-enrichment clock was unavailable.' });
    }
    const remaining = Math.max(1, enrichmentDeadline - observedAt.getTime());
    if (remaining <= 1) return Promise.resolve({ records: [], error: 'The bounded posture-enrichment deadline was reached.' });
    return resolveDns(`TXT ${name}`, () => dependencies.resolveTxt(name), Math.min(DNS_TIMEOUT_MS, remaining), dependencies);
  };
  const enrichment = [
    parsedMtaDns?.valid ? dependencies.fetchMtaStsPolicy(domain, signal) : Promise.resolve(null),
    expandSpfPolicy(domain, spf, resolveEnrichmentTxt),
    includeInheritedDns === true
      ? (dependencies.collectDnsInheritanceReview
        ? dependencies.collectDnsInheritanceReview(domain, dmarc, nameservers, signal ? { signal } : {})
        : Promise.reject(new TypeError('The explicit DNS review collector is unavailable.')))
      : validateDmarcExternalReporting(domain, dmarc, resolveEnrichmentTxt)
        .then(dmarcAuthorizations => ({ checks: [] as DomainPostureCheck[], dmarcAuthorizations })),
  ] as const;
  // A rejected policy request must not release the operation's capacity while
  // other started enrichment collectors are still settling.
  const [mtaStsPolicy, spfExpansion, dnsReview] = await Promise.all(enrichment)
    .finally(() => Promise.allSettled(enrichment));
  const { dmarcAuthorizations, checks: inheritanceChecks } = dnsReview;
  signal?.throwIfAborted();
  const answer = rdap && !('error' in rdap) ? rdap : null;
  const parsedDomain = answer?.parsed && registrationPublicationMatchesDomain(answer.parsed.domain, domain)
    && !answer.parsed.serverTruncated && registrationSource({}, answer).complete !== false ? answer.parsed : null;
  const registry: RegistryPostureEvidence = parsedDomain
    ? {
        statuses: parsedDomain.statuses,
        nameservers: parsedDomain.nameservers,
        nameserversTruncated: parsedDomain.nameserversTruncated !== false || publishedValueLimited(parsedDomain, 'nameservers'),
        dsRecordCount: parsedDomain.dsData.length,
        dsDataTruncated: parsedDomain.dsDataTruncated !== false || publishedValueLimited(parsedDomain, 'dsData')
          || (!parsedDomain.dsData.length && parsedDomain.dnssec === 'Unknown'),
        error: null,
        observedAt: normalizeExplicitIsoTimestamp(answer?.fetchedAt),
        statusesComplete: parsedDomain.statusesTruncated === false && !publishedValueLimited(parsedDomain, 'statuses'),
      }
    : {
        statuses: [],
        nameservers: [],
        nameserversTruncated: true,
        dsRecordCount: 0,
        dsDataTruncated: true,
        error: rdap && 'error' in rdap ? rdap.error : 'No complete registry response identifying this domain was available.',
      };
  const dnssec = { value: parsedDomain?.dnssec ?? null, error: registry.error };
  const externalDependencies: ExternalDependency[] = buildExternalDependencies({
    domain,
    nameservers,
    mx,
    spfExpansion,
    dmarcAuthorizations,
  });
  const report = buildPostureReport(domain, {
    spf,
    dmarc,
    mx,
    nameservers,
    caa,
    mtaStsDns,
    mtaStsPolicy,
    tlsRpt,
    bimi,
    dkim,
    dnssec,
    registry,
    spfExpansion,
    dmarcAuthorizations,
    mailProtectionProfile: normalizedMailProfile,
  });
  const checkedAt = dependencies.now();
  if (!(checkedAt instanceof Date) || !Number.isFinite(checkedAt.getTime())) {
    throw new TypeError('Domain-posture completion time must be valid.');
  }
  for (const item of inheritanceChecks) {
    report.checks.push(item);
    report.summary[item.status] += 1;
  }
  return {
    ...report,
    checkedAt: checkedAt.toISOString(),
    dkimSelectors: selectors,
    retiredDkimSelectors: retiredSelectors,
    mailProtectionProfile: normalizedMailProfile,
    spfExpansion,
    dmarcAuthorizations,
    externalDependencies,
  };
}

async function checkDomainPosture(
  domain: string,
  options: DomainPostureOptions = {},
  dependencies?: DomainPostureCollectorDependencies,
) {
  options.signal?.throwIfAborted();
  // Cancelling one audit must never cancel another audit's resolver.
  const resolver = dependencies ? null : new dns.Resolver();
  const cancel = () => resolver?.cancel();
  options.signal?.addEventListener('abort', cancel, { once: true });
  try {
    options.signal?.throwIfAborted();
    return await collectDomainPosture(domain, options, dependencies ?? {
      resolveTxt: name => resolver!.resolveTxt(name),
      resolveMx: name => resolver!.resolveMx(name),
      resolveNs: name => resolver!.resolveNs(name),
      resolveCaa: name => resolver!.resolveCaa(name),
      fetchRdapRecord,
      fetchMtaStsPolicy: (name, signal) => fetchMtaStsPolicy(name, safeFetch, signal),
      now: () => new Date(),
      setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
      clearTimer: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
      collectDnsInheritanceReview,
    });
  } finally {
    options.signal?.removeEventListener('abort', cancel);
    cancel();
  }
}

export {
  normalizeAuditDomain,
  normalizeDkimSelectors,
  normalizeMailProtectionProfile,
  matchesMtaPattern,
  fetchMtaStsPolicy,
  buildPostureReport,
  checkDomainPosture,
};

export type {
  DomainPostureCollectorDependencies,
  DomainPostureOptions,
};
