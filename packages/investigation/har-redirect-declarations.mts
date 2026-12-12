// Transient browser projection of the redirect destinations a HAR archive declares. HAR 1.2 response.redirectURL is the
// reported Location target, not proof that it was followed. Only recognised redirect statuses qualify, a relative
// destination is resolved against the source request URL, and raw headers are never read as a fallback. A later
// request with the same normalised URL is offered only as a candidate, never as a causal chain. URLs stay inside this
// computation: only request numbers, statuses and destination origins leave it, and nothing here is part of the
// versioned report, its download, a Case or the CLI output.

import { parseCredentialFreeHttpUrl } from '../evidence/lookup-target.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { MAX_INTAKE_URL_LENGTH } from '../contracts/message-intake.mts';
import { MAX_HAR_ENTRIES } from '../contracts/har-review.mts';

export const HAR_REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
export const MAX_HAR_REDIRECT_DECLARATIONS = 50;
const UNSAFE = /[\u0000-\u001f\u007f\\]/u;

/**
 * Eligible requests started strictly later, both times known, with the exact declared URL and no conflicting page
 * reference. later_exact_request: exactly one eligible request; not_established: none; ambiguous: more than one.
 * Requests excluded by those rules are not counted, so uniqueness applies to eligible requests only.
 */
export type HarLaterRequestState = 'later_exact_request' | 'not_established' | 'ambiguous';
export type HarRedirectDeclaration = Readonly<{
  /** The source request's original archive position and its recorded redirect status. */
  sequence: number;
  status: number;
  destinationOrigin: string;
  laterMatch: HarLaterRequestState;
  /** The candidate's archive position, only when laterMatch is later_exact_request. */
  laterSequence: number | null;
}>;
export type HarRedirectProjection = Readonly<{
  declarations: readonly HarRedirectDeclaration[];
  /** Readable declarations beyond the preview cap. */
  omitted: number;
  /** Redirect responses whose declared destination is missing, unreadable, unsupported or carries credentials. */
  unreadable: number;
}>;

type PageReference = string | null | undefined; // null is absent; undefined was supplied but could not be read.
type Recorded = { sequence: number; href: string; startedMs: number | null; pageref: PageReference };
type Declared = { sequence: number; status: number; destination: URL; startedMs: number | null; pageref: PageReference };

const startedMs = (value: unknown): number | null => {
  const normalised = typeof value === 'string' ? normalizeExplicitIsoTimestamp(value) : null;
  return normalised ? Date.parse(normalised) : null;
};
const pageref = (value: unknown): PageReference => value === undefined ? null
  : typeof value === 'string' && value && value.length <= 256 && !UNSAFE.test(value) ? value : undefined;
/** Fragments are not sent with a request, so normalised request identity ignores them. */
const requestHref = (url: URL) => { const copy = new URL(url.href); copy.hash = ''; return copy.href; };

function declaredDestination(raw: unknown, source: URL | null): URL | null {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_INTAKE_URL_LENGTH || raw.trim() !== raw || UNSAFE.test(raw)) return null;
  let resolved: URL;
  try { resolved = new URL(raw, source?.href); } catch { return null; }
  return parseCredentialFreeHttpUrl(resolved.href, MAX_INTAKE_URL_LENGTH);
}

/** Collects from the single admitted HAR read, one entry at a time, and projects once the read finishes. */
export function createHarRedirectCollector() {
  const recorded: Recorded[] = [];
  const declared: Declared[] = [];
  let unreadable = 0;
  return {
    /** Called for each admitted entry with its parsed request URL, or null when the URL was not admitted. */
    add(sequence: number, url: URL | null, entry: Readonly<Record<string, unknown>>, response: Readonly<Record<string, unknown>>) {
      const started = startedMs(entry.startedDateTime), page = pageref(entry.pageref);
      if (url) recorded.push({ sequence, href: requestHref(url), startedMs: started, pageref: page });
      const status = response.status;
      if (typeof status !== 'number' || !HAR_REDIRECT_STATUSES.has(status)) return;
      // An empty redirectURL is how a HAR records that no target was reported.
      if (response.redirectURL === '') return;
      const destination = declaredDestination(response.redirectURL, url);
      if (!destination) { unreadable++; return; }
      declared.push({ sequence, status, destination, startedMs: started, pageref: page });
    },
    result(): HarRedirectProjection {
      // The preview is capped before any later-request matching expands it.
      const previewed = declared.slice(0, MAX_HAR_REDIRECT_DECLARATIONS);
      const byHref = new Map<string, Recorded[]>();
      for (const item of recorded) { const list = byHref.get(item.href); if (list) list.push(item); else byHref.set(item.href, [item]); }
      const declarations = previewed.map((item): HarRedirectDeclaration => {
        const candidates = item.startedMs === null || item.pageref === undefined ? [] : (byHref.get(requestHref(item.destination)) ?? []).filter(candidate =>
          candidate.sequence !== item.sequence && candidate.startedMs !== null && candidate.startedMs > item.startedMs!
          && candidate.pageref !== undefined
          && !(item.pageref && candidate.pageref && item.pageref !== candidate.pageref));
        const laterMatch: HarLaterRequestState = candidates.length === 1 ? 'later_exact_request' : candidates.length ? 'ambiguous' : 'not_established';
        return Object.freeze({ sequence: item.sequence, status: item.status, destinationOrigin: item.destination.origin,
          laterMatch, laterSequence: laterMatch === 'later_exact_request' ? candidates[0]!.sequence : null });
      });
      return Object.freeze({ declarations: Object.freeze(declarations), omitted: Math.max(0, declared.length - previewed.length), unreadable });
    },
  };
}

const count = (value: unknown, maximum: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
function httpOrigin(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > MAX_INTAKE_URL_LENGTH) return false;
  try { const url = new URL(value); return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value; } catch { return false; }
}

/** Accept a projection posted by the worker only in its exact bounded shape; anything else is rejected. */
export function readHarRedirectProjection(value: unknown): HarRedirectProjection | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { declarations, omitted, unreadable } = value as Record<string, unknown>;
  if (!Array.isArray(declarations) || declarations.length > MAX_HAR_REDIRECT_DECLARATIONS
    || !count(omitted, MAX_HAR_ENTRIES) || !count(unreadable, MAX_HAR_ENTRIES)) return null;
  const read: HarRedirectDeclaration[] = [];
  for (const raw of declarations) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const item = raw as Record<string, unknown>;
    if (Object.keys(item).length !== 5 || !count(item.sequence, MAX_HAR_ENTRIES) || item.sequence === 0
      || typeof item.status !== 'number' || !HAR_REDIRECT_STATUSES.has(item.status) || !httpOrigin(item.destinationOrigin)
      || !['later_exact_request', 'not_established', 'ambiguous'].includes(String(item.laterMatch))) return null;
    const exact = item.laterMatch === 'later_exact_request';
    if (exact ? !count(item.laterSequence, MAX_HAR_ENTRIES) || item.laterSequence === 0 || item.laterSequence === item.sequence : item.laterSequence !== null) return null;
    read.push(Object.freeze({ sequence: item.sequence as number, status: item.status, destinationOrigin: item.destinationOrigin as string,
      laterMatch: item.laterMatch as HarLaterRequestState, laterSequence: exact ? item.laterSequence as number : null }));
  }
  return Object.freeze({ declarations: Object.freeze(read), omitted: omitted as number, unreadable: unreadable as number });
}
