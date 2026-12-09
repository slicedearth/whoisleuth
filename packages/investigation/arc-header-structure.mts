// Transient structure preview of ARC header sets in one selected message. It groups ARC-Seal,
// ARC-Message-Signature and ARC-Authentication-Results by instance within each message part and
// reports what the headers claim. It never fetches keys, verifies a signature, trusts a sealer,
// infers forwarding or keeps header text: only instance numbers, counts, issue codes and
// enumerated result tokens leave this module.

import { readArcAuthenticationResults } from './mail-authentication-review.mts';

export const ARC_HEADER_NAMES = Object.freeze(['arc-seal', 'arc-message-signature', 'arc-authentication-results'] as const);
type ArcHeaderName = typeof ARC_HEADER_NAMES[number];
/** RFC 8617 limits instances to 1–50, so at most 150 ARC headers per part are structurally meaningful. */
export const MAX_ARC_INSTANCE = 50;
export const MAX_ARC_HEADERS_PER_PART = MAX_ARC_INSTANCE * 3;
const MAX_TAG_TEXT = 8 * 1024;
const MAX_ARC_RESULT_CLAIMS = 16;

export type ArcHeaderInput = Readonly<{ name: string; value: string }>;
export type ArcSetState = 'complete' | 'incomplete' | 'duplicate';
export type ArcHeaderIssue = 'missing_instance' | 'unreadable_tags' | 'instance_out_of_range' | 'unsupported_algorithm' | 'unreadable_results';
export type ArcResultClaim = Readonly<{ method: 'spf' | 'dkim' | 'dmarc' | 'arc'; result: string }>;
export type ArcInstanceSet = Readonly<{
  instance: number; state: ArcSetState;
  counts: Readonly<{ seal: number; messageSignature: number; authenticationResults: number }>;
  /** What the ARC-Seal says about the chain before it (cv=), as reported; never verified here. */
  reportedChainValidation: 'none' | 'pass' | 'fail' | 'unrecognised' | null;
  /** Method results stated in this instance's ARC-Authentication-Results, as reported. */
  reportedResults: readonly ArcResultClaim[];
  /**
   * The single ARC-Authentication-Results reported more than is listed: a malformed or unreadable clause, a method,
   * method version or result outside this preview, or more results than the preview lists. Withheld values are not shown.
   */
  reportedResultsPartial: boolean;
}>;
export type ArcPartStructure = Readonly<{
  part: number;
  sets: readonly ArcInstanceSet[];
  /** Instances missing between 1 and the highest instance seen. */
  missingInstances: readonly number[];
  issues: readonly Readonly<{ header: 'seal' | 'message_signature' | 'authentication_results'; issue: ArcHeaderIssue }>[];
  /** ARC headers read but not grouped, because their instance could not be read or is outside 1–50. */
  ungrouped: number;
  bounded: boolean;
}>;

const SHORT: Readonly<Record<ArcHeaderName, 'seal' | 'message_signature' | 'authentication_results'>> = Object.freeze({
  'arc-seal': 'seal', 'arc-message-signature': 'message_signature', 'arc-authentication-results': 'authentication_results',
});
/** Parse a DKIM-style tag list; a repeated or malformed tag makes the whole list unreadable. */
function tags(value: string): Map<string, string> | null {
  if (value.length > MAX_TAG_TEXT) return null;
  const result = new Map<string, string>();
  for (const item of value.replace(/\r?\n[\t ]+/gu, ' ').split(';')) {
    if (!item.trim()) continue;
    const match = /^\s*([a-z][a-z0-9_]{0,31})\s*=\s*(.*?)\s*$/iu.exec(item);
    if (!match) return null;
    const name = match[1]!.toLowerCase();
    if (result.has(name)) return null;
    result.set(name, match[2]!);
  }
  return result;
}

function instanceOf(text: string | undefined): number | 'missing' | 'out_of_range' {
  if (text === undefined) return 'missing';
  if (!/^\d{1,9}$/u.test(text)) return 'missing';
  const value = Number(text);
  return value >= 1 && value <= MAX_ARC_INSTANCE ? value : 'out_of_range';
}

/** Group one part's ARC headers by instance. Header values are read here and are not part of the result. */
export function reviewArcPartStructure(part: number, headers: readonly ArcHeaderInput[]): ArcPartStructure | null {
  const arc = headers.filter(header => (ARC_HEADER_NAMES as readonly string[]).includes(header.name.toLowerCase()));
  if (!arc.length) return null;
  const bounded = arc.length > MAX_ARC_HEADERS_PER_PART;
  const issues: Array<ArcPartStructure['issues'][number]> = [];
  let ungrouped = 0;
  const byInstance = new Map<number, { seal: number; messageSignature: number; authenticationResults: number; cv: ArcInstanceSet['reportedChainValidation']; results: ArcResultClaim[]; partial: boolean }>();
  for (const header of arc.slice(0, MAX_ARC_HEADERS_PER_PART)) {
    const name = header.name.toLowerCase() as ArcHeaderName;
    const short = SHORT[name];
    let instance: number | 'missing' | 'out_of_range';
    let parsed: Map<string, string> | null = null;
    let results: ReturnType<typeof readArcAuthenticationResults> = null;
    if (name === 'arc-authentication-results') {
      // The shared Authentication-Results reader: quoted reasons and comments never become results. A plain instance
      // prefix is still read when the rest is not, so the header counts towards its instance without any results.
      results = readArcAuthenticationResults(header.value);
      if (!results) { issues.push({ header: short, issue: 'unreadable_tags' }); ungrouped++; continue; }
      instance = instanceOf(results.instance ?? undefined);
      if (instance !== 'missing' && instance !== 'out_of_range' && !results.resultsComplete) issues.push({ header: short, issue: 'unreadable_results' });
    } else {
      parsed = tags(header.value);
      if (!parsed) { issues.push({ header: short, issue: 'unreadable_tags' }); ungrouped++; continue; }
      instance = instanceOf(parsed.get('i'));
    }
    if (instance === 'missing') { issues.push({ header: short, issue: 'missing_instance' }); ungrouped++; continue; }
    if (instance === 'out_of_range') { issues.push({ header: short, issue: 'instance_out_of_range' }); ungrouped++; continue; }
    if (parsed && parsed.get('a')?.toLowerCase() !== 'rsa-sha256') issues.push({ header: short, issue: 'unsupported_algorithm' });
    const entry = byInstance.get(instance) ?? { seal: 0, messageSignature: 0, authenticationResults: 0, cv: null, results: [], partial: false };
    if (name === 'arc-seal') {
      entry.seal++;
      const cv = parsed?.get('cv')?.toLowerCase();
      entry.cv = entry.seal > 1 ? entry.cv : cv === 'none' || cv === 'pass' || cv === 'fail' ? cv : 'unrecognised';
    } else if (name === 'arc-message-signature') entry.messageSignature++;
    else {
      entry.authenticationResults++;
      if (entry.authenticationResults === 1) {
        const supported = (results?.claims ?? []).filter(claim => claim.methodVersion === 1);
        entry.results = supported.slice(0, MAX_ARC_RESULT_CLAIMS).map(claim => ({ method: claim.method, result: claim.result }));
        // The list stays capped and unsupported values stay withheld; the omission itself is reported.
        entry.partial = !results?.resultsComplete || results.resultsOmitted || supported.length > MAX_ARC_RESULT_CLAIMS;
      }
    }
    byInstance.set(instance, entry);
  }
  const instances = [...byInstance.keys()].sort((a, b) => a - b);
  const highest = instances.at(-1) ?? 0;
  const sets = instances.map(instance => {
    const entry = byInstance.get(instance)!;
    const counts = { seal: entry.seal, messageSignature: entry.messageSignature, authenticationResults: entry.authenticationResults };
    const values = Object.values(counts);
    const state: ArcSetState = values.some(count => count > 1) ? 'duplicate' : values.every(count => count === 1) ? 'complete' : 'incomplete';
    // A duplicate seal leaves its reported chain validation ambiguous, so none is shown.
    // Two or more result headers for one instance are ambiguous, so neither one's results are shown.
    const single = entry.authenticationResults === 1;
    return Object.freeze({ instance, state, counts: Object.freeze(counts), reportedChainValidation: entry.seal === 1 ? entry.cv : null,
      reportedResults: Object.freeze(single ? entry.results : []), reportedResultsPartial: single && entry.partial });
  });
  return Object.freeze({
    part, sets: Object.freeze(sets),
    missingInstances: Object.freeze(Array.from({ length: highest }, (_, index) => index + 1).filter(instance => !byInstance.has(instance))),
    issues: Object.freeze(issues), ungrouped, bounded,
  });
}

export type ArcHeaderStructure = Readonly<{ parts: readonly ArcPartStructure[]; messageParts: number; coverage: 'reviewed' | 'partial' }>;
