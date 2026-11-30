import { parseBoundedCsvRows } from '../../../../lib/csv.mts';
import { normalizeDomain } from '../../../../packages/evidence/domain-name.mts';
import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import { hasUnsafeRetainedText } from '../../../../packages/interchange/retained-text.mts';
import type { BrandProfile } from './brand-profile-model.ts';

export const MAX_APPLICATION_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_APPLICATION_LABELS = 24;
const MAX_APPLICATION_ROWS = 8_000;

function coreLabel(value: string): string {
  if (value.length > 192 || !/^[\p{L}\p{N}\p{M}-]+$/u.test(value) || hasUnsafeRetainedText(value)) return '';
  return normalizeDomain(value + '.invalid').split('.')[0] ?? '';
}

function primaryLabel(value: string): string {
  const label = value.trim().replace(/^\./u, '');
  const pair = /^(xn--[a-z0-9-]+) \(([^()]+)\)$/iu.exec(label);
  if (!pair) return coreLabel(label);
  const canonical = coreLabel(pair[1]!);
  return canonical && canonical === coreLabel(pair[2]!) ? canonical : '';
}

export function brandApplicationLabels(profile: Pick<BrandProfile, 'name' | 'officialDomains' | 'productNames'>) {
  const values = [profile.name, ...profile.officialDomains.map(host => canonicalRegistrableDomain(host)?.split('.')[0] ?? ''), ...profile.productNames];
  return [...new Set(values.map(value => coreLabel(value.trim())).filter(Boolean))].slice(0, MAX_APPLICATION_LABELS);
}

type ApplicationMatch = { label: string; id: string; applicant: string; status: string };

/** Exact comparison of a user-selected application CSV, never a live availability lookup. */
export function compareTldApplicationCsv(csv: string, requested: readonly string[]) {
  if (!requested.length || requested.length > MAX_APPLICATION_LABELS) throw new TypeError('Select between one and 24 single-label terms.');
  const wanted = new Set(requested.map(value => coreLabel(value.trim().replace(/^\./u, ''))));
  if (wanted.has('')) throw new TypeError('Use one exact DNS label per line, without spaces or suffixes.');
  const parsed = parseBoundedCsvRows(csv.replace(/^\uFEFF/u, ''), {
    maximumBytes: MAX_APPLICATION_CSV_BYTES, maximumRows: MAX_APPLICATION_ROWS + 1, label: 'Application CSV',
  });
  // APS writes a one-cell notice before the header. Its prose is not a row
  // and is never interpreted or displayed.
  const hasNotice = parsed[0]?.length === 1 && /^please note:/iu.test(parsed[0][0] ?? '');
  const [header, ...rows] = hasNotice ? parsed.slice(1) : parsed;
  if (rows.length > MAX_APPLICATION_ROWS) throw new RangeError('The application file exceeds the row limit.');
  const fields = header?.map(value => value.trim().toLowerCase()) ?? [];
  function column(...labels: string[]) {
    const indexes = fields.flatMap((field, index) => labels.includes(field) ? [index] : []);
    if (indexes.length !== 1) throw new TypeError('Select an Applications CSV with unambiguous Primary String, Application ID, Applicant Name and Application Status columns.');
    return indexes[0]!;
  }
  const at = [column('primary string', 'applied-for string'), column('application id'), column('applicant name'), column('application status')] as const;
  const unicodeColumns = fields.flatMap((field, index) => field === 'primary string unicode label' ? [index] : []);
  if (unicodeColumns.length > 1) throw new TypeError('The primary Unicode label column is ambiguous.');
  const found = new Map<string, ApplicationMatch>();
  const excluded = new Set<string>();
  let unreadable = 0;
  for (const row of rows) {
    const values = at.map(index => row[index]?.trim() ?? '');
    const [raw = '', id = '', applicant = '', status = ''] = values;
    const label = primaryLabel(raw);
    const unicode = unicodeColumns.length ? row[unicodeColumns[0]!] ?? '' : '';
    if (!label || row.length !== fields.length || !/^[A-Za-z0-9-]{1,80}$/u.test(id)
      || (unicode.trim() && primaryLabel(unicode) !== label)
      || !applicant || applicant.length > 240 || !status || status.length > 100 || values.some(hasUnsafeRetainedText)) {
      unreadable++;
      continue;
    }
    if (!wanted.has(label)) continue;
    const key = JSON.stringify([label, id]);
    const prior = found.get(key);
    if (prior && (prior.status !== status || prior.applicant !== applicant)) {
      found.delete(key);
      excluded.add(key);
    } else if (!excluded.has(key)) {
      found.set(key, { label, id, applicant, status });
    }
  }
  const matches = [...found.values()].sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
  return { labels: [...wanted], rows: rows.length, matches, unreadable, conflicts: excluded.size };
}
