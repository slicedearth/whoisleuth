// Pure parsers for the DNS policies used by the owned-domain posture audit.
// Kept separate from DNS/network I/O so policy edge cases can be tested with
// synthetic records and the Express/Netlify paths share identical behavior.

import { createPublicKey } from 'node:crypto';
import { isIP } from 'node:net';
import { normalizeEvidenceHostname } from '../packages/evidence/domain-name.mts';

type TagList = {
  tags: Record<string, string>;
  duplicates: string[];
  malformed: string[];
};

function joinTxtRecords(records: unknown): string[] {
  if (!Array.isArray(records)) return [];
  return records
    .map((record) => Array.isArray(record) ? record.join('') : String(record || ''))
    .map((record) => record.trim())
    .filter(Boolean);
}

function parseTagList(record: unknown): TagList {
  const tags: Record<string, string> = {};
  const duplicates: string[] = [];
  const malformed: string[] = [];

  for (const part of String(record || '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const equals = trimmed.indexOf('=');
    if (equals <= 0) {
      malformed.push(trimmed);
      continue;
    }
    const key = trimmed.slice(0, equals).trim().toLowerCase();
    const value = trimmed.slice(equals + 1).trim();
    if (!/^[a-z][a-z0-9_.-]*$/i.test(key)) {
      malformed.push(trimmed);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(tags, key)) duplicates.push(key);
    else tags[key] = value;
  }

  return { tags, duplicates, malformed };
}

export function hasSpfVersion(record: string): boolean {
  return /^v=spf1(?:\s|$)/iu.test(record);
}

function parseSpfRecords(records: unknown) {
  const allRecords = joinTxtRecords(records);
  const spfRecords = allRecords.filter(hasSpfVersion);
  const result: {
    records: string[];
    valid: boolean;
    record: string | null;
    terminalPolicy: string | null;
    redirect: string | null;
    includes: string[];
    mechanisms: { kind: 'all' | 'include' | 'other'; qualifier: '+' | '-' | '~' | '?'; includeIndex: number | null }[];
    authorizingTerms: string[];
    dnsLookupTerms: number;
    issues: string[];
  } = {
    records: spfRecords,
    valid: false,
    record: spfRecords[0] || null,
    terminalPolicy: null,
    redirect: null,
    includes: [],
    mechanisms: [],
    authorizingTerms: [],
    dnsLookupTerms: 0,
    issues: [],
  };

  if (spfRecords.length === 0) {
    result.issues.push('No SPF record was found.');
    return result;
  }
  if (spfRecords.length > 1) {
    result.issues.push('Multiple SPF records produce a permanent SPF error.');
    return result;
  }

  const record = spfRecords[0];
  if (!record) return result;
  const terms = record.split(/\s+/).slice(1).filter(Boolean);
  let invalidSyntax = false;
  const modifierNames = new Set<string>();
  const literalDomain = (value: string, label: string): boolean => {
    if (!value) {
      result.issues.push(`${label} requires a domain-spec.`);
      invalidSyntax = true;
      return false;
    }
    if (value.includes('%')) {
      result.issues.push(`${label} uses SPF macros that this bounded audit does not evaluate.`);
      return true;
    }
    const hostname = value.toLowerCase().replace(/\.$/u, '');
    if (/[^\x00-\x7f]/u.test(value) || hostname.length > 253 || !hostname.includes('.') || !hostname.split('.').every((part) => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/u.test(part))) {
      result.issues.push(`${label} has an invalid literal domain-spec.`);
      invalidSyntax = true;
      return false;
    }
    return true;
  };
  for (const term of terms) {
    const qualifier = /^[+?~-]/u.test(term) ? term[0]! : '+';
    const body = qualifier === '+' && term[0] !== '+' ? term : term.slice(1);
    const lower = body.toLowerCase();
    const modifier = body.match(/^([a-z][a-z0-9_.-]*)=(.*)$/iu);
    if (modifier) {
      const name = modifier[1]!.toLowerCase();
      const value = modifier[2]!;
      if (modifierNames.has(name)) {
        result.issues.push(`Duplicate SPF modifier: ${name}.`);
        invalidSyntax = true;
      }
      modifierNames.add(name);
      if (name === 'redirect') {
        literalDomain(value, 'The redirect modifier');
        if (qualifier !== '+') {
          result.issues.push('SPF modifiers cannot have a qualifier.');
          invalidSyntax = true;
        }
        result.authorizingTerms.push(term);
      } else if (name === 'exp') {
        literalDomain(value, 'The exp modifier');
      } else {
        result.issues.push(`The ${name} SPF modifier is not evaluated by this bounded audit.`);
      }
      continue;
    }
    if (lower === 'all') continue;
    const include = body.match(/^include:(.*)$/iu);
    if (include) {
      literalDomain(include[1]!, 'The include mechanism');
      if (qualifier !== '-') result.authorizingTerms.push(term);
      continue;
    }
    const exists = body.match(/^exists:(.*)$/iu);
    if (exists) {
      literalDomain(exists[1]!, 'The exists mechanism');
      if (qualifier !== '-') result.authorizingTerms.push(term);
      continue;
    }
    const ptr = body.match(/^ptr(?::(.*))?$/iu);
    if (ptr) {
      if (ptr[1] !== undefined) literalDomain(ptr[1], 'The ptr mechanism');
      if (qualifier !== '-') result.authorizingTerms.push(term);
      continue;
    }
    const address = body.match(/^(ip4|ip6):(.*)$/iu);
    if (address) {
      const family = address[1]!.toLowerCase() === 'ip4' ? 4 : 6;
      const [literal, prefix, ...extra] = address[2]!.split('/');
      const maximumPrefix = family === 4 ? 32 : 128;
      if (extra.length || isIP(literal || '') !== family || (prefix !== undefined && (!/^\d+$/u.test(prefix) || Number(prefix) > maximumPrefix))) {
        result.issues.push(`The ${address[1]!.toLowerCase()} mechanism has an invalid address or prefix length.`);
        invalidSyntax = true;
      }
      if (qualifier !== '-') result.authorizingTerms.push(term);
      continue;
    }
    const hostMechanism = body.match(/^(a|mx)(?::([^/]+))?(?:\/(\d+))?(?:\/\/(\d+))?$/iu);
    if (hostMechanism) {
      if (hostMechanism[2] !== undefined) literalDomain(hostMechanism[2], `The ${hostMechanism[1]!.toLowerCase()} mechanism`);
      if ((hostMechanism[3] !== undefined && Number(hostMechanism[3]) > 32)
        || (hostMechanism[4] !== undefined && Number(hostMechanism[4]) > 128)) {
        result.issues.push(`The ${hostMechanism[1]!.toLowerCase()} mechanism has an invalid prefix length.`);
        invalidSyntax = true;
      }
      if (qualifier !== '-') result.authorizingTerms.push(term);
      continue;
    }
    result.issues.push(`Unsupported or malformed SPF term: ${term}.`);
    invalidSyntax = true;
  }
  const allIndex = terms.findIndex((term) => /^[+?~-]?all$/i.test(term));
  const allTerm = allIndex === -1 ? null : terms[allIndex];
  // RFC 7208 §5.1: all terminates evaluation and disables redirect wherever it occurs.
  const reachable = allIndex === -1 ? terms : terms.slice(0, allIndex + 1);
  const redirectTerm = allIndex === -1 ? terms.find((term) => /^redirect=/i.test(term)) : undefined;
  const lookupTermRe = /^[+?~-]?(?:include:|a(?::|\/|$)|mx(?::|\/|$)|ptr(?::|$)|exists:)/i;
  result.dnsLookupTerms = reachable.filter((term) => lookupTermRe.test(term)).length + (redirectTerm ? 1 : 0);
  result.redirect = redirectTerm ? redirectTerm.slice(redirectTerm.indexOf('=') + 1) : null;
  result.includes = reachable
    .map((term) => term.match(/^[+?~-]?include:(.+)$/i)?.[1] || '')
    .filter(Boolean);
  let includeIndex = 0;
  result.mechanisms = reachable.filter(term => !/^[+?~-]?[a-z][a-z0-9_.-]*=/iu.test(term)).map(term => {
    const qualifier = (/^[+?~-]/u.test(term) ? term[0] : '+') as '+' | '-' | '~' | '?';
    const body = /^[+?~-]/u.test(term) ? term.slice(1) : term;
    const include = body.match(/^include:(.+)$/iu);
    return { kind: /^all$/iu.test(body) ? 'all' : include ? 'include' : 'other', qualifier,
      includeIndex: include ? includeIndex++ : null };
  });

  if (terms.some((term) => /^[+?~-]?ptr(?::|$)/i.test(term))) {
    result.issues.push('The deprecated ptr mechanism should not be used.');
  }
  if (result.dnsLookupTerms > 10) {
    result.issues.push('The record has more than 10 top-level DNS-querying terms.');
  }
  if (allTerm) {
    const qualifier = /^[?~-]/.test(allTerm) ? (allTerm[0] ?? '+') : '+';
    result.terminalPolicy = ({ '-': 'fail', '~': 'softfail', '?': 'neutral', '+': 'pass' } as Record<string, string>)[qualifier] || null;
    if (terms.slice(allIndex + 1).some(term => !term.includes('='))) result.issues.push('Terms after the all mechanism are unreachable.');
  } else if (result.redirect) {
    result.terminalPolicy = 'redirect';
  } else {
    result.terminalPolicy = 'none';
    result.issues.push('No all mechanism or redirect modifier defines a terminal policy.');
  }

  result.valid = !invalidSyntax;
  return result;
}

export function hasDmarcVersion(record: string): boolean {
  return /^[vV][ \t]*=[ \t]*DMARC1(?:[ \t]*;|[ \t]*$)/u.test(record);
}

function parseDmarcReportingAuthorization(record: unknown): Record<string, string> | null {
  const text = joinTxtRecords([record])[0] || '';
  if (!hasDmarcVersion(text)) return null;
  const fields = text.split(';');
  if (!fields[fields.length - 1]?.trim()) fields.pop();
  // RFC 9990 section 4 requires a complete tag list, not a version prefix.
  if (fields.some((field) => !/^[ \t]*[a-zA-Z]+[ \t]*=[ \t]*[\x20-\x3a\x3c-\x7e]+[ \t]*$/u.test(field))) return null;
  const parsed = parseTagList(text);
  return parsed.duplicates.length || parsed.malformed.length ? null : parsed.tags;
}

function parseReportingDestination(value: string): { scheme: 'mailto' | 'https'; host: string } | null {
  // Validate URI spelling before URL parsing can repair whitespace, escapes or
  // missing authority delimiters. DNS collection already bounds the input.
  if (!value || /[^a-zA-Z0-9._~:/?#\[\]@!$&'()*+,;=%-]/u.test(value) || /%(?![a-fA-F0-9]{2})/u.test(value)) return null;
  if (/^mailto:/iu.test(value)) {
    const parts = value.slice(7).split('?');
    if (parts.length > 2 || value.includes('#')) return null;
    const headers = parts[1];
    if (headers !== undefined && !headers.split('&').every((field) => /^[a-zA-Z0-9._~!$'()*+,:@%\-]*=[a-zA-Z0-9._~!$'()*+,:@%\-]*$/u.test(field))) return null;
    let address: string;
    try { address = decodeURIComponent(parts[0] || ''); } catch { return null; }
    const at = address.lastIndexOf('@');
    if (at <= 0) return null;
    const local = address.slice(0, at);
    const dotAtom = /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*$/u;
    const quoted = /^"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\[\x20-\x7e])*"$/u;
    if (!dotAtom.test(local) && !quoted.test(local)) return null;
    const domain = address.slice(at + 1);
    if (domain.startsWith('[') && domain.endsWith(']')) {
      const literal = domain.slice(1, -1);
      return isIP(literal.replace(/^IPv6:/iu, '')) ? { scheme: 'mailto', host: domain } : null;
    }
    const host = normalizeEvidenceHostname(domain, false);
    if (!host || domain.endsWith('.')) return null;
    return { scheme: 'mailto', host };
  }
  const authority = /^https:\/\/([^/?#]+)/iu.exec(value)?.[1];
  if (!authority || authority.includes('@') || value.includes('#')) return null;
  try {
    const uri = new URL(value);
    return uri.hostname && !uri.username && !uri.password && !uri.hash ? { scheme: 'https', host: uri.hostname } : null;
  } catch { return null; }
}

function parseDmarcRecords(records: unknown) {
  const allRecords = joinTxtRecords(records);
  const dmarcRecords = allRecords.filter(hasDmarcVersion);
  const result: {
    records: string[];
    valid: boolean;
    record: string | null;
    tags: Record<string, string>;
    policy: string | null;
    subdomainPolicy: string | null;
    nonexistentSubdomainPolicy: string | null;
    testMode: boolean;
    enforced: boolean;
    aggregateReporting: boolean;
    failureReporting: boolean;
    aggregateDestinations: string[];
    failureDestinations: string[];
    legacyPct: number | null;
    issues: string[];
  } = {
    records: dmarcRecords,
    valid: false,
    record: dmarcRecords[0] || null,
    tags: {},
    policy: null,
    subdomainPolicy: null,
    nonexistentSubdomainPolicy: null,
    testMode: false,
    enforced: false,
    aggregateReporting: false,
    failureReporting: false,
    aggregateDestinations: [],
    failureDestinations: [],
    legacyPct: null,
    issues: [],
  };

  if (dmarcRecords.length === 0) {
    result.issues.push('No DMARC policy record was found.');
    return result;
  }
  if (dmarcRecords.length > 1) {
    result.issues.push('Multiple DMARC policy records make policy discovery fail.');
    return result;
  }

  const parsed = parseTagList(dmarcRecords[0]);
  result.tags = parsed.tags;
  if (parsed.duplicates.length) result.issues.push(`Duplicate DMARC tag${parsed.duplicates.length === 1 ? '' : 's'}: ${parsed.duplicates.join(', ')}.`);
  if (parsed.malformed.length) result.issues.push(`Malformed DMARC field${parsed.malformed.length === 1 ? '' : 's'}: ${parsed.malformed.join(', ')}.`);

  const allowedPolicies = new Set(['none', 'quarantine', 'reject']);
  const policy = (parsed.tags.p || 'none').toLowerCase();
  const subdomainPolicy = (parsed.tags.sp || policy).toLowerCase();
  const nonexistentPolicy = (parsed.tags.np || parsed.tags.sp || policy).toLowerCase();
  if (!allowedPolicies.has(policy)) result.issues.push(`Unsupported DMARC p value: ${parsed.tags.p}.`);
  if (!allowedPolicies.has(subdomainPolicy)) result.issues.push(`Unsupported DMARC sp value: ${parsed.tags.sp}.`);
  if (!allowedPolicies.has(nonexistentPolicy)) result.issues.push(`Unsupported DMARC np value: ${parsed.tags.np}.`);
  if (parsed.tags.t && !/^[yn]$/i.test(parsed.tags.t)) result.issues.push(`Unsupported DMARC t value: ${parsed.tags.t}.`);

  if (parsed.tags.pct !== undefined) {
    const pct = Number(parsed.tags.pct);
    result.legacyPct = Number.isInteger(pct) && pct >= 0 && pct <= 100 ? pct : null;
    result.issues.push('The legacy pct tag is historic in the current DMARC specification.');
  }

  result.policy = allowedPolicies.has(policy) ? policy : null;
  result.subdomainPolicy = allowedPolicies.has(subdomainPolicy) ? subdomainPolicy : null;
  result.nonexistentSubdomainPolicy = allowedPolicies.has(nonexistentPolicy) ? nonexistentPolicy : null;
  result.testMode = /^y$/i.test(parsed.tags.t || 'n');
  // RFC 9989 section 4.7: t=y applies one level below the published policy, so reject under test still quarantines.
  result.enforced = result.policy === 'reject' || (result.policy === 'quarantine' && !result.testMode);
  result.aggregateReporting = Boolean(parsed.tags.rua);
  result.failureReporting = Boolean(parsed.tags.ruf);
  result.aggregateDestinations = (parsed.tags.rua || '').split(',').map((value) => value.trim()).filter(Boolean);
  result.failureDestinations = (parsed.tags.ruf || '').split(',').map((value) => value.trim()).filter(Boolean);
  const emptyDestination = [parsed.tags.rua, parsed.tags.ruf].some((value) => value !== undefined && value.split(',').some((destination) => !destination.trim()));
  if (emptyDestination) result.issues.push('A DMARC reporting URI list contains an empty destination.');
  result.valid = parsed.duplicates.length === 0
    && parsed.malformed.length === 0
    && !emptyDestination
    && Boolean(result.policy && result.subdomainPolicy && result.nonexistentSubdomainPolicy)
    && (!parsed.tags.t || /^[yn]$/i.test(parsed.tags.t));
  return result;
}

function parseMtaStsDnsRecords(records: unknown) {
  const allRecords = joinTxtRecords(records);
  const policyRecords = allRecords.filter((record) => /^v\s*=\s*stsv1(?:\s*;|$)/i.test(record));
  const result: { records: string[]; valid: boolean; record: string | null; id: string | null; issues: string[] } = { records: policyRecords, valid: false, record: policyRecords[0] || null, id: null, issues: [] };
  if (policyRecords.length === 0) {
    result.issues.push('No MTA-STS DNS record was found.');
    return result;
  }
  if (policyRecords.length > 1) {
    result.issues.push('Multiple MTA-STS DNS records make the policy invalid.');
    return result;
  }
  const parsed = parseTagList(policyRecords[0]);
  result.id = parsed.tags.id || null;
  if (!result.id) result.issues.push('The MTA-STS DNS record has no policy id.');
  // The generic tag reader folds names. Check the case-sensitive wire fields too.
  const [version, ...fields] = policyRecords[0]!.split(';').map(field => field.trim());
  if (version !== 'v=STSv1') result.issues.push('The MTA-STS version must be v=STSv1.');
  if (result.id && !fields.some(field => /^id=[a-zA-Z0-9]{1,32}$/u.test(field))) {
    result.issues.push('The id field must contain 1 to 32 ASCII letters or digits.');
  }
  if (parsed.duplicates.length) result.issues.push(`Duplicate MTA-STS tag${parsed.duplicates.length === 1 ? '' : 's'}: ${parsed.duplicates.join(', ')}.`);
  if (parsed.malformed.length) result.issues.push(`Malformed MTA-STS field${parsed.malformed.length === 1 ? '' : 's'}: ${parsed.malformed.join(', ')}.`);
  result.valid = result.issues.length === 0;
  return result;
}

function parseMtaStsPolicy(text: unknown) {
  const fields: Record<string, string> = {};
  const mx: string[] = [];
  const malformed: string[] = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      malformed.push(trimmed);
      continue;
    }
    const key = trimmed.slice(0, colon).trim();
    const value = trimmed.slice(colon + 1).trim();
    if (key === 'mx') mx.push(value.toLowerCase().replace(/\.+$/, ''));
    // RFC 8461 §3.2 keeps the first occurrence of non-mx fields.
    else if (!Object.hasOwn(fields, key)) fields[key] = value;
  }

  const mode = fields.mode || '';
  const maxAge = /^\d{1,10}$/u.test(fields.max_age || '') ? Number(fields.max_age) : null;
  const issues: string[] = [];
  if (fields.version !== 'STSv1') issues.push('The policy version must be STSv1.');
  if (!['enforce', 'testing', 'none'].includes(mode)) issues.push('The policy mode must be enforce, testing, or none.');
  if (maxAge === null || maxAge > 31_557_600) issues.push('The policy max_age must be an integer between 0 and 31557600 seconds.');
  if (mode !== 'none' && mx.length === 0) issues.push('An enforcing or testing policy needs at least one mx pattern.');
  if (malformed.length) issues.push(`Malformed MTA-STS policy line${malformed.length === 1 ? '' : 's'}: ${malformed.join(', ')}.`);

  return {
    valid: issues.length === 0,
    version: fields.version || null,
    mode: mode || null,
    maxAge,
    mx,
    issues,
  };
}

function parseTlsRptRecords(records: unknown) {
  const allRecords = joinTxtRecords(records);
  const policyRecords = allRecords.filter((record) => /^v=TLSRPTv1(?:[ \t]*;|$)/u.test(record));
  const result: { records: string[]; valid: boolean; record: string | null; rua: string[]; issues: string[] } = { records: policyRecords, valid: false, record: policyRecords[0] || null, rua: [], issues: [] };
  if (policyRecords.length === 0) {
    result.issues.push('No TLS-RPT policy record was found.');
    return result;
  }
  if (policyRecords.length > 1) {
    result.issues.push('Multiple TLS-RPT policy records make reporting invalid.');
    return result;
  }
  const parsed = parseTagList(policyRecords[0]);
  const destinations = (parsed.tags.rua || '').split(',').map((value) => value.trim());
  result.rua = destinations.filter(Boolean);
  if (result.rua.length === 0) result.issues.push('The TLS-RPT record has no aggregate report destination.');
  if (destinations.some((destination) => /[!,;]/u.test(destination) || !parseReportingDestination(destination))) {
    result.issues.push('TLS-RPT destinations must be complete supported mailto or HTTPS URIs; reserved reporting delimiters must be percent-encoded.');
  }
  const fields = (policyRecords[0] || '').split(';');
  if (!fields[fields.length - 1]?.trim()) fields.pop();
  if (fields.slice(1).some((field) => {
    const text = field.trim();
    return text.startsWith('rua=') ? false : !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}=[\x21-\x3a\x3c\x3e-\x7e]+$/u.test(text) || /^rua=/iu.test(text);
  })) result.issues.push('The TLS-RPT record contains an invalid field name or value.');
  if (parsed.duplicates.length) result.issues.push(`Duplicate TLS-RPT tag${parsed.duplicates.length === 1 ? '' : 's'}: ${parsed.duplicates.join(', ')}.`);
  if (parsed.malformed.length) result.issues.push(`Malformed TLS-RPT field${parsed.malformed.length === 1 ? '' : 's'}: ${parsed.malformed.join(', ')}.`);
  result.valid = result.issues.length === 0;
  return result;
}

function parseBimiRecords(records: unknown) {
  const allRecords = joinTxtRecords(records);
  const bimiRecords = allRecords.filter((record) => /^v\s*=\s*bimi1(?:\s*;|$)/i.test(record));
  const result: { records: string[]; valid: boolean; record: string | null; logo: string | null; authority: string | null; issues: string[] } = { records: bimiRecords, valid: false, record: bimiRecords[0] || null, logo: null, authority: null, issues: [] };
  if (bimiRecords.length === 0) {
    result.issues.push('No default-selector BIMI record was found.');
    return result;
  }
  if (bimiRecords.length > 1) {
    result.issues.push('Multiple BIMI records were found at the default selector.');
    return result;
  }
  const parsed = parseTagList(bimiRecords[0]);
  result.logo = parsed.tags.l || null;
  result.authority = parsed.tags.a || null;
  const declined = parsed.tags.l === '' && parsed.tags.a === '';
  if (!result.logo && !declined) result.issues.push('The BIMI record has no logo location.');
  if (result.logo && !/^https:\/\//i.test(result.logo)) result.issues.push('The BIMI logo location must use HTTPS.');
  if (result.authority && !/^https:\/\//i.test(result.authority)) result.issues.push('The BIMI authority evidence location must use HTTPS.');
  if (parsed.duplicates.length) result.issues.push(`Duplicate BIMI tag${parsed.duplicates.length === 1 ? '' : 's'}: ${parsed.duplicates.join(', ')}.`);
  if (parsed.malformed.length) result.issues.push(`Malformed BIMI field${parsed.malformed.length === 1 ? '' : 's'}: ${parsed.malformed.join(', ')}.`);
  result.valid = result.issues.length === 0;
  return result;
}

function parseDkimRecords(selector: string, records: unknown) {
  const allRecords = joinTxtRecords(records);
  const result: {
    selector: string;
    records: string[];
    valid: boolean;
    keyType: string | null;
    keyBits: number | null;
    keyParseState: 'not_checked' | 'parsed' | 'invalid';
    revoked: boolean;
    testing: boolean;
    issues: string[];
  } = {
    selector,
    records: allRecords,
    valid: false,
    keyType: null,
    keyBits: null,
    keyParseState: 'not_checked',
    revoked: false,
    testing: false,
    issues: [],
  };
  if (allRecords.length === 0) {
    result.issues.push(`No DKIM record was found for selector ${selector}.`);
    return result;
  }
  if (allRecords.length > 1) {
    result.issues.push(`Multiple TXT records were found for DKIM selector ${selector}.`);
    return result;
  }
  const parsed = parseTagList(allRecords[0]);
  const version = parsed.tags.v || 'DKIM1';
  result.keyType = (parsed.tags.k || 'rsa').toLowerCase();
  result.revoked = parsed.tags.p === '';
  result.testing = (parsed.tags.t || '').split(':').includes('y');
  if (version.toUpperCase() !== 'DKIM1') result.issues.push(`Unsupported DKIM version: ${version}.`);
  if (!Object.prototype.hasOwnProperty.call(parsed.tags, 'p')) result.issues.push('The DKIM record has no public-key p tag.');
  if (result.revoked) result.issues.push('The DKIM key is revoked (empty p tag).');
  if (
    !result.revoked
    && Object.prototype.hasOwnProperty.call(parsed.tags, 'p')
    && parsed.tags.p
  ) {
    const encodedKey = parsed.tags.p.replace(/\s+/g, '');
    if (encodedKey.length > 16_384 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedKey)) {
      result.keyParseState = 'invalid';
      result.issues.push('The DKIM public key is not bounded valid base64.');
    } else {
      try {
        const decodedKey = Buffer.from(encodedKey, 'base64');
        if (result.keyType === 'ed25519' && decodedKey.length !== 32) {
          throw new Error('Ed25519 DKIM keys use an exact 32-byte raw public key.');
        }
        const key = createPublicKey({
          key: result.keyType === 'ed25519'
            ? Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), decodedKey])
            : decodedKey,
          format: 'der',
          type: 'spki',
        });
        const actualType = key.asymmetricKeyType;
        result.keyParseState = 'parsed';
        if (actualType === 'rsa' || actualType === 'rsa-pss') {
          result.keyBits = key.asymmetricKeyDetails?.modulusLength || null;
        } else if (actualType === 'ed25519') {
          result.keyBits = 256;
        }
        if (
          (result.keyType === 'rsa' && actualType !== 'rsa' && actualType !== 'rsa-pss')
          || (result.keyType === 'ed25519' && actualType !== 'ed25519')
        ) {
          result.issues.push(`The DKIM k tag declares ${result.keyType}, but the public key is ${actualType || 'an unsupported type'}.`);
        }
      } catch {
        result.keyParseState = 'invalid';
        result.issues.push(result.keyType === 'ed25519'
          ? 'The Ed25519 DKIM public key must be exactly 32 raw bytes.'
          : 'The DKIM public key could not be parsed as SubjectPublicKeyInfo.');
      }
    }
  }
  if (!['rsa', 'ed25519'].includes(result.keyType || '')) {
    result.issues.push(`Unsupported DKIM key algorithm: ${result.keyType}.`);
  }
  if (parsed.duplicates.length) result.issues.push(`Duplicate DKIM tag${parsed.duplicates.length === 1 ? '' : 's'}: ${parsed.duplicates.join(', ')}.`);
  if (parsed.malformed.length) result.issues.push(`Malformed DKIM field${parsed.malformed.length === 1 ? '' : 's'}: ${parsed.malformed.join(', ')}.`);
  result.valid = result.issues.length === 0;
  return result;
}

export {
  joinTxtRecords,
  parseTagList,
  parseSpfRecords,
  parseDmarcRecords,
  parseDmarcReportingAuthorization,
  parseReportingDestination,
  parseMtaStsDnsRecords,
  parseMtaStsPolicy,
  parseTlsRptRecords,
  parseBimiRecords,
  parseDkimRecords,
};
