// Explicit certificate watch: compare a fresh ct-search result with an earlier
// ct-search JSON output for the same keyword. The earlier file is only read;
// no state is written and no additional request is made. A registrable domain
// absent from the earlier result is "not previously listed", which is not the
// same as newly issued, newly registered or malicious.

import { normalizeCtQuery } from '../packages/analysis/ct-query.mts';
import { isValidAsciiHostname } from '../packages/contracts/domain-name.mts';
import { CliUsageError } from './errors.mts';
import { CLI_CT_SEARCH_SCHEMA, CLI_CT_SEARCH_SCHEMA_VERSION } from './formatters/json.mts';

export const MAX_PREVIOUS_CT_SEARCH_BYTES = 8 * 1024 * 1024;
const MAX_COMPARED_MATCHES = 5_000;

type JsonRecord = Record<string, unknown>;

export type PreviousCtSearch = Readonly<{
  generatedAt: string | null;
  domains: ReadonlySet<string>;
  complete: boolean;
}>;

export type CtSearchPreviousComparison = Readonly<{
  previousGeneratedAt: string | null;
  newDomains: readonly string[];
  newCount: number;
  continuingCount: number;
  noLongerListedCount: number;
  classificationComplete: boolean;
  limitation: string;
}>;

function record(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function matchDomains(document: JsonRecord): { domains: string[]; complete: boolean } {
  const matches = Array.isArray(document.matches) ? document.matches : [];
  const domains = new Set<string>();
  for (const value of matches.slice(0, MAX_COMPARED_MATCHES)) {
    const domain = record(value)?.domain;
    if (typeof domain === 'string' && isValidAsciiHostname(domain)) domains.add(domain.toLowerCase());
  }
  const complete = matches.length <= MAX_COMPARED_MATCHES && document.truncated !== true && document.workTruncated !== true;
  return { domains: [...domains].sort(), complete };
}

export function readPreviousCtSearch(raw: string, keyword: string): PreviousCtSearch {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new CliUsageError('The --previous file must contain ct-search JSON output.'); }
  const document = record(parsed);
  if (!document || document.schema !== CLI_CT_SEARCH_SCHEMA) throw new CliUsageError('The --previous file must contain ct-search JSON output.');
  if (!Number.isSafeInteger(document.version) || Number(document.version) < 1 || Number(document.version) > CLI_CT_SEARCH_SCHEMA_VERSION) {
    throw new CliUsageError('The --previous ct-search output uses an unsupported version.');
  }
  if (normalizeCtQuery(document.keyword) !== normalizeCtQuery(keyword)) {
    throw new CliUsageError('The --previous ct-search output was produced for a different keyword.');
  }
  const { domains, complete } = matchDomains(document);
  const generatedAt = typeof document.generatedAt === 'string' && Number.isFinite(Date.parse(document.generatedAt)) ? document.generatedAt : null;
  return Object.freeze({ generatedAt, domains: new Set(domains), complete });
}

export function compareCtSearchWithPrevious(previous: PreviousCtSearch, current: JsonRecord): CtSearchPreviousComparison {
  const { domains, complete } = matchDomains(current);
  const newDomains = domains.filter((domain) => !previous.domains.has(domain));
  const continuingCount = domains.length - newDomains.length;
  const classificationComplete = complete && previous.complete;
  return Object.freeze({
    previousGeneratedAt: previous.generatedAt,
    newDomains,
    newCount: newDomains.length,
    continuingCount,
    noLongerListedCount: [...previous.domains].filter((domain) => !domains.includes(domain)).length,
    classificationComplete,
    limitation: classificationComplete
      ? 'Not previously listed means absent from the earlier bounded result, not newly issued, registered or malicious.'
      : 'At least one result was truncated, so a domain marked not previously listed may have been omitted earlier, and one no longer listed may only be omitted now.',
  });
}

/** Keep only matches and certificate groups that involve a domain not previously listed. */
export function filterCtSearchToNew(document: JsonRecord, newDomains: readonly string[]): JsonRecord {
  const keep = new Set(newDomains);
  const matches = (Array.isArray(document.matches) ? document.matches : [])
    .filter((value) => keep.has(String(record(value)?.domain ?? '').toLowerCase()));
  const certificateGroups = (Array.isArray(document.certificateGroups) ? document.certificateGroups : [])
    .filter((value) => (record(value)?.domains as unknown[] | undefined)?.some((domain) => keep.has(String(domain).toLowerCase())));
  const belongsToNew = (hostname: string) => [...keep].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  const domains = (Array.isArray(document.domains) ? document.domains : [])
    .filter((value) => typeof value === 'string' && belongsToNew(value.toLowerCase()));
  return { ...document, domains, matches, certificateGroups };
}
