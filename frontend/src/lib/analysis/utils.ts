// Browser-safe analysis helpers shared by the Svelte tools.

import { serializeCsvCell, serializeCsvRows } from '../../../../lib/csv.mts';
import {
  hammingDistanceHex,
  isInformativePerceptualHash,
} from '../../../../packages/analysis/perceptual-hash-comparison.mts';
import { recordOrNull } from '../../../../lib/json-record.mts';
import { MAX_LOOKUP_INPUT_CHARACTERS, prepareLookupCollectionTarget } from '../../../../packages/evidence/lookup-target.mts';
import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
import { emailRecipient } from '../../../../packages/evidence/email-recipient.mts';

const MAX_ENTITY_DISPLAY_LENGTH = 300;

export function isValidEmailAddress(value: unknown): value is string {
  return emailRecipient(value) !== null;
}

// RDAP and compact availability results represent a registrar as an entity,
// while some WHOIS paths retain the historical string field. Normalize both
// forms before they reach UI summaries or browser-local evidence; blindly
// calling String() on an entity would persist "[object Object]" and hide real
// registrar changes. The backend already bounds these values, but this client
// boundary revalidates the API response before retaining it.
const plainRecord = recordOrNull;

export function entityDisplayName(value: unknown): string | null {
  let candidate = value;
  const record = plainRecord(value);
  if (record) {
    candidate = record.name || record.org || record.handle;
  }
  if (typeof candidate !== 'string' && typeof candidate !== 'number') return null;
  const normalized = String(candidate)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ENTITY_DISPLAY_LENGTH);
  return normalized || null;
}

export { hammingDistanceHex };

// A dHash carries usable structure only when its set-bit count is away from
// the degenerate extremes. The shared browser-safe contract applies the same
// threshold during generation and comparison, including for older retained
// profile values.
export function isInformativeFaviconHash(hex: unknown): hex is string {
  return isInformativePerceptualHash(hex);
}

export function toCsvValue(v: unknown): string {
  return serializeCsvCell(v);
}

export function rowsToCsv(rows: readonly (readonly unknown[])[]): string {
  return serializeCsvRows(rows);
}

const URL_MARKER = /[/?#@\\]/u;

function splitDelimitedLine(line: string, delimiter: string, domainColumn?: number): string[] {
  if (!line.includes(delimiter) && !line.includes('"')) return [line];
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    // A pasted URL owns the rest of its line. Its path, query, fragment and
    // userinfo must not vote for a delimiter or introduce another target.
    // Quoted cells and a named CSV column have explicit field boundaries.
    if (domainColumn === undefined && !inQuotes && URL_MARKER.test(ch)) {
      cur += line.slice(i);
      break;
    }
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      // Even when the column count matches, a URL in an earlier unquoted
      // field can make a private query suffix look like the domain column.
      if (domainColumn !== undefined && result.length < domainColumn) {
        const field = line.slice(start, i).trimStart();
        if (!field.startsWith('"') && (field.includes('://') || field.includes('?')
          || (field.includes('.') && /[/#\\]/u.test(field)))) return [];
      }
      result.push(cur);
      cur = '';
      start = i + 1;
    } else {
      cur += ch;
    }
  }
  if (inQuotes) return [];
  result.push(cur);
  return result.map((s) => s.trim());
}

const DOMAIN_HEADER_NAMES = ['domain', 'domain_name', 'domain name', 'hostname', 'name'];
export const MAX_DOMAIN_INPUT_CHARACTERS = MAX_LOOKUP_INPUT_CHARACTERS;
export const MAX_DOMAIN_INPUT_BYTES = 2 * 1024 * 1024;
export const MAX_DOMAIN_INPUT_LINES = 10_000;
export const MAX_DOMAIN_INPUT_SEPARATORS = 20_000;

/** Only a registrable domain may come from a pasted URL. The server still
 * classifies bare IPs, ASNs and plain labels (including invalid labels). */
export function bulkLookupTarget(value: unknown, scope: 'scan' | 'handoff' = 'scan'): string | null {
  if (typeof value !== 'string' || value.length > MAX_DOMAIN_INPUT_CHARACTERS) return null;
  const raw = value.trim().toLowerCase();
  if (!raw || /^\/|^[a-z][a-z\d+.-]*:\/\/[/?#]/iu.test(raw)) return null;
  try {
    const hostname = prepareLookupCollectionTarget(value).toLowerCase();
    const domain = canonicalRegistrableDomain(hostname);
    if (domain) return scope === 'handoff' ? hostname.replace(/\.$/u, '') : domain;
    // The existing candidate handoff accepts domains only.
    if (scope === 'handoff') return null;
    // No fallback to raw input. Allow only a bounded plain token or an
    // IPv6 literal already validated by the collection target parser.
    if (hostname === raw && /^[a-z0-9_.-]{1,253}$/u.test(hostname)) return hostname;
    if (hostname.includes(':') && (hostname === raw || /^\[[\da-f:.]{2,45}\]$/u.test(raw))) return hostname;
  } catch { /* A rejected URL must not escape into a query or a failed row. */ }
  return null;
}

export function previewBulkTargets(values: readonly string[], scope: 'scan' | 'handoff' = 'scan') {
  const targets = new Set<string>();
  let rejected = 0;
  for (const value of values) {
    const target = bulkLookupTarget(value, scope);
    if (target) targets.add(target);
    else rejected++;
  }
  return { targets: [...targets], rejected };
}

/** Keep URL components out of list drafts retained across console navigation.
 * A single Lookup has separate selected-URL and Incident context controls. */
export function retainedListInput(input: string, source: 'bulk' | 'lookup'): string {
  if (!URL_MARKER.test(input)) return input;
  const parsed = parseDomainInput(input);
  if (parsed.tooLarge || parsed.error) return '';
  if (source === 'lookup' && parsed.entries.length === 1 && parsed.entries[0] === input.trim()) return input;
  const { targets, rejected } = previewBulkTargets(parsed.entries, source === 'lookup' ? 'handoff' : 'scan');
  return rejected ? '' : targets.join('\n');
}

function detectDelimiter(line: string): string | null {
  const candidates = [',', ';', '\t'];
  let best: string | null = null;
  let bestCount = 0;
  for (const delimiter of candidates) {
    const count = splitDelimitedLine(line, delimiter).length - 1;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

// Distinguishes a pasted delimiter-separated query list from a headerless
// multi-column CSV, and lets Bulk skip free text that cannot be a domain, IP
// address or ASN. Server-side classifyQuery remains the authoritative
// validator when the scan runs.
export function looksLikeLookupToken(value: unknown): boolean {
  const token = String(value || '').trim();
  if (!token || /\s/.test(token)) return false;
  if (/^AS\d+$/i.test(token) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(token) || token.includes(':')) return true;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(token) ? token : `https://${token}`);
    return url.hostname.includes('.');
  } catch {
    return false;
  }
}

export function parseDomainInput(text: unknown): {
  entries: string[];
  duplicates: number;
  usedHeader: boolean;
  tooLarge: boolean;
  error?: string;
} {
  const source = String(text || '');
  if (source.length > MAX_DOMAIN_INPUT_CHARACTERS) {
    return { entries: [], duplicates: 0, usedHeader: false, tooLarge: true };
  }
  if (new TextEncoder().encode(source).byteLength > MAX_DOMAIN_INPUT_BYTES) {
    return { entries: [], duplicates: 0, usedHeader: false, tooLarge: true };
  }
  let lineCount = 1;
  let separatorCount = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '\n') lineCount += 1;
    if (character === ',' || character === ';' || character === '\t') separatorCount += 1;
    if (lineCount > MAX_DOMAIN_INPUT_LINES || separatorCount > MAX_DOMAIN_INPUT_SEPARATORS) {
      return { entries: [], duplicates: 0, usedHeader: false, tooLarge: true };
    }
  }
  const normalized = source.replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return { entries: [], duplicates: 0, usedHeader: false, tooLarge: false };

  const firstLine = lines[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  const firstCells = splitDelimitedLine(firstLine, delimiter ?? ',');
  const header = firstCells.map((cell) => cell.toLowerCase());
  const domainColIdx = header.findIndex((cell) => DOMAIN_HEADER_NAMES.includes(cell));
  const usedHeader = domainColIdx !== -1;
  const malformed = {
    entries: [], duplicates: 0, usedHeader, tooLarge: false,
    error: 'Check the list format. Use one URL per line or quote each CSV field containing a separator. Match the header columns.',
  };

  let candidates: string[];
  if (usedHeader) {
    candidates = [];
    for (const line of lines.slice(1)) {
      const cells = splitDelimitedLine(line, delimiter ?? ',', delimiter === null ? undefined : domainColIdx);
      // An unquoted delimiter in an earlier URL can shift sensitive text
      // into the domain column. Never guess the target of a ragged URL row.
      if (!cells.length || (cells.length !== firstCells.length && URL_MARKER.test(line))) return malformed;
      candidates.push(cells[domainColIdx] || '');
    }
  } else {
    const rows = lines.map((line) => splitDelimitedLine(line, detectDelimiter(line) ?? ','));
    if (rows.some(row => !row.length)) return malformed;
    const flattened = rows.flat().map((cell) => cell.trim()).filter(Boolean);
    // If every cell looks like a query, this is a pasted comma/semicolon list
    // (possibly wrapped over several lines). Otherwise retain column zero so
    // a headerless "domain,notes" CSV does not scan its notes as domains.
    candidates = lines.length === 1 || (flattened.length > 0 && flattened.every(looksLikeLookupToken))
      ? flattened
      : rows.map((cells) => cells[0] || '');
  }

  const entries: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    entries.push(value);
  }

  return { entries, duplicates, usedHeader, tooLarge: false };
}
