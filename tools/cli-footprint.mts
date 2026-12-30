import { lstatSync, opendirSync } from 'node:fs';
import path from 'node:path';
import { normalizeBoundedSemanticVersion } from '../packages/analysis/semantic-version.mts';
import { boundedSafeRelativePath, requireJsonRecord as record } from './maintainer-tool-helpers.mts';
import { MAX_NOTICE_PACKAGES, packageNameFromInstallPath } from './third-party-notices.mts';
import {
  MAX_CLI_DOCUMENT_SOURCE_BYTES, MAX_CLI_MODULE_SOURCE_BYTES, MAX_CLI_PACKAGE_PACKED_BYTES, MAX_CLI_PACKAGE_UNPACKED_BYTES,
  MAX_CLI_PACKAGE_PROCESSING_ITEMS, MAX_CLI_TOTAL_SOURCE_BYTES,
} from './cli-package-contract.mts';
import type { installedDependencyEvidence } from './installed-dependency-evidence.mts';

const MAX_INSTALL_BYTES = 1024 * 1024 * 1024;
const MAX_INSTALL_ENTRIES = 80_000;
export const MAX_FOOTPRINT_BYTES = 2 * 1024 * 1024;
type Sizes = Readonly<Record<string, number>>;
type Evidence = Awaited<ReturnType<typeof installedDependencyEvidence>>;

/** Only walk the checked temporary installation. A comparison file never supplies filesystem paths. */
export function measureDependencies(root: string, evidence: Pick<Evidence, 'manifestSha256' | 'packageName'>): Sizes {
  let visited = 0, total = 0;
  function measure(directory: string, depth: number): number {
    if (depth > 32 || !lstatSync(directory).isDirectory()) throw new TypeError('Invalid dependency directory.');
    const handle = opendirSync(directory);
    let bytes = 0;
    try {
      for (let entry = handle.readSync(); entry; entry = handle.readSync()) {
        if (++visited > MAX_INSTALL_ENTRIES) throw new TypeError('Dependency inventory exceeds the entry limit.');
        // Nested installations are measured under their own lockfile locations.
        if (!depth && entry.name === 'node_modules') continue;
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          bytes += measure(filename, depth + 1);
          continue;
        }
        const info = lstatSync(filename);
        if (!info.isFile()) throw new TypeError('Dependency inventory requires regular files.');
        total += info.size;
        if (total > MAX_INSTALL_BYTES) throw new TypeError('Dependency inventory exceeds the byte limit.');
        bytes += info.size;
      }
    } finally {
      handle.closeSync();
    }
    return bytes;
  }
  const sizes: Record<string, number> = {};
  const manifests = Object.entries(evidence.manifestSha256);
  if (manifests.length > MAX_NOTICE_PACKAGES) throw new TypeError('Too many dependency locations.');
  for (const [location, digest] of manifests) {
    if (digest === null || location === 'node_modules/' + evidence.packageName) continue;
    packageNameFromInstallPath(location);
    let directory = root;
    for (const segment of location.split('/')) {
      directory = path.join(directory, segment);
      if (!lstatSync(directory).isDirectory()) throw new TypeError('Invalid dependency directory.');
    }
    sizes[location] = measure(directory, 0);
  }
  return sizes;
}

function count(value: unknown, limit: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > limit) {
    throw new TypeError('Invalid package footprint byte count.');
  }
  return value;
}

function sizes(value: unknown, dependencies: boolean): Sizes {
  const entries = Object.entries(record(value, 'Footprint entries'));
  const maximum = dependencies ? MAX_INSTALL_BYTES : MAX_CLI_PACKAGE_UNPACKED_BYTES;
  if (!entries.length || entries.length > (dependencies ? MAX_NOTICE_PACKAGES : MAX_CLI_PACKAGE_PROCESSING_ITEMS)) {
    throw new TypeError('Invalid package footprint entry count.');
  }
  let remaining = maximum;
  return Object.fromEntries(entries.map(([name, bytes]) => {
    if (dependencies) packageNameFromInstallPath(name);
    else if (!/^[A-Za-z0-9._/-]+$/u.test(boundedSafeRelativePath(name, 'Archive entry'))) {
      throw new TypeError('Invalid archive entry.');
    }
    const size = count(bytes, remaining);
    remaining -= size;
    return [name, size];
  }));
}

/** The two kinds of source input. Measurements made before they were separate have only their total. */
function sourceInputs(value: unknown, total: number) {
  if (value === undefined) return null;
  const data = record(value, 'Footprint source inputs');
  const modules = count(data.modules, MAX_CLI_MODULE_SOURCE_BYTES), documents = count(data.documents, MAX_CLI_DOCUMENT_SOURCE_BYTES);
  if (modules + documents !== total) throw new TypeError('Footprint source inputs do not match their total.');
  return { modules, documents };
}

export function readCliFootprint(value: unknown) {
  const data = record(value, 'CLI footprint');
  if (data.format !== 1 || typeof data.platform !== 'string' || !/^[a-z0-9_-]{1,100}$/u.test(data.platform)) {
    throw new TypeError('Invalid CLI footprint format or platform.');
  }
  const sourceBytes = count(data.sourceBytes, MAX_CLI_TOTAL_SOURCE_BYTES), sources = sourceInputs(data.sources, sourceBytes);
  return {
    format: 1, platform: data.platform, version: normalizeBoundedSemanticVersion(data.version, 'CLI footprint'),
    sourceBytes, ...(sources ? { sources } : {}),
    packedBytes: count(data.packedBytes, MAX_CLI_PACKAGE_PACKED_BYTES),
    files: sizes(data.files, false), dependencies: sizes(data.dependencies, true),
  };
}
export type CliFootprint = ReturnType<typeof readCliFootprint>;

const sum = (values: Sizes) => Object.values(values).reduce((a, b) => a + b, 0);
const signed = (difference: number) => (difference > 0 ? '+' : '') + difference;

function changes(label: string, before: Sizes, after: Sizes): string {
  const prior = new Map(Object.entries(before)), current = new Map(Object.entries(after));
  const changed = [...new Set([...prior.keys(), ...current.keys()])]
    .map(name => ({ name, delta: (current.get(name) ?? 0) - (prior.get(name) ?? 0) }))
    .filter(row => row.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name, 'en'));
  return [
    `${label}: ${signed(sum(after) - sum(before))} bytes; ${changed.length} changed (largest 10 shown)`,
    ...changed.slice(0, 10).map(row => `  ${signed(row.delta)}  ${row.name}`),
  ].join('\n');
}

export function compareCliFootprints(before: CliFootprint, after: CliFootprint): string {
  if (before.platform !== after.platform) throw new TypeError('CLI footprint comparisons require the same installation platform.');
  const kinds = before.sources && after.sources
    ? ` (modules ${signed(after.sources.modules - before.sources.modules)}, documents and manifests ${signed(after.sources.documents - before.sources.documents)})` : '';
  return [
    `Local comparison: ${before.version} to ${after.version} (${after.platform})`,
    `Source inputs: ${signed(after.sourceBytes - before.sourceBytes)} bytes${kinds}; packed archive: ${signed(after.packedBytes - before.packedBytes)} bytes`,
    changes('Unpacked archive files', before.files, after.files),
    changes('Installed dependencies outside the archive', before.dependencies, after.dependencies),
  ].join('\n');
}
