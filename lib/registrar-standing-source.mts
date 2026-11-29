// Bounded publisher parsing for registrar standing editions.
import { createHash } from 'node:crypto';
import { parse } from 'parse5';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { parseBoundedCsvRows } from './csv.mts';
import {
  ICANN_COMPLIANCE_SOURCE_URL, IANA_REGISTRAR_SOURCE_URL,
  REGISTRAR_STANDING_CATALOGUE_SCHEMA, REGISTRAR_STANDING_CATALOGUE_VERSION,
  registrarStandingOfficialSourceUrl,
} from './registrar-standing-catalogue-contract.mts';

export const MAX_IANA_SOURCE_BYTES = 512 * 1024;
export const MAX_ICANN_SOURCE_BYTES = 512 * 1024;
export const MAX_REGISTRAR_ROWS = 10_000;
export const MAX_COMPLIANCE_NOTICES = 500;
export const MAX_NOTICE_OUTCOME_LENGTH = 240;
export const REGISTRAR_STANDING_REQUEST_TIMEOUT_MS = 8_000;
export const REGISTRAR_STANDING_TOTAL_TIMEOUT_MS = 18_000;

type RegistrarStatus = 'Accredited' | 'Reserved' | 'Terminated';
type RegistrarStatusCode = 'A' | 'R' | 'T';
type ComplianceActionType = 'breach' | 'non_renewal' | 'suspension' | 'termination';
type RegistrarRow = Readonly<{ id: number; status: RegistrarStatus }>;
type ComplianceNotice = Readonly<{
  noticeId: string;
  ianaId: number;
  type: ComplianceActionType;
  issuedOn: string;
  sourceUrl: string;
  indexOutcome: string | null;
}>;
type ParsedSources = Readonly<{
  registrarRows: readonly RegistrarRow[];
  notices: readonly ComplianceNotice[];
}>;
type SnapshotMetadata = Readonly<{
  generatedAt: string;
  ianaObservedAt: string;
  catalogueYear: number;
}>;
type CatalogueSnapshot = Readonly<{
  schema: typeof REGISTRAR_STANDING_CATALOGUE_SCHEMA;
  version: typeof REGISTRAR_STANDING_CATALOGUE_VERSION;
  generatedAt: string;
  iana: Readonly<{
    sourceUrl: typeof IANA_REGISTRAR_SOURCE_URL;
    observedAt: string;
    normalizedSha256: string;
    rows: number;
    counts: Readonly<Record<RegistrarStatus, number>>;
    encodedStatuses: string;
  }>;
  icann: Readonly<{
    sourceUrl: typeof ICANN_COMPLIANCE_SOURCE_URL;
    reviewedAt: string;
    catalogueYear: number;
    normalizedSha256: string;
    notices: readonly ComplianceNotice[];
  }>;
}>;
type HtmlAttribute = { name: string; value: string };
type HtmlNode = {
  nodeName?: string;
  tagName?: string;
  value?: string;
  attrs?: HtmlAttribute[];
  childNodes?: HtmlNode[];
};
const STATUS_CODES: Readonly<Record<RegistrarStatus, RegistrarStatusCode>> = Object.freeze({
  Accredited: 'A',
  Reserved: 'R',
  Terminated: 'T',
});
const CSV_HEADERS = Object.freeze(['ID', 'Registrar Name', 'Status', 'RDAP Base URL']);
const SECTION_TYPES = Object.freeze([
  ['Termination', 'termination'],
  ['Suspension', 'suspension'],
  ['Breach', 'breach'],
  ['Non-Renewal', 'non_renewal'],
] as const);
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/u;
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/gu;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalTimestamp(value: unknown, label: string): string {
  const time = typeof value === 'string' && value.length <= 64 && !/[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/u.test(value)
    ? normalizeExplicitIsoTimestamp(value.trim()) : null;
  if (time === null) throw new TypeError(`${label} must be a valid timestamp with an explicit timezone.`);
  return time;
}

function boundedSourceText(value: unknown, maximumBytes: number, label: string): string {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > maximumBytes) {
    throw new RangeError(`${label} exceeded ${maximumBytes.toLocaleString('en')} bytes.`);
  }
  if (value.includes('\u0000')) throw new TypeError(`${label} contained a NUL byte.`);
  return value;
}

export function parseCsvRows(value: unknown): string[][] {
  return parseBoundedCsvRows(value, {
    maximumBytes: MAX_IANA_SOURCE_BYTES,
    maximumRows: MAX_REGISTRAR_ROWS,
    label: 'The IANA registrar-ID CSV',
  });
}

export function parseIanaRegistrarCsv(value: unknown): readonly RegistrarRow[] {
  const rows = parseCsvRows(value);
  if (rows.length < 2 || rows.length > MAX_REGISTRAR_ROWS + 1) {
    throw new RangeError('The IANA registrar-ID CSV did not contain a bounded non-empty catalogue.');
  }
  if (rows[0]?.length !== CSV_HEADERS.length
    || !CSV_HEADERS.every((header, index) => rows[0]?.[index] === header)) {
    throw new TypeError('The IANA registrar-ID CSV headers changed.');
  }
  const seen = new Set<number>();
  const result = rows.slice(1).map((row, index): RegistrarRow => {
    if (row.length !== CSV_HEADERS.length) throw new TypeError(`IANA registrar row ${index + 1} had an unexpected field count.`);
    const idText = row[0] ?? '';
    const name = row[1] ?? '';
    const status = row[2] ?? '';
    const rdapUrl = row[3] ?? '';
    if (!/^[1-9]\d{0,7}$/u.test(idText) || !name || name.length > 500 || CONTROL_CHAR_RE.test(name)) {
      throw new TypeError(`IANA registrar row ${index + 1} had an invalid ID or name.`);
    }
    if (!(status in STATUS_CODES)) throw new TypeError(`IANA registrar row ${index + 1} had an unsupported status.`);
    if (rdapUrl) {
      try {
        const parsed = new URL(rdapUrl);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error();
      } catch {
        throw new TypeError(`IANA registrar row ${index + 1} had an invalid RDAP URL.`);
      }
    }
    const id = Number(idText);
    if (seen.has(id)) throw new TypeError(`The IANA registrar-ID CSV repeated ID ${id}.`);
    seen.add(id);
    return Object.freeze({ id, status: status as RegistrarStatus });
  });
  return Object.freeze(result.sort((left, right) => left.id - right.id));
}

function attribute(node: HtmlNode, name: string): string | null {
  return node.attrs?.find((item) => item.name === name)?.value ?? null;
}

function hasClass(node: HtmlNode, name: string): boolean {
  return (attribute(node, 'class') ?? '').split(/\s+/u).includes(name);
}

function collectNodes(root: HtmlNode, predicate: (node: HtmlNode) => boolean, maximum = 200_000): HtmlNode[] {
  const matches: HtmlNode[] = [];
  const stack: HtmlNode[] = [root];
  let visited = 0;
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    visited += 1;
    if (visited > maximum) throw new RangeError('The ICANN notices document exceeded its bounded node count.');
    if (predicate(node)) matches.push(node);
    const children = node.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child) stack.push(child);
    }
  }
  return matches;
}

function textContent(root: HtmlNode): string {
  const pieces = collectNodes(root, (node) => node.nodeName === '#text', 20_000)
    .map((node) => node.value ?? '');
  return pieces.join('')
    .replace(CONTROL_CHAR_GLOBAL_RE, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function canonicalNoticeUrl(value: string, noticeNumber: string): string {
  const resolved = registrarStandingOfficialSourceUrl(
    new URL(value, ICANN_COMPLIANCE_SOURCE_URL).href,
    'icann_notice',
    `notice-${noticeNumber}`,
  );
  if (!resolved) {
    throw new TypeError(`ICANN notice ${noticeNumber} had an unexpected source URL.`);
  }
  return resolved;
}

function canonicalNoticeDate(value: string): string {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/u.exec(value);
  if (!match) throw new TypeError('An ICANN notice had an invalid publication date.');
  const [, day, month, year] = match;
  const result = `${year}-${month}-${day}`;
  if (new Date(`${result}T00:00:00.000Z`).toISOString().slice(0, 10) !== result) {
    throw new TypeError('An ICANN notice had an impossible publication date.');
  }
  return result;
}

export function parseIcannComplianceNotices(value: unknown, catalogueYear: number): readonly ComplianceNotice[] {
  const text = boundedSourceText(value, MAX_ICANN_SOURCE_BYTES, 'The ICANN compliance-notices page');
  if (!Number.isInteger(catalogueYear) || catalogueYear < 2000 || catalogueYear > 9999) {
    throw new TypeError('The ICANN compliance catalogue year is invalid.');
  }
  const document = parse(text) as unknown as HtmlNode;
  const seen = new Set<string>();
  const notices: ComplianceNotice[] = [];
  for (const [sectionLabel, type] of SECTION_TYPES) {
    const sectionId = `${catalogueYear}-${sectionLabel}`;
    const sections = collectNodes(document, (node) => attribute(node, 'id') === sectionId);
    if (sections.length !== 1) throw new TypeError(`The ICANN notices page did not contain exactly one ${sectionId} section.`);
    const sectionNotices = collectNodes(sections[0]!, (node) => hasClass(node, 'compliance-notice'));
    for (const node of sectionNotices) {
      const rawNoticeId = attribute(node, 'id') ?? '';
      const noticeMatch = /^notice-([1-9]\d{0,7})$/u.exec(rawNoticeId);
      const issuedOn = canonicalNoticeDate(attribute(node, 'data-id') ?? '');
      const fullText = textContent(node);
      const ianaMatch = /\(IANA\s*#?\s*([1-9]\d{0,7})\)/iu.exec(fullText);
      const links = collectNodes(node, (child) => child.tagName === 'a' && typeof attribute(child, 'href') === 'string');
      if (!noticeMatch || !ianaMatch || links.length !== 1) throw new TypeError(`The ${sectionId} section contained a malformed registrar notice.`);
      if (seen.has(rawNoticeId)) throw new TypeError(`The ICANN notices page repeated ${rawNoticeId}.`);
      seen.add(rawNoticeId);
      const actionSpans = collectNodes(node, (child) => child.tagName === 'span' && hasClass(child, 'action'));
      if (actionSpans.length > 1) throw new TypeError(`${rawNoticeId} contained more than one outcome field.`);
      const outcome = actionSpans[0] ? textContent(actionSpans[0]) : '';
      if (outcome.length > MAX_NOTICE_OUTCOME_LENGTH) throw new RangeError(`${rawNoticeId} outcome exceeded its text limit.`);
      notices.push(Object.freeze({
        noticeId: rawNoticeId,
        ianaId: Number(ianaMatch[1]),
        type,
        issuedOn,
        sourceUrl: canonicalNoticeUrl(attribute(links[0]!, 'href') ?? '', noticeMatch[1]!),
        indexOutcome: outcome || null,
      }));
      if (notices.length > MAX_COMPLIANCE_NOTICES) {
        throw new RangeError(`The ICANN notices page exceeded ${MAX_COMPLIANCE_NOTICES} current-year records.`);
      }
    }
  }
  return Object.freeze(notices.sort((left, right) => (
    right.issuedOn.localeCompare(left.issuedOn) || right.noticeId.localeCompare(left.noticeId)
  )));
}

export function normalizedRegistrarRows(rows: readonly RegistrarRow[]): string {
  return rows.map((row) => `${row.id}:${STATUS_CODES[row.status]}`).join(',');
}

export function normalizedNotices(notices: readonly ComplianceNotice[]): string {
  return JSON.stringify(notices);
}

export function buildRegistrarStandingSnapshot(
  sources: ParsedSources,
  metadata: SnapshotMetadata,
): CatalogueSnapshot {
  const generatedAt = canonicalTimestamp(metadata.generatedAt, 'Snapshot generation time');
  const ianaObservedAt = canonicalTimestamp(metadata.ianaObservedAt, 'IANA observation time');
  if (!Number.isInteger(metadata.catalogueYear)
    || metadata.catalogueYear < 2000
    || metadata.catalogueYear > 9999) throw new TypeError('The catalogue year is invalid.');
  if (Date.parse(ianaObservedAt) > Date.parse(generatedAt)) {
    throw new TypeError('The IANA observation time cannot follow the snapshot generation time.');
  }
  if (sources.registrarRows.length < 1 || sources.registrarRows.length > MAX_REGISTRAR_ROWS
    || sources.notices.length > MAX_COMPLIANCE_NOTICES) {
    throw new RangeError('The registrar standing projection exceeded its item boundaries.');
  }
  let previousRegistrarId = 0;
  for (const row of sources.registrarRows) {
    if (!Number.isSafeInteger(row.id)
      || row.id <= previousRegistrarId
      || row.id > 99_999_999
      || !(row.status in STATUS_CODES)) {
      throw new TypeError('The registrar projection must contain unique, ascending bounded status records.');
    }
    previousRegistrarId = row.id;
  }
  const registrarIds = new Set(sources.registrarRows.map((row) => row.id));
  const noticeIds = new Set<string>();
  for (const [index, notice] of sources.notices.entries()) {
    const noticeTime = Date.parse(`${notice.issuedOn}T00:00:00.000Z`);
    if (noticeIds.has(notice.noticeId)
      || !registrarIds.has(notice.ianaId)
      || !/^notice-[1-9]\d{0,7}$/u.test(notice.noticeId)
      || !SECTION_TYPES.some(([, type]) => type === notice.type)
      || !/^\d{4}-\d{2}-\d{2}$/u.test(notice.issuedOn)
      || !Number.isFinite(noticeTime)
      || new Date(noticeTime).toISOString().slice(0, 10) !== notice.issuedOn
      || Number(notice.issuedOn.slice(0, 4)) !== metadata.catalogueYear
      || noticeTime > Date.parse(generatedAt)) {
      throw new TypeError('The compliance projection does not match the bounded registrar catalogue and year.');
    }
    if (canonicalNoticeUrl(notice.sourceUrl, notice.noticeId.slice('notice-'.length)) !== notice.sourceUrl
      || (notice.indexOutcome !== null
        && (!notice.indexOutcome
          || notice.indexOutcome.length > MAX_NOTICE_OUTCOME_LENGTH
          || CONTROL_CHAR_RE.test(notice.indexOutcome)))) {
      throw new TypeError('The compliance projection contains an invalid bounded source field.');
    }
    const previous = sources.notices[index - 1];
    if (previous
      && (previous.issuedOn < notice.issuedOn
        || (previous.issuedOn === notice.issuedOn && previous.noticeId < notice.noticeId))) {
      throw new TypeError('The compliance projection must use deterministic newest-first order.');
    }
    noticeIds.add(notice.noticeId);
  }
  const encodedStatuses = normalizedRegistrarRows(sources.registrarRows);
  const counts: Record<RegistrarStatus, number> = { Accredited: 0, Reserved: 0, Terminated: 0 };
  for (const row of sources.registrarRows) counts[row.status] += 1;
  return Object.freeze({
    schema: REGISTRAR_STANDING_CATALOGUE_SCHEMA,
    version: REGISTRAR_STANDING_CATALOGUE_VERSION,
    generatedAt,
    iana: Object.freeze({
      sourceUrl: IANA_REGISTRAR_SOURCE_URL,
      observedAt: ianaObservedAt,
      normalizedSha256: sha256(encodedStatuses),
      rows: sources.registrarRows.length,
      counts: Object.freeze(counts),
      encodedStatuses,
    }),
    icann: Object.freeze({
      sourceUrl: ICANN_COMPLIANCE_SOURCE_URL,
      reviewedAt: generatedAt,
      catalogueYear: metadata.catalogueYear,
      normalizedSha256: sha256(normalizedNotices(sources.notices)),
      notices: Object.freeze([...sources.notices]),
    }),
  });
}

export type { CatalogueSnapshot, ComplianceNotice, RegistrarRow };
