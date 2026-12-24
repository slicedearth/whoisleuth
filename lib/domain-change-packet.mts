import {
  exactKeys,
  requireBoundedString,
  requireDomainName,
  requireIsoTimestamp,
  requireRecord,
} from './bounded-contract-normalizers.mts';
import {
  DOMAIN_ASSURANCE_INPUT_SCHEMA,
  buildDomainAssurance,
} from './domain-assurance.mts';
import {
  DOMAIN_CHANGE_INPUT_SCHEMA,
  DOMAIN_CHANGE_REVIEW_VERSION,
  reviewDomainChange,
} from './domain-change-review.mts';
import { SORTED_JSON_V2, sha256ArtifactDigestV2 } from '../packages/evidence/artifact-integrity.mts';

export const DOMAIN_CHANGE_PACKET_INPUT_SCHEMA = 'whoisleuth.domain-change-packet.input';
export const DOMAIN_CHANGE_PACKET_SCHEMA = 'whoisleuth.domain-change-packet';
export const DOMAIN_CHANGE_PACKET_INPUT_VERSION = 1;
export const DOMAIN_CHANGE_PACKET_VERSION = 4;
export const DOMAIN_CHANGE_PACKET_REVIEW_VERSIONS: Readonly<Record<number, number>> = Object.freeze({
  2: 1,
  3: 2,
  [DOMAIN_CHANGE_PACKET_VERSION]: DOMAIN_CHANGE_REVIEW_VERSION,
});
export const SUPPORTED_DOMAIN_CHANGE_PACKET_VERSIONS = Object.freeze(Object.keys(DOMAIN_CHANGE_PACKET_REVIEW_VERSIONS).map(Number));
export const MAX_DOMAIN_CHANGE_PACKET_INPUT_BYTES = 6 * 1024 * 1024;

const ROOT_KEYS = new Set([
  'schema',
  'version',
  'domain',
  'reference',
  'preChange',
  'postChange',
  'assurance',
]);

type UnknownRecord = Record<string, unknown>;

function record(value: unknown, label: string): UnknownRecord {
  return requireRecord(value, label);
}

function domainFromInput(value: unknown, label: string): string {
  const input = record(value, label);
  if (input.schema !== DOMAIN_CHANGE_INPUT_SCHEMA) {
    throw new TypeError(`${label} must use ${DOMAIN_CHANGE_INPUT_SCHEMA}.`);
  }
  return requireDomainName(input.domain, `${label}.domain`);
}

function assuranceDomain(value: unknown): string {
  const input = record(value, 'assurance');
  if (input.schema !== DOMAIN_ASSURANCE_INPUT_SCHEMA || input.kind !== 'planned-change') {
    throw new TypeError('assurance must contain a planned-change domain assurance input.');
  }
  return requireDomainName(input.domain, 'assurance.domain');
}

/** A pair of complete sets still needs ordered observation windows. */
export function reversedChangeWindow(
  before: readonly { observedAt: string }[], after: readonly { observedAt: string }[],
): boolean {
  const latest = before.reduce((time, item) => Math.max(time, Date.parse(item.observedAt)), -Infinity);
  return after.some(item => Date.parse(item.observedAt) < latest);
}

function changeSummary(
  before: ReturnType<typeof reviewDomainChange>,
  after: ReturnType<typeof reviewDomainChange>,
) {
  const rows = (review: ReturnType<typeof reviewDomainChange>) => new Map(
    review.authoritativeRecordMatrix.map((row) => [`${row.owner}\u0000${row.type}`, row]),
  );
  const beforeRows = rows(before);
  const afterRows = rows(after);
  const keys = [...new Set([...beforeRows.keys(), ...afterRows.keys()])].sort();
  const rowEvidence = (
    row: ReturnType<typeof reviewDomainChange>['authoritativeRecordMatrix'][number] | undefined,
  ): Readonly<{ state: 'complete' | 'partial' | 'unavailable' | 'inconsistent' | 'insufficient'; values: readonly string[] }> => {
    if (!row) return Object.freeze({
      state: 'unavailable',
      values: Object.freeze([]),
    });
    if (row.observations.some((item) => item.state !== 'observed')) {
      return Object.freeze({ state: 'partial', values: Object.freeze([]) });
    }
    if (row.state === 'different') return Object.freeze({ state: 'inconsistent', values: Object.freeze([]) });
    if (row.state !== 'aligned') return Object.freeze({ state: 'insufficient', values: Object.freeze([]) });
    return Object.freeze({
      state: 'complete',
      values: Object.freeze([...new Set(row.observations.flatMap((item) => item.values))].sort()),
    });
  };
  const changed: Array<Readonly<{ owner: string; type: string; beforeValues: readonly string[]; afterValues: readonly string[] }>> = [];
  const reasons: string[] = keys.length > 500 ? ['The comparison exceeds 500 owner and record-type pairs.'] : [];
  for (const key of keys.slice(0, 500)) {
    const left = beforeRows.get(key);
    const right = afterRows.get(key);
    const [owner, type] = key.split('\u0000');
    const beforeEvidence = rowEvidence(left);
    const afterEvidence = rowEvidence(right);
    if (beforeEvidence.state !== 'complete' || afterEvidence.state !== 'complete') {
      reasons.push(`Comparison evidence is incomplete for ${owner} ${type}.`);
      continue;
    }
    if (left && right && reversedChangeWindow(left.observations, right.observations)) {
      reasons.push(`Post-change evidence predates the baseline for ${owner} ${type}.`);
      continue;
    }
    if (JSON.stringify(beforeEvidence.values) === JSON.stringify(afterEvidence.values)) continue;
    changed.push(Object.freeze({
      owner: owner ?? '',
      type: type ?? '',
      beforeValues: beforeEvidence.values,
      afterValues: afterEvidence.values,
    }));
  }
  return Object.freeze({ changed: Object.freeze(changed), reasons: Object.freeze(reasons) });
}

export async function buildDomainChangePacket(
  inputRaw: unknown,
  generatedAtValue = new Date().toISOString(),
) {
  const input = record(inputRaw, 'Domain change packet input');
  if (input.schema !== DOMAIN_CHANGE_PACKET_INPUT_SCHEMA || input.version !== DOMAIN_CHANGE_PACKET_INPUT_VERSION) {
    throw new TypeError(`Domain change packet input must use ${DOMAIN_CHANGE_PACKET_INPUT_SCHEMA} version ${DOMAIN_CHANGE_PACKET_INPUT_VERSION}.`);
  }
  exactKeys(input, ROOT_KEYS, 'Domain change packet input');
  const domain = requireDomainName(input.domain, 'domain');
  const domains = [
    domainFromInput(input.preChange, 'preChange'),
    domainFromInput(input.postChange, 'postChange'),
    assuranceDomain(input.assurance),
  ];
  if (domains.some((candidate) => candidate !== domain)) {
    throw new TypeError('The packet, change reviews, and assurance plan must refer to the same domain.');
  }
  const generatedAt = requireIsoTimestamp(generatedAtValue, 'generatedAt');
  const preChange = reviewDomainChange(input.preChange, generatedAt);
  const postChange = reviewDomainChange(input.postChange, generatedAt);
  const assurance = buildDomainAssurance(input.assurance, generatedAt);
  const comparison = changeSummary(preChange, postChange);
  const assuranceReasons = assurance.result.review.reasons;
  const gateReasons = Object.freeze([
    ...preChange.gate.reasons.map((reason) => `Pre-change evidence: ${reason}`),
    ...postChange.gate.reasons.map((reason) => `Post-change evidence: ${reason}`),
    ...assuranceReasons.map((reason) => `Change plan: ${reason}`),
    ...comparison.reasons,
  ].slice(0, 100));
  const unsigned = Object.freeze({
    schema: DOMAIN_CHANGE_PACKET_SCHEMA,
    version: DOMAIN_CHANGE_PACKET_VERSION,
    generatedAt,
    domain,
    reference: requireBoundedString(input.reference, 'reference', 200),
    state: gateReasons.length ? 'review' as const : 'ready' as const,
    gate: Object.freeze({ pass: gateReasons.length === 0, reasons: gateReasons }),
    summary: Object.freeze({
      changedAuthoritativeRecordSets: comparison.changed,
      preChangeState: preChange.state,
      postChangeState: postChange.state,
      assuranceState: assurance.result.review.state,
    }),
    evidence: Object.freeze({ preChange, postChange, assurance }),
    limitations: Object.freeze([
      'This packet is assembled only from analyst-supplied observations and planning metadata and makes no network request or configuration change.',
      'A ready result means the supplied bounded checks passed; it does not prove control, propagation completion, successful recovery, or absence of unobserved dependencies.',
      'Authoritative record-set changes are reported only when both sides contain complete consistent observations; gate reasons describe incomplete comparisons.',
      'The integrity digest detects later changes to this packet but does not authenticate its author. Use a separately managed signing key when signer authentication is required.',
    ]),
  });
  return Object.freeze({
    ...unsigned,
    integrity: Object.freeze({
      algorithm: 'SHA-256' as const,
      canonicalization: SORTED_JSON_V2,
      digestSha256: await sha256ArtifactDigestV2(unsigned),
    }),
  });
}

export function formatDomainChangePacket(
  packet: Awaited<ReturnType<typeof buildDomainChangePacket>>,
): string {
  const lines = [
    'Domain change assurance packet',
    `Domain             ${packet.domain}`,
    `Reference          ${packet.reference}`,
    `State              ${packet.state}`,
    `Changed record sets ${packet.summary.changedAuthoritativeRecordSets.length}`,
    `Pre-change review  ${packet.summary.preChangeState}`,
    `Post-change review ${packet.summary.postChangeState}`,
    `Change plan        ${packet.summary.assuranceState}`,
    `Integrity          ${packet.integrity.digestSha256}`,
  ];
  if (packet.gate.reasons.length) {
    lines.push('', 'Review reasons:');
    for (const reason of packet.gate.reasons) lines.push(`  - ${reason}`);
  }
  lines.push('', 'Limitations:');
  for (const limitation of packet.limitations) lines.push(`  - ${limitation}`);
  return `${lines.join('\n')}\n`;
}
