// Transient structure preview of ARC header sets in one selected message. It groups ARC-Seal,
// ARC-Message-Signature and ARC-Authentication-Results by instance within each message part and
// reports what the headers claim. It never fetches keys, verifies a signature, trusts a sealer,
// infers forwarding or keeps header text: only instance numbers, counts, issue codes and
// enumerated result tokens leave this module.

export const ARC_HEADER_NAMES = Object.freeze(['arc-seal', 'arc-message-signature', 'arc-authentication-results'] as const);
type ArcHeaderName = typeof ARC_HEADER_NAMES[number];
/** RFC 8617 limits instances to 1–50, so at most 150 ARC headers per part are structurally meaningful. */
export const MAX_ARC_INSTANCE = 50;
export const MAX_ARC_HEADERS_PER_PART = MAX_ARC_INSTANCE * 3;
const MAX_TAG_TEXT = 8 * 1024;
const MAX_ARC_RESULT_CLAIMS = 16;

export type ArcHeaderInput = Readonly<{ name: string; value: string }>;
export type ArcSetState = 'complete' | 'incomplete' | 'duplicate';
export type ArcHeaderIssue = 'missing_instance' | 'unreadable_tags' | 'instance_out_of_range' | 'unsupported_algorithm';
export type ArcResultClaim = Readonly<{ method: 'spf' | 'dkim' | 'dmarc' | 'arc'; result: string }>;
export type ArcInstanceSet = Readonly<{
  instance: number; state: ArcSetState;
  counts: Readonly<{ seal: number; messageSignature: number; authenticationResults: number }>;
  /** What the ARC-Seal says about the chain before it (cv=), as reported; never verified here. */
  reportedChainValidation: 'none' | 'pass' | 'fail' | 'unrecognised' | null;
  /** Method results stated in this instance's ARC-Authentication-Results, as reported. */
  reportedResults: readonly ArcResultClaim[];
}>;
export type ArcPartStructure = Readonly<{
  part: number;
  sets: readonly ArcInstanceSet[];
  /** Instances missing between 1 and the highest instance seen. */
  missingInstances: readonly number[];
  issues: readonly Readonly<{ header: 'seal' | 'message_signature' | 'authentication_results'; issue: ArcHeaderIssue }>[];
  bounded: boolean;
}>;

const SHORT: Readonly<Record<ArcHeaderName, 'seal' | 'message_signature' | 'authentication_results'>> = Object.freeze({
  'arc-seal': 'seal', 'arc-message-signature': 'message_signature', 'arc-authentication-results': 'authentication_results',
});
const RESULTS: Readonly<Record<ArcResultClaim['method'], readonly string[]>> = Object.freeze({
  spf: ['pass', 'fail', 'softfail', 'neutral', 'none', 'temperror', 'permerror'],
  dkim: ['pass', 'fail', 'neutral', 'none', 'policy', 'temperror', 'permerror'],
  dmarc: ['pass', 'fail', 'none', 'temperror', 'permerror'],
  arc: ['pass', 'fail', 'none'],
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
  if (!/^\d{1,3}$/u.test(text)) return 'missing';
  const value = Number(text);
  return value >= 1 && value <= MAX_ARC_INSTANCE ? value : 'out_of_range';
}

/** ARC-Authentication-Results starts with i=N; the remainder is Authentication-Results syntax read only for method tokens. */
function resultClaims(value: string): ArcResultClaim[] {
  const claims: ArcResultClaim[] = [];
  for (const match of value.slice(0, MAX_TAG_TEXT).matchAll(/(?:^|[;\s])(spf|dkim|dmarc|arc)\s*=\s*([a-z]+)/giu)) {
    const method = match[1]!.toLowerCase() as ArcResultClaim['method'];
    const result = match[2]!.toLowerCase();
    if (RESULTS[method].includes(result) && claims.length < MAX_ARC_RESULT_CLAIMS) claims.push({ method, result });
  }
  return claims;
}

/** Group one part's ARC headers by instance. Header values are read here and are not part of the result. */
export function reviewArcPartStructure(part: number, headers: readonly ArcHeaderInput[]): ArcPartStructure | null {
  const arc = headers.filter(header => (ARC_HEADER_NAMES as readonly string[]).includes(header.name.toLowerCase()));
  if (!arc.length) return null;
  const bounded = arc.length > MAX_ARC_HEADERS_PER_PART;
  const issues: Array<ArcPartStructure['issues'][number]> = [];
  const byInstance = new Map<number, { seal: number; messageSignature: number; authenticationResults: number; cv: ArcInstanceSet['reportedChainValidation']; results: ArcResultClaim[] }>();
  for (const header of arc.slice(0, MAX_ARC_HEADERS_PER_PART)) {
    const name = header.name.toLowerCase() as ArcHeaderName;
    const short = SHORT[name];
    let instance: number | 'missing' | 'out_of_range';
    let parsed: Map<string, string> | null = null;
    if (name === 'arc-authentication-results') {
      instance = instanceOf(/^\s*i\s*=\s*(\d{1,3})\s*;/u.exec(header.value.slice(0, MAX_TAG_TEXT))?.[1]);
    } else {
      parsed = tags(header.value);
      if (!parsed) { issues.push({ header: short, issue: 'unreadable_tags' }); continue; }
      instance = instanceOf(parsed.get('i'));
    }
    if (instance === 'missing') { issues.push({ header: short, issue: 'missing_instance' }); continue; }
    if (instance === 'out_of_range') { issues.push({ header: short, issue: 'instance_out_of_range' }); continue; }
    if (parsed && parsed.get('a')?.toLowerCase() !== 'rsa-sha256') issues.push({ header: short, issue: 'unsupported_algorithm' });
    const entry = byInstance.get(instance) ?? { seal: 0, messageSignature: 0, authenticationResults: 0, cv: null, results: [] };
    if (name === 'arc-seal') {
      entry.seal++;
      const cv = parsed?.get('cv')?.toLowerCase();
      entry.cv = entry.seal > 1 ? entry.cv : cv === 'none' || cv === 'pass' || cv === 'fail' ? cv : 'unrecognised';
    } else if (name === 'arc-message-signature') entry.messageSignature++;
    else {
      entry.authenticationResults++;
      if (entry.authenticationResults === 1) entry.results = resultClaims(header.value);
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
    return Object.freeze({ instance, state, counts: Object.freeze(counts), reportedChainValidation: entry.seal === 1 ? entry.cv : null,
      reportedResults: Object.freeze(entry.authenticationResults === 1 ? entry.results : []) });
  });
  return Object.freeze({
    part, sets: Object.freeze(sets),
    missingInstances: Object.freeze(Array.from({ length: highest }, (_, index) => index + 1).filter(instance => !byInstance.has(instance))),
    issues: Object.freeze(issues), bounded,
  });
}

export type ArcHeaderStructure = Readonly<{ parts: readonly ArcPartStructure[]; messageParts: number; coverage: 'reviewed' | 'partial' }>;
