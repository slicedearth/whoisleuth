// Query classification - shared by both the Express server and the Netlify
// Functions so a domain/IP/ASN query is always parsed identically wherever
// this code runs. Every classified value eventually reaches a raw protocol
// call - a WHOIS TCP socket write (lib/whois.mts), a DNS query, an RDAP/
// MTA-STS fetch URL - and none of those downstream call sites re-validate
// syntax, so this is the one place responsible for rejecting anything that
// isn't actually safe to hand to them.
//
// Domains are classified to their *registrable* domain via the Public Suffix
// List (tldts). Registries only publish RDAP/WHOIS records at the registrable-
// domain level, so a lookup for `login.example.com` must query `example.com` -
// otherwise an arbitrary subdomain's RDAP 404 would be misread as "available
// to register" when the underlying registration plainly exists. Both the
// original input hostname and the resolved registrable domain are returned so
// callers can look up the latter while still showing the user what they typed.

import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { parse } from 'tldts';

import {
  classifyDomainHost,
  isValidRegistrableLabel,
  QUERY_CONTROL_CHARACTERS as CONTROL_CHAR_RE,
  queryHostCandidate,
  type DomainQuery,
} from '../packages/analysis/domain-query.mts';

type ClassifiedQueryBase = {
  inputHostname?: string;
  registrableDomain?: string;
  isSubdomain?: boolean;
};

type IpQuery = ClassifiedQueryBase & {
  type: 'ipv4' | 'ipv6';
  value: string;
};

type AsnQuery = ClassifiedQueryBase & {
  type: 'asn';
  value: string;
};

type ClassifiedQuery = IpQuery | AsnQuery | DomainQuery;

// 32-bit ASN ceiling (RFC 6793 four-octet ASNs). AS0 and AS4294967295 are
// reserved but syntactically valid; anything above is not an ASN at all.
const MAX_ASN = 4294967295;
const MAX_DIRECT_LOOKUP_TARGET_LENGTH = 1024;
const DIRECT_LOOKUP_RESERVED_SUFFIXES = new Set(['example', 'test']);
const DIRECT_LOOKUP_EXCLUDED_PUBLIC_SUFFIXES = new Set(['onion']);

// Control characters, registrable-domain labels, terminal-dot handling and
// domain classification are the shared runtime-neutral rules in
// packages/analysis/domain-query.mts. This module adds the IP-address and ASN
// branches, which use the runtime's own address parser.

// Direct CLI shorthand is deliberately narrower than normal query
// classification. classifyQuery() accepts pasted URLs and other convenient
// input forms after normalisation, while a value occupying command position
// must be unambiguously a target before it may select the networked Lookup
// command. This predicate therefore accepts only a complete hostname, literal
// IP address, or bounded ASN and never attempts to repair URL-like input.
function isDirectLookupTarget(raw: unknown): boolean {
  if (typeof raw !== 'string'
    || !raw
    || raw.length > MAX_DIRECT_LOOKUP_TARGET_LENGTH
    || raw.startsWith('-')
    || raw.trim() !== raw
    || /\s/u.test(raw)
    || CONTROL_CHAR_RE.test(raw)) {
    return false;
  }

  if (isIP(raw) !== 0) return !raw.includes('%') && !raw.startsWith('[');

  const asnMatch = raw.match(/^(?:AS)?(\d+)$/i);
  if (asnMatch) {
    const number = Number(asnMatch[1]);
    return Number.isInteger(number) && number >= 0 && number <= MAX_ASN;
  }

  if (/[\\/@:?#%\[\]]/u.test(raw) || raw.endsWith('..')) return false;
  const hostname = raw.endsWith('.') ? raw.slice(0, -1) : raw;
  if (!hostname.includes('.')) return false;
  const ascii = domainToASCII(hostname).toLowerCase();
  if (!ascii || ascii.length > 253 || !ascii.split('.').every(isValidRegistrableLabel)) return false;

  const parsed = parse(ascii);
  const publicSuffix = parsed.publicSuffix || '';
  if (DIRECT_LOOKUP_EXCLUDED_PUBLIC_SUFFIXES.has(publicSuffix)
    || publicSuffix === 'arpa'
    || publicSuffix.endsWith('.arpa')) return false;
  if (parsed.isIcann !== true && !DIRECT_LOOKUP_RESERVED_SUFFIXES.has(publicSuffix)) return false;

  try {
    return classifyQuery(raw).type === 'domain';
  } catch {
    return false;
  }
}

function classifyQuery(raw: string): ClassifiedQuery {
  // Control characters, a scheme, any path/query/fragment and the single
  // permitted terminal root dot are handled by the shared domain rules.
  const { trimmed, host: q } = queryHostCandidate(raw);

  // net.isIP is Node's own IP-address parser - stricter and more correct
  // than a hand-rolled regex (rejects out-of-range IPv4 octets, malformed
  // IPv6 groupings, etc.) and handles both families in one call.
  const ipVersion = isIP(q);
  if (ipVersion === 4) return { type: 'ipv4', value: q };
  if (ipVersion === 6) return { type: 'ipv6', value: q };

  const asnMatch = q.match(/^AS(\d+)$/i) || q.match(/^(\d+)$/);
  if (asnMatch) {
    const num = Number(asnMatch[1]);
    if (!Number.isInteger(num) || num < 0 || num > MAX_ASN) {
      throw new Error(`"${trimmed}" is not a valid ASN (must be an integer 0-${MAX_ASN}).`);
    }
    return { type: 'asn', value: `AS${num}` };
  }

  // Domain: IDNA-normalize via the WHATWG URL parser, then resolve the
  // registrable domain via the Public Suffix List, using the shared rules.
  return classifyDomainHost(trimmed, q);
}

export { classifyQuery, isDirectLookupTarget, MAX_ASN };
export type { AsnQuery, ClassifiedQuery, ClassifiedQueryBase, DomainQuery, IpQuery };
