import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { canonicalIpAddress } from '../contracts/ip-address.mts';

function validName(hostname: string, requireDot: boolean): boolean {
  return isValidAsciiHostname(hostname, { requireDot }) && !/^\d+$/u.test(hostname.slice(hostname.lastIndexOf('.') + 1));
}

// Unicode U-labels can be substantially longer than their canonical A-label
// representation (for example, decomposed combining sequences). Keep the raw
// work bound finite, then enforce DNS' 253/63-byte limits on the URL parser's
// canonical ASCII hostname below.
export const MAX_EVIDENCE_DOMAIN_INPUT_LENGTH = 1024;

/**
 * Canonicalizes a hostname supplied as source evidence without applying the
 * analyst-input conveniences in normalizeDomain. URI syntax, credentials,
 * ports, paths, queries, fragments, separators, whitespace, and controls make
 * the observation invalid rather than being silently discarded.
 */
export function normalizeEvidenceDomain(value: unknown): string {
  return normalizeEvidenceHostname(value, true);
}

/** Request hosts, unlike a capture's Case domain, may also be IP literals or single labels. */
export function normalizeRequestHost(value: unknown): string {
  if (typeof value !== 'string' || value.length > 253 || /\s/u.test(value)) return '';
  if (value.startsWith('[') && value.endsWith(']') && value.includes(':')) return canonicalIpAddress(value.slice(1, -1)) ?? '';
  return canonicalIpAddress(value) ?? normalizeEvidenceHostname(value, false);
}

export function normalizeEvidenceHostname(value: unknown, requireDot: boolean): string {
  if (typeof value !== 'string' || !value || value !== value.trim()) return '';
  if (value.length > MAX_EVIDENCE_DOMAIN_INPUT_LENGTH) return '';
  if (/[\s\x00-\x1f\x7f%@/:?#\\]/u.test(value)) return '';
  const withoutRootDot = value.endsWith('.') ? value.slice(0, -1) : value;
  if (!withoutRootDot || withoutRootDot.endsWith('.')) return '';
  let hostname = '';
  try {
    hostname = new URL(`http://${withoutRootDot}`).hostname.toLowerCase();
  } catch {
    return '';
  }
  return validName(hostname, requireDot) ? hostname : '';
}

/**
 * For bounded analyst input only. Parses through the WHATWG URL host
 * (which strips scheme/path/port/userinfo and applies IDNA/punycode so Unicode
 * and its punycode form collapse to one value), lowercases, drops a single
 * terminal root dot, and validates LDH hostname labels. Rejects IPs, ASNs,
 * whitespace/control characters, underscores, empty/overlong/hyphen-edged
 * labels, and undotted names. Returns '' for anything unusable.
 */
export function normalizeDomain(value: unknown): string {
  const raw = String(value == null ? '' : value).trim();
  if (!raw || /[\s\x00-\x1f\x7f]/u.test(raw)) return '';
  let hostname;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(raw);
    hostname = new URL(hasScheme ? raw : `http://${raw}`).hostname;
  } catch {
    return '';
  }
  hostname = hostname.toLowerCase().replace(/\.$/u, '');
  return validName(hostname, true) ? hostname : '';
}
