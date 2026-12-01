import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../analysis/bounded-json.mts';
import { sha256ArtifactBytes } from '../evidence/artifact-integrity.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import type { DefaultTreeAdapterTypes } from 'parse5';

export const REGISTRY_AUTHORITY_EDITIONS = Object.freeze({
  root: { label: 'IANA TLD registry JSON', url: 'https://data.iana.org/TLD/v1/tlds.json', declaredSource: 'https://www.iana.org/domains/root/db', maxBytes: 8 * 1024 * 1024 },
  agreements: { label: 'ICANN gTLD agreement JSON', url: 'https://www.icann.org/resources/registries/gtlds/v2/gtlds.json', maxBytes: 2 * 1024 * 1024 },
  transfers: { label: 'ICANN bulk-transfer page HTML', url: 'https://www.icann.org/en/contracted-parties/accredited-registrars/resources/bulk-transfers', maxBytes: 384 * 1024 },
  metrica: { label: 'ICANN Domain Metrica TLD response JSON', url: 'https://www.icann.org/octo-ssr/metrica/community-api-en', maxBytes: 128 * 1024 },
  zone: { label: 'Permitted TLD zone extract (uncompressed)', url: 'https://www.icann.org/resources/pages/zfa-2013-06-28-en', maxBytes: 1024 * 1024 },
});
export type RegistryAuthorityEditionKind = keyof typeof REGISTRY_AUTHORITY_EDITIONS;
type Row = Record<string, unknown>;
type HtmlNode = DefaultTreeAdapterTypes.Node;
const MAX_ROWS = 2_500;
const TLD = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const ID = /^[1-9][0-9]{0,7}$/u;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const plain = (value: unknown): Row | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
const phrase = (value: unknown): string | null => typeof value === 'string' && value.length > 0 && value.length <= 240
  && !/[\p{Cc}\p{Cf}]/u.test(value) ? value : null;

export function registryAuthorityRegistrarId(value: unknown): string | null {
  return typeof value === 'string' && ID.test(value) ? value : null;
}

function isoDay(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  return normalizeExplicitIsoTimestamp(`${value}T00:00:00Z`) ? value : null;
}

function noticeDay(value: string): string | null {
  const match = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/u.exec(value);
  if (!match) return null;
  const month = MONTHS.indexOf(match[2]!) + 1;
  return month ? isoDay(`${match[3]}-${String(month).padStart(2, '0')}-${match[1]!.padStart(2, '0')}`) : null;
}

function children(node: HtmlNode): HtmlNode[] {
  return 'childNodes' in node ? node.childNodes : [];
}

function elements(node: HtmlNode, tagName: string): DefaultTreeAdapterTypes.Element[] {
  const found: DefaultTreeAdapterTypes.Element[] = [], stack = [node];
  let visited = 0;
  while (stack.length) {
    const current = stack.pop()!;
    if (++visited > 25_000) throw new RangeError('The selected notice table exceeds the structure limit.');
    if ('tagName' in current && current.tagName === tagName) found.push(current);
    const nested = children(current);
    for (let index = nested.length - 1; index >= 0; index--) stack.push(nested[index]!);
  }
  return found;
}

function cellText(node: HtmlNode): string {
  const stack = [node];
  let value = '';
  while (stack.length) {
    const part = stack.pop()!;
    if ('tagName' in part && ['script', 'style', 'template', 'table'].includes(part.tagName)) return '';
    if (part.nodeName === '#text' && 'value' in part) value += part.value;
    if (value.length > 1_024) return '';
    const nested = children(part);
    for (let index = nested.length - 1; index >= 0; index--) stack.push(nested[index]!);
  }
  return value.replace(/\s+/gu, ' ').trim();
}

async function transferRows(raw: string, previous: string, current: string) {
  const { parse } = await import('parse5');
  const tables = elements(parse(raw), 'table');
  if (tables.length > 24) throw new RangeError('The selected notice exceeds the table limit.');
  const header = ['Terminated Registrar', 'Gaining Registrar', 'Termination Date'];
  const candidates = tables.map(table => elements(table, 'tr')).filter(rows => {
    const labels = rows[0] ? children(rows[0]).filter(cell => 'tagName' in cell && cell.tagName === 'th').map(cellText) : [];
    return labels.length === header.length && header.every((label, index) => label === labels[index]);
  });
  if (candidates.length !== 1 || candidates[0]!.length > 500) throw new TypeError('Select a saved copy of the published bulk-transfer table.');
  let unreviewed = 0;
  const matches: { previous: string; current: string; terminatedOn: string }[] = [];
  for (const tr of candidates[0]!.slice(1)) {
    const cells = children(tr).filter(cell => 'tagName' in cell && cell.tagName === 'td').map(cellText);
    const ids = (cell: string) => [...cell.matchAll(/\bIANA\s*#?\s*([1-9][0-9]{0,7})\b/giu)].map(match => match[1]!);
    const from = ids(cells[0] ?? ''), to = ids(cells[1] ?? '');
    const terminatedOn = noticeDay(cells[2] ?? '');
    // Rows with multiple gaining registrars may have suffix-specific conditions.
    // Never treat those rows as a universal match for an ID pair.
    if (cells.length !== 3 || from.length !== 1 || to.length !== 1 || !terminatedOn) { unreviewed++; continue; }
    if (from[0] === previous && to[0] === current) matches.push({ previous, current, terminatedOn });
  }
  return { kind: 'transfers' as const, matches, unreviewed };
}

type MetricaDay = Readonly<{ day: string; delegations: number; reportedAbuse: number; reportedPhishing: number }>;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function metricaDays(doc: Row, tld: string) {
  const labels = Object.keys(doc);
  if (labels.length !== 1 || !TLD.test(labels[0]!)) throw new TypeError('Select a response for a single TLD, not an aggregate, token or error response.');
  const values = doc[labels[0]!];
  if (!Array.isArray(values) || values.length > 366) throw new TypeError('Select a valid TLD response with at most 366 daily records.');
  if (labels[0] !== tld) return { days: [] as MetricaDay[], matched: false };
  const days = new Map<string, MetricaDay>();
  for (const value of values) {
    const row = plain(value);
    const day = isoDay(row?.date);
    if (!day || !row || !count(row.zone_size) || !count(row.reported_abuse_total) || !count(row.phishing)
      || row.phishing > row.reported_abuse_total || days.has(day)) throw new TypeError('The selected TLD report has incomplete or conflicting daily counts.');
    days.set(day, { day, delegations: row.zone_size, reportedAbuse: row.reported_abuse_total, reportedPhishing: row.phishing });
  }
  return { days: Array.from(days.values()).sort((a, b) => b.day.localeCompare(a.day)), matched: true };
}

function zoneDelegation(raw: string, tld: string, domain: string | undefined, declaredDate: string | undefined) {
  const date = isoDay(declaredDate);
  if (!date || !domain || domain.split('.').length !== 2 || !domain.endsWith(`.${tld}`)
    || !isValidAsciiHostname(domain) || domain !== domain.toLowerCase()) throw new TypeError('Provide an edition date for one domain immediately under the selected TLD.');
  const lines = raw.split(/\r?\n/u, 12_002);
  if (lines.length > 12_001) throw new RangeError('The selected zone extract exceeds the line limit.');
  const nameservers = new Set<string>();
  let unsupported = 0, admitted = 0, capped = false;
  for (const line of lines) {
    if (!line) continue;
    const columns = line.split('\t', 6);
    const [owner, ttl, klass, type, rdata] = columns;
    if (line.length > 4_096 || columns.length !== 5 || !owner || !ttl || !type || !rdata || klass !== 'in'
      || !/^\d{1,10}$/u.test(ttl) || Number(ttl) > 2_147_483_647 || !/^[a-z][a-z0-9]{0,9}$/u.test(type)
      || (owner !== `${tld}.` && !owner.endsWith(`.${tld}.`)) || /[\p{Cc}\p{Cf}]/u.test(rdata)) { unsupported++; continue; }
    admitted++;
    if (owner !== `${domain}.` || type !== 'ns') continue;
    const host = rdata.slice(0, -1);
    if (!rdata.endsWith('.') || !isValidAsciiHostname(host) || host !== host.toLowerCase()) { unsupported++; continue; }
    if (nameservers.size >= 32 && !nameservers.has(host)) capped = true;
    else nameservers.add(host);
  }
  if (!admitted) throw new TypeError('No supported rows for this TLD were found in the selected extract.');
  return { declaredDate: date, nameservers: [...nameservers].sort(), unsupported, capped };
}

/** Inspect one selected official-format copy. It is not a verified publisher response. */
export async function inspectRegistryAuthorityEdition(input: Readonly<{
  kind: RegistryAuthorityEditionKind; bytes: Uint8Array; tld: string; previousRegistrarId?: string; currentRegistrarId?: string;
  domain?: string; declaredDate?: string;
}>) {
  const { kind, bytes, tld } = input;
  const { maxBytes } = REGISTRY_AUTHORITY_EDITIONS[kind];
  if (!TLD.test(tld) || !bytes.byteLength || bytes.byteLength > maxBytes) throw new RangeError('Select a non-empty, bounded source edition for this TLD.');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const digestSha256 = await sha256ArtifactBytes(bytes);
  if (kind === 'zone') return { kind, digestSha256, ...zoneDelegation(raw, tld, input.domain, input.declaredDate) } as const;
  if (kind === 'transfers') {
    const previous = registryAuthorityRegistrarId(input.previousRegistrarId), current = registryAuthorityRegistrarId(input.currentRegistrarId);
    if (!previous || !current || previous === current) throw new TypeError('Provide the two different published registrar IDs in earlier-to-current order.');
    return { digestSha256, ...await transferRows(raw, previous, current) };
  }
  const doc = parseBoundedJsonObject(raw, {
    label: 'Selected registry edition', maximumBytes: maxBytes,
    limits: { ...boundedJsonLimitsForBytes(maxBytes), maximumContainerItems: MAX_ROWS, maximumDepth: 18 },
  });
  if (kind === 'metrica') return { kind, digestSha256, ...metricaDays(doc, tld) } as const;
  const root = kind === 'root', meta = plain(doc.meta);
  const generatedAt = root ? normalizeExplicitIsoTimestamp(meta?.generated) : null;
  if (root && (meta?.specversion !== 1 || meta?.source !== REGISTRY_AUTHORITY_EDITIONS.root.declaredSource || !generatedAt)) {
    throw new TypeError('Select an IANA TLD registry version 1 JSON edition with its original source timestamp.');
  }
  const rows = root ? doc.domains : doc.gTLDs;
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) throw new TypeError('The selected edition does not contain the expected registry rows.');
  const field = root ? 'name' : 'gTLD';
  const selected = rows.filter(row => plain(row)?.[field] === tld).map(row => plain(row)!);
  const state = selected.length === 1 ? 'reported' : selected.length ? 'multiple' : 'not_listed';
  const row = selected.length === 1 ? selected[0]! : null;
  if (root) return {
    kind, digestSha256, generatedAt, state,
    manager: phrase(plain(row?.manager)?.organization),
    tldType: phrase(row?.type), tldStatus: phrase(row?.status),
    delegationOn: isoDay(plain(row?.events)?.delegation), removedOn: isoDay(plain(row?.events)?.revocation),
  } as const;
  return {
    kind, digestSha256, state, operator: phrase(row?.registryOperator),
    agreementOn: isoDay(row?.dateOfContractSignature), delegationOn: isoDay(row?.delegationDate),
    removedOn: isoDay(row?.removalDate), terminated: typeof row?.contractTerminated === 'boolean' ? row.contractTerminated : null,
  } as const;
}

export type RegistryAuthorityEdition = Awaited<ReturnType<typeof inspectRegistryAuthorityEdition>>;
export type RegistryAuthoritySelection = Omit<Parameters<typeof inspectRegistryAuthorityEdition>[0], 'bytes'>;

export async function reviewSelectedRegistryEdition(selection: RegistryAuthoritySelection, bytes: Uint8Array) {
  const edition = await inspectRegistryAuthorityEdition({ ...selection, bytes });
  const scope = edition.kind === 'zone' ? selection.domain!
    : edition.kind === 'transfers' ? `${selection.previousRegistrarId} → ${selection.currentRegistrarId}`
      : `.${selection.tld}`;
  return { edition, scope, tld: selection.tld, date: edition.kind === 'root' ? edition.generatedAt
    : edition.kind === 'zone' ? edition.declaredDate : isoDay(selection.declaredDate),
  dateBasis: edition.kind === 'root' ? 'file' as const : 'analyst' as const };
}

export type SelectedRegistryEdition = Awaited<ReturnType<typeof reviewSelectedRegistryEdition>>;

/** Compare the admitted values, not the publisher, coverage or date of an unobserved event. */
export function compareSelectedRegistryEditions(first: SelectedRegistryEdition, second: SelectedRegistryEdition) {
  const a = first.edition, b = second.edition;
  if (a.kind !== b.kind || first.scope !== second.scope || first.tld !== second.tld) {
    throw new TypeError('Select the same format and exact comparison scope.');
  }
  const row = (label: string, left: string | null, right: string | null, complete = true) => ({
    label, left, right, state: !complete || left === null || right === null ? 'not_comparable' as const
      : left === right ? 'same' as const : 'different' as const,
  });
  const list = (values: readonly string[]) => values.length ? [...new Set(values)].sort().join(' · ') : null;
  const yesNo = (value: boolean | null) => value === null ? null : value ? 'Yes' : 'No';
  function reportDay(day?: MetricaDay) {
    return day ? `${day.reportedPhishing} reported for phishing · ${day.reportedAbuse} reported for covered abuse · ${day.delegations} recorded delegations` : null;
  }
  let rows: ReturnType<typeof row>[];
  if (a.kind === 'root' && b.kind === 'root') {
    const comparable = a.state === 'reported' && b.state === 'reported';
    rows = [
      row('Delegation manager', a.manager, b.manager, comparable),
      row('Root record type', a.tldType, b.tldType, comparable),
      row('Root record status', a.tldStatus, b.tldStatus, comparable),
      row('Published delegation date', a.delegationOn, b.delegationOn, comparable),
      row('Published removal date', a.removedOn, b.removedOn, comparable),
    ];
  } else if (a.kind === 'agreements' && b.kind === 'agreements') {
    const comparable = a.state === 'reported' && b.state === 'reported';
    rows = [
      row('Agreement operator', a.operator, b.operator, comparable),
      row('Agreement signed', a.agreementOn, b.agreementOn, comparable),
      row('Agreement marked terminated', yesNo(a.terminated), yesNo(b.terminated), comparable),
      row('Published delegation date', a.delegationOn, b.delegationOn, comparable),
      row('Published removal date', a.removedOn, b.removedOn, comparable),
    ];
  } else if (a.kind === 'zone' && b.kind === 'zone') {
    rows = [row('Exact delegation NS rows', list(a.nameservers), list(b.nameservers),
      !a.capped && !b.capped && !a.unsupported && !b.unsupported)];
  } else if (a.kind === 'transfers' && b.kind === 'transfers') {
    rows = [row('Matched notices · accreditation termination dates', list(a.matches.map(item => item.terminatedOn)),
      list(b.matches.map(item => item.terminatedOn)), !a.unreviewed && !b.unreviewed)];
  } else if (a.kind === 'metrica' && b.kind === 'metrica') {
    const left = new Map(a.days.map(item => [item.day, item])), right = new Map(b.days.map(item => [item.day, item]));
    rows = [...new Set([...left.keys(), ...right.keys()])].sort().reverse().map(day => row(day, reportDay(left.get(day)), reportDay(right.get(day))));
  } else {
    rows = [];
  }
  return { scope: first.scope, sameBytes: a.digestSha256 === b.digestSha256, rows };
}
