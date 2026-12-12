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
type ApplicationRow = ApplicationMatch & { role: ApplicationRole | 'unrecognised'; contention: string | null };
export type ApplicationRole = 'original' | 'replacement' | 'unstated';

export const MAX_EDITION_DETAIL_RECORDS = 400;
const MAX_REPORTED_HEADERS = 24;
const MAX_CONFLICT_LABELS = 4;
// Statuses the official register describes as final. Every other status may still change.
const FINAL_STATUSES = new Set(['withdrawn', 'terminated', 'deactivated', 'delegated']);

/** Reads one bounded Applications CSV into validated rows. Column roles come only from explicit headers. */
function readApplicationTable(csv: string) {
  const parsed = parseBoundedCsvRows(csv.replace(/^\uFEFF/u, ''), {
    maximumBytes: MAX_APPLICATION_CSV_BYTES, maximumRows: MAX_APPLICATION_ROWS + 1, label: 'Application CSV',
  });
  // APS writes a one-cell notice before the header. Its prose is not a row
  // and is never interpreted or displayed.
  const hasNotice = parsed[0]?.length === 1 && /^please note:/iu.test(parsed[0][0] ?? '');
  const [header, ...rows] = hasNotice ? parsed.slice(1) : parsed;
  if (rows.length > MAX_APPLICATION_ROWS) throw new RangeError('The application file exceeds the row limit.');
  const fields = header?.map(value => value.trim().toLowerCase()) ?? [];
  const indexesOf = (...labels: string[]) => fields.flatMap((field, index) => labels.includes(field) ? [index] : []);
  function column(...labels: string[]) {
    const indexes = indexesOf(...labels);
    if (indexes.length !== 1) throw new TypeError('Select an Applications CSV with unambiguous Primary String, Application ID, Applicant Name and Application Status columns.');
    return indexes[0]!;
  }
  function optional(name: string, ...labels: string[]) {
    const indexes = indexesOf(...labels);
    if (indexes.length > 1) throw new TypeError(`The ${name} column is ambiguous.`);
    return indexes[0];
  }
  const at = [column('primary string', 'applied-for string'), column('application id'), column('applicant name'), column('application status')] as const;
  const unicodeAt = optional('primary Unicode label', 'primary string unicode label');
  const roleAt = optional('application type', 'application type');
  const contentionAt = optional('contention set', 'contention set', 'contention set id');
  const valid: ApplicationRow[] = [];
  const unreadableIdentities: Pick<ApplicationRow, 'id' | 'label' | 'role'>[] = [];
  let unreadable = 0;
  for (const row of rows) {
    const values = at.map(index => row[index]?.trim() ?? '');
    const [raw = '', id = '', applicant = '', status = ''] = values;
    const label = primaryLabel(raw);
    const unicode = unicodeAt === undefined ? '' : row[unicodeAt] ?? '';
    const roleText = roleAt === undefined ? '' : (row[roleAt] ?? '').trim().toLowerCase();
    // Only the register's own type wording sets a role; an unfamiliar type is not guessed.
    const role: ApplicationRow['role'] = roleAt === undefined ? 'unstated'
      : roleText === 'replacement string' ? 'replacement' : roleText === 'new gtld' ? 'original' : 'unrecognised';
    const contention = contentionAt === undefined ? null : (row[contentionAt] ?? '').trim();
    if (!label || row.length !== fields.length || !/^[A-Za-z0-9-]{1,80}$/u.test(id)
      || (unicode.trim() && primaryLabel(unicode) !== label)
      || !applicant || applicant.length > 240 || !status || status.length > 100
      || (contention !== null && (contention.length > 80 || hasUnsafeRetainedText(contention)))
      || values.some(hasUnsafeRetainedText)) {
      unreadable++;
      if (/^[A-Za-z0-9-]{1,80}$/u.test(id)) unreadableIdentities.push({ id, label, role });
      continue;
    }
    valid.push({ label, id, applicant, status, role, contention });
  }
  const headers = fields.filter(field => field.length <= 64 && /^[\p{L}\p{N} ._()/-]+$/u.test(field));
  return { rows: rows.length, valid, unreadable, unreadableIdentities, headers, roles: roleAt !== undefined, contention: contentionAt !== undefined };
}

/** Exact comparison of a user-selected application CSV, never a live availability lookup. */
export function compareTldApplicationCsv(csv: string, requested: readonly string[]) {
  const wanted = requestedLabels(requested);
  const table = readApplicationTable(csv);
  const found = new Map<string, ApplicationMatch>();
  const excluded = new Set<string>();
  for (const { label, id, applicant, status } of table.valid) {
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
  return { labels: [...wanted], rows: table.rows, matches, unreadable: table.unreadable, conflicts: excluded.size };
}

function requestedLabels(requested: readonly string[]) {
  if (!requested.length || requested.length > MAX_APPLICATION_LABELS) throw new TypeError('Select between one and 24 single-label terms.');
  const wanted = new Set(requested.map(value => coreLabel(value.trim().replace(/^\./u, ''))));
  if (wanted.has('')) throw new TypeError('Use one exact DNS label per line, without spaces or suffixes.');
  return wanted;
}

/** One application record per ID and stated role; repeated identical rows collapse, differing ones are withheld. */
function editionRecords(table: ReturnType<typeof readApplicationTable>, byRole: boolean) {
  const records = new Map<string, ApplicationRow>();
  // A key whose rows disagree stays present but ambiguous, with only its bounded labels kept for relevance.
  const conflicting = new Map<string, Set<string>>();
  let duplicates = 0;
  for (const row of table.valid) {
    const key = byRole ? `${row.id}\u0000${row.role}` : row.id;
    const labels = conflicting.get(key);
    if (labels) { if (labels.size < MAX_CONFLICT_LABELS) labels.add(row.label); continue; }
    const prior = records.get(key);
    if (!prior) { records.set(key, row); continue; }
    if (prior.label === row.label && prior.status === row.status && prior.applicant === row.applicant && prior.contention === row.contention) {
      duplicates++;
      continue;
    }
    records.delete(key);
    conflicting.set(key, new Set([prior.label, row.label]));
  }
  const conflicts = conflicting.size;
  const roleUnknown = new Map<string, Set<string>>();
  for (const row of table.unreadableIdentities) {
    const key = byRole ? `${row.id}\u0000${row.role}` : row.id;
    const index = byRole && row.role === 'unrecognised' ? roleUnknown : conflicting;
    const indexKey = index === roleUnknown ? row.id : key;
    const labels = index.get(indexKey) ?? new Set<string>();
    const prior = records.get(key);
    if (prior) labels.add(prior.label);
    if (row.label && labels.size < MAX_CONFLICT_LABELS) labels.add(row.label);
    records.delete(key);
    index.set(indexKey, labels);
  }
  return { records, conflicting, roleUnknown, conflicts, duplicates };
}

export type EditionChange = 'not_in_later' | 'not_in_earlier' | 'ambiguous_in_earlier' | 'ambiguous_in_later' | 'string_changed' | 'status_changed' | 'contention_changed' | 'applicant_changed' | 'unchanged';
export type EditionRecordComparison = {
  id: string;
  role: ApplicationRole;
  changes: EditionChange[];
  earlier: ApplicationRow | null;
  later: ApplicationRow | null;
  finalStatus: string | null;
  /** Labels of rows that disagree for this record, when either file is ambiguous for it. */
  ambiguousLabels: readonly string[];
};

/**
 * Compares two explicitly selected editions of the Applications CSV. Records pair by application ID and, when both
 * files state roles, by role, so an original and its designated replacement stay distinct. Absence from one file is
 * reported as absence, never as withdrawal, and no file is treated as the current register.
 */
export function compareTldApplicationEditions(earlierCsv: string, laterCsv: string, requested: readonly string[]) {
  const wanted = requestedLabels(requested);
  const earlierTable = readApplicationTable(earlierCsv);
  const laterTable = readApplicationTable(laterCsv);
  const byRole = earlierTable.roles && laterTable.roles;
  // When only one file states roles, an ID it lists under two roles cannot be paired with an unroled record in either
  // file. An application type other than the register's original or replacement wording is withheld, not guessed.
  const unrecognisedRoles = [earlierTable, laterTable].reduce((total, table) => total + table.valid.filter(row => row.role === 'unrecognised').length, 0);
  const split = new Set<string>();
  if (!byRole) {
    for (const table of [earlierTable, laterTable]) {
      const roles = new Map<string, Set<ApplicationRow['role']>>();
      for (const row of table.valid) if (row.role !== 'unrecognised') roles.set(row.id, (roles.get(row.id) ?? new Set()).add(row.role));
      for (const [id, set] of roles) if (set.size > 1) split.add(id);
    }
  }
  const roleUnpaired = split.size;
  const pairable = (table: ReturnType<typeof readApplicationTable>) =>
    ({ ...table, valid: table.valid.filter(row => row.role !== 'unrecognised' && !split.has(row.id)),
      unreadableIdentities: [...table.unreadableIdentities, ...table.valid.filter(row => row.role === 'unrecognised')]
        .filter(row => !split.has(row.id)) });
  const earlier = editionRecords(pairable(earlierTable), byRole);
  const later = editionRecords(pairable(laterTable), byRole);
  const counts: Record<EditionChange, number> = {
    not_in_later: 0, not_in_earlier: 0, ambiguous_in_earlier: 0, ambiguous_in_later: 0, string_changed: 0, status_changed: 0, contention_changed: 0, applicant_changed: 0, unchanged: 0,
  };
  const relevant: EditionRecordComparison[] = [];
  let relevantTotal = 0;
  const keys = [...new Set([...earlier.records.keys(), ...later.records.keys(), ...earlier.conflicting.keys(), ...later.conflicting.keys()])].sort();
  for (const key of keys) {
    const [id = '', role = 'unstated'] = key.split('\u0000');
    const before = earlier.records.get(key) ?? null;
    const after = later.records.get(key) ?? null;
    const unreliableEarlier = earlier.conflicting.get(key) ?? (!before ? earlier.roleUnknown.get(id) : undefined);
    const unreliableLater = later.conflicting.get(key) ?? (!after ? later.roleUnknown.get(id) : undefined);
    const ambiguousLabels = [...new Set([...(unreliableEarlier ?? []), ...(unreliableLater ?? [])])].sort();
    const changes: EditionChange[] = [];
    // Disagreeing rows are present but not comparable; only a key with no row at all is absent from a file.
    if (unreliableEarlier || unreliableLater) {
      if (unreliableEarlier) changes.push('ambiguous_in_earlier');
      if (unreliableLater) changes.push('ambiguous_in_later');
    } else if (!after) changes.push('not_in_later');
    else if (!before) changes.push('not_in_earlier');
    else {
      if (before.label !== after.label) changes.push('string_changed');
      if (before.status !== after.status) changes.push('status_changed');
      if (earlierTable.contention && laterTable.contention && before.contention !== after.contention) changes.push('contention_changed');
      if (before.applicant !== after.applicant) changes.push('applicant_changed');
      if (!changes.length) changes.push('unchanged');
    }
    for (const change of changes) counts[change]++;
    if (!wanted.has(before?.label ?? '') && !wanted.has(after?.label ?? '') && !ambiguousLabels.some((label) => wanted.has(label))) continue;
    relevantTotal++;
    if (relevant.length >= MAX_EDITION_DETAIL_RECORDS) continue;
    relevant.push({
      id, role: byRole ? role as ApplicationRole : 'unstated', changes, earlier: before, later: after,
      finalStatus: after && FINAL_STATUSES.has(after.status.toLowerCase()) ? after.status : null,
      ambiguousLabels,
    });
  }
  const sortLabel = (entry: EditionRecordComparison) => (entry.later ?? entry.earlier)?.label ?? entry.ambiguousLabels[0] ?? '';
  relevant.sort((left, right) => sortLabel(left).localeCompare(sortLabel(right))
    || left.id.localeCompare(right.id) || left.role.localeCompare(right.role));
  const headerSet = (headers: string[]) => new Set(headers);
  const before = headerSet(earlierTable.headers), after = headerSet(laterTable.headers);
  return {
    labels: [...wanted],
    pairing: byRole ? 'id_and_role' as const : 'id_only' as const,
    roles: { earlier: earlierTable.roles, later: laterTable.roles },
    contentionCompared: earlierTable.contention && laterTable.contention,
    editions: {
      earlier: { rows: earlierTable.rows, records: earlier.records.size, unreadable: earlierTable.unreadable, conflicts: earlier.conflicts, duplicates: earlier.duplicates },
      later: { rows: laterTable.rows, records: later.records.size, unreadable: laterTable.unreadable, conflicts: later.conflicts, duplicates: later.duplicates },
    },
    roleUnpaired,
    unrecognisedRoles,
    headers: {
      added: [...after].filter(field => !before.has(field)).slice(0, MAX_REPORTED_HEADERS),
      removed: [...before].filter(field => !after.has(field)).slice(0, MAX_REPORTED_HEADERS),
    },
    counts,
    relevant,
    relevantTotal,
    relevantTruncated: relevantTotal > relevant.length,
  };
}
