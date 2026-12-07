import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { marketCode } from './brand-customer-actions.mts';

/**
 * Compare one reported sign-in request with one independently reviewed reference for the Sign in action in one market.
 * The reference is supplied for this comparison only. Nothing from the reported request can become a trusted value.
 */
export type SignInReference = Readonly<{
  action: 'sign_in';
  market: string;
  origin: string;
  tenantId: string | null;
  applicationId: string | null;
  reviewedAt: string;
}>;
export type ReportedSignIn = Readonly<{ origin: string | null; tenantId: string | null; applicationId: string | null; tenantPlaceholder: boolean }>;
export type SignInFieldState = 'matched' | 'different' | 'not_reported' | 'not_in_reference' | 'not_compared';
export type SignInComparisonState = 'matches' | 'different_application' | 'different_tenant' | 'application_not_established' | 'different_origin' | 'not_established';
export const SIGN_IN_COMPARISON_LABELS: Readonly<Record<SignInComparisonState, string>> = Object.freeze({
  matches: 'Matches the reviewed reference',
  different_application: 'Same sign-in origin, different application',
  different_tenant: 'Same sign-in origin, different tenant',
  application_not_established: 'Same sign-in origin; application not established',
  different_origin: 'Different sign-in origin',
  not_established: 'Not established',
});
export const SIGN_IN_FIELD_LABELS: Readonly<Record<SignInFieldState, string>> = Object.freeze({
  matched: 'Matches', different: 'Different', not_reported: 'Not in the reported request',
  not_in_reference: 'Not in the reference', not_compared: 'Not compared',
});

const GUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const IDENTIFIER = /^[A-Za-z0-9._~:-]{1,160}$/u;
/** Provider routing names that select a class of accounts rather than one tenant. */
const TENANT_PLACEHOLDERS = new Set(['common', 'organizations', 'consumers']);

/** The analyst types the reference origin; the reported side reuses the origin of the link the intake already admitted. */
const MAX_ORIGIN_LENGTH = 2048;
function httpsOrigin(value: unknown, maximumLength: number): string | null {
  if (typeof value !== 'string' || value.length > maximumLength) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !normalizeDomain(url.hostname)) return null;
  return url.origin;
}
function tenant(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value.trim().toLowerCase();
  if (GUID.test(candidate)) return candidate;
  return candidate.length <= 253 && normalizeDomain(candidate) === candidate ? candidate : null;
}
function application(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value.trim();
  return GUID.test(candidate) ? candidate.toLowerCase() : IDENTIFIER.test(candidate) ? candidate : null;
}
function optional<T>(value: unknown, read: (input: unknown) => T | null, message: string): T | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = read(value);
  if (parsed === null) throw new TypeError(message);
  return parsed;
}

export function readSignInReference(raw: Readonly<Record<string, unknown>>, now: string): SignInReference {
  const origin = httpsOrigin(raw.origin, MAX_ORIGIN_LENGTH);
  if (!origin) throw new TypeError('Enter the expected sign-in origin as an HTTPS address on a public domain, without a port or credentials.');
  const reviewedAt = normalizeExplicitIsoTimestamp(raw.reviewedAt);
  const clock = normalizeExplicitIsoTimestamp(now);
  if (!reviewedAt || !clock || Date.parse(reviewedAt) > Date.parse(clock)) throw new TypeError('Choose the date this reference was reviewed. It cannot be in the future.');
  if (typeof raw.tenantId === 'string' && TENANT_PLACEHOLDERS.has(raw.tenantId.trim().toLowerCase())) {
    throw new TypeError('Enter one specific tenant, not a multi-tenant routing name, or leave it blank.');
  }
  const tenantId = optional(raw.tenantId, tenant, 'Enter the expected tenant as a GUID or domain name, or leave it blank.');
  return Object.freeze({
    action: 'sign_in', market: marketCode(raw.market), origin, tenantId,
    applicationId: optional(raw.applicationId, application, 'Enter the expected application ID using letters, digits and . _ ~ : -, or leave it blank.'),
    reviewedAt,
  });
}

/** The transient parts of one link the intake admitted: its parsed origin and canonical exact URL. */
export type AdmittedSignInLink = Readonly<{ origin: string; exactUrl: string }>;
/** Anchored at the end of the origin, so only the first path segment is read and the scan stops within 270 characters. */
const TENANT_SEGMENT = /\/([^/?#]{1,253})\/oauth2(?:[/?#]|$)/iuy;

/**
 * Read only what the reported request itself states, from the link the intake already admitted under its input bound.
 * Canonical percent-encoding can lengthen the exact URL beyond that bound, so the URL is not reparsed or rebounded here:
 * the admitted origin is revalidated as an HTTPS origin and the tenant is read from the /{tenant}/oauth2/ path segment
 * immediately after it. A multi-tenant routing name is kept as a placeholder, never as a tenant.
 */
export function readReportedSignIn(link: AdmittedSignInLink, clientId: string | null): ReportedSignIn {
  // The origin must be the admitted link's own canonical HTTPS origin, the exact prefix of its canonical URL.
  const origin = typeof link.origin === 'string' && httpsOrigin(link.origin, MAX_ORIGIN_LENGTH) === link.origin
    && typeof link.exactUrl === 'string' && link.exactUrl.startsWith(`${link.origin}/`) ? link.origin : null;
  let segment: string | null = null;
  if (origin) {
    TENANT_SEGMENT.lastIndex = origin.length;
    segment = TENANT_SEGMENT.exec(link.exactUrl)?.[1] ?? null;
  }
  const lowered = segment ? decodeSegment(segment)?.toLowerCase() ?? null : null;
  const tenantPlaceholder = Boolean(lowered && TENANT_PLACEHOLDERS.has(lowered));
  return Object.freeze({ origin, tenantId: tenantPlaceholder ? null : tenant(lowered), applicationId: application(clientId), tenantPlaceholder });
}
function decodeSegment(segment: string): string | null {
  try { return decodeURIComponent(segment); } catch { return null; }
}

function field(expected: string | null, reported: string | null): SignInFieldState {
  if (expected === null) return reported === null ? 'not_compared' : 'not_in_reference';
  if (reported === null) return 'not_reported';
  return expected === reported ? 'matched' : 'different';
}

export function compareSignInReference(reference: SignInReference, reported: ReportedSignIn) {
  const origin = field(reference.origin, reported.origin);
  const tenantState = field(reference.tenantId, reported.tenantId);
  const applicationState = field(reference.applicationId, reported.applicationId);
  let state: SignInComparisonState;
  if (origin === 'different') state = 'different_origin';
  else if (origin !== 'matched') state = 'not_established';
  else if (applicationState === 'different') state = 'different_application';
  else if (tenantState === 'different') state = 'different_tenant';
  // A match needs an application ID that both sides state; a tenant either agrees or is absent from both.
  else if (applicationState === 'matched') state = tenantState === 'matched' || tenantState === 'not_compared' ? 'matches' : 'not_established';
  else state = 'application_not_established';
  return Object.freeze({
    state, reference, reported,
    fields: Object.freeze({ origin, tenant: tenantState, application: applicationState }),
    limitations: Object.freeze([
      'The reference is the value you supplied for this market. It is not read from the reported request, a provider or a saved record, and it is not kept.',
      'Origin, tenant and application are compared exactly where both sides state them. A missing value is not a match.',
      ...(reported.tenantPlaceholder ? ['The request uses a multi-tenant routing name, so it does not state one tenant.'] : []),
      'This is not an authentication, consent or safety verdict. A match does not show that the request is legitimate or that anyone signed in.',
    ]),
  });
}

export type SignInReferenceComparison = ReturnType<typeof compareSignInReference>;
