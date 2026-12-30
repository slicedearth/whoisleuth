import {
  DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA,
  DNS_CHANGE_REHEARSAL_VERSION,
} from '../contracts/analyst-interchange.mts';
import { canonicalPublicIpAddress } from '../evidence/public-address-policy.mts';
import { canonicalCaaRecord, canonicalDsRecord, canonicalMxRecord } from '../evidence/domain-control-runtime.mts';
import { validNullMxSet, type lookupServiceAddresses } from '../evidence/dns-query-outcome.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { MAX_REHEARSAL_NAMESERVERS, MAX_REHEARSAL_RECORDS } from './dns-change-rehearsal-bounds.mts';
export { MAX_REHEARSAL_NAMESERVERS, MAX_REHEARSAL_RECORDS } from './dns-change-rehearsal-bounds.mts';

export {
  DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA,
  DNS_CHANGE_REHEARSAL_VERSION,
} from '../contracts/analyst-interchange.mts';
export const MAX_REHEARSAL_GLUE = 16;

export type DnssecChange = 'unchanged' | 'enable' | 'rotate' | 'disable';
export type RegistrarLockChange = 'unchanged' | 'enable' | 'disable';
export type CertificateKeyChange = 'unchanged' | 'rotate';
export type DnsChangeFinding = Readonly<{
  id: string;
  state: 'ready' | 'review' | 'blocked' | 'unknown';
  label: string;
  detail: string;
}>;
export type DnsChangeRehearsal = Readonly<{
  version: 2;
  ready: boolean;
  observed: Readonly<{
    nameservers: readonly string[];
    registryNameservers: readonly string[];
    glue: readonly { nameserver: string; addresses: readonly string[] }[];
    ds: readonly string[];
    mx: readonly string[];
    caa: readonly string[];
    criticalAddresses: readonly { hostname: string; addresses: readonly string[] }[];
    registrarLock: 'observed' | 'unknown';
    tlsSpkiSha256: string | null;
    complete: boolean;
  }>;
  proposed: Readonly<{
    nameservers: readonly string[];
    glue: readonly { nameserver: string; addresses: readonly string[] }[];
    ds: readonly string[];
    mx: readonly string[];
    caa: readonly string[];
    criticalAddresses: readonly { hostname: string; addresses: readonly string[] }[];
    dnssecChange: DnssecChange;
    registrarLockChange: RegistrarLockChange;
    certificateKeyChange: CertificateKeyChange;
    tlsSpkiSha256: string | null;
    certificateReplacementReady: boolean;
  }>;
  findings: readonly DnsChangeFinding[];
  sequence: readonly string[];
  rollback: readonly string[];
  unknowns: readonly string[];
  limitations: readonly string[];
}>;

export type DnsChangeRehearsalInput = Readonly<{
  domain: string;
  currentNameservers: readonly string[];
  registryNameservers: readonly string[];
  currentGlue?: readonly unknown[];
  currentDs?: readonly unknown[];
  currentMx?: readonly unknown[];
  currentCaa?: readonly unknown[];
  currentCriticalAddresses?: readonly unknown[];
  currentRegistrationStatuses?: readonly unknown[];
  currentTlsSpkiSha256?: unknown;
  proposedNameservers: string;
  proposedGlue: string;
  proposedDs?: string;
  proposedMx?: string;
  proposedCaa?: string;
  proposedCriticalAddresses?: string;
  dnssecChange: DnssecChange;
  registrarLockChange: RegistrarLockChange;
  certificateKeyChange: CertificateKeyChange;
  proposedTlsSpkiSha256?: string;
  certificateReplacementReady: boolean;
  ttlLowered: boolean;
  zonePrepublished: boolean;
  currentEvidenceComplete: boolean;
}>;

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const CONTROL = /[\u0000-\u001f\u007f]/u;

function hostname(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/\.+$/u, '');
  return normalized && !CONTROL.test(normalized) && HOSTNAME.test(normalized) ? normalized : '';
}

type IntendedValues<T> = Readonly<{
  values: T[];
  invalid: number;
  omitted: number;
}>;

function nameservers(value: string | readonly string[]): IntendedValues<string> {
  const source = typeof value === 'string' ? value.split(/[\s,]+/u).filter(Boolean) : value;
  const candidates = source.slice(0, MAX_REHEARSAL_NAMESERVERS * 3);
  const valid = new Set<string>();
  let invalid = 0;
  for (const item of candidates) {
    const normalized = typeof item === 'string' ? hostname(item) : '';
    if (normalized) valid.add(normalized);
    else invalid += 1;
  }
  const sorted = [...valid].sort();
  return {
    values: sorted.slice(0, MAX_REHEARSAL_NAMESERVERS),
    invalid,
    omitted: Math.max(0, source.length - candidates.length)
      + Math.max(0, sorted.length - MAX_REHEARSAL_NAMESERVERS),
  };
}

function address(value: string): string {
  const candidate = value.trim().toLowerCase();
  if (candidate.length > 80 || CONTROL.test(candidate)) return '';
  return canonicalPublicIpAddress(candidate) ?? '';
}

function addressRows(
  value: string | readonly unknown[] | undefined,
  maximumRows: number,
  allowEmptyObservation = false,
): IntendedValues<{ hostname: string; addresses: string[] }> {
  const source = typeof value === 'string' ? value.split(/\r?\n/u).filter(line => line.trim())
    : Array.isArray(value) ? value : [];
  const candidates = source.slice(0, maximumRows * 2);
  const byHost = new Map<string, Set<string>>();
  let invalid = value !== undefined && typeof value !== 'string' && !Array.isArray(value) ? 1 : 0;
  let omitted = Math.max(0, source.length - candidates.length);
  for (const item of candidates) {
    const tokens = typeof item === 'string' ? item.trim().split(/[\s,]+/u) : null;
    const row = record(item);
    const host = hostname(String(tokens?.[0] ?? row.hostname ?? row.nameserver ?? row.name ?? ''));
    const rawAddresses = tokens?.slice(1) ?? (Array.isArray(row.addresses) ? row.addresses : []);
    if (!host) {
      invalid += 1;
      continue;
    }
    if (!byHost.has(host) && byHost.size >= maximumRows) {
      omitted += 1;
      continue;
    }
    const current = byHost.get(host) ?? new Set<string>();
    // A retained resolver row can have no addresses. Only the separate
    // family evidence can establish no data; intent and glue need values.
    if (!rawAddresses.length && !(allowEmptyObservation && Array.isArray(row.addresses))) invalid += 1;
    // One host can retain the complete bounded A and AAAA set, not merely
    // one address from each family. Every rejected or omitted value qualifies it.
    for (const rawAddress of rawAddresses.slice(0, MAX_REHEARSAL_RECORDS * 2)) {
      const normalized = typeof rawAddress === 'string' ? address(rawAddress) : '';
      if (!normalized) {
        invalid += 1;
        continue;
      }
      if (!current.has(normalized) && current.size >= MAX_REHEARSAL_RECORDS) omitted += 1;
      else current.add(normalized);
    }
    omitted += Math.max(0, rawAddresses.length - MAX_REHEARSAL_RECORDS * 2);
    byHost.set(host, current);
  }
  return {
    values: [...byHost.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([rowHostname, addresses]) => ({ hostname: rowHostname, addresses: [...addresses].sort() })),
    invalid,
    omitted,
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function recordInput(
  value: string | readonly unknown[] | undefined,
  normalize: (value: unknown) => string,
): IntendedValues<string> {
  const values: readonly unknown[] = typeof value === 'string'
    ? value.split(/\r?\n/u).filter((line) => line.trim())
    : Array.isArray(value)
      ? value
      : [];
  const candidates = values.slice(0, MAX_REHEARSAL_RECORDS * 3);
  const output = new Set<string>();
  let invalid = value !== undefined && typeof value !== 'string' && !Array.isArray(value) ? 1 : 0;
  for (const item of candidates) {
    let normalised = '';
    try {
      normalised = normalize(item);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    if (normalised) output.add(normalised);
    else invalid += 1;
  }
  const sorted = [...output].sort();
  return {
    values: sorted.slice(0, MAX_REHEARSAL_RECORDS),
    invalid,
    omitted: values.length - candidates.length + Math.max(0, sorted.length - MAX_REHEARSAL_RECORDS),
  };
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function tlsSpkiSha256(value: unknown): string | null {
  const normalized = typeof value === 'string'
    ? value.trim().toLowerCase().replaceAll(':', '')
    : '';
  return /^[a-f0-9]{64}$/u.test(normalized) ? normalized : null;
}

function registrarLockState(value: readonly unknown[] | undefined): 'observed' | 'unknown' {
  for (const item of Array.isArray(value) ? value.slice(0, MAX_REHEARSAL_RECORDS) : []) {
    const normalized = String(item).toLowerCase().replace(/[^a-z]/gu, '');
    if (normalized === 'clienttransferprohibited') return 'observed';
  }
  return 'unknown';
}

function finding(
  id: string,
  state: DnsChangeFinding['state'],
  label: string,
  detail: string,
): DnsChangeFinding {
  return { id, state, label, detail };
}

function recordSetFinding(
  id: string,
  label: string,
  observed: readonly string[],
  proposed: readonly string[],
  qualification?: Readonly<{ intended: IntendedValues<string>; current: IntendedValues<string> }>,
): DnsChangeFinding {
  if (qualification?.intended.invalid || qualification?.intended.omitted) {
    return finding(id, 'blocked', `${label} intent is incomplete`, `${qualification.intended.values.length} admitted, ${qualification.intended.invalid} invalid and ${qualification.intended.omitted} over-bound intended records. Resolve the complete input before comparing it with observed evidence.`);
  }
  if (qualification?.current.invalid || qualification?.current.omitted) {
    return finding(id, 'unknown', `Current ${label.toLowerCase()} is incomplete`, `${qualification.current.values.length} admitted, ${qualification.current.invalid} invalid and ${qualification.current.omitted} over-bound observed records. The retained subset cannot establish equality or removal.`);
  }
  if (!proposed.length) {
    return finding(id, 'unknown', `${label} is not represented`, `No intended ${label.toLowerCase()} set was entered. An empty field is not interpreted as a request to remove current records.`);
  }
  if (!observed.length) {
    return finding(id, 'unknown', `Current ${label.toLowerCase()} is unavailable`, `The intended set contains ${proposed.length} record${proposed.length === 1 ? '' : 's'}, but no compatible current observation was retained for comparison.`);
  }
  return sameSet(observed, proposed)
    ? finding(id, 'ready', `${label} is unchanged`, `The intended and observed sets contain the same ${proposed.length} normalised record${proposed.length === 1 ? '' : 's'}.`)
    : finding(id, 'review', `${label} change proposed`, `Observed: ${observed.join(' | ')}. Intended: ${proposed.join(' | ')}.`);
}

export function buildDnsChangeRehearsal(input: DnsChangeRehearsalInput): DnsChangeRehearsal {
  const domain = hostname(input.domain);
  const recursiveInput = nameservers(input.currentNameservers);
  const registryInput = nameservers(input.registryNameservers);
  const current = recursiveInput.values;
  const registry = registryInput.values;
  const invalidNs = recursiveInput.invalid + registryInput.invalid;
  const omittedNs = recursiveInput.omitted + registryInput.omitted;
  const proposedNameserverInput = nameservers(input.proposedNameservers);
  const proposed = proposedNameserverInput.values;
  const currentGlueInput = addressRows(input.currentGlue, MAX_REHEARSAL_GLUE);
  const currentGlue = currentGlueInput.values.map(row => ({ nameserver: row.hostname, addresses: row.addresses }));
  const proposedGlueInput = addressRows(input.proposedGlue, MAX_REHEARSAL_GLUE);
  const glue = proposedGlueInput.values.map((row) => ({ nameserver: row.hostname, addresses: row.addresses }));
  const currentDsInput = recordInput(input.currentDs, canonicalDsRecord);
  const proposedDsInput = recordInput(input.proposedDs, canonicalDsRecord);
  const currentMxInput = recordInput(input.currentMx, canonicalMxRecord);
  const proposedMxInput = recordInput(input.proposedMx, canonicalMxRecord);
  const currentCaaInput = recordInput(input.currentCaa, canonicalCaaRecord);
  const proposedCaaInput = recordInput(input.proposedCaa, canonicalCaaRecord);
  const currentDs = currentDsInput.values;
  const proposedDs = proposedDsInput.values;
  const currentMx = currentMxInput.values;
  const proposedMx = proposedMxInput.values;
  const currentCaa = currentCaaInput.values;
  const proposedCaa = proposedCaaInput.values;
  const currentCriticalAddressInput = addressRows(input.currentCriticalAddresses, MAX_REHEARSAL_RECORDS, true);
  const currentComplete = input.currentEvidenceComplete && !invalidNs && !omittedNs
    && [currentDsInput, currentMxInput, currentCaaInput, currentGlueInput, currentCriticalAddressInput]
    .every((item) => !item.invalid && !item.omitted);
  const currentCriticalAddresses = currentCriticalAddressInput.values;
  const proposedCriticalAddressInput = addressRows(input.proposedCriticalAddresses, MAX_REHEARSAL_RECORDS);
  const proposedCriticalAddresses = proposedCriticalAddressInput.values;
  const currentRegistrarLock = registrarLockState(input.currentRegistrationStatuses);
  const currentTlsSpkiSha256 = tlsSpkiSha256(input.currentTlsSpkiSha256);
  const proposedTlsSpkiSha256 = tlsSpkiSha256(input.proposedTlsSpkiSha256);
  const inBailiwick = proposed.filter((item) => item === domain || item.endsWith(`.${domain}`));
  const missingGlue = inBailiwick.filter((item) => !glue.some((row) => (
    row.nameserver === item && row.addresses.length > 0
  )));
  const changingNameservers = proposed.length > 0 && !sameSet(current, proposed);
  const findings: DnsChangeFinding[] = [];
  const invalidIntendedValues = proposedNameserverInput.invalid
    + proposedGlueInput.invalid
    + proposedCriticalAddressInput.invalid
    + proposedDsInput.invalid + proposedMxInput.invalid + proposedCaaInput.invalid;
  const omittedIntendedValues = proposedNameserverInput.omitted
    + proposedGlueInput.omitted
    + proposedCriticalAddressInput.omitted
    + proposedDsInput.omitted + proposedMxInput.omitted + proposedCaaInput.omitted;

  findings.push(invalidIntendedValues || omittedIntendedValues
    ? finding(
        'intended_input',
        'blocked',
        'Resolve invalid or omitted intended values',
        `${invalidIntendedValues} invalid and ${omittedIntendedValues} over-bound intended value${invalidIntendedValues + omittedIntendedValues === 1 ? ' was' : 's were'} not admitted. Review all intended DNS and public-address inputs before using this rehearsal.`,
      )
    : finding('intended_input', 'ready', 'Intended values fit the rehearsal contract', 'Every entered DNS record and public address was admitted to the bounded intended configuration.'));

  if (!currentComplete) {
    const detail = invalidNs || omittedNs
      ? `Nameserver entries: ${invalidNs} invalid, ${omittedNs} omitted. Each source can retain up to ${MAX_REHEARSAL_NAMESERVERS} names.`
      : 'Refresh and review the registry, recursive resolver, and direct nameserver observations before using this rehearsal.';
    findings.push(finding('current_evidence', 'unknown', 'Current evidence is incomplete', detail));
  } else if (current.length && registry.length && sameSet(current, registry)) {
    findings.push(finding('current_evidence', 'ready', 'Current nameserver observations agree',
      'The retained recursive resolver observation and registry nameserver publication are equivalent; no direct parent-server observation is inferred.'));
  } else {
    findings.push(finding('current_evidence', 'review', 'Resolve the current delegation first',
      'The retained recursive and registry nameserver sets are unavailable or differ.'));
  }
  if (!proposed.length) {
    findings.push(finding('proposed_nameservers', 'blocked', 'Enter the intended nameservers',
      'A rehearsal cannot be evaluated until the complete intended nameserver set is entered.'));
  } else if (invalidNs || omittedNs) {
    findings.push(finding('proposed_nameservers', 'unknown', 'Current nameserver set is incomplete',
      'The retained nameservers cannot establish whether the set changed.'));
  } else if (changingNameservers) {
    findings.push(finding('proposed_nameservers', 'review', 'Nameserver change proposed',
      `${proposed.length} proposed nameserver${proposed.length === 1 ? '' : 's'} differ from the retained recursive observation.`));
  } else {
    findings.push(finding('proposed_nameservers', 'ready', 'Nameserver set is unchanged',
      'No nameserver change is represented by this input.'));
  }
  findings.push(!inBailiwick.length
    ? finding('glue', 'ready', 'No proposed in-bailiwick glue dependency', 'None of the proposed nameservers is inside the domain being changed.')
    : missingGlue.length
      ? finding('glue', 'blocked', 'Proposed in-bailiwick glue is incomplete', `Add a public address for: ${missingGlue.join(', ')}.`)
      : finding('glue', 'ready', 'Proposed in-bailiwick glue is represented', `${inBailiwick.length} in-bailiwick nameserver${inBailiwick.length === 1 ? '' : 's'} has an entered address.`));
  findings.push(changingNameservers && !input.ttlLowered
    ? finding('ttl', 'review', 'TTL reduction is not confirmed', 'Lower relevant TTLs before the change and wait for the previous TTL window when operationally appropriate.')
    : finding('ttl', 'ready', changingNameservers ? 'TTL preparation confirmed' : 'TTL preparation is not required by this rehearsal', changingNameservers ? 'The analyst confirmed that relevant TTL preparation was completed.' : 'The nameserver set is unchanged.'));
  findings.push(changingNameservers && !input.zonePrepublished
    ? finding('zone', 'blocked', 'Proposed authorities are not confirmed ready', 'Publish and verify the complete zone on every proposed authority before changing the parent delegation.')
    : finding('zone', 'ready', changingNameservers ? 'Proposed zone readiness confirmed' : 'No new authority readiness gate', changingNameservers ? 'The analyst confirmed that the proposed authorities are already serving the intended zone.' : 'The nameserver set is unchanged.'));

  if (input.dnssecChange === 'enable') {
    findings.push(finding('dnssec', 'review', 'DNSSEC enablement needs a validated DS sequence', 'Verify the signed zone on every authority before publishing the matching DS at the registry.'));
  } else if (input.dnssecChange === 'rotate') {
    findings.push(finding('dnssec', 'review', 'DNSSEC rotation needs overlap', 'Maintain the required overlap by publishing and validating the new signing material before retiring the previous DS or key according to the chosen rollover method.'));
  } else if (input.dnssecChange === 'disable') {
    findings.push(finding('dnssec', 'review', 'DNSSEC removal order matters', 'Remove the parent DS and allow caches to expire before serving an unsigned zone.'));
  } else if (changingNameservers && currentDs.length && sameSet(currentDs, proposedDs)) {
    findings.push(finding('dnssec', 'review', 'Check signing continuity on the new authorities',
      'Unchanged DS records do not show whether the new authorities serve a matching signed zone. Verify each proposed authority before changing delegation.'));
  } else {
    findings.push(finding('dnssec', 'ready', 'No DNSSEC publication change declared', 'This rehearsal assumes the current DNSSEC relationship remains unchanged.'));
  }
  findings.push(recordSetFinding('ds', 'DS publication', currentDs, proposedDs, { intended: proposedDsInput, current: currentDsInput }));
  findings.push(!validNullMxSet(proposedMx)
    ? finding('mx', 'blocked', 'MX intent contains an invalid Null MX set', 'Enter 0 . by itself, or enter only mail exchangers.')
    : !validNullMxSet(currentMx)
      ? finding('mx', 'unknown', 'Current MX routing is inconsistent', 'Null MX cannot be combined with another record or use a non-zero priority.')
      : recordSetFinding('mx', 'MX routing', currentMx, proposedMx, { intended: proposedMxInput, current: currentMxInput }));
  findings.push(recordSetFinding('caa', 'CAA policy', currentCaa, proposedCaa, { intended: proposedCaaInput, current: currentCaaInput }));
  const observedAddressSet = currentCriticalAddresses.flatMap((row) => row.addresses.map((itemAddress) => `${row.hostname} ${itemAddress}`)).sort();
  const proposedAddressSet = proposedCriticalAddresses.flatMap((row) => row.addresses.map((itemAddress) => `${row.hostname} ${itemAddress}`)).sort();
  findings.push(recordSetFinding('critical_addresses', 'Critical address', observedAddressSet, proposedAddressSet, {
    current: { ...currentCriticalAddressInput, values: observedAddressSet },
    intended: { ...proposedCriticalAddressInput, values: proposedAddressSet },
  }));

  if (input.registrarLockChange === 'enable') {
    findings.push(currentRegistrarLock === 'observed'
      ? finding('registrar_lock', 'ready', 'Registrar transfer lock is already observed', 'A client transfer prohibited status is present in the retained registration evidence. Confirm the state in the registrar control plane before relying on it.')
      : finding('registrar_lock', 'review', 'Registrar transfer lock enablement is planned', 'No client transfer prohibited status was observed. Enable the lock through the authorised registrar control plane and verify a refreshed registration observation.'));
  } else if (input.registrarLockChange === 'disable') {
    findings.push(currentRegistrarLock === 'observed'
      ? finding('registrar_lock', 'review', 'Temporary registrar transfer unlock is planned', 'Keep the unlocked interval as short as the approved procedure permits, complete the authorised operation, then re-enable and verify the lock.')
      : finding('registrar_lock', 'unknown', 'Current registrar transfer-lock state is unknown', 'A lock removal should not be planned from evidence that does not show a client transfer prohibited status. Confirm the current control-plane state first.'));
  } else {
    findings.push(finding(
      'registrar_lock',
      'ready',
      'No registrar transfer-lock change declared',
      currentRegistrarLock === 'observed'
        ? 'A client transfer prohibited status is observed and this rehearsal leaves it unchanged.'
        : 'The retained evidence does not prove the lock state; this rehearsal makes no change to it.',
    ));
  }

  if (input.certificateKeyChange === 'rotate') {
    findings.push(!proposedTlsSpkiSha256
      ? finding('certificate_key', 'blocked', 'Enter the replacement certificate key fingerprint', 'Provide the replacement leaf-certificate SPKI SHA-256 fingerprint so the planned key differs from the retained observation.')
      : currentTlsSpkiSha256 && proposedTlsSpkiSha256 === currentTlsSpkiSha256
        ? finding('certificate_key', 'blocked', 'Replacement certificate key matches the current key', 'A key rotation needs a different reviewed SPKI SHA-256 fingerprint.')
        : !input.certificateReplacementReady
          ? finding('certificate_key', 'blocked', 'Replacement certificate is not confirmed ready', 'Issue and validate the replacement certificate and key on the intended endpoint before retiring the current key.')
          : finding('certificate_key', 'review', 'Certificate key rotation is represented', currentTlsSpkiSha256
            ? 'The entered replacement SPKI SHA-256 differs from the retained leaf-certificate key fingerprint.'
            : 'No compatible current key fingerprint was retained. The replacement is represented, but the analyst must verify the previous key separately.'));
  } else {
    findings.push(finding(
      'certificate_key',
      'ready',
      'No certificate key change declared',
      currentTlsSpkiSha256
        ? 'The retained leaf-certificate SPKI SHA-256 is recorded for rollback comparison.'
        : 'No compatible leaf-certificate key fingerprint was retained; this rehearsal does not infer that a certificate is absent.',
    ));
  }

  const ready = proposed.length > 0 && !findings.some((item) => item.state === 'blocked' || item.state === 'unknown');
  const sequence = [
    'Confirm the retained current parent, registry, and direct-authority evidence is fresh enough for the planned change.',
    ...(changingNameservers ? [
      'Lower relevant TTLs and wait for the prior cache window when the operating plan requires it.',
      'Publish the complete intended zone on every proposed authority and verify it directly.',
      ...(inBailiwick.length ? ['Publish or update required registry glue before relying on an in-bailiwick nameserver.'] : []),
    ] : []),
    ...(input.dnssecChange === 'enable' ? ['Validate the signed zone first, then publish the matching parent DS.'] : []),
    ...(input.dnssecChange === 'rotate' ? ['Maintain the required DNSSEC overlap until old validation paths can be retired safely.'] : []),
    ...(input.dnssecChange === 'disable' ? ['Remove the parent DS and wait for expiry before making the zone unsigned.'] : []),
    ...(changingNameservers ? ['Submit the parent nameserver change only after all readiness gates are reviewed.'] : []),
    ...(input.registrarLockChange === 'disable' ? ['Disable the registrar transfer lock only for the approved operation, then re-enable and verify it immediately afterward.'] : []),
    ...(input.registrarLockChange === 'enable' ? ['Enable the registrar transfer lock and confirm the refreshed registration status through the authorised control plane.'] : []),
    ...(input.certificateKeyChange === 'rotate' ? ['Deploy and validate the replacement certificate key before removing the previous certificate or key material.'] : []),
    'Re-run a complete external check after the change and keep failed or location-dependent observations inconclusive.',
  ];
  const unknowns = findings
    .filter((item) => item.state === 'unknown')
    .map((item) => `${item.label}: ${item.detail}`)
    .slice(0, 12);

  return {
    version: DNS_CHANGE_REHEARSAL_VERSION,
    ready,
    observed: {
      nameservers: current,
      registryNameservers: registry,
      glue: currentGlue,
      ds: currentDs,
      mx: currentMx,
      caa: currentCaa,
      criticalAddresses: currentCriticalAddresses,
      registrarLock: currentRegistrarLock,
      tlsSpkiSha256: currentTlsSpkiSha256,
      complete: currentComplete,
    },
    proposed: {
      nameservers: proposed,
      glue,
      ds: proposedDs,
      mx: proposedMx,
      caa: proposedCaa,
      criticalAddresses: proposedCriticalAddresses,
      dnssecChange: input.dnssecChange,
      registrarLockChange: input.registrarLockChange,
      certificateKeyChange: input.certificateKeyChange,
      tlsSpkiSha256: proposedTlsSpkiSha256,
      certificateReplacementReady: input.certificateReplacementReady,
    },
    findings,
    sequence,
    rollback: [
      'Retain the previous nameserver, glue, zone, DS, registrar-lock state, and certificate key fingerprint in the approved change record.',
      'Define the condition that triggers rollback before making a parent or DNSSEC change.',
      'Restore the last reviewed parent and DNSSEC publication only through the registry or DNS provider control plane.',
      'Verify the rolled-back state directly and through recursive observations; cached disagreement can persist temporarily.',
    ],
    unknowns,
    limitations: [
      'This is a local planning aid. It does not change DNS, query a provider account, submit a registry update, or verify authorisation.',
      'Entered nameservers, glue, registrar-lock intent, and replacement key fingerprint are analyst assertions, not observed evidence.',
      'Point-in-time observations and generic sequencing cannot replace the registry, DNS operator, and DNSSEC rollover procedures for the affected zone.',
      'A ready rehearsal means the entered gates are represented; it does not guarantee propagation, correctness, availability, or a successful change.',
    ],
  };
}

type BaselineAnswer = Readonly<{ values: readonly string[] | null; complete: boolean; observedAt: string | null }>;
type BaselineObservation = Readonly<{
  domain: string;
  addressSets?: ReturnType<typeof lookupServiceAddresses>;
  registryNs?: BaselineAnswer;
  recursiveNs?: BaselineAnswer;
  registryDs: BaselineAnswer;
  mx: BaselineAnswer & { hostname: string | null; outcome: string | null; source: string | null };
}>;

export function buildDnsChangeRehearsalExport(
  rehearsal: DnsChangeRehearsal,
  input: Readonly<{ domain: unknown; generatedAt?: unknown; observation?: BaselineObservation | null | undefined }>,
) {
  const domain = hostname(String(input.domain ?? ''));
  if (!domain) throw new Error('A valid rehearsal domain is required.');
  const generatedAtValue = typeof input.generatedAt === 'string' && Number.isFinite(Date.parse(input.generatedAt))
    ? new Date(Date.parse(input.generatedAt)).toISOString()
    : new Date().toISOString();
  const before = rehearsal.observed;
  const evidence = input.observation;
  const scoped = evidence?.domain === domain ? evidence : null;
  function confirmedAt(answer: BaselineAnswer | undefined, values: readonly string[]) {
    if (!answer?.complete || !answer.values) return null;
    const at = normalizeExplicitIsoTimestamp(answer.observedAt);
    return at && at <= generatedAtValue && sameSet([...answer.values].sort(), [...values].sort()) ? at : null;
  }
  const dsAt = confirmedAt(scoped?.registryDs, before.ds);
  const mxAt = scoped?.mx.hostname === domain && scoped.mx.source === 'dns'
    ? confirmedAt(scoped.mx, before.mx) : null;
  const nsComplete = Boolean(before.registryNameservers.length && before.nameservers.length
    && confirmedAt(scoped?.registryNs, before.registryNameservers)
    && confirmedAt(scoped?.recursiveNs, before.nameservers));
  const complete = before.complete && (!evidence || Boolean(scoped
    && (!before.ds.length || dsAt) && (!before.mx.length || mxAt)));
  // An exact service observation may be complete even when the parent is not.
  const addresses = scoped?.addressSets;
  const addressAt = normalizeExplicitIsoTimestamp(addresses?.observedAt);
  const criticalAddresses = before.criticalAddresses.map(row => {
    if (!addresses) return evidence ? { ...row, aComplete: false, aaaaComplete: false } : row;
    const eligible = Boolean(addressAt && addressAt <= generatedAtValue && row.hostname === addresses.hostname);
    const family = (ipv6: boolean) => row.addresses.filter(value => value.includes(':') === ipv6);
    return {
      ...row,
      aComplete: eligible && addresses.a !== null && sameSet(addresses.a, family(false)),
      aaaaComplete: eligible && addresses.aaaa !== null && sameSet(addresses.aaaa, family(true)),
    };
  });
  // Empty arrays in older exports may also mean no query was made.
  const dsEmptyAt = !before.ds.length && dsAt;
  const mxNoDataAt = !before.mx.length && scoped?.mx.outcome === 'no_data' && mxAt;
  return {
    schema: DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA,
    schemaVersion: DNS_CHANGE_REHEARSAL_VERSION,
    generatedAt: generatedAtValue,
    domain,
    reviewState: rehearsal.ready ? 'ready_for_procedural_review' : 'unresolved',
    observed: {
      ...before,
      complete,
      criticalAddresses,
      ...(evidence ? { nsComplete, dsComplete: Boolean(dsAt), mxComplete: Boolean(mxAt) } : {}),
      ...(dsEmptyAt ? { dsEmptyAt } : {}),
      ...(mxNoDataAt ? { mxNoDataAt } : {}),
    },
    analystProposed: rehearsal.proposed,
    findings: rehearsal.findings,
    sequence: rehearsal.sequence,
    rollback: rehearsal.rollback,
    unknowns: rehearsal.unknowns,
    limitations: rehearsal.limitations,
  };
}
