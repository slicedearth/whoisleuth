import { boundedCryptoText, decodeCryptoBase64 } from './bounded-crypto-material.mts';
import { ctMerkleParent, ctV1LeafExtensions, reviewCtInclusionProof } from './ct-inclusion-proof.mts';
import { normalizeDomain } from './domain-name.mts';
import { CT_INCLUSION_INPUT_SCHEMA, CT_INCLUSION_VERSION, MAX_CT_AUDIT_NODES, MAX_CT_INCLUSION_BYTES, MAX_CT_LEAF_BYTES, STATIC_CT_INCLUSION_PROTOCOL } from '../contracts/ct-inclusion-proof.mts';
import { exactOptional } from './artifact-structure.mts';

const MAX_CHECKPOINT_BYTES = 32 * 1024;
const MAX_TREE_SIZE = 1n << 40n;
const MAX_TILES = 32;
const HASH_BYTES = 32;
const TILE_WIDTH = 256n;
const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));

type StaticCtHashTile = Readonly<{ level: number; index: number; hashes: Uint8Array }>;
type StaticCtSelection = Readonly<{
  expectedOrigin: string;
  logKeySpkiBase64: string;
  logIdBase64: string;
  checkpoint: string;
  leafInputBase64: string;
  leafIndex: number;
}> & (
  | Readonly<{ auditPath: readonly string[]; tiles?: never }>
  | Readonly<{ tiles: readonly StaticCtHashTile[]; auditPath?: never }>
);

function canonicalOrigin(value: unknown): string {
  const origin = boundedCryptoText(value, 512, 'Selected log origin');
  // The origin names the submission prefix, not the monitoring bucket.
  if (!/^[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~-]+)*$/u.test(origin)) {
    throw new TypeError('Use a canonical scheme-less log submission origin without a trailing slash.');
  }
  const url = new URL('https://' + origin);
  if (normalizeDomain(url.hostname) !== url.hostname || url.host + url.pathname.replace(/\/$/u, '') !== origin) {
    throw new TypeError('Use a canonical scheme-less log submission origin without a trailing slash.');
  }
  return origin;
}

async function checkpointHead(text: string, origin: string, logId: Uint8Array) {
  const lines = boundedCryptoText(text, MAX_CHECKPOINT_BYTES, 'Checkpoint').split('\n');
  const [declaredOrigin, size, root, blank, ...notes] = lines;
  if (declaredOrigin !== origin) throw new TypeError('Checkpoint origin does not match the independently selected submission origin.');
  if (!size || !/^[1-9][0-9]{0,12}$/u.test(size) || BigInt(size) > MAX_TREE_SIZE
    || decodeCryptoBase64(root, HASH_BYTES, 'Checkpoint tree hash').length !== HASH_BYTES
    || blank !== '' || notes.pop() !== '' || !notes.length || notes.length > 8) {
    throw new TypeError('The checkpoint size, root or note framing is unsupported.');
  }

  // C2SP Static CT's note identifies the RFC 6962 tree-head signature (0x05).
  // The note key ID is a routing identifier, not authentication of the origin.
  const prefix = new TextEncoder().encode(origin + '\n');
  const keyIdInput = new Uint8Array(prefix.length + 1 + logId.length);
  keyIdInput.set(prefix);
  keyIdInput[prefix.length] = 0x05;
  keyIdInput.set(logId, prefix.length + 1);
  const keyId = new Uint8Array(await crypto.subtle.digest('SHA-256', keyIdInput)).subarray(0, 4);
  let signature: Uint8Array<ArrayBuffer> | null = null;
  for (const note of notes) {
    const fields = /^— ([^\s]+) ([A-Za-z0-9+/]+={0,2})$/u.exec(note);
    if (!fields) throw new TypeError('The checkpoint contains a malformed note signature.');
    if (fields[1] !== origin) continue;
    const signed = decodeCryptoBase64(fields[2], 8 * 1024 + 12, 'Checkpoint note signature');
    if (signed.length < 4) throw new TypeError('The checkpoint note is missing its key ID.');
    if (!keyId.every((byte, index) => byte === signed[index])) continue;
    if (signature || signed.length <= 12) throw new TypeError('The selected checkpoint note signature is missing bytes or ambiguous.');
    signature = signed;
  }
  if (!signature) throw new TypeError('No RFC 6962 checkpoint note signature matches the selected log.');
  return { tree_size: size, timestamp: new DataView(signature.buffer).getBigUint64(4).toString(),
    sha256_root_hash: root, tree_head_signature: base64(signature.subarray(12)) };
}

function checkedLeafIndex(leaf: Uint8Array<ArrayBuffer>, index: number) {
  const extensions = ctV1LeafExtensions(leaf);
  const seen = new Set<number>();
  const view = new DataView(extensions.buffer, extensions.byteOffset, extensions.byteLength);
  let embedded: number | null = null;
  for (let offset = 0; offset < extensions.length;) {
    if (offset + 3 > extensions.length) throw new TypeError('The Static CT leaf extension is truncated.');
    const type = extensions[offset]!, length = view.getUint16(offset + 1);
    offset += 3;
    if (seen.has(type) || offset + length > extensions.length) throw new TypeError('The Static CT leaf extensions are malformed or duplicated.');
    seen.add(type);
    if (type === 0) {
      if (length !== 5) throw new TypeError('The Static CT leaf index extension has an invalid length.');
      embedded = extensions[offset]! * 2 ** 32 + view.getUint32(offset + 1);
    }
    offset += length;
  }
  if (embedded !== index) throw new TypeError('The Static CT leaf index extension must match the selected leaf index.');
}

const upperBit = (value: bigint) => value.toString(2).length - 1;
const splitPoint = (size: bigint) => 1n << BigInt(upperBit(size - 1n));

async function assemblePath(tiles: readonly StaticCtHashTile[], size: bigint, index: bigint, signal?: AbortSignal) {
  if (!Array.isArray(tiles) || tiles.length > MAX_TILES) throw new TypeError('Select at most 32 Static CT hash tiles.');
  const byPosition = new Map<string, Uint8Array>();
  for (const tile of tiles) {
    if (!tile || !Number.isInteger(tile.level) || tile.level < 0 || tile.level > 5
      || !Number.isSafeInteger(tile.index) || tile.index < 0 || !(tile.hashes instanceof Uint8Array)) {
      throw new TypeError('A selected Static CT hash tile has invalid coordinates or bytes.');
    }
    const available = (size >> BigInt(tile.level * 8)) - BigInt(tile.index) * TILE_WIDTH;
    const key = tile.level + ':' + tile.index;
    const width = Number(available > TILE_WIDTH ? TILE_WIDTH : available) * HASH_BYTES;
    // Logs can drop a right-edge partial once the full tile exists. The older checkpoint
    // commits only to the prefix it covered, regardless of the supplied file's width.
    if (available <= 0 || (tile.hashes.byteLength !== width && tile.hashes.byteLength !== Number(TILE_WIDTH) * HASH_BYTES) || byPosition.has(key)) {
      throw new TypeError('A selected hash tile is duplicated or does not match the checkpoint width.');
    }
    byPosition.set(key, Uint8Array.from(tile.hashes.subarray(0, width)));
  }

  async function rangeRoot(start: bigint, count: bigint): Promise<Uint8Array> {
    signal?.throwIfAborted();
    if ((count & (count - 1n)) !== 0n) {
      const split = splitPoint(count);
      return ctMerkleParent(await rangeRoot(start, split), await rangeRoot(start + split, count - split));
    }
    const height = upperBit(count), level = Math.floor(height / 8);
    const firstHash = start >> BigInt(level * 8);
    const tileIndex = firstHash / TILE_WIDTH;
    const tile = byPosition.get(level + ':' + tileIndex);
    if (!tile) throw new TypeError('Supply the Static CT hash tile at level ' + level + ', index ' + tileIndex + '.');
    const offset = Number(firstHash % TILE_WIDTH) * HASH_BYTES;
    const width = 2 ** (height % 8);
    if (offset + width * HASH_BYTES > tile.byteLength) throw new TypeError('A hash tile does not cover the selected proof range.');
    let nodes = Array.from({ length: width }, (_, i) => tile.subarray(offset + i * HASH_BYTES, offset + (i + 1) * HASH_BYTES));
    while (nodes.length > 1) {
      const parents = [];
      for (let i = 0; i < nodes.length; i += 2) {
        signal?.throwIfAborted();
        parents.push(await ctMerkleParent(nodes[i]!, nodes[i + 1]!));
      }
      nodes = parents;
    }
    return nodes[0]!;
  }

  // Descend the same unbalanced tree as RFC 6962; the verifier wants siblings
  // nearest the leaf first. Read only the tile ranges used for those siblings.
  const siblings: { start: bigint; count: bigint }[] = [];
  for (let start = 0n, count = size; count > 1n;) {
    const split = splitPoint(count);
    if (index < start + split) {
      siblings.push({ start: start + split, count: count - split });
      count = split;
    } else {
      siblings.push({ start, count: split });
      start += split;
      count -= split;
    }
  }
  const path = [];
  for (const sibling of siblings.reverse()) path.push(base64(await rangeRoot(sibling.start, sibling.count)));
  return path;
}

/** Offline C2SP Static CT review of one selected leaf against a selected checkpoint, key and origin. */
export async function reviewStaticCtInclusion(selection: StaticCtSelection, reviewedAt: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const origin = canonicalOrigin(selection.expectedOrigin);
  const logId = decodeCryptoBase64(selection.logIdBase64, HASH_BYTES, 'Selected log ID');
  if (logId.length !== HASH_BYTES) throw new TypeError('The selected log ID must have exactly 32 bytes.');
  const head = await checkpointHead(selection.checkpoint, origin, logId);
  const size = BigInt(head.tree_size);
  if (!Number.isSafeInteger(selection.leafIndex) || selection.leafIndex < 0 || BigInt(selection.leafIndex) >= size) {
    throw new TypeError('The selected leaf index is outside the checkpoint tree.');
  }
  const leaf = decodeCryptoBase64(selection.leafInputBase64, MAX_CT_LEAF_BYTES, 'Static CT Merkle tree leaf');
  checkedLeafIndex(leaf, selection.leafIndex);
  if ((selection.auditPath === undefined) === (selection.tiles === undefined)) {
    throw new TypeError('Select either an inclusion path or the corresponding hash tiles.');
  }
  const auditPath = selection.auditPath ?? await assemblePath(selection.tiles!, size, BigInt(selection.leafIndex), signal);
  const proof = await reviewCtInclusionProof({
    schema: CT_INCLUSION_INPUT_SCHEMA, version: CT_INCLUSION_VERSION, protocol: 'rfc6962-v1',
    leafInputBase64: selection.leafInputBase64, leafIndex: selection.leafIndex, auditPath,
    signedTreeHead: head, logKeySpkiBase64: selection.logKeySpkiBase64, logIdBase64: selection.logIdBase64,
  }, reviewedAt, signal);
  return {
    origin, proof,
    limitation: 'The origin was matched to the independently selected submission origin; the tree-head signature does not cover that name.',
  };
}

const STATIC_CT_INPUT_KEYS = ['schema', 'version', 'protocol', 'expectedOrigin', 'checkpoint', 'leafInputBase64', 'leafIndex', 'logKeySpkiBase64', 'logIdBase64'] as const;

/**
 * Reads the Static CT variant of the certificate-log inclusion input: one leaf, its index, a signed checkpoint, the
 * independently selected origin, key and log ID, and either an inclusion path or up to 32 hash tiles. Proof of
 * inclusion is not certificate trust, hostname control, current deployment or a safety verdict.
 */
export async function reviewStaticCtInclusionInput(value: unknown, reviewedAt: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const input = exactOptional(value, STATIC_CT_INPUT_KEYS, ['auditPath', 'tiles'], 'Static CT inclusion input');
  if (input.schema !== CT_INCLUSION_INPUT_SCHEMA || input.version !== CT_INCLUSION_VERSION || input.protocol !== STATIC_CT_INCLUSION_PROTOCOL) {
    throw new TypeError('Certificate-log proof schema, version or protocol is unsupported.');
  }
  if (new TextEncoder().encode(JSON.stringify(input)).length > MAX_CT_INCLUSION_BYTES) throw new TypeError('The certificate-log input exceeds its combined byte budget.');
  if ((input.auditPath === undefined) === (input.tiles === undefined)) throw new TypeError('Select either an inclusion path or the corresponding hash tiles.');
  if (typeof input.leafIndex !== 'number') throw new TypeError('The selected leaf index must be a number.');
  for (const key of ['expectedOrigin', 'checkpoint', 'leafInputBase64', 'logKeySpkiBase64', 'logIdBase64'] as const) {
    if (typeof input[key] !== 'string') throw new TypeError('Static CT inclusion text fields must be strings.');
  }
  const common = {
    expectedOrigin: input.expectedOrigin as string, checkpoint: input.checkpoint as string, leafInputBase64: input.leafInputBase64 as string,
    leafIndex: input.leafIndex, logKeySpkiBase64: input.logKeySpkiBase64 as string, logIdBase64: input.logIdBase64 as string,
  };
  if (input.auditPath !== undefined) {
    if (!Array.isArray(input.auditPath) || input.auditPath.length > MAX_CT_AUDIT_NODES || input.auditPath.some(node => typeof node !== 'string')) {
      throw new TypeError('The certificate-log audit path exceeds its node limit.');
    }
    return reviewStaticCtInclusion({ ...common, auditPath: input.auditPath as string[] }, reviewedAt, signal);
  }
  if (!Array.isArray(input.tiles) || input.tiles.length > MAX_TILES) throw new TypeError('Select at most 32 Static CT hash tiles.');
  const tiles = input.tiles.map((tile) => {
    const entry = exactOptional(tile, ['level', 'index', 'hashesBase64'], [], 'Static CT hash tile');
    if (typeof entry.level !== 'number' || typeof entry.index !== 'number') throw new TypeError('A selected Static CT hash tile has invalid coordinates or bytes.');
    return { level: entry.level, index: entry.index, hashes: decodeCryptoBase64(entry.hashesBase64, Number(TILE_WIDTH) * HASH_BYTES, 'Static CT hash tile') };
  });
  return reviewStaticCtInclusion({ ...common, tiles }, reviewedAt, signal);
}
