import { parseBoundedJson } from '../analysis/bounded-json.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

export const MAX_ZEEK_DNS_BYTES = 384 * 1024;
const MAX_ROW_BYTES = 16 * 1024;
const MAX_ROWS = 500;
const MAX_DISPLAY_ROWS = 40;
const QUESTION_TYPES: Readonly<Record<number, string>> = {
  1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT',
  28: 'AAAA', 33: 'SRV', 64: 'SVCB', 65: 'HTTPS', 257: 'CAA',
};
const RESPONSE_CODES: Readonly<Record<number, string>> = {
  0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED',
};

export type ZeekDnsSelection = Readonly<{ hostname: string; start?: string; end?: string }>;
type ZeekDnsRow = Readonly<{
  line: number;
  eventAt: string;
  questionType: string | null;
  responseCode: string | null;
  answerCount: number | null;
  truncated: boolean;
}>;

function exactHostname(value: unknown): string {
  return typeof value === 'string' && value.length <= 254 && !/[\\/:@?#%\s]/u.test(value)
    ? normalizeDomain(value) : '';
}

function code(value: unknown, maximum: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum ? value : null;
}

/** Read a bounded JSONL excerpt, not an infrastructure import or a DNS verdict. */
export function previewZeekDns(bytes: Uint8Array, selection: ZeekDnsSelection) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ZEEK_DNS_BYTES) throw new TypeError('Choose a non-empty Zeek DNS JSONL excerpt of at most 384 KiB.');
  const hostname = exactHostname(selection.hostname);
  if (!hostname) throw new TypeError('The saved Lookup must supply an exact observed hostname.');
  const start = normalizeExplicitIsoTimestamp(selection.start);
  const end = normalizeExplicitIsoTimestamp(selection.end);
  if ((selection.start || selection.end) && (!start || !end || start > end)) {
    throw new TypeError('Enter both time limits as ISO timestamps with offsets, in chronological order, or leave both empty.');
  }
  let raw: string;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new TypeError('The selected excerpt must be UTF-8 JSON Lines.'); }
  const rows: ZeekDnsRow[] = [];
  let read = 0, outOfScope = 0, unreadable = 0, omitted = 0;
  for (let offset = 0, lineNumber = 1; offset < raw.length; lineNumber++) {
    const next = raw.indexOf('\n', offset);
    const line = raw.slice(offset, next === -1 ? raw.length : next);
    offset = next === -1 ? raw.length : next + 1;
    if (!line.trim()) continue;
    if (++read > MAX_ROWS) throw new TypeError('Limit the selected Zeek excerpt to 500 non-empty rows.');
    try {
      const value = parseBoundedJson(line, { maximumBytes: MAX_ROW_BYTES, limits: {
        maximumDepth: 8, maximumKeys: 256, maximumValues: 512, maximumContainerItems: 128,
      } });
      if (!value || typeof value !== 'object' || Array.isArray(value)) { unreadable++; continue; }
      const row = value as Record<string, unknown>;
      const query = exactHostname(row.query);
      const observed = typeof row.ts === 'number' ? Math.floor(row.ts * 1_000) : NaN;
      const questionCode = code(row.qtype, 65_535), responseCode = code(row.rcode, 4_095);
      if (!query || !Number.isSafeInteger(observed) || observed < 0 || observed > 253_402_300_799_999
        || (row.qtype !== undefined && questionCode === null)
        || (row.rcode !== undefined && responseCode === null)
        || (row.TC !== undefined && typeof row.TC !== 'boolean')
        || (row.answers !== undefined && (!Array.isArray(row.answers) || !row.answers.every(answer => typeof answer === 'string')))) {
        unreadable++;
        continue;
      }
      const eventAt = new Date(observed).toISOString();
      if (query !== hostname || (start && eventAt < start) || (end && eventAt > end)) { outOfScope++; continue; }
      if (rows.length >= MAX_DISPLAY_ROWS) { omitted++; continue; }
      rows.push({
        line: lineNumber, eventAt,
        questionType: questionCode === null ? null : QUESTION_TYPES[questionCode] ?? `Type ${questionCode}`,
        responseCode: responseCode === null ? null : RESPONSE_CODES[responseCode] ?? `RCODE ${responseCode}`,
        answerCount: Array.isArray(row.answers) ? row.answers.length : null,
        truncated: row.TC === true,
      });
    } catch { unreadable++; }
  }
  if (!read) throw new TypeError('The selected excerpt has no JSONL rows.');
  return { hostname, start, end, rows, counts: { read, outOfScope, unreadable, omitted } };
}

export type ZeekDnsPreview = ReturnType<typeof previewZeekDns>;
