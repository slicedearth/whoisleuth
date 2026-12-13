import { createHash } from 'node:crypto';
import { brotliDecompressSync } from 'node:zlib';

export const MAX_CATALOGUE_BYTES = 2 * 1024 * 1024;

type ProjectedComponent = {
  extractors: Record<string, unknown>;
  vulnerabilities: Array<{ below: string; atOrAbove?: string; excludes?: string[]; severity: string }>;
};

/** Decode the generator's pinned, already projected component map. Never
 * inflate beyond the declared size, even for a damaged generated module. */
export function readCatalogueComponents(data: string, size: number, sha256: string): Record<string, ProjectedComponent> {
  if (!Number.isSafeInteger(size) || size < 2 || size > MAX_CATALOGUE_BYTES || data.length > MAX_CATALOGUE_BYTES) {
    throw new RangeError('Browser catalogue size is outside its limit.');
  }
  const bytes = brotliDecompressSync(Buffer.from(data, 'base64'), { maxOutputLength: size });
  if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new TypeError('Browser catalogue projection does not match its digest or size.');
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
