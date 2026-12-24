import type { DesiredPostureBaseline } from './brand-profile-model.ts';
import { isValidAsciiHostname } from '../../../../packages/contracts/domain-name.mts';
import { dnsQueryAnswered, dnsQueryLimited } from '../../../../packages/evidence/dns-query-outcome.mts';

export type CertificatePolicyState =
  | 'aligned'
  | 'apparently_outside_current_policy'
  | 'changed'
  | 'indeterminate'
  | 'not_configured'
  | 'no_target_policy_observed';

export type CertificatePolicyFinding = Readonly<{
  id: 'caa' | 'expected_issuer' | 'expected_san' | 'expected_spki';
  label: string;
  state: CertificatePolicyState;
  observed: readonly string[];
  expected: readonly string[];
  detail: string;
  sources: readonly string[];
  limitations: readonly string[];
}>;

export type CertificatePolicyReview = Readonly<{
  version: 2;
  observedAt: string | null;
  findings: readonly CertificatePolicyFinding[];
  caaAuthorizations: readonly CaaAuthorization[];
  limitations: readonly string[];
}>;

type JsonRecord = Record<string, unknown>;
export type CaaAuthorization = Readonly<{
  tag: 'issue' | 'issuewild' | 'iodef';
  issuer: string;
  critical: number | null;
  accountUris: readonly string[];
  validationMethods: readonly string[];
  unrecognizedParameters: readonly string[];
}>;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/gu;
const KNOWN_ISSUERS: readonly Readonly<{ pattern: RegExp; identifiers: readonly string[] }>[] = Object.freeze([
  { pattern: /let'?s encrypt|isrg/iu, identifiers: ['letsencrypt.org'] },
  // Equivalent TLS identifiers, checked 2026-10-02:
  // https://docs.digicert.com/en/certcentral/perform-domain-control-validation--dcv-/validate-domains-and-perform-validation-checks/manage-dns-caa-records/dns-caa-resource-record-check.html
  { pattern: /digicert|geotrust|thawte|rapidssl/iu, identifiers: [
    'www.digicert.com', 'digicert.com', 'digicert.ne.jp', 'cybertrust.ne.jp', 'thawte.com',
    'geotrust.com', 'rapidssl.com', 'symantec.com', 'volusion.digitalcertvalidation.com',
    'stratossl.digitalcertvalidation.com', 'intermediatecertificate.digitalcertvalidation.com',
    '1and1.digitalcertvalidation.com', 'amazon.com', 'amazontrust.com', 'awstrust.com',
    'amazonaws.com', 'digitalcertvalidation.com', 'quovadisglobal.com', 'pkioverheid.nl',
  ] },
  { pattern: /sectigo|comodo/iu, identifiers: ['sectigo.com', 'comodoca.com'] },
  { pattern: /google trust|gts ca/iu, identifiers: ['pki.goog'] },
  // https://docs.aws.amazon.com/acm/latest/userguide/troubleshooting-caa.html — checked 2026-10-02.
  { pattern: /amazon/iu, identifiers: ['amazon.com', 'amazontrust.com', 'awstrust.com', 'amazonaws.com'] },
  { pattern: /globalsign/iu, identifiers: ['globalsign.com'] },
  { pattern: /ssl\.com/iu, identifiers: ['ssl.com'] },
  { pattern: /entrust/iu, identifiers: ['entrust.net'] },
]);

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function text(value: unknown, maximum = 320): string {
  return String(value ?? '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maximum);
}

function timestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function caaOwner(value: unknown): string {
  const name = typeof value === 'string' && value.length <= 254 ? value.toLowerCase().replace(/\.$/u, '') : '';
  return isValidAsciiHostname(name) ? name : '';
}

function caaParameterValue(value: string): string {
  return value.trim().replace(/^['"]|['"]$/gu, '').trim().slice(0, 240);
}

export function parseCaaAuthorizations(value: unknown): CaaAuthorization[] {
  if (!Array.isArray(value)) return [];
  const output: CaaAuthorization[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, 32)) {
    const candidate = record(item);
    const tag = text(candidate.tag ?? candidate.issue, 32).toLowerCase();
    const rawValue = text(candidate.value ?? candidate.issue, 300);
    if (!['issue', 'issuewild', 'iodef'].includes(tag) || (!rawValue && tag === 'iodef')) continue;
    const [rawIssuer = '', ...rawParameters] = rawValue.split(';');
    const issuer = caaParameterValue(rawIssuer).toLowerCase();
    const explicitDenial = (tag === 'issue' || tag === 'issuewild')
      && !issuer
      && rawValue.startsWith(';');
    if (!issuer && !explicitDenial) continue;
    const accountUris: string[] = [];
    const validationMethods: string[] = [];
    const unrecognizedParameters: string[] = [];
    for (const rawParameter of rawParameters.slice(0, 12)) {
      const separator = rawParameter.indexOf('=');
      const name = caaParameterValue(separator >= 0 ? rawParameter.slice(0, separator) : rawParameter).toLowerCase();
      const parameterValue = separator >= 0 ? caaParameterValue(rawParameter.slice(separator + 1)) : '';
      if (!name) continue;
      if (name === 'accounturi' && parameterValue) accountUris.push(parameterValue);
      else if (name === 'validationmethods' && parameterValue) {
        validationMethods.push(...parameterValue.split(',').map((method) => caaParameterValue(method).toLowerCase()).filter(Boolean));
      } else {
        unrecognizedParameters.push(parameterValue ? `${name}=${parameterValue}` : name);
      }
    }
    const normalized = {
      tag: tag as CaaAuthorization['tag'],
      issuer,
      critical: Number.isInteger(candidate.critical) ? Number(candidate.critical) : null,
      accountUris: [...new Set(accountUris)].slice(0, 8),
      validationMethods: [...new Set(validationMethods)].slice(0, 8),
      unrecognizedParameters: [...new Set(unrecognizedParameters)].slice(0, 8),
    };
    const key = JSON.stringify(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(Object.freeze(normalized));
  }
  return output;
}

function issuerText(value: unknown): string {
  const issuer = record(value);
  return text(
    issuer.organization
      ?? issuer.O
      ?? issuer.commonName
      ?? issuer.CN
      ?? issuer.name,
    240,
  );
}

function issuerIdentifiers(value: string): string[] {
  const identifiers = KNOWN_ISSUERS
    .filter((item) => item.pattern.test(value))
    .flatMap((item) => item.identifiers);
  return [...new Set(identifiers)].sort();
}

function dnsSettled(value: JsonRecord): boolean {
  const status = text(value.status, 40);
  return value.source === 'dns'
    && value.complete === true
    && value.truncated !== true
    && ['success', 'not_found'].includes(status);
}

function caaFinding(input: Readonly<{
  dnsEvidence: JsonRecord;
  records: CaaAuthorization[];
  issuer: string;
  wildcard: boolean;
  effectivePolicy: boolean;
  effectiveOwner: string;
  queriedName: string;
  inherited: boolean | null;
  /** The direct query at the queried name, when it settled, for comparison with the walk. */
  directRecords: CaaAuthorization[] | null;
}>): CertificatePolicyFinding {
  // Which name was queried, where the applied records were published, and which collector supplied them.
  const trace = input.effectivePolicy
    ? `DNS CAA effective-policy walk from ${input.queriedName || 'the queried name'}: ${input.inherited === true && input.effectiveOwner
      ? `inherited from ${input.effectiveOwner}` : input.inherited === false && input.effectiveOwner
        ? `published at ${input.effectiveOwner}` : 'effective owner not established'}`
    : `DNS CAA query at ${input.queriedName || 'the queried name'} only; parent labels were not walked`;
  const parameters = [...new Set(input.records.flatMap(item => [
    ...item.accountUris.map(() => 'accounturi'), ...item.validationMethods.map(() => 'validationmethods'),
    ...item.unrecognizedParameters.map(value => value.split('=')[0]!),
  ]))];
  const fixedLimitations = [
    'The comparison uses current point-in-time CAA and certificate evidence and cannot establish which policy applied when the certificate was issued.',
    'WHOISleuth does not cryptographically verify issuance authorisation or infer improper issuance, compromise, or maliciousness.',
    // The trace stays with the finding; sources keep their canonical labels for source-state mapping.
    `CAA source: ${trace}.`,
    ...(parameters.length ? [`Retained CAA parameters (${parameters.join(', ')}) are shown as published; this observation cannot establish their effect on issuance.`] : []),
  ];
  const sources = ['DNS', 'TLS certificate'];
  // A walk that applied the queried name's own records must agree with the direct query of that name.
  const comparableRecords = (records: readonly CaaAuthorization[]) => records.map(item => JSON.stringify([
    item.tag, item.issuer, item.critical, [...item.accountUris].sort(), [...item.validationMethods].sort(), [...item.unrecognizedParameters].sort(),
  ])).sort().join('\n');
  const directDisagrees = input.effectivePolicy && input.inherited === false && input.directRecords !== null
    && input.effectiveOwner === input.queriedName
    && comparableRecords(input.directRecords) !== comparableRecords(input.records);
  if (directDisagrees) {
    return {
      id: 'caa', label: 'Current CAA and observed issuer', state: 'indeterminate',
      observed: input.issuer ? [input.issuer] : [], expected: [],
      detail: `The direct CAA query and the effective-policy walk returned different records for ${input.queriedName}, so neither is used for a comparison.`,
      sources, limitations: fixedLimitations,
    };
  }
  if (!dnsSettled(input.dnsEvidence)) {
    return {
      id: 'caa',
      label: 'Current CAA and observed issuer',
      state: 'indeterminate',
      observed: input.issuer ? [input.issuer] : [],
      expected: [],
      detail: 'CAA collection was incomplete, unavailable, or truncated, so no current-policy comparison is available.',
      sources,
      limitations: fixedLimitations,
    };
  }
  const issue = input.records.filter((item) => item.tag === 'issue');
  const issueWild = input.records.filter((item) => item.tag === 'issuewild');
  const applicable = input.wildcard && issueWild.length ? issueWild : issue;
  if (!applicable.length) {
    return {
      id: 'caa',
      label: 'Current CAA and observed issuer',
      state: 'no_target_policy_observed',
      observed: input.issuer ? [input.issuer] : [],
      expected: [],
      detail: input.effectivePolicy
        ? 'No applicable CAA issue authorisation was observed in the completed effective-policy walk.'
        : 'No applicable CAA issue authorisation was observed at the queried domain. Parent-label inheritance was not collected, so this is not a conclusion that no effective CAA policy exists.',
      sources,
      limitations: input.effectivePolicy
        ? fixedLimitations
        : [
            ...fixedLimitations,
            'Parent-label CAA inheritance is outside the current settled evidence and remains unknown.',
          ],
    };
  }
  const issuerAuthorizations = applicable.map((item) => item.issuer).filter(Boolean);
  const expected = issuerAuthorizations.length ? issuerAuthorizations : ['No issuer authorised'];
  if (!issuerAuthorizations.length) {
    return {
      id: 'caa',
      label: 'Current CAA and observed issuer',
      state: input.issuer ? 'apparently_outside_current_policy' : 'indeterminate',
      observed: input.issuer ? [input.issuer] : [],
      expected,
      detail: input.issuer
        ? 'The applicable current CAA issue policy explicitly authorises no issuer, while a certificate issuer was observed.'
        : 'The applicable current CAA issue policy explicitly authorises no issuer, but no comparable certificate issuer was retained.',
      sources,
      limitations: fixedLimitations,
    };
  }
  const identifiers = issuerIdentifiers(input.issuer);
  if (!input.issuer || !identifiers.length) {
    return {
      id: 'caa',
      label: 'Current CAA and observed issuer',
      state: 'indeterminate',
      observed: input.issuer ? [input.issuer] : [],
      expected,
      detail: 'Current CAA authorisations were observed, but the certificate issuer could not be mapped conservatively to a recognised CAA identifier.',
      sources,
      limitations: fixedLimitations,
    };
  }
  const aligned = identifiers.some((identifier) => issuerAuthorizations.includes(identifier));
  const unknownAuthorization = issuerAuthorizations.some((identifier) => !KNOWN_ISSUERS.some((item) => item.identifiers.includes(identifier)));
  return {
    id: 'caa',
    label: 'Current CAA and observed issuer',
    state: aligned ? 'aligned' : unknownAuthorization ? 'indeterminate' : 'apparently_outside_current_policy',
    observed: [input.issuer, ...identifiers],
    expected,
    detail: aligned
      ? `The observed certificate issuer maps to an authorisation identifier published in the current CAA evidence${input.effectiveOwner ? ` at ${input.effectiveOwner}` : ''}.`
      : unknownAuthorization
        ? 'Current CAA includes an identifier outside the reviewed issuer mappings. Its relationship to the observed issuer is unknown.'
        : `The observed certificate issuer did not map to an authorisation identifier in the current CAA evidence${input.effectiveOwner ? ` at ${input.effectiveOwner}` : ''}.`,
    sources,
    limitations: fixedLimitations,
  };
}

function exactBaselineFinding(input: Readonly<{
  id: 'expected_issuer' | 'expected_spki';
  label: string;
  observed: string;
  expected: string;
  source: string;
}>): CertificatePolicyFinding {
  if (!input.expected) {
    return {
      id: input.id,
      label: input.label,
      state: 'not_configured',
      observed: input.observed ? [input.observed] : [],
      expected: [],
      detail: 'No reviewed expected value is configured for this official domain.',
      sources: [input.source, 'Brand Profile'],
      limitations: ['An expected value is analyst-authored posture context, not externally verified ownership or control.'],
    };
  }
  if (!input.observed) {
    return {
      id: input.id,
      label: input.label,
      state: 'indeterminate',
      observed: [],
      expected: [input.expected],
      detail: 'An expected value is configured, but current settled evidence did not provide a comparable observation.',
      sources: [input.source, 'Brand Profile'],
      limitations: ['Unavailable current evidence is not treated as a change or mismatch.'],
    };
  }
  const aligned = input.observed.toLowerCase() === input.expected.toLowerCase();
  return {
    id: input.id,
    label: input.label,
    state: aligned ? 'aligned' : 'changed',
    observed: [input.observed],
    expected: [input.expected],
    detail: aligned
      ? 'The current observation matches the reviewed Brand Profile baseline.'
      : 'The current observation differs from the reviewed Brand Profile baseline.',
    sources: [input.source, 'Brand Profile'],
    limitations: ['A difference is a review lead and does not establish compromise, improper issuance, ownership, or maliciousness.'],
  };
}

export function certificateSanPatternMatches(pattern: string, observed: string): boolean {
  if (!pattern.startsWith('*.')) return pattern === observed;
  const suffix = pattern.slice(1);
  return observed.endsWith(suffix)
    && observed.slice(0, -suffix.length).length > 0
    && !observed.slice(0, -suffix.length).includes('.');
}

function sanBaselineFinding(
  observedNames: readonly string[],
  expectedPatterns: readonly string[],
  comparable: boolean,
): CertificatePolicyFinding {
  if (!expectedPatterns.length) {
    return {
      id: 'expected_san',
      label: 'Reviewed expected certificate names',
      state: 'not_configured',
      observed: observedNames,
      expected: [],
      detail: 'No reviewed SAN pattern is configured for this official domain.',
      sources: ['TLS certificate', 'Brand Profile'],
      limitations: ['SAN expectations are analyst-authored posture context, not externally verified ownership or control.'],
    };
  }
  if (!comparable) {
    return {
      id: 'expected_san',
      label: 'Reviewed expected certificate names',
      state: 'indeterminate',
      observed: observedNames,
      expected: expectedPatterns,
      detail: observedNames.length
        ? 'Some certificate names were retained, but the TLS name set is partial or truncated and cannot establish missing or additional names.'
        : 'Expected SAN patterns are configured, but current settled TLS evidence did not provide comparable names.',
      sources: ['TLS certificate', 'Brand Profile'],
      limitations: ['Certificate names are compared only when the retained TLS source and name set are complete and untruncated.'],
    };
  }
  if (!observedNames.length) {
    return {
      id: 'expected_san',
      label: 'Reviewed expected certificate names',
      state: 'indeterminate',
      observed: [],
      expected: expectedPatterns,
      detail: 'Expected SAN patterns are configured, but current settled TLS evidence did not provide comparable names.',
      sources: ['TLS certificate', 'Brand Profile'],
      limitations: ['Unavailable current evidence is not treated as a change or mismatch.'],
    };
  }
  const missing = expectedPatterns.filter((pattern) =>
    !observedNames.some((observed) => certificateSanPatternMatches(pattern, observed)));
  const unexpected = observedNames.filter((observed) =>
    !expectedPatterns.some((pattern) => certificateSanPatternMatches(pattern, observed)));
  const changed = missing.length > 0 || unexpected.length > 0;
  return {
    id: 'expected_san',
    label: 'Reviewed expected certificate names',
    state: changed ? 'changed' : 'aligned',
    observed: observedNames,
    expected: expectedPatterns,
    detail: changed
      ? `Current certificate names leave ${missing.length} reviewed pattern${missing.length === 1 ? '' : 's'} unsatisfied and include ${unexpected.length} name${unexpected.length === 1 ? '' : 's'} outside the reviewed patterns.`
      : 'Current certificate names exactly satisfy the reviewed SAN patterns.',
    sources: ['TLS certificate', 'Brand Profile'],
    limitations: [
      'Unexpected additional SANs are review leads and do not establish compromise, ownership, or maliciousness.',
      'A wildcard pattern matches exactly one label at its wildcard position.',
    ],
  };
}

export function buildCertificatePolicyReview(input: Readonly<{
  observedAt?: unknown;
  dnsEvidence?: unknown;
  dnsRecords?: unknown;
  tlsEvidence?: unknown;
  tlsIssuer?: unknown;
  tlsPublicKey?: unknown;
  tlsAltNames?: unknown;
  baseline?: DesiredPostureBaseline | null;
  /** The observation hostname the DNS evidence was collected for, used when the walk did not record it. */
  queriedName?: unknown;
}>): CertificatePolicyReview {
  const dnsEvidence = record(input.dnsEvidence);
  const dnsRecords = record(input.dnsRecords);
  const tlsEvidence = record(input.tlsEvidence);
  const issuer = issuerText(input.tlsIssuer);
  const spki = text(record(input.tlsPublicKey).fingerprintSha256, 64).toLowerCase();
  const tlsAltNames = record(input.tlsAltNames);
  const alternativeNames = tlsAltNames.dnsNames;
  const observedNames = Array.isArray(alternativeNames)
    ? [...new Set(alternativeNames
      .slice(0, 64)
      .map((item) => text(item, 253).toLowerCase().replace(/\.$/u, ''))
      .filter(Boolean))]
    : [];
  const declaredDnsNameCount = Number.isSafeInteger(tlsAltNames.dnsNameCount)
    && Number(tlsAltNames.dnsNameCount) >= 0
    ? Number(tlsAltNames.dnsNameCount)
    : null;
  const tlsNamesComparable = tlsEvidence.source === 'tls'
    && ['complete', 'success'].includes(text(tlsEvidence.status, 40).toLowerCase())
    && tlsEvidence.complete === true
    && tlsEvidence.truncated !== true
    && tlsAltNames.truncated !== true
    && Array.isArray(alternativeNames)
    && alternativeNames.length <= 64
    && (declaredDnsNameCount === null || declaredDnsNameCount === observedNames.length);
  const wildcard = observedNames.some((item) => item.startsWith('*.'));
  const caaPolicy = record(dnsEvidence.caaPolicy);
  const effectivePolicy = caaPolicy.policyVersion === 1;
  const records = parseCaaAuthorizations(effectivePolicy ? caaPolicy.records : dnsRecords.caa);
  const requestedName = caaOwner(input.queriedName);
  const firstOwner = Array.isArray(caaPolicy.queriedOwners) ? caaPolicy.queriedOwners[0] : null;
  const walkingName = caaOwner(record(firstOwner).owner ?? firstOwner);
  const mismatchedScope = Boolean(requestedName && walkingName && requestedName !== walkingName);
  const selectedEvidence = effectivePolicy ? caaPolicy : dnsEvidence;
  const policyEvidence = (effectivePolicy ? mismatchedScope : dnsQueryLimited(dnsEvidence, 'caa', dnsRecords))
    ? { ...selectedEvidence, complete: false } : selectedEvidence;
  const directDiagnostic = record(record(dnsEvidence.diagnostics).caa);
  const directlySettled = Object.keys(directDiagnostic).length
    ? dnsQueryAnswered(directDiagnostic, dnsRecords.caa ?? null) && directDiagnostic.truncated === false && directDiagnostic.discarded === 0
    : dnsSettled(dnsEvidence);
  const findings: CertificatePolicyFinding[] = [
    caaFinding({
      dnsEvidence: policyEvidence,
      records,
      issuer,
      wildcard,
      effectivePolicy,
      effectiveOwner: caaOwner(caaPolicy.effectiveOwner),
      queriedName: walkingName || requestedName,
      inherited: typeof caaPolicy.inherited === 'boolean' ? caaPolicy.inherited : null,
      directRecords: !mismatchedScope && directlySettled && Array.isArray(dnsRecords.caa) ? parseCaaAuthorizations(dnsRecords.caa) : null,
    }),
  ];
  if (input.baseline) {
    findings.push(
      exactBaselineFinding({
        id: 'expected_issuer',
        label: 'Reviewed expected certificate issuer',
        observed: issuer,
        expected: input.baseline.tlsIssuer,
        source: 'TLS certificate',
      }),
      sanBaselineFinding(observedNames, input.baseline.tlsSanPatterns, tlsNamesComparable),
      exactBaselineFinding({
        id: 'expected_spki',
        label: 'Reviewed expected certificate public key',
        observed: spki,
        expected: input.baseline.tlsSpkiSha256,
        source: 'TLS certificate',
      }),
    );
  }
  return {
    version: 2,
    observedAt: timestamp(tlsEvidence.observedAt ?? dnsEvidence.observedAt ?? input.observedAt),
    findings,
    caaAuthorizations: records,
    limitations: [
      'CAA, TLS, and reviewed baseline observations can have different effective times.',
      'Current CAA cannot prove the policy that applied when an existing certificate was issued.',
      'CAA account URIs and validation methods describe current authorisation constraints; WHOISleuth does not test an account, issuance transaction, or challenge method.',
      'No finding changes Risk automatically.',
    ],
  };
}
