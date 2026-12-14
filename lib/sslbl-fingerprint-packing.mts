// Storage-only packing for the checked-in SSLBL snapshot. Each SHA-1
// fingerprint is stored as its 20 bytes in one fixed-width base64 stream and
// expanded back into the unchanged snapshot shape: sorted lowercase hex lines
// grouped into newline-terminated chunks. Membership, count and digests are
// validated by the existing snapshot readers after expansion.

import { MAX_SSLBL_SNAPSHOT_ENTRIES } from '../packages/contracts/sslbl-snapshot.mts';

const FINGERPRINT_BYTES = 20;
const FINGERPRINTS_PER_CHUNK = 80;
/** 150 fingerprints are 3,000 bytes, exactly 4,000 base64 characters with no padding. */
export const SSLBL_PACKED_LINE_LENGTH = 4_000;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DECODE = new Int16Array(128).fill(-1);
for (let index = 0; index < ALPHABET.length; index++) DECODE[ALPHABET.charCodeAt(index)] = index;
const HEX_RE = /^[a-f0-9]{40}$/u;
const HEX = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, '0'));

function entryCount(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > MAX_SSLBL_SNAPSHOT_ENTRIES) {
    throw new TypeError(`Packed SSLBL fingerprints must declare between 1 and ${MAX_SSLBL_SNAPSHOT_ENTRIES} entries.`);
  }
  return value as number;
}

/** The exact base64 length, including padding, for a declared entry count. */
export function packedSslblFingerprintLength(count: number): number {
  return Math.ceil((entryCount(count) * FINGERPRINT_BYTES) / 3) * 4;
}

/** Group sorted fingerprints into the newline-terminated chunks the snapshot shape has always used. */
export function sslblFingerprintChunks(fingerprints: readonly string[]): readonly string[] {
  const chunks: string[] = [];
  for (let index = 0; index < fingerprints.length; index += FINGERPRINTS_PER_CHUNK) {
    chunks.push(`${fingerprints.slice(index, index + FINGERPRINTS_PER_CHUNK).join('\n')}\n`);
  }
  return Object.freeze(chunks);
}

export function packSslblFingerprints(fingerprints: readonly string[]): string {
  const count = entryCount(fingerprints.length);
  const bytes = new Uint8Array(count * FINGERPRINT_BYTES);
  fingerprints.forEach((fingerprint, index) => {
    if (typeof fingerprint !== 'string' || !HEX_RE.test(fingerprint)) throw new TypeError('SSLBL fingerprints must be lowercase SHA-1 hex.');
    for (let offset = 0; offset < FINGERPRINT_BYTES; offset++) {
      bytes[index * FINGERPRINT_BYTES + offset] = Number.parseInt(fingerprint.slice(offset * 2, offset * 2 + 2), 16);
    }
  });
  let packed = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!, b = bytes[index + 1], c = bytes[index + 2];
    packed += ALPHABET[a >> 2]! + ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)]!
      + (b === undefined ? '=' : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]!)
      + (c === undefined ? '=' : ALPHABET[c & 63]!);
  }
  return packed;
}

/**
 * Expand a packed stream into snapshot chunks. The declared count fixes the exact stream length, which is checked
 * before any output is allocated; only canonical base64 with zero trailing bits is accepted.
 */
export function unpackSslblFingerprintChunks(packed: unknown, count: unknown): readonly string[] {
  const entries = entryCount(count);
  const byteLength = entries * FINGERPRINT_BYTES;
  const padding = (3 - (byteLength % 3)) % 3;
  if (typeof packed !== 'string' || packed.length !== packedSslblFingerprintLength(entries)) {
    throw new TypeError('Packed SSLBL fingerprints do not match their declared entry count.');
  }
  const body = packed.length - padding;
  for (let index = body; index < packed.length; index++) {
    if (packed[index] !== '=') throw new TypeError('Packed SSLBL fingerprints have non-canonical padding.');
  }
  const bytes = new Uint8Array(byteLength);
  let accumulator = 0, bits = 0, written = 0;
  for (let index = 0; index < body; index++) {
    const code = packed.charCodeAt(index);
    const value = code < 128 ? DECODE[code]! : -1;
    if (value < 0) throw new TypeError('Packed SSLBL fingerprints contain a character outside the base64 alphabet.');
    accumulator = ((accumulator << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[written++] = (accumulator >> bits) & 0xff;
    }
  }
  if (written !== byteLength || (accumulator & ((1 << bits) - 1)) !== 0) {
    throw new TypeError('Packed SSLBL fingerprints are not canonical base64.');
  }
  const fingerprints = new Array<string>(entries);
  for (let index = 0; index < entries; index++) {
    let hex = '';
    for (let offset = 0; offset < FINGERPRINT_BYTES; offset++) hex += HEX[bytes[index * FINGERPRINT_BYTES + offset]!]!;
    fingerprints[index] = hex;
  }
  return sslblFingerprintChunks(fingerprints);
}

/**
 * Module-load form for the checked-in snapshot. A malformed stream yields no chunks, which the snapshot readers
 * reject as invalid, so certificate matching becomes unavailable rather than failing the importing module.
 */
export function readPackedSslblFingerprintChunks(packed: unknown, count: unknown): readonly string[] {
  try { return unpackSslblFingerprintChunks(packed, count); } catch { return Object.freeze([]); }
}
