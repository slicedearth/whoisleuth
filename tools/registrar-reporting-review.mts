// Maintainer recheck report for the registrar reporting-route catalogue. It is
// offline: it lists entries that are stale or due for review with the source
// page to reread, and can rank uncatalogued registrars from an ICANN monthly
// registry report that the maintainer has downloaded. Nothing is written and
// the supplied report is not retained.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBoundedRegularTextFile } from '../lib/bounded-file.mts';
import { parseBoundedCsvRows } from '../lib/csv.mts';
import {
  REGISTRAR_REPORTING_ROUTE_CATALOGUE,
  type RegistrarReportingCatalogueEntry,
} from '../packages/investigation/registrar-reporting-routes.mts';

export const DEFAULT_DUE_WITHIN_DAYS = 45;
export const MAX_ICANN_REPORT_BYTES = 4 * 1024 * 1024;
export const MAX_ICANN_REPORT_ROWS = 10_000;
const MAX_LISTED_GAPS = 20;
const REGISTRY_SPONSOR_IDS = new Set([9998, 9999]);
const DAY_MS = 86_400_000;
const USAGE = 'Usage: npm run registrar:routes:review -- [--due-within <days>] [--icann-report <path>] [--json]';

type ReviewState = 'stale' | 'due' | 'current' | 'not_yet_reviewed';

export type RegistrarRouteReview = Readonly<{
  evaluatedAt: string;
  dueWithinDays: number;
  counts: Readonly<Record<ReviewState, number>>;
  entries: readonly Readonly<{
    id: string;
    registrarLabel: string;
    ianaIds: readonly number[];
    reviewAfter: string;
    state: ReviewState;
    officialSourceUrl: string;
  }>[];
  icannReport: Readonly<{
    registrarCount: number;
    omittedRows: number;
    cataloguedShare: number | null;
    largestUncatalogued: readonly Readonly<{ ianaId: number; registrarName: string; totalDomains: number }>[];
  }> | null;
}>;

function reviewState(item: RegistrarReportingCatalogueEntry, now: Date, dueWithinDays: number): ReviewState {
  const time = now.getTime();
  const reviewAfter = Date.parse(`${item.reviewAfter}T00:00:00.000Z`);
  if (time < Date.parse(`${item.reviewedAt}T00:00:00.000Z`)) return 'not_yet_reviewed';
  if (time >= reviewAfter) return 'stale';
  return reviewAfter - time <= dueWithinDays * DAY_MS ? 'due' : 'current';
}

/** Ranks registrars by total domains in an ICANN per-registrar monthly report. */
export function summariseIcannReport(text: string, catalogued: ReadonlySet<number>): NonNullable<RegistrarRouteReview['icannReport']> {
  const label = 'The ICANN monthly registry report';
  const [header, ...rows] = parseBoundedCsvRows(text, { maximumBytes: MAX_ICANN_REPORT_BYTES, maximumRows: MAX_ICANN_REPORT_ROWS, label });
  const column = (name: string) => {
    const index = header?.indexOf(name) ?? -1;
    if (index < 0) throw new TypeError(`${label} has no ${name} column.`);
    if (header?.lastIndexOf(name) !== index) throw new TypeError(`${label} repeats the ${name} column.`);
    return index;
  };
  const nameColumn = column('registrar-name');
  const idColumn = column('iana-id');
  const totalColumn = column('total-domains');
  const seen = new Set<number>();
  const registrars = rows.flatMap((row) => {
    const idText = row[idColumn]?.trim() ?? '';
    const totalText = row[totalColumn]?.trim() ?? '';
    if (!/^\d+$/u.test(idText) || !/^\d+$/u.test(totalText)) return [];
    const ianaId = Number(idText);
    const totalDomains = Number(totalText);
    if (!Number.isSafeInteger(ianaId) || ianaId <= 0 || !Number.isSafeInteger(totalDomains) || totalDomains < 0) return [];
    if (seen.has(ianaId)) throw new TypeError(`${label} repeats a sponsoring IANA ID; supply one registry report.`);
    seen.add(ianaId);
    return [{ ianaId, registrarName: (row[nameColumn] ?? '').replace(/[\u0000-\u001f\u007f]+/gu, ' ').trim().slice(0, 160), totalDomains }];
  });
  if (!registrars.length) throw new TypeError(`${label} contained no registrar rows.`);
  const total = registrars.reduce((sum, item) => sum + item.totalDomains, 0);
  if (!Number.isSafeInteger(total)) throw new RangeError(`${label} domain total exceeds the supported integer range.`);
  const covered = registrars.filter((item) => catalogued.has(item.ianaId)).reduce((sum, item) => sum + item.totalDomains, 0);
  return Object.freeze({
    registrarCount: registrars.length,
    omittedRows: rows.length - registrars.length,
    cataloguedShare: total ? covered / total : null,
    largestUncatalogued: Object.freeze(registrars
      .filter((item) => !catalogued.has(item.ianaId) && !REGISTRY_SPONSOR_IDS.has(item.ianaId))
      .sort((left, right) => right.totalDomains - left.totalDomains || left.ianaId - right.ianaId)
      .slice(0, MAX_LISTED_GAPS)
      .map((item) => Object.freeze(item))),
  });
}

export function buildRegistrarRouteReview(now: Date, dueWithinDays: number, icannReportText: string | null): RegistrarRouteReview {
  const entries = REGISTRAR_REPORTING_ROUTE_CATALOGUE.map((item) => Object.freeze({
    id: item.id,
    registrarLabel: item.registrarLabel,
    ianaIds: item.ianaIds,
    reviewAfter: item.reviewAfter,
    state: reviewState(item, now, dueWithinDays),
    officialSourceUrl: item.officialSourceUrl,
  }));
  const counts = { stale: 0, due: 0, current: 0, not_yet_reviewed: 0 };
  for (const item of entries) counts[item.state] += 1;
  const catalogued = new Set(REGISTRAR_REPORTING_ROUTE_CATALOGUE.flatMap((item) => item.ianaIds));
  return Object.freeze({
    evaluatedAt: now.toISOString(),
    dueWithinDays,
    counts: Object.freeze(counts),
    entries: Object.freeze(entries),
    icannReport: icannReportText === null ? null : summariseIcannReport(icannReportText, catalogued),
  });
}

export function formatRegistrarRouteReview(review: RegistrarRouteReview): string {
  const attention = review.entries
    .filter((item) => item.state === 'stale' || item.state === 'due')
    .sort((left, right) => left.reviewAfter.localeCompare(right.reviewAfter));
  const lines = [
    `Registrar reporting routes: ${review.entries.length} entries · ${review.counts.stale} stale · ${review.counts.due} due within ${review.dueWithinDays} days`,
    ...attention.map((item) => `${item.state === 'stale' ? 'STALE' : 'DUE  '} ${item.reviewAfter} ${item.registrarLabel} (IANA ${item.ianaIds.join(', ')})\n      Reread ${item.officialSourceUrl}`),
  ];
  if (!attention.length) lines.push('No entry is stale or due.');
  if (review.icannReport) {
    const { registrarCount, omittedRows, cataloguedShare } = review.icannReport;
    lines.push('', `ICANN report: ${registrarCount} accepted sponsor rows · ${omittedRows} omitted`, cataloguedShare === null
      ? 'Domain share unavailable: no domains were reported in the accepted rows.'
      : `Catalogued registrars sponsor ${(cataloguedShare * 100).toFixed(1)}% of domains in the accepted rows.`);
    lines.push('Largest uncatalogued registrars:');
    for (const item of review.icannReport.largestUncatalogued) {
      lines.push(`  ${String(item.totalDomains).padStart(11)} · IANA ${item.ianaId} · ${item.registrarName}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

type Arguments = Readonly<{ dueWithinDays: number; icannReport: string | null; json: boolean }>;

export function parseArguments(args: readonly string[]): Arguments {
  let dueWithinDays = DEFAULT_DUE_WITHIN_DAYS;
  let icannReport: string | null = null;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--json' && !json) json = true;
    else if (argument === '--due-within' && args[index + 1]) {
      dueWithinDays = Number(args[++index]);
      if (!Number.isSafeInteger(dueWithinDays) || dueWithinDays < 1 || dueWithinDays > 365) throw new TypeError('--due-within must be a whole number of days from 1 to 365.');
    } else if (argument === '--icann-report' && args[index + 1] && icannReport === null) icannReport = args[++index] ?? null;
    else throw new TypeError(USAGE);
  }
  return Object.freeze({ dueWithinDays, icannReport, json });
}

type MainOptions = Readonly<{
  now?: () => Date;
  stdout?: { write(text: string): unknown };
  stderr?: { write(text: string): unknown };
}>;

export async function main(args = process.argv.slice(2), options: MainOptions = {}): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  try {
    const parsed = parseArguments(args);
    const now = options.now?.() ?? new Date();
    const reportText = parsed.icannReport === null ? null : await readBoundedRegularTextFile(path.resolve(parsed.icannReport), {
      minimumBytes: 1,
      maximumBytes: MAX_ICANN_REPORT_BYTES,
      label: 'ICANN monthly registry report',
    });
    const review = buildRegistrarRouteReview(now, parsed.dueWithinDays, reportText);
    stdout.write(parsed.json ? `${JSON.stringify(review, null, 2)}\n` : formatRegistrarRouteReview(review));
    return 0;
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.message : 'The registrar route review failed.'}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
