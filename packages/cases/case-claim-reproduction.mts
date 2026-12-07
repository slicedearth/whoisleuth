import type { CaseEvidencePin } from './case-response-records.mts';
import type { LookupMxObservation } from '../evidence/dns-query-outcome.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { MAX_RESPONSE_VALUE_LENGTH } from '../contracts/case-portability.mts';

/** Typed claims whose retained form can be checked against one supplied evidence file. */
export const CASE_CLAIM_REPRODUCTION_FIELDS = Object.freeze(['dns.mx'] as const);
export type CaseClaimReproductionField = typeof CASE_CLAIM_REPRODUCTION_FIELDS[number];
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
  | Readonly<{ state: 'lookup_evidence'; mx: LookupMxObservation | null }>;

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
 * Check one retained typed observation against one explicitly selected file from the same copy. A missing file is
 * never a contradiction, and matching bytes or values do not establish factual accuracy or currentness.
 */
export function reproduceCaseClaim(selected: ClaimPin | null | 'ambiguous', evidence: CaseClaimEvidence) {
  const pin = selected === 'ambiguous' ? null : selected;
  const claim = pin ? {
    pinId: pin.id, field: pin.field, label: pin.label,
    hostname: pin.observationHostname ?? null, observedAt: normalizeExplicitIsoTimestamp(pin.observedAt),
    values: pin.field === 'dns.mx' ? hostSet(pin.value) : null,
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
  else if (evidence.state === 'unrelated' || !evidence.mx) reason = 'evidence_unrelated';
  else {
    const mx = evidence.mx;
    const values = mx.values?.map(value => value.slice(value.indexOf(' ') + 1)).filter(value => value !== '.') ?? null;
    observed = { hostname: mx.hostname, observedAt: mx.observedAt, values: mx.complete && values ? [...new Set(values)].sort() : null };
    if (mx.hostname !== claim.hostname) reason = 'different_host';
    else if (mx.observedAt !== claim.observedAt) reason = 'different_time';
    else if (!mx.complete || !values) reason = 'incomplete_evidence';
    else reason = observed.values!.join(' ') === claim.values.join(' ') ? 'values_match' : 'values_differ';
  }
  const state: CaseClaimReproductionState = reason === 'values_match' ? 'reproduced'
    : reason === 'values_differ' ? 'inconsistent' : 'cannot_reproduce';
  return {
    state, reason, detail: CLAIM_REASON_DETAIL[reason], claim, observed,
    limitations: [
      'This compares one selected retained observation with one selected file from this copy. The Case does not record which file a pin came from, so the association is the analyst’s selection.',
      'A file omitted or redacted from this copy is not a contradiction. Matching bytes and a reproduced value do not establish factual accuracy, currentness, delivery or safe sharing.',
      'Only the exact observed hostname and the exact source observation time are compared. Another time or hostname cannot reproduce the claim.',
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
