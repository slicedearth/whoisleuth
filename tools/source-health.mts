#!/usr/bin/env node

// Composes existing local dataset and evaluation status owners. This command
// reads only checked-in assets; it never refreshes a source or performs a
// network request.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sslblSnapshotHealth,
  type SslblSnapshotHealth,
} from '../lib/sslbl-intelligence.mts';
import { verifySslblArchive } from './sslbl-snapshot.mts';
import { SSLBL_CERTIFICATE_SNAPSHOT } from '../lib/sslbl-certificates.generated.mts';
import { buildCatalogStatus } from './cisa-kev-catalog-status.mts';
import { buildRegistryFixtureFreshnessReport, limitingRegistryFixture } from './registry-fixture-freshness.mts';
import { buildReviewedAccuracyStatus } from './reviewed-accuracy-status.mts';
import { auditServiceDependencySignatures } from './service-dependency-signature-audit.mts';
import { registrarStandingCatalogueHealth } from '../lib/registrar-standing.mts';
import { platformReportingCatalogueHealth } from '../packages/cases/platform-reporting-routes.mts';
import { registrarReportingCatalogueHealth } from '../packages/investigation/registrar-reporting-routes.mts';
import { browserCatalogueHealth } from './retire-browser-catalog.mts';
import { commonInfrastructureHealth, FRESHNESS_DAYS } from './common-infrastructure-snapshot.mts';
import { summaryText, writeCiSummary } from './ci-summary.mts';

export const SOURCE_HEALTH_SCHEMA = 'whoisleuth.source-health';
export const SOURCE_HEALTH_VERSION = 2;

type WritableLike = { write(value: string): unknown };
type SourceHealthState = 'current' | 'limited' | 'malformed' | 'measured' | 'stale' | 'unavailable' | 'unproven';
type SourceHealthKind = 'evaluation' | 'retained_dataset';
type SourceHealthEntry = Readonly<{
  id: string;
  label: string;
  kind: SourceHealthKind;
  state: SourceHealthState;
  sourceObservedAt: string | null;
  ageDays: number | null;
  itemCount: number | null;
  detail: string;
  limitation: string;
  action: string;
  strictCommand: string;
}>;
type SourceHealthBuilders = Readonly<{
  sslbl: (now: Date) => SslblSnapshotHealth | ReturnType<typeof archiveHealth>;
  kev: (now: Date) => ReturnType<typeof buildCatalogStatus>;
  registryFixtures: (now: Date) => ReturnType<typeof buildRegistryFixtureFreshnessReport>;
  reviewedAccuracy: (now: Date) => ReturnType<typeof buildReviewedAccuracyStatus>;
  serviceDependencies: (now: Date) => ReturnType<typeof auditServiceDependencySignatures>;
  registrarStanding: (now: Date) => ReturnType<typeof registrarStandingCatalogueHealth>;
  platformReporting: (now: Date) => ReturnType<typeof platformReportingCatalogueHealth>;
  registrarReporting: (now: Date) => ReturnType<typeof registrarReportingCatalogueHealth>;
  browserCatalogue: (now: Date) => ReturnType<typeof browserCatalogueHealth>;
  infrastructure: (now: Date) => ReturnType<typeof commonInfrastructureHealth>;
}>;
type BuildOptions = Readonly<{
  now?: Date;
  builders?: Partial<SourceHealthBuilders>;
}>;
type MainOptions = BuildOptions & Readonly<{
  stdout?: WritableLike;
  stderr?: WritableLike;
  writeSummary?: (markdown: string) => void;
}>;
type SslblStatusOptions = Readonly<{
  snapshot?: unknown;
  now?: string | number | Date;
  stdout?: WritableLike;
  stderr?: WritableLike;
}>;

const STATES = Object.freeze([
  'current',
  'limited',
  'measured',
  'unproven',
  'stale',
  'unavailable',
  'malformed',
] satisfies readonly SourceHealthState[]);

const DEFAULT_BUILDERS: SourceHealthBuilders = Object.freeze({
  sslbl: (now) => archiveHealth(SSLBL_CERTIFICATE_SNAPSHOT, now),
  kev: (now) => buildCatalogStatus(now),
  registryFixtures: (now) => buildRegistryFixtureFreshnessReport({ now: () => now }),
  reviewedAccuracy: (now) => buildReviewedAccuracyStatus(now),
  serviceDependencies: (now) => auditServiceDependencySignatures({ now: () => now }),
  registrarStanding: (now) => registrarStandingCatalogueHealth(now),
  platformReporting: (now) => platformReportingCatalogueHealth(now),
  registrarReporting: (now) => registrarReportingCatalogueHealth(now),
  browserCatalogue: (now) => browserCatalogueHealth(now),
  infrastructure: (now) => commonInfrastructureHealth(now),
});

/** Drill-downs that request publishers. Each has an offline check of the retained copy to run first. */
const LIVE_DRILL_DOWNS: ReadonlyMap<string, Readonly<{ localCheck: string; sources: string }>> = new Map([
  ['npm run sources:drift -- --live', { localCheck: 'node --test test/retire-browser-catalog.test.mts',
    sources: 'every pinned upstream source, not only this catalogue' }],
  ['npm run common-infrastructure:check', { localCheck: 'node --test test/common-infrastructure.test.mts',
    sources: 'the official cloud and edge ranges and the pinned edge list' }],
  ['npm run registrar:standing:check', { localCheck: 'node --test test/registrar-standing.test.mts',
    sources: 'the IANA registrar list and the ICANN compliance notices' }],
]);

function drillDowns(command: string): readonly string[] {
  const live = LIVE_DRILL_DOWNS.get(command);
  return live
    ? [`Local check: ${live.localCheck}`, `Live check, requests ${live.sources}: ${command}`]
    : [`Strict drill-down: ${command}`];
}

function entry(value: SourceHealthEntry): SourceHealthEntry {
  return Object.freeze(value);
}

function unavailableEntry(
  id: string,
  label: string,
  kind: SourceHealthKind,
  strictCommand: string,
): SourceHealthEntry {
  const live = LIVE_DRILL_DOWNS.get(strictCommand);
  return entry({
    id,
    label,
    kind,
    state: 'unavailable',
    sourceObservedAt: null,
    ageDays: null,
    itemCount: null,
    detail: 'The local status owner could not complete, so retained source health is unavailable.',
    limitation: 'Unavailable status is not a zero count, a healthy result, or evidence that the source contains no matching records.',
    action: live
      ? `Run ${live.localCheck} first; it reads checked-in files only. ${strictCommand} is a separate live check that requests ${live.sources}.`
      : `Run ${strictCommand} directly to inspect the bounded local failure.`,
    strictCommand,
  });
}

async function observedEntry(
  id: string,
  label: string,
  kind: SourceHealthKind,
  strictCommand: string,
  builder: () => SourceHealthEntry | Promise<SourceHealthEntry>,
): Promise<SourceHealthEntry> {
  try {
    return await builder();
  } catch {
    return unavailableEntry(id, label, kind, strictCommand);
  }
}

function maximumFinite(values: readonly (number | null | undefined)[]): number | null {
  const finite = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return finite.length ? Math.max(...finite) : null;
}

function archiveHealth(snapshot: unknown, now?: string | number | Date) {
  const validated = verifySslblArchive(snapshot);
  const health = sslblSnapshotHealth({ snapshot: validated, ...(now === undefined ? {} : { now }) });
  const invalid = health.state === 'invalid' || Date.parse(validated.generatedAt) > new Date(now ?? Date.now()).getTime();
  return invalid ? { ...health, state: 'invalid' as const, detail: 'The certificate archive has future provenance.' }
    : { ...health, state: 'historical' as const, detail: 'Final SSLBL publication verified locally. No further updates are expected.' };
}

export function formatSslblSnapshotHealth(health: SslblSnapshotHealth | ReturnType<typeof archiveHealth>): string {
  return [
    'WHOISleuth SSLBL snapshot health',
    `State: ${health.state}`,
    `Source updated: ${health.sourceUpdatedAt ?? 'unavailable'}`,
    `Generated: ${health.generatedAt ?? 'unavailable'}`,
    `Age: ${health.ageSeconds === null ? 'unavailable' : `${health.ageSeconds} seconds`}`,
    `Entries: ${health.entryCount ?? 'unavailable'}`,
    `Digest: ${health.digestSha256 ? `sha256:${health.digestSha256}` : 'unavailable'}`,
    `Detail: ${health.detail}`,
    'Network requests: 0',
  ].join('\n').concat('\n');
}

export function sslblStatusMain(
  args: readonly string[],
  options: SslblStatusOptions = {},
): number {
  try {
    if (args.length > 1 || (args.length === 1 && args[0] !== '--json')) {
      throw new TypeError('Usage: npm run sslbl:status -- [--json]');
    }
    const health = archiveHealth(options.snapshot === undefined ? SSLBL_CERTIFICATE_SNAPSHOT : options.snapshot, options.now);
    (options.stdout ?? process.stdout).write(
      args[0] === '--json'
        ? `${JSON.stringify(health, null, 2)}\n`
        : formatSslblSnapshotHealth(health),
    );
    return health.state === 'historical' ? 0 : 2;
  } catch (error) {
    (options.stderr ?? process.stderr).write(
      `${error instanceof Error ? error.message : 'SSLBL snapshot health check failed.'}\n`,
    );
    return 2;
  }
}

export async function buildSourceHealthReport(options: BuildOptions = {}) {
  const now = options.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('Source-health generation time must be valid.');
  }
  const builders: SourceHealthBuilders = Object.freeze({ ...DEFAULT_BUILDERS, ...options.builders });

  const retainedEntries = await Promise.all([
    observedEntry('browser_library_catalogue', 'Browser-library advisory catalogue', 'retained_dataset', 'npm run sources:drift -- --live', async () => {
      const health = await builders.browserCatalogue(now);
      return entry({ id: 'browser_library_catalogue', label: 'Browser-library advisory catalogue', kind: 'retained_dataset',
        state: health.state, sourceObservedAt: health.sourceUpdatedAt, ageDays: health.ageDays, itemCount: health.itemCount,
        detail: health.state === 'malformed' ? 'The generated-module digest or pinned source identity does not match. Do not treat this catalogue as verified.'
          : health.state === 'unavailable' ? 'The source date is invalid or later than the evaluation clock; its review age is unavailable.'
          : 'The generated-module digest and pinned source identity match. The newest upstream revision is not checked in offline mode.',
        limitation: 'Updating the scanner dependency does not update this separately pinned catalogue. Offline freshness does not establish the newest upstream revision.',
        action: 'Compare the live source and review a pinned catalogue refresh when it differs.', strictCommand: 'npm run sources:drift -- --live' });
    }),
    observedEntry('common_infrastructure', 'Shared-infrastructure ranges', 'retained_dataset', 'npm run common-infrastructure:check', async () => {
      const health = await builders.infrastructure(now);
      return entry({ id: 'common_infrastructure', label: 'Shared-infrastructure ranges', kind: 'retained_dataset',
        state: health.state, sourceObservedAt: health.observedAt, ageDays: health.ageDays, itemCount: health.itemCount,
        detail: health.state === 'unavailable' ? 'The retained source or verification dates cannot be evaluated against this clock.'
          : `${health.excludedCount} excluded sources; ${FRESHNESS_DAYS}-day source/verification review window.`,
        limitation: 'A verified unchanged provider range retains its publisher date. The separate digest-bound verification date controls its review age.',
        action: 'Check official cloud ranges, the retained edge list and official edge ranges before refreshing the snapshot.', strictCommand: 'npm run common-infrastructure:check' });
    }),
    observedEntry('sslbl_certificate_snapshot', 'Historical SSL certificate archive', 'retained_dataset', 'npm run sslbl:status', async () => {
      const health = await builders.sslbl(now);
      const state = health.state === 'historical' ? 'limited' : 'malformed';
      return entry({
        id: 'sslbl_certificate_snapshot',
        label: 'Historical SSL certificate archive',
        kind: 'retained_dataset',
        state,
        sourceObservedAt: health.sourceUpdatedAt,
        ageDays: health.ageSeconds === null ? null : Math.floor(health.ageSeconds / 86_400),
        itemCount: health.entryCount,
        detail: health.detail,
        limitation: 'An exact match is historical context only. A miss is inconclusive.',
        action: state === 'limited' ? 'No refresh is available.' : 'Check the retained archive against its pinned publication.',
        strictCommand: 'npm run sslbl:status',
      });
    }),
    observedEntry('cisa_kev_catalogue', 'CISA KEV catalogue projection', 'retained_dataset', 'npm run catalog:kev:status', async () => {
      const report = await builders.kev(now);
      const state: SourceHealthState = report.state === 'invalid' ? 'malformed' : report.state;
      return entry({
        id: 'cisa_kev_catalogue',
        label: 'CISA KEV catalogue projection',
        kind: 'retained_dataset',
        state,
        sourceObservedAt: report.releasedAt,
        ageDays: report.ageDays,
        itemCount: report.identifierCount,
        detail: state === 'malformed' ? 'The catalogue release date is invalid or later than the evaluation clock; its review age is unavailable.'
          : `Pinned catalogue ${report.catalogVersion} is ${report.ageDays} days old against the ${report.maxAgeDays}-day review threshold.`,
        limitation: report.limitation,
        action: state === 'current' ? 'No local maintenance action is currently indicated.' : 'Review the separately authorised catalogue update procedure.',
        strictCommand: 'npm run catalog:kev:status',
      });
    }),
    observedEntry('registry_fixtures', 'Registry compatibility fixtures', 'retained_dataset', 'npm run registry:fixtures', async () => {
      const report = await builders.registryFixtures(now);
      const { fileStates: counts, profileStates: profiles } = report.summary;
      const state: SourceHealthState = counts.changed + profiles.changed > 0
        ? 'malformed'
        : counts.inconclusive + profiles.inconclusive > 0
          ? 'unavailable'
          : counts.stale + profiles.stale > 0
            ? 'stale'
            : 'current';
      const limiting = limitingRegistryFixture(report.files);
      // A date later than this clock cannot give a review age.
      const ageDays = limiting && limiting.ageDays >= 0 ? limiting.ageDays : null;
      const digest = !limiting?.observedSha256 ? 'could not be compared with the file'
        : limiting.observedSha256 === limiting.expectedSha256 ? 'matches the file' : 'does not match the file';
      return entry({
        id: 'registry_fixtures',
        label: 'Registry compatibility fixtures',
        kind: 'retained_dataset',
        state,
        sourceObservedAt: limiting?.verifiedAt ?? null,
        ageDays,
        itemCount: report.summary.files,
        detail: `Fixture files: ${counts.current} current, ${counts.stale} stale, ${counts.changed} changed, ${counts.inconclusive} unavailable. `
          + `Profiles: ${profiles.current} current, ${profiles.stale} stale, ${profiles.changed} changed, ${profiles.inconclusive} unavailable.`
          + (limiting ? ` Date and age are for ${limiting.path}, verified ${limiting.verifiedAt}${ageDays === null ? ', which is later than this clock' : ''}; `
            + `its recorded digest sha256:${limiting.expectedSha256} ${digest}.` : ''),
        limitation: report.policy.interpretation,
        action: state === 'current' ? 'No local maintenance action is currently indicated.' : 'Review fixture files and profile mappings before updating provenance.',
        strictCommand: 'npm run registry:fixtures',
      });
    }),
    observedEntry('service_dependency_signatures', 'Service-dependency signature catalogue', 'retained_dataset', 'npm run service-dependencies:audit', async () => {
      const report = await builders.serviceDependencies(now);
      const state: SourceHealthState = report.status === 'invalid' ? 'malformed' : report.status;
      return entry({
        id: 'service_dependency_signatures',
        label: 'Service-dependency signature catalogue',
        kind: 'retained_dataset',
        state,
        sourceObservedAt: null,
        ageDays: maximumFinite(report.findings.map((finding) => finding.ageDays)),
        itemCount: report.signatureCount,
        detail: `${report.summary.current} current, ${report.summary.stale} stale and ${report.summary.invalid} malformed signatures; digest ${report.digestMatches ? 'matches' : 'does not match'}.`,
        limitation: report.limitations[0] ?? 'This local status does not establish live service state.',
        action: state === 'current' ? 'No local maintenance action is currently indicated.' : 'Review the bounded catalogue metadata and digest before changing a signature.',
        strictCommand: 'npm run service-dependencies:audit',
      });
    }),
    observedEntry('registrar_standing_catalogue', 'Registrar standing catalogue', 'retained_dataset', 'npm run registrar:standing:check', async () => {
      const report = await builders.registrarStanding(now);
      return entry({
        id: 'registrar_standing_catalogue',
        label: 'Registrar standing catalogue',
        kind: 'retained_dataset',
        state: report.state,
        sourceObservedAt: report.sourceObservedAt,
        ageDays: report.ageDays,
        itemCount: report.itemCount,
        detail: report.detail,
        limitation: 'This checked-in projection separates IANA accreditation from current-year ICANN notices. It is not a registrar reputation score or evidence that a domain is malicious.',
        action: report.state === 'current' ? 'No local maintenance action is currently indicated.' : 'Run the bounded official-source drift check and review any source change before updating the catalogue.',
        strictCommand: 'npm run registrar:standing:check',
      });
    }),
    observedEntry('platform_reporting_routes', 'Platform reporting-route catalogue', 'retained_dataset', 'npm run platform:routes:check', async () => {
      const report = await builders.platformReporting(now);
      return entry({
        id: 'platform_reporting_routes',
        label: 'Platform reporting-route catalogue',
        kind: 'retained_dataset',
        state: report.state,
        sourceObservedAt: report.reviewedAt,
        ageDays: report.ageDays,
        itemCount: report.routeCount,
        detail: report.state === 'unavailable'
          ? 'The reporting-route review date is later than the evaluation clock; catalogue health is unavailable.'
          : report.state === 'stale'
            ? `${report.staleRouteCount} reporting routes reached their recheck date; ${report.currentRouteCount} remain within their own review windows. Earliest deadline: ${report.reviewAfter.slice(0, 10)}.`
            : report.state === 'limited'
              ? `${report.currentRouteCount} reporting routes are within review windows; ${report.unavailableRouteCount} have a review date later than this clock. Earliest review deadline is in ${report.reviewDueInDays} day${report.reviewDueInDays === 1 ? '' : 's'}.`
              : `The reporting routes are inside their review window until ${report.reviewAfter.slice(0, 10)}.`,
        limitation: 'This status checks only reviewed dates and catalogue structure. It does not contact a platform or establish that a complaint route is currently available.',
        action: report.state === 'current'
          ? 'No local maintenance action is currently indicated.'
          : 'Review current official platform guidance and update the catalogue through its existing owner.',
        strictCommand: 'npm run platform:routes:check',
      });
    }),
    observedEntry('registrar_reporting_routes', 'Registrar reporting-route catalogue', 'retained_dataset', 'npm run registrar:routes:check', async () => {
      const report = await builders.registrarReporting(now);
      return entry({
        id: 'registrar_reporting_routes',
        label: 'Registrar reporting-route catalogue',
        kind: 'retained_dataset',
        state: report.state,
        sourceObservedAt: report.reviewedAt,
        ageDays: report.ageDays,
        itemCount: report.routeCount,
        detail: report.state === 'unavailable'
          ? 'The registrar route review date is later than the evaluation clock; catalogue health is unavailable.'
          : report.state === 'stale'
            ? `${report.staleRouteCount} registrar routes reached their recheck date and are withheld from Lookup; ${report.currentRouteCount} remain within their review windows.`
            : report.state === 'limited'
              ? `${report.currentRouteCount} registrar routes are within review windows; the earliest recheck is due in ${report.reviewDueInDays} day${report.reviewDueInDays === 1 ? '' : 's'}.`
              : `${report.routeCount} registrar routes covering ${report.registrarIdCount} registrar IANA IDs are inside their review window until ${report.reviewAfter.slice(0, 10)}.`,
        limitation: 'This status checks only reviewed dates and catalogue structure. It does not contact a registrar or establish that a reporting route is currently available.',
        action: report.state === 'current'
          ? 'No local maintenance action is currently indicated.'
          : 'Reread each registrar\'s own reporting page and update the catalogue entry and its review dates.',
        strictCommand: 'npm run registrar:routes:check',
      });
    }),
  ]);

  let evaluationEntries: SourceHealthEntry[];
  try {
    const accuracy = await builders.reviewedAccuracy(now);
    evaluationEntries = accuracy.corpora.map((corpus) => entry({
      id: `accuracy_${corpus.key.replaceAll('-', '_')}`,
      label: `${corpus.label} evaluation`,
      kind: 'evaluation',
      state: corpus.readiness,
      sourceObservedAt: accuracy.generatedAt,
      ageDays: null,
      itemCount: corpus.reviewedCases,
      detail: `${corpus.reviewedPositiveCases} reviewed positive and ${corpus.reviewedBenignCases} reviewed benign or collision cases. ${corpus.limitation}`,
      limitation: accuracy.limitation,
      action: corpus.nextStep,
      strictCommand: 'npm run accuracy:status',
    }));
  } catch {
    evaluationEntries = [unavailableEntry(
      'reviewed_accuracy',
      'Reviewed evaluation status',
      'evaluation',
      'npm run accuracy:status',
    )];
  }

  const entries = Object.freeze([...retainedEntries, ...evaluationEntries]);
  const stateCounts = Object.fromEntries(STATES.map((state) => [state, 0])) as Record<SourceHealthState, number>;
  for (const item of entries) stateCounts[item.state] += 1;
  const strictFailures = stateCounts.stale + stateCounts.unavailable + stateCounts.malformed;
  return Object.freeze({
    schema: SOURCE_HEALTH_SCHEMA,
    version: SOURCE_HEALTH_VERSION,
    generatedAt: now.toISOString(),
    mode: 'offline_checked_in_assets' as const,
    networkRequests: 0,
    summary: Object.freeze({
      entries: entries.length,
      states: Object.freeze(stateCounts),
      strictFailures,
    }),
    entries,
    limitations: Object.freeze([
      'This command reads checked-in metadata and fixtures only; it does not query upstream publishers, domains, providers or registries.',
      'Current means the local owner passed its reviewed age and integrity policy. It does not prove that the upstream source is the newest publication.',
      'Reviewed evaluation maturity describes checked-in corpus coverage only; it does not establish general accuracy or recall.',
    ]),
  });
}

export function formatSourceHealthReport(
  report: Awaited<ReturnType<typeof buildSourceHealthReport>>,
): string {
  const lines = [
    'WHOISleuth offline source health',
    `Generated: ${report.generatedAt}`,
    `Sources: ${report.summary.entries}; network requests: ${report.networkRequests}`,
    `States: ${STATES.map((state) => `${state} ${report.summary.states[state]}`).join(', ')}`,
    '',
  ];
  for (const item of report.entries) {
    lines.push(`${item.state.toUpperCase().padEnd(12)} ${item.label}`);
    lines.push(`  Items: ${item.itemCount === null ? 'unavailable' : item.itemCount}; age: ${item.ageDays === null ? 'unavailable' : `${item.ageDays} days`}`);
    lines.push(`  Detail: ${item.detail}`);
    lines.push(`  Scope: ${item.limitation}`);
    if (item.state !== 'current' && item.state !== 'measured') lines.push(`  Action: ${item.action}`);
    for (const drillDown of drillDowns(item.strictCommand)) lines.push(`  ${drillDown}`);
  }
  lines.push('', ...report.limitations, '');
  return lines.join('\n');
}

function githubAnnotationValue(value: string, property = false): string {
  const bounded = value
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 1_000)
    .replaceAll('%', '%25');
  return property ? bounded.replaceAll(':', '%3A').replaceAll(',', '%2C') : bounded;
}

export function formatSourceHealthAnnotations(
  report: Awaited<ReturnType<typeof buildSourceHealthReport>>,
): string {
  const warnings = report.entries.filter((item) => item.kind === 'retained_dataset'
    && (item.state === 'limited' || item.state === 'stale' || item.state === 'unavailable'));
  if (!warnings.length) return '';
  return `${warnings.map((item) => {
    const title = githubAnnotationValue(`Retained source ${item.state}: ${item.label}`, true);
    const message = githubAnnotationValue(
      `${item.label} is ${item.state}. ${item.detail} ${item.action} ${drillDowns(item.strictCommand).join('. ')}.`,
    );
    return `::warning title=${title}::${message}`;
  }).join('\n')}\n`;
}

function parseArguments(args: readonly string[]): Readonly<{
  githubAnnotations: boolean;
  json: boolean;
  strict: boolean;
}> {
  let githubAnnotations = false;
  let json = false;
  let strict = false;
  for (const argument of args) {
    if (argument === '--github-annotations' && !githubAnnotations) githubAnnotations = true;
    else if (argument === '--json' && !json) json = true;
    else if (argument === '--strict' && !strict) strict = true;
    else throw new TypeError('Usage: npm run sources:health -- [--github-annotations | --json] [--strict]');
  }
  if (githubAnnotations && json) {
    throw new TypeError('Usage: npm run sources:health -- [--github-annotations | --json] [--strict]');
  }
  return { githubAnnotations, json, strict };
}

export async function main(args = process.argv.slice(2), options: MainOptions = {}): Promise<number> {
  if (args.filter((argument) => argument === '--sslbl-status').length === 1) {
    return sslblStatusMain(args.filter((argument) => argument !== '--sslbl-status'), {
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(options.stdout !== undefined ? { stdout: options.stdout } : {}),
      ...(options.stderr !== undefined ? { stderr: options.stderr } : {}),
    });
  }
  try {
    const parsed = parseArguments(args);
    const report = await buildSourceHealthReport(options);
    if (parsed.githubAnnotations) options.writeSummary?.([
      '## Offline retained source health', '',
      `Checked ${report.summary.entries} local sources and evaluations; no upstream or deployment check was performed.`, '',
      '| Source or evaluation | State | Next action |', '| --- | --- | --- |',
      ...report.entries.map(item => `| ${summaryText(item.label)} | ${item.state} | ${item.state === 'current' || item.state === 'measured' ? '—' : summaryText(item.action)} |`),
    ].join('\n'));
    (options.stdout ?? process.stdout).write(parsed.githubAnnotations
      ? formatSourceHealthAnnotations(report)
      : parsed.json
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatSourceHealthReport(report));
    if (report.summary.states.malformed > 0) return 2;
    return parsed.strict && report.summary.strictFailures > 0 ? 1 : 0;
  } catch (error) {
    if (args.includes('--github-annotations')) options.writeSummary?.('## Offline retained source health: unavailable\n\nThe local report could not be evaluated. No source was refreshed.');
    (options.stderr ?? process.stderr).write(
      `${error instanceof Error ? error.message : 'Offline source-health report failed.'}\n`,
    );
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main(process.argv.slice(2), { writeSummary: writeCiSummary }).then((code) => { process.exitCode = code; });
}

export type {
  SourceHealthBuilders,
  SourceHealthEntry,
  SourceHealthState,
};
