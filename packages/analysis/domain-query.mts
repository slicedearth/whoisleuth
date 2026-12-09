// Runtime-neutral domain classification shared by the query classifier and by
// readers that admit saved domain Lookups in either runtime. A domain is
// classified to its registrable domain via the Public Suffix List. IP-address
// and ASN classification stay with the runtime query classifier
// (lib/classify.mts), which applies these rules only after ruling out those
// target classes.

import { canonicalRegistrableDomain } from './registrable-domain.mts';

export type DomainQuery = {
  type: 'domain';
  value: string;
  inputHostname: string;
  registrableDomain: string;
  isSubdomain: boolean;
};

// A CR/LF here would let one query become multiple lines once it reaches
// lib/whois.mts's raw `socket.write(query + '\r\n')` - a normal URL-encoded
// query string (?q=example.com%0D%0AHELP) decodes back into literal control
// characters before the classifier ever sees them, so this has to be
// checked explicitly, before any other parsing, rather than assumed away.
export const QUERY_CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/;

// A registrable-domain label: LDH (letter/digit/hyphen), 1-63 characters, no
// leading or trailing hyphen. tldts already rejects empty labels, over-long
// labels, leading/trailing hyphens, and public-suffix-only inputs (all yield
// a null registrable domain) - but it does NOT reject underscores, so this is
// the explicit backstop that catches `foo_bar.com` and makes the full rule
// checkable in one place.
export function isValidRegistrableLabel(label: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label);
}

/**
 * Trim a query, reject control characters, and strip a scheme and any
 * path/query/fragment. A single terminal root dot (`example.com.`, the
 * fully-qualified form) is normalized away, but more than one is malformed -
 * a valid name has at most one root label.
 */
export function queryHostCandidate(raw: string): Readonly<{ trimmed: string; host: string }> {
  const trimmed = raw.trim();
  if (QUERY_CONTROL_CHARACTERS.test(trimmed)) {
    throw new Error('Query contains control characters, which are not valid in a domain, IP, or ASN.');
  }
  const withoutScheme = trimmed.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0] ?? '';
  if (withoutScheme.endsWith('..')) {
    throw new Error(`"${trimmed}" has more than one terminal dot.`);
  }
  return { trimmed, host: withoutScheme.replace(/\.$/, '') };
}

/**
 * Classify a stripped host candidate as a domain: IDNA-normalize via the
 * WHATWG URL parser (punycode-encodes an internationalized name, strips a
 * stray port), then resolve the registrable domain via the Public Suffix List.
 */
export function classifyDomainHost(trimmed: string, host: string): DomainQuery {
  let inputHostname: string;
  try {
    inputHostname = new URL(`https://${host}`).hostname.toLowerCase();
  } catch {
    inputHostname = '';
  }
  if (!inputHostname || !inputHostname.includes('.') || inputHostname.length > 253) {
    throw new Error(`"${trimmed}" is not a valid domain, IP, or ASN.`);
  }

  if (!inputHostname.split('.').every(isValidRegistrableLabel)) {
    throw new Error(`"${trimmed}" contains an invalid domain label (underscores, empty, or malformed labels are not registrable).`);
  }
  const registrableDomain = canonicalRegistrableDomain(inputHostname);
  if (!registrableDomain) {
    throw new Error(`"${trimmed}" is not a registrable domain (no public-suffix match).`);
  }

  return {
    type: 'domain',
    value: registrableDomain,
    inputHostname,
    registrableDomain,
    isSubdomain: inputHostname !== registrableDomain,
  };
}

/**
 * Classify a query as a domain with only the shared domain rules. Anything
 * that is not a registrable domain throws, including every IP literal and
 * ASN, which never yield a registrable domain.
 */
export function classifyDomainQuery(raw: string): DomainQuery {
  const { trimmed, host } = queryHostCandidate(raw);
  return classifyDomainHost(trimmed, host);
}
