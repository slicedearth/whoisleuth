import { parseBoundedJson } from '../analysis/bounded-json.mts';
import { CASE_CLAIM_LINKS_KEYS, CASE_CLAIM_LINKS_SCHEMA, CASE_CLAIM_LINKS_VERSION, MAX_CASE_CLAIM_LINKS_BYTES } from '../contracts/case-claim-links.mts';
import { MAX_CASE_EVIDENCE_PINS } from '../contracts/case-portability.mts';
import { MAX_SELECTED_FILES } from '../contracts/selected-file-limits.mts';
import { sha256ArtifactDigestV2 } from '../evidence/artifact-integrity.mts';
import { array, digest, exact, integer } from '../evidence/artifact-structure.mts';
import { readCaseAttachments } from './case-attachment-model.mts';
import { CASE_CLAIM_REPRODUCTION_FIELDS } from './case-claim-reproduction.mts';
import type { CaseRecord } from './case-record-contracts.mts';

/** One-based positions in the complete retained arrays, not filtered UI lists or package entry numbers.
 * No name, identifier, value or judgement from a private Case belongs in the separate, unencrypted file. */
export type CaseClaimLink = Readonly<{ pin: number; original: number }>;
export type ClaimRecord = Pick<CaseRecord, 'evidencePins' | 'attachments'>;
const label = 'Claim links';
const supported = new Set<string | null>(CASE_CLAIM_REPRODUCTION_FIELDS);

function readLinks(raw: unknown): readonly CaseClaimLink[] {
  const items = array(raw, label, MAX_CASE_EVIDENCE_PINS, 1);
  const seen = new Set<number>();
  return Object.freeze(items.map(item => {
    const row = exact(item, ['pin', 'original'], label);
    const pin = integer(row.pin, label, 1, MAX_CASE_EVIDENCE_PINS);
    const original = integer(row.original, label, 1, MAX_SELECTED_FILES);
    if (seen.has(pin)) throw new TypeError('Choose only one original per observation. Remove its existing link before changing it.');
    seen.add(pin);
    return Object.freeze({ pin, original });
  }));
}

/** Resolve every pair before any original can be read. Never guess a replacement or omit a malformed row. */
export function resolveCaseClaimLinks(record: ClaimRecord, selected: readonly CaseClaimLink[]) {
  const links = readLinks(selected);
  const originals = readCaseAttachments(record.attachments) ?? [];
  const pins = record.evidencePins;
  if (pins.length > MAX_CASE_EVIDENCE_PINS || new Set(pins.map(pin => pin.id)).size !== pins.length)
    throw new TypeError('The Case contains too many observations or ambiguous identifiers.');
  return Object.freeze(links.map(link => {
    const pin = pins[link.pin - 1], original = originals[link.original - 1];
    if (!pin || !original) throw new TypeError('A numbered observation or original is not in this Case. No links were applied.');
    if (!supported.has(pin.field)) throw new TypeError('A selected observation has no supported check. No links were applied.');
    return Object.freeze({ link, pin, original });
  }));
}

/** Compare against the verified envelope, not its filename, a fresh export of the Case, or decrypted ZIP bytes.
 * The binding also covers the ordered choices. It detects mix-ups, not deliberate replacement or authorship. */
function binding(handoffSha256: string, links: readonly CaseClaimLink[]) {
  digest(handoffSha256, 'Encrypted handoff');
  return sha256ArtifactDigestV2({ schema: CASE_CLAIM_LINKS_SCHEMA, version: CASE_CLAIM_LINKS_VERSION, handoffSha256, links });
}

export async function serializeCaseClaimLinks(record: ClaimRecord, selected: readonly CaseClaimLink[], handoffSha256: string) {
  const links = resolveCaseClaimLinks(record, selected).map(row => row.link);
  const bindingSha256 = await binding(handoffSha256, links);
  const text = `${JSON.stringify({ schema: CASE_CLAIM_LINKS_SCHEMA, version: CASE_CLAIM_LINKS_VERSION, bindingSha256, links }, null, 2)}\n`;
  if (new TextEncoder().encode(text).byteLength > MAX_CASE_CLAIM_LINKS_BYTES) throw new RangeError('Claim links exceed the file limit.');
  return text;
}

export async function readCaseClaimLinks(raw: Uint8Array, record: ClaimRecord, handoffSha256: string) {
  if (!raw.byteLength || raw.byteLength > MAX_CASE_CLAIM_LINKS_BYTES) throw new RangeError('Select a claim links file of 1 byte to 8 KiB.');
  let value: unknown;
  try {
    value = parseBoundedJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw), {
      label, maximumBytes: MAX_CASE_CLAIM_LINKS_BYTES,
      limits: { maximumDepth: 4, maximumKeys: 4 + MAX_CASE_EVIDENCE_PINS * 2,
        maximumValues: 5 + MAX_CASE_EVIDENCE_PINS * 3, maximumContainerItems: MAX_CASE_EVIDENCE_PINS, maximumStringCodeUnits: 1024 },
    });
  } catch {
    throw new TypeError('Select a valid bounded UTF-8 claim links file without duplicate keys.');
  }
  const input = exact(value, CASE_CLAIM_LINKS_KEYS, label);
  if (input.schema !== CASE_CLAIM_LINKS_SCHEMA || input.version !== CASE_CLAIM_LINKS_VERSION)
    throw new TypeError('Only Case claim links version 1 can be read.');
  digest(input.bindingSha256, 'Claim links checksum');
  const links = readLinks(input.links);
  if (input.bindingSha256 !== await binding(handoffSha256, links))
    throw new TypeError('These links do not match this exact encrypted handoff or the selections changed. Ask for the matching pair of files.');
  resolveCaseClaimLinks(record, links);
  return links;
}
