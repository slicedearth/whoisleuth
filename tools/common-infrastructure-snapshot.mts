#!/usr/bin/env node

import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { writePrivateFile } from '../cli/output-file.mts';
import { readBoundedRegularTextFile } from '../lib/bounded-file.mts';
import { buildCommonInfrastructureSnapshot, DEFAULT_UPSTREAM_COMMIT, type InfrastructureSourceOptions, type Snapshot } from '../lib/common-infrastructure-source.mts';
import { FRESHNESS_DAYS } from '../packages/relationships/common-infrastructure-health.mts';
import { MAX_SNAPSHOT_BYTES } from '../packages/contracts/common-infrastructure.mts';
export { CLOUDFLARE_RANGE_URLS, FRESHNESS_DAYS, commonInfrastructureHealth } from '../packages/relationships/common-infrastructure-health.mts';
export { COMMON_INFRASTRUCTURE_SCHEMA, COMMON_INFRASTRUCTURE_VERSION, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_ENTRIES } from '../packages/contracts/common-infrastructure.mts';
export { buildCommonInfrastructureSnapshot, DEFAULT_UPSTREAM_COMMIT, MAX_SOURCE_BYTES, OfficialRangeMismatchError, parseSource,
  REVIEWED_PUBLIC_RESOLVERS, REVIEWED_PUBLIC_RESOLVERS_SOURCE_DATE, SOURCE_DEFINITIONS, verifyCloudflareRanges, type Snapshot } from '../lib/common-infrastructure-source.mts';

export const SNAPSHOT_PATH = 'packages/relationships/common-infrastructure-snapshot.json';
type JsonRecord = Record<string, unknown>;
type WritableLike = { write(value: string): unknown };
type MainOptions = InfrastructureSourceOptions & Readonly<{ repositoryRoot?: string; stdout?: WritableLike; stderr?: WritableLike }>;
const COMMIT_RE = /^[0-9a-f]{40}$/u;

function record(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value as JsonRecord;
}

function retainedComparisonValue(value: JsonRecord): JsonRecord {
  const generatedAt = value.generatedAt;
  if (typeof generatedAt !== 'string'
    || generatedAt.length > 64
    || Number.isNaN(Date.parse(generatedAt))
    || new Date(generatedAt).toISOString() !== generatedAt) {
    throw new TypeError('Retained Common-infrastructure snapshot generatedAt must be canonical.');
  }
  const { generatedAt: _ignoredGeneratedAt, ...contract } = value;
  return contract;
}

/** The installed tools carry this generated asset; indentation is not source evidence. */
export function serializeCommonInfrastructureSnapshot(value: Snapshot | JsonRecord): string {
  return `${JSON.stringify(value)}\n`;
}

export function parseArguments(args: readonly string[]): { commit: string; checkOnly: boolean } {
  let commit = DEFAULT_UPSTREAM_COMMIT;
  let checkOnly = false;
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === '--check-only') {
      checkOnly = true;
      continue;
    }
    if (value === '--commit') {
      commit = args[index + 1] ?? '';
      index += 1;
      continue;
    }
    throw new TypeError('Usage: node tools/common-infrastructure-snapshot.mts [--commit <sha>] [--check-only]');
  }
  if (!COMMIT_RE.test(commit)) throw new TypeError('Upstream commit must be a full lowercase SHA-1.');
  return { commit, checkOnly };
}

export async function main(args = process.argv.slice(2), options: MainOptions = {}): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  try {
    const { commit, checkOnly } = parseArguments(args);
    const root = path.resolve(options.repositoryRoot ?? process.cwd());
    const now = options.now?.() ?? new Date();
    const outputPath = path.join(root, SNAPSHOT_PATH);
    let retainedSnapshot: JsonRecord | null = null;
    if (checkOnly) {
      const retained = await readBoundedRegularTextFile(outputPath, {
        maximumBytes: MAX_SNAPSHOT_BYTES,
        minimumBytes: 1,
        label: 'Retained Common-infrastructure snapshot',
      });
      retainedSnapshot = record(JSON.parse(retained), 'Retained Common-infrastructure snapshot');
      retainedComparisonValue(retainedSnapshot);
      if (Date.parse(String(retainedSnapshot.generatedAt)) > now.getTime()) {
        throw new TypeError('Retained Common-infrastructure snapshot generatedAt is in the future.');
      }
    }
    // Reproduce content admission at the retained observation time. Elapsed
    // source age is checked separately and must not masquerade as content drift.
    const snapshot = await buildCommonInfrastructureSnapshot(commit, {
      ...options,
      now: () => retainedSnapshot ? new Date(String(retainedSnapshot.generatedAt)) : now,
    });
    const output = serializeCommonInfrastructureSnapshot(snapshot);
    if (Buffer.byteLength(output, 'utf8') > MAX_SNAPSHOT_BYTES) {
      throw new TypeError('Generated Common-infrastructure snapshot exceeds its byte limit.');
    }
    if (retainedSnapshot) {
      const expectedSnapshot = record(snapshot, 'Generated Common-infrastructure snapshot');
      if (!isDeepStrictEqual(
        retainedComparisonValue(retainedSnapshot),
        retainedComparisonValue(expectedSnapshot),
      )) {
        throw new TypeError('Retained Common-infrastructure snapshot differs from the fully validated source set.');
      }
      stdout.write(`Validated retained content: ${snapshot.entryCount} Common-infrastructure entries and ${snapshot.excludedSources.length} excluded sources; no snapshot replaced.\n`);
      const staleSources = snapshot.sources.filter(source => source.id !== 'public-dns-core'
        && Math.floor((now.getTime() - Date.parse(source.verification?.observedAt ?? `${source.sourceDate}T00:00:00.000Z`)) / 86_400_000) > FRESHNESS_DAYS);
      if (staleSources.length) {
        stderr.write(`Freshness review required: retained upstream sources exceed ${FRESHNESS_DAYS} days: ${staleSources.map(source => source.id).join(', ')}. Content is unchanged; refresh from reviewed upstream sources.\n`);
        return 1;
      }
      stdout.write('Retained upstream source ages remain within the freshness window. Manually reviewed resolver provenance is unchanged.\n');
      return 0;
    }
    await writePrivateFile(outputPath, output, { force: true });
    stdout.write(`Updated ${SNAPSHOT_PATH} with ${snapshot.entryCount} entries from ${sourcesSummary(snapshot)}; ${snapshot.excludedSources.length} stale sources excluded.\n`);
    return 0;
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.message : 'Common-infrastructure snapshot update failed.'}\n`);
    return 1;
  }
}

function sourcesSummary(snapshot: Snapshot): string {
  return snapshot.sources.map((source) => source.id).join(', ');
}

const isEntrypoint = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;
if (isEntrypoint) process.exitCode = await main();
