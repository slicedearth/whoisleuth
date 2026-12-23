import type { CaseEvidencePin } from './case-response-records.mts';
import type { LookupAddressObservation, LookupMxObservation } from '../evidence/dns-query-outcome.mts';
import { addressValue, canonicalIpAddress } from '../contracts/ip-address.mts';
import { canonicalLeafCertificateSha256, type LookupTlsLeafObservation } from '../evidence/tls-leaf-observation.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { MAX_RESPONSE_VALUE_LENGTH } from '../contracts/case-portability.mts';

export { MAX_CASE_CLAIM_GROUP } from '../contracts/investigation-package-limits.mts';

/** Typed claims whose retained form can be checked against one supplied evidence file. */
export const CASE_CLAIM_REPRODUCTION_FIELDS = Object.freeze(['dns.mx', 'dns.a', 'dns.aaaa', 'tls.certificate_sha256'] as const);
export type CaseClaimReproductionState = 'reproduced' | 'inconsistent' | 'cannot_reproduce';
export const CASE_CLAIM_REPRODUCTION_LABELS: Readonly<Record<CaseClaimReproductionState, string>> = Object.freeze({
  reproduced: 'Reproduced from this copy',
  inconsistent: 'Inconsistent',
  cannot_reproduce: 'Cannot reproduce from this copy',
});
export type CaseClaimReproductionReason =
  | 'unsupported_claim' | 'incomplete_claim' | 'claim_not_in_copy' | 'claim_ambiguous' | 'evidence_not_referenced' | 'evidence_omitted' | 'evidence_unverified'
  | 'evidence_too_large' | 'evidence_unrelated' | 'different_host' | 'different_time' | 'incomplete_evidence' | 'values_match' | 'values_differ';

/**
 * Evidence for one explicitly selected file. `omitted` means this copy does not carry the selected bytes;
 * `unverified` means the bytes failed their identity check or no supported reader accepted them.
 */
export type CaseClaimEvidence =
  | Readonly<{ state: 'not_referenced' }>
  | Readonly<{ state: 'omitted' }>
  | Readonly<{ state: 'unverified' }>
  | Readonly<{ state: 'oversize' }>
  | Readonly<{ state: 'unrelated' }>
  | Readonly<{ state: 'lookup_evidence'; mx: LookupMxObservation | null;
    addresses?: Readonly<{ a: LookupAddressObservation | null; aaaa: LookupAddressObservation | null }>;
    tls?: LookupTlsLeafObservation | null }>;

type ClaimPin = Pick<CaseEvidencePin, 'id' | 'field' | 'label' | 'value' | 'observationHostname' | 'observedAt'
  | 'completeness' | 'truncated'>;

const MAX_CLAIM_HOSTS = 32;
/**
 * Pins saved before clipping was recorded can hold a value cut at the stored limit, possibly mid-hostname, while still
 * declaring a complete answer. A cut that ended on the separator loses its trailing space on the next read, so any value
 * within one separator of the limit is treated as possibly shortened rather than compared.
 */
const POSSIBLY_CLIPPED_LENGTH = MAX_RESPONSE_VALUE_LENGTH - ' · '.length;

function hostSet(value: string): string[] | null {
  const parts = value.split(' · ');
  if (!value || parts.length > MAX_CLAIM_HOSTS) return null;
  const hosts = parts.map(part => part.trim().toLowerCase().replace(/\.$/u, ''));
  return hosts.every(host => isValidAsciiHostname(host)) ? [...new Set(hosts)].sort() : null;
}

/**
 * A typed A or AAAA pin holds canonical addresses of its own family joined by ' · '. Anything else, including an
 * outcome label such as a negative or failed answer or a legacy free-text value, is not a comparable positive claim.
 */
function addressSet(value: string, family: 4 | 6): string[] | null {
  const parts = value.split(' · ');
  if (!value || parts.length > MAX_CLAIM_HOSTS) return null;
  const addresses = parts.map(part => {
    const address = canonicalIpAddress(part.trim());
    return address && addressValue(address)?.family === family ? address : null;
  });
  return addresses.every(address => address !== null) ? [...new Set(addresses as string[])].sort() : null;
}

function claimValues(field: string | null, value: string): string[] | null {
  if (field === 'tls.certificate_sha256') {
    const fingerprint = canonicalLeafCertificateSha256(value);
    return fingerprint ? [fingerprint] : null;
  }
  return field === 'dns.mx' ? hostSet(value) : field === 'dns.a' ? addressSet(value, 4) : field === 'dns.aaaa' ? addressSet(value, 6) : null;
}

type ComparedObservation = Readonly<{ hostname: string | null; observedAt: string | null; complete: boolean; values: readonly string[] | null }>;

/** The selected file's observation for the claim's own field; families are never substituted for one another. */
function observationFor(field: string, evidence: Extract<CaseClaimEvidence, { state: 'lookup_evidence' }>): ComparedObservation | null {
  if (field === 'dns.mx') {
    const mx = evidence.mx;
    if (!mx) return null;
    const values = mx.values?.map(value => value.slice(value.indexOf(' ') + 1)).filter(value => value !== '.') ?? null;
    return { hostname: mx.hostname, observedAt: mx.observedAt, complete: mx.complete && values !== null, values: mx.complete && values ? [...new Set(values)].sort() : null };
  }
  if (field === 'tls.certificate_sha256') {
    // Only the leaf certificate digest from a complete TLS observation is compared; no other certificate value stands in.
    const tls = evidence.tls;
    if (!tls || tls.source !== 'tls') return null;
    return { hostname: tls.hostname, observedAt: tls.observedAt, complete: tls.complete, values: tls.complete && tls.fingerprintSha256 ? [tls.fingerprintSha256] : null };
  }
  const address = field === 'dns.a' ? evidence.addresses?.a : field === 'dns.aaaa' ? evidence.addresses?.aaaa : null;
  if (!address || address.source !== 'dns') return null;
  // Only a complete, non-empty answer is compared: an empty or failed answer never stands for an observed absence.
  const positive = address.complete && address.values !== null && address.values.length > 0;
  return { hostname: address.hostname, observedAt: address.observedAt, complete: positive, values: positive ? address.values : null };
}

/**
 * Check one retained typed observation against one explicitly selected file from the same copy. A missing file is
 * never a contradiction, and matching bytes or values do not establish factual accuracy or currentness.
 */
export function reproduceCaseClaim(selected: ClaimPin | null | 'ambiguous', evidence: CaseClaimEvidence) {
  const pin = selected === 'ambiguous' ? null : selected;
  const claim = pin ? {
    pinId: pin.id, field: pin.field, label: pin.label,
    hostname: pin.observationHostname ?? null, observedAt: normalizeExplicitIsoTimestamp(pin.observedAt),
    values: claimValues(pin.field, pin.value),
  } : null;
  let reason: CaseClaimReproductionReason;
  let observed: Readonly<{ hostname: string | null; observedAt: string | null; values: readonly string[] | null }> | null = null;
  if (selected === 'ambiguous') reason = 'claim_ambiguous';
  else if (!pin || !claim) reason = 'claim_not_in_copy';
  else if (!(CASE_CLAIM_REPRODUCTION_FIELDS as readonly (string | null)[]).includes(pin.field)) reason = 'unsupported_claim';
  else if (pin.completeness !== 'complete' || pin.truncated === true || pin.value.length >= POSSIBLY_CLIPPED_LENGTH
    || !claim.values || !claim.hostname || !claim.observedAt) reason = 'incomplete_claim';
  else if (evidence.state === 'not_referenced') reason = 'evidence_not_referenced';
  else if (evidence.state === 'omitted') reason = 'evidence_omitted';
  else if (evidence.state === 'oversize') reason = 'evidence_too_large';
  else if (evidence.state === 'unverified') reason = 'evidence_unverified';
  else {
    const selected = evidence.state === 'lookup_evidence' ? observationFor(pin.field!, evidence) : null;
    if (!selected) reason = 'evidence_unrelated';
    else {
      observed = { hostname: selected.hostname, observedAt: selected.observedAt, values: selected.values };
      if (selected.hostname !== claim.hostname) reason = 'different_host';
      else if (!selected.observedAt) reason = 'incomplete_evidence';
      else if (selected.observedAt !== claim.observedAt) reason = 'different_time';
      else if (!selected.complete || !selected.values) reason = 'incomplete_evidence';
      else reason = selected.values.join(' ') === claim.values.join(' ') ? 'values_match' : 'values_differ';
    }
  }
  const state: CaseClaimReproductionState = reason === 'values_match' ? 'reproduced'
    : reason === 'values_differ' ? 'inconsistent' : 'cannot_reproduce';
  return {
    state, reason, detail: claimDetail(reason, pin?.field ?? null), claim, observed,
    limitations: [
      'This compares one selected retained observation with one selected file from this copy. The Case does not record which file a pin came from, so the association is the analyst’s selection.',
      'A file omitted or redacted from this copy is not a contradiction. Matching bytes and a reproduced value do not establish factual accuracy, currentness, delivery or safe sharing.',
      'Only the exact observed hostname and the exact source observation time are compared. Another time or hostname cannot reproduce the claim.',
      ...(pin?.field === 'tls.certificate_sha256' ? ['Only the leaf certificate SHA-256 is compared, never a public-key, SHA-1, issuer or chain value. A matching fingerprint does not verify certificate trust, validity or ownership.'] : []),
    ],
  } as const;
}

const CLAIM_REASON_DETAIL: Readonly<Record<CaseClaimReproductionReason, string>> = Object.freeze({
  unsupported_claim: 'This kind of retained observation has no supported reproduction check.',
  incomplete_claim: 'The retained observation is partial, truncated, possibly shortened to the stored value limit, or lacks its exact hostname or time, so it cannot be reproduced.',
  claim_not_in_copy: 'The selected observation is not in this copy.',
  claim_ambiguous: 'More than one Case in this copy has this observation identifier, so none was chosen.',
  evidence_not_referenced: 'The selected file is not an original referenced by the Case that holds this observation.',
  evidence_omitted: 'The selected file is not in this copy. Omission or redaction is not a contradiction.',
  evidence_unverified: 'The selected file did not pass its identity check, so its contents were not used.',
  evidence_too_large: 'The selected file’s recorded size exceeds the 5 MiB Lookup evidence limit, so it is too large for claim comparison and was not read for this check. Package or handoff verification of the file is separate.',
  evidence_unrelated: 'The selected file is not a supported Lookup evidence export with a resolver MX observation.',
  different_host: 'The selected file observed a different hostname.',
  different_time: 'The selected file records a different source observation time.',
  incomplete_evidence: 'The selected file’s MX answer is partial, failed or not recorded completely.',
  values_match: 'The selected file records the same MX hosts for the same hostname and time.',
  values_differ: 'The selected file records different MX hosts for the same hostname and time.',
});

/** Address claims name their own family; MX wording is unchanged. */
const ADDRESS_REASON_DETAIL: Partial<Record<CaseClaimReproductionReason, (family: string) => string>> = Object.freeze({
  evidence_unrelated: (family: string) => `The selected file is not a supported Lookup evidence export with a resolver ${family} observation.`,
  incomplete_evidence: (family: string) => `The selected file’s ${family} answer is partial, failed, negative or not recorded completely. Only a complete answer with addresses is compared; a missing answer is not an observed absence.`,
  values_match: (family: string) => `The selected file records the same ${family} addresses for the same hostname and time.`,
  values_differ: (family: string) => `The selected file records different ${family} addresses for the same hostname and time.`,
});
const TLS_REASON_DETAIL: Partial<Record<CaseClaimReproductionReason, string>> = Object.freeze({
  evidence_unrelated: 'The selected file is not a supported Lookup evidence export with a TLS observation.',
  incomplete_evidence: 'The selected file’s TLS observation is partial, failed or did not record a leaf certificate SHA-256, so it cannot reproduce the claim.',
  values_match: 'The selected file records the same leaf certificate SHA-256 for the same hostname and time. This does not verify certificate trust.',
  values_differ: 'The selected file records a different leaf certificate SHA-256 for the same hostname and time.',
});
function claimDetail(reason: CaseClaimReproductionReason, field: string | null): string {
  if (field === 'tls.certificate_sha256' && TLS_REASON_DETAIL[reason]) return TLS_REASON_DETAIL[reason];
  const family = field === 'dns.a' ? 'A' : field === 'dns.aaaa' ? 'AAAA' : null;
  const address = family ? ADDRESS_REASON_DETAIL[reason] : undefined;
  return address ? address(family!) : CLAIM_REASON_DETAIL[reason];
}

export type CaseClaimReproduction = ReturnType<typeof reproduceCaseClaim>;

/**
 * Redacted projection for reports that never print evidence values, hostnames or filenames. The analyst's two
 * selectors are lookup inputs only: they are never repeated here, whether or not they named a pin and original in the
 * copy, so a mistyped path or private label stays out of the report. The field is reported only as one canonical
 * supported identifier: imported pin field text for an unsupported claim is never copied. The state, reason and
 * explanation remain.
 */
export function redactCaseClaimReproduction(result: CaseClaimReproduction) {
  return Object.freeze({
    field: CASE_CLAIM_REPRODUCTION_FIELDS.find(field => field === result.claim?.field) ?? null,
    state: result.state, reason: result.reason, detail: result.detail,
    limitations: Object.freeze([...result.limitations,
      'This redacted report omits the observed hostname, times and values. Review them in a private copy before relying on the result.']),
  });
}

export type RedactedCaseClaimReproduction = ReturnType<typeof redactCaseClaimReproduction>;
