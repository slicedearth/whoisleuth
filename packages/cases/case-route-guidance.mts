import { ROUTE_GUIDANCE_CASE_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

// What a recipient's own reporting page asked reporters to include, copied onto
// a recorded route when it is recorded. It is the recipient's guidance as read
// on the review date, kept with its source page; it is not WHOISleuth's
// assessment and never changes the route, its freshness or the evidence.

export const MAX_CASE_ROUTE_GUIDANCE_NOTES = 3;
export const MAX_CASE_ROUTE_GUIDANCE_NOTE_LENGTH = 240;
export const MAX_CASE_ROUTE_GUIDANCE_SOURCE_LENGTH = 2_048;

export type CaseRouteGuidance = Readonly<{
  /** The recipient's own page the notes were read from. */
  sourceUrl: string;
  notes: readonly string[];
  /** Catalogue guidance recheck, independent of the contact's publication. */
  reviewAfter?: string;
}>;

const KEYS = ['sourceUrl', 'notes'] as const;
const CONTROL = /[\u0000-\u001f\u007f]/u;

function malformed(): never {
  throw new TypeError('Recorded route guidance is malformed.');
}

/**
 * Admits route guidance exactly. Guidance is refused in Case schemas before 23
 * rather than reinterpreted, and an absent value stays absent.
 */
export function readCaseRouteGuidance(raw: unknown, sourceVersion?: number | null): CaseRouteGuidance | undefined {
  if (raw === undefined) return undefined;
  if (sourceVersion != null && sourceVersion < ROUTE_GUIDANCE_CASE_SCHEMA_VERSION) {
    throw new TypeError('Recorded route guidance requires Case schema 23; no data was changed.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) malformed();
  const value = raw as Record<string, unknown>;
  const keys = Object.keys(value);
  const hasReviewAfter = Object.hasOwn(value, 'reviewAfter');
  if (keys.length !== KEYS.length + Number(hasReviewAfter) || KEYS.some((key) => !Object.hasOwn(value, key))) malformed();
  const reviewAfter = hasReviewAfter ? normalizeExplicitIsoTimestamp(value.reviewAfter) : null;
  if (hasReviewAfter && (!reviewAfter || reviewAfter !== value.reviewAfter)) malformed();
  const { sourceUrl, notes } = value;
  if (typeof sourceUrl !== 'string' || sourceUrl.length > MAX_CASE_ROUTE_GUIDANCE_SOURCE_LENGTH || CONTROL.test(sourceUrl)) malformed();
  let url: URL;
  try { url = new URL(sourceUrl); } catch { malformed(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== sourceUrl) malformed();
  if (!Array.isArray(notes) || notes.length < 1 || notes.length > MAX_CASE_ROUTE_GUIDANCE_NOTES) malformed();
  for (const note of notes) {
    if (typeof note !== 'string' || !note.trim() || note !== note.trim()
      || note.length > MAX_CASE_ROUTE_GUIDANCE_NOTE_LENGTH || CONTROL.test(note)) malformed();
  }
  if (new Set(notes).size !== notes.length) malformed();
  return Object.freeze({ sourceUrl, notes: Object.freeze([...notes as string[]]), ...(reviewAfter ? { reviewAfter } : {}) });
}

export function sameCaseRouteGuidance(left: CaseRouteGuidance | undefined, right: CaseRouteGuidance | undefined): boolean {
  if (!left || !right) return left === right;
  return left.sourceUrl === right.sourceUrl
    && left.reviewAfter === right.reviewAfter
    && left.notes.length === right.notes.length
    && left.notes.every((note, index) => note === right.notes[index]);
}
