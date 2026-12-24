import { fromBER } from 'asn1js';

// Keep the single-element check independent of higher-level certificate and
// signature libraries so a TLS observation need not load those implementations.
export function parseCryptoDer(raw: Uint8Array<ArrayBuffer>, maximum: number, label: string) {
  if (!raw.length || raw.length > maximum) throw new TypeError(`${label} exceeds its byte limit.`);
  const parsed = fromBER(raw, { maxDepth: 32, maxNodes: 4_096, maxContentLength: maximum, parseEmbedded: true });
  if (parsed.offset !== raw.length || parsed.result.error) throw new TypeError(`${label} is malformed or exceeds parsing limits.`);
  return parsed.result;
}
