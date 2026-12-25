// Checks the digest of a saved response packet without the packet builder.

import { assertBoundedJsonStructure } from '../analysis/bounded-json.mts';
import { SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS } from '../contracts/case-portability.mts';
import { SORTED_JSON_V2, canonicalArtifactJsonV2 } from '../evidence/artifact-integrity.mts';

export async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyCaseResponsePacketIntegrity(packet: unknown): Promise<boolean> {
  try {
    assertBoundedJsonStructure(packet, 'Case-response packet');
  } catch {
    return false;
  }
  if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return false;
  const root = packet as Record<string, unknown>;
  const integrityValue = root.integrity;
  if (!integrityValue || typeof integrityValue !== 'object' || Array.isArray(integrityValue)) return false;
  const integrity = integrityValue as Record<string, unknown>;
  const { integrity: _integrity, ...unsigned } = root;
  if (
    !SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS.includes(root.schemaVersion as typeof SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS[number])
    || integrity.algorithm !== 'SHA-256'
    || integrity.canonicalization !== SORTED_JSON_V2
    || integrity.scope !== 'packet excluding integrity'
    || typeof integrity.digestSha256 !== 'string'
    || !/^[a-f0-9]{64}$/u.test(integrity.digestSha256)
  ) {
    return false;
  }
  return integrity.digestSha256 === await sha256(canonicalArtifactJsonV2(unsigned));
}
