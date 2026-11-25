import { parseBoundedJson } from '../../../packages/analysis/bounded-json.mts';
import { MAX_CONTEXT_INPUT_BYTES, contextInputVersionSupported } from '../../../packages/contracts/context-review.mts';
import { exact } from '../../../packages/evidence/artifact-structure.mts';

export async function readContextFile(file: File): Promise<string> {
  if (!file.size || file.size > MAX_CONTEXT_INPUT_BYTES) throw new TypeError('Select a non-empty JSON file of at most 16 MiB.');
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
}
export function readContextEvidence(input: string, schema: string): unknown {
  return readContextInput(input, schema).evidence;
}
/** The admitted evidence with its declared version, which selects the review rules. */
export function readContextInput(input: string, schema: string): Readonly<{ version: number; evidence: unknown }> {
  const root = exact(parseBoundedJson(input, { label: 'Context review input', maximumBytes: MAX_CONTEXT_INPUT_BYTES }), ['schema', 'version', 'evidence'], 'Context input');
  if (root.schema !== schema || !contextInputVersionSupported(root.schema, root.version)) throw new TypeError('This file uses a different review schema or an unsupported version.');
  return { version: root.version as number, evidence: root.evidence };
}
