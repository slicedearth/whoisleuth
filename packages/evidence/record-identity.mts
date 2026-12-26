// Shared collision-resistant identities for bounded, already normalised records.
// Platform cryptography remains the owner of signatures and authentication.
export const MAX_IDENTITY_DIGEST_BYTES = 1024 * 1024;
export const MAX_INCREMENTAL_DIGEST_BYTES = 256 * 1024 * 1024;

// Signed words keep the arithmetic in integers. The digest does not depend on how its 32 bits are read.
const SHA256_CONSTANTS = Int32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const HEX_BYTES = Object.freeze(Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, '0')));

function rotateRight(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** `words` is the working memory of one digest. It ends up holding what was digested last, so it is never shared or kept. */
function digestBlock(state: Int32Array, words: Int32Array, bytes: Uint8Array, offset: number): void {
  for (let index = 0; index < 16; index += 1, offset += 4) {
    words[index] = (bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
  }
  for (let index = 16; index < 64; index += 1) {
    const left = words[index - 15]!;
    const right = words[index - 2]!;
    const sigma0 = rotateRight(left, 7) ^ rotateRight(left, 18) ^ (left >>> 3);
    const sigma1 = rotateRight(right, 17) ^ rotateRight(right, 19) ^ (right >>> 10);
    words[index] = (words[index - 16]! + sigma0 + words[index - 7]! + sigma1) | 0;
  }
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!, e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!;
  for (let index = 0; index < 64; index += 1) {
    const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
    const choice = (e & f) ^ (~e & g);
    const first = (h + sum1 + choice + SHA256_CONSTANTS[index]! + words[index]!) | 0;
    const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);
    h = g;
    g = f;
    f = e;
    e = (d + first) | 0;
    d = c;
    c = b;
    b = a;
    a = (first + sum0 + majority) | 0;
  }
  // An Int32Array keeps the low 32 bits of each sum.
  state[0]! += a;
  state[1]! += b;
  state[2]! += c;
  state[3]! += d;
  state[4]! += e;
  state[5]! += f;
  state[6]! += g;
  state[7]! += h;
}

/** Incremental content identity only; never authentication or publisher proof. */
export function createIncrementalSha256(maximumBytes = MAX_IDENTITY_DIGEST_BYTES) {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0 || maximumBytes > MAX_INCREMENTAL_DIGEST_BYTES)
    throw new RangeError('Content identity has an invalid byte limit.');
  const state = Int32Array.of(
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  );
  const pending = new Uint8Array(64), words = new Int32Array(64);
  let pendingBytes = 0, totalBytes = 0, finished = false;
  return Object.freeze({
    update(bytes: Uint8Array): void {
      if (finished) throw new Error('Content identity is already finalised.');
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > maximumBytes - totalBytes)
        throw new RangeError('Content identity exceeds its byte limit.');
      totalBytes += bytes.byteLength;
      let offset = 0;
      if (pendingBytes) {
        const length = Math.min(64 - pendingBytes, bytes.byteLength);
        pending.set(bytes.subarray(0, length), pendingBytes);
        pendingBytes += length; offset += length;
        if (pendingBytes === 64) { digestBlock(state, words, pending, 0); pendingBytes = 0; }
      }
      while (offset + 64 <= bytes.byteLength) { digestBlock(state, words, bytes, offset); offset += 64; }
      if (offset < bytes.byteLength) {
        pending.set(bytes.subarray(offset), 0); pendingBytes = bytes.byteLength - offset;
      }
    },
    digestHex(): string {
      if (finished) throw new Error('Content identity is already finalised.');
      finished = true;
      pending[pendingBytes] = 0x80;
      pending.fill(0, pendingBytes + 1);
      // The length takes the last eight bytes, in a block of its own when they are in use.
      if (pendingBytes >= 56) { digestBlock(state, words, pending, 0); pending.fill(0); }
      const view = new DataView(pending.buffer), bits = totalBytes * 8;
      view.setUint32(56, Math.floor(bits / 0x1_0000_0000), false);
      view.setUint32(60, bits >>> 0, false);
      digestBlock(state, words, pending, 0);
      let digest = '';
      for (const value of state) digest += HEX_BYTES[value >>> 24]! + HEX_BYTES[value >>> 16 & 0xff]! + HEX_BYTES[value >>> 8 & 0xff]! + HEX_BYTES[value & 0xff]!;
      return digest;
    },
  });
}

export function sha256IdentityHex(bytes: Uint8Array): string {
  if (bytes.byteLength > MAX_IDENTITY_DIGEST_BYTES) throw new RangeError('Record identity exceeds its byte limit.');
  const digest = createIncrementalSha256();
  digest.update(bytes);
  return digest.digestHex();
}
