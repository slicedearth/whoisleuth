import { requestJsonCapped, SMALL_JSON_RESPONSE_BYTES } from './bounded-json-response.ts';

export type PublicSessionState = 'checking' | 'authenticated' | 'anonymous' | 'unavailable';
export type PublicSessionGetter = () => PublicSessionState;

export const PUBLIC_SESSION_CONTEXT = Symbol('public-session');

export function classifyPublicSessionResponse(ok: boolean, body: unknown): PublicSessionState {
  if (!ok || !body || typeof body !== 'object' || Array.isArray(body)) return 'unavailable';
  const authenticated = (body as Record<string, unknown>).authenticated;
  if (authenticated === true) return 'authenticated';
  if (authenticated === false) return 'anonymous';
  return 'unavailable';
}
const SESSION_RESPONSE_LIMITS = { maximumBytes: SMALL_JSON_RESPONSE_BYTES, timeoutMs: 10_000 };

export async function readSessionStatus(): Promise<PublicSessionState> {
  try {
    const { response, body } = await requestJsonCapped('/api/session', { cache: 'no-store' }, SESSION_RESPONSE_LIMITS);
    return classifyPublicSessionResponse(response.ok, body);
  } catch {
    return 'unavailable';
  }
}

/** A lost or malformed reply does not tell us whether the cookie was cleared. */
export async function endSession(): Promise<PublicSessionState> {
  try {
    const { response, body } = await requestJsonCapped('/api/logout', { method: 'POST' }, SESSION_RESPONSE_LIMITS);
    if (response.ok && body && typeof body === 'object' && 'ok' in body && body.ok === true) return 'anonymous';
  } catch { /* Reconcile against session status rather than retrying the write. */ }
  return readSessionStatus();
}
