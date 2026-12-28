// Single plain recipient admission for manually opened drafts, not delivery validation.
const SINGLE_ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u;

export function emailRecipient(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 320 || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  const address = value.trim();
  return SINGLE_ADDRESS.test(address) ? address : null;
}

export const MAX_CONTACT_ADDRESS_LENGTH = 254;

export function normalizeContactAddress(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_CONTACT_ADDRESS_LENGTH) return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized || /[\u0000-\u0020\u007f]/u.test(normalized)) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/u.test(normalized)) {
    return null;
  }
  const [local = '', domain = ''] = normalized.split('@');
  if (!local || local.length > 64 || !domain || domain.length > 253 || !domain.includes('.')) return null;
  if (domain.split('.').some((label) => (
    !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label)
  ))) return null;
  return normalized;
}

type DraftHeaders = Readonly<{ subject: string; body: string }>;

/** A verified role address uses the configuration contract, not the narrower publication format. */
export function contactMailto(value: unknown, headers: DraftHeaders): string | null {
  return encodeDraft(normalizeContactAddress(value), headers);
}

/** Encode the recipient independently; upstream text never becomes a header. */
export function recipientMailto(value: unknown, headers?: DraftHeaders): string | null {
  return encodeDraft(emailRecipient(value), headers);
}

/** encodeURIComponent throws on a surrogate without its pair. In Unicode mode the class matches only those. */
function encodeHeader(value: string): string {
  return encodeURIComponent(value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'));
}

function encodeDraft(address: string | null, headers?: DraftHeaders): string | null {
  if (!address) return null;
  const separator = address.indexOf('@');
  const recipient = `${encodeURIComponent(address.slice(0, separator))}@${encodeURIComponent(address.slice(separator + 1))}`;
  const query = headers ? `?subject=${encodeHeader(headers.subject)}&body=${encodeHeader(headers.body)}` : '';
  return `mailto:${recipient}${query}`;
}
