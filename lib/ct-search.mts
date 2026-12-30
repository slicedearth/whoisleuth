// Certificate Transparency search - finds hostnames that have ever had a
// publicly-issued TLS certificate containing a given keyword, via crt.sh's
// public JSON API. This catches lookalike domains the typosquat generator's
// fixed permutation algorithms would never guess (arbitrary misspellings,
// unrelated TLDs, subdomain tricks) - almost every phishing site gets a
// free certificate within minutes of going live, so CT logs are often the
// earliest public signal a new lookalike exists at all. Shared by the
// Express server and the Netlify Functions.

import { parse } from 'tldts';
import { setTimeout as sleep } from 'node:timers/promises';

import { normalizeCtQuery } from '../packages/analysis/ct-query.mts';
import { safeFetch, readTextCapped } from './safe-fetch.mts';
import { partialHttpRepresentation } from '../packages/analysis/http-evidence-bounds.mts';
import { whoisleuthRequestHeaders } from './outbound-identity.mts';
import { createObservation } from '../packages/evidence/observation.mts';
import { isValidAsciiHostname } from '../packages/contracts/domain-name.mts';
import { normalizeCtTimestamp } from '../packages/evidence/observation.mts';
import {
  MAX_CT_RESPONSE_CERTIFICATE_GROUPS,
  MAX_CT_RESPONSE_DOMAINS_PER_GROUP,
  MAX_CT_RESPONSE_HOSTNAMES_PER_GROUP,
  MAX_CT_RESPONSE_HOSTNAMES_PER_MATCH,
  MAX_CT_RESPONSE_RESULTS,
  MAX_CT_RESPONSE_TIMESTAMP_LENGTH,
} from '../packages/analysis/ct-response-bounds.mts';

type CtRow = Record<string, unknown>;
type CtDependencies = {
  fetcher?: typeof safeFetch;
  delay?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
};
type CtGroup = {
  hostnames: Set<string>;
  certIds: Set<string>;
  firstObservedAt: string | null;
  lastObservedAt: string | null;
  /** Validity starts of certificates whose rows published no log entry time. */
  firstValidFrom: string | null;
  lastValidFrom: string | null;
};
type CtMatch = {
  domain: string;
  hostnames: string[];
  firstObservedAt: string | null;
  lastObservedAt: string | null;
  certificateCount: number;
  /**
   * Validity-start range for certificates whose rows published no log entry
   * time. Present only when such a date exists; it never fills the log
   * observation fields above.
   */
  firstValidFrom?: string;
  lastValidFrom?: string;
};
type CtCertificateGroup = {
  certificateKey: string;
  domains: string[];
  hostnames: string[];
  observedAt: string | null;
  wildcardObserved: boolean;
};

const CRT_SH_TIMEOUT_MS = 20000;
const MAX_RESULTS = MAX_CT_RESPONSE_RESULTS;
// crt.sh's response size scales with how many certificates ever matched the
// keyword, not with MAX_RESULTS - a broad single-word keyword can have
// millions of matching certificates, and unlike the domain-homepage fetch in
// lib/availability.mts (fine to scan a truncated prefix for a text match),
// this response has to be complete, valid JSON to parse at all. Capped so a
// broad keyword fails with a clear "narrow your search" error instead of
// buffering an arbitrarily large body in memory first.
const CRT_SH_MAX_BYTES = 5 * 1024 * 1024;

// crt.sh is a free, volunteer-run service backed by a Postgres database
// that gets hammered constantly - broad search terms in particular can make
// it time out or briefly 502/503 under load, even though the same query
// often succeeds a few seconds later. Worth a couple of retries before
// giving up, rather than failing a whole search on a single transient blip.
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1500;
// Separate, smaller budget for timeouts specifically - each retry here
// already costs a full CRT_SH_TIMEOUT_MS wait (unlike the cheap ~1.5-3s
// delay before a status-code retry above), so this caps the worst case at
// two attempts (~40s) instead of stacking on top of MAX_RETRIES.
const MAX_TIMEOUT_RETRIES = 1;

const COLLECTION_ERRORS = {
  CT_TIMEOUT: [504, 'Certificate search timed out. Try a narrower keyword or try again later.'],
  CT_OVERLOADED: [503, 'Certificate search is temporarily overloaded. Try again later.'],
  CT_QUERY_TOO_BROAD: [422, 'Certificate search returned too many results. Try a narrower keyword.'],
  CT_INVALID_RESPONSE: [502, 'Certificate search returned invalid UTF-8 or an unexpected response format (expected a JSON array). Try again later.'],
  CT_UPSTREAM_ERROR: [502, 'Certificate search could not retrieve a response from its source. Try again later.'],
} as const;

export class CtCollectionError extends Error {
  readonly code: keyof typeof COLLECTION_ERRORS;
  constructor(code: keyof typeof COLLECTION_ERRORS) {
    super(COLLECTION_ERRORS[code][1]);
    this.code = code;
    this.name = 'CtCollectionError';
  }
}

/** Only this finite collection vocabulary may cross an HTTP error boundary. */
export function ctCollectionErrorResponse(error: unknown) {
  return error instanceof CtCollectionError
    ? { statusCode: COLLECTION_ERRORS[error.code][0], body: { error: COLLECTION_ERRORS[error.code][1], errorCode: error.code } }
    : null;
}

// Row-count defense: a hostile or malformed response could fit a very large
// number of tiny rows into the 5 MB byte cap and impose excessive
// iteration/set overhead after parsing. Legitimate responses under the byte
// cap stay well within this limit.
const MAX_CT_ROWS = 50_000;
// crt.sh joins SAN values with newlines. Bound the amount of per-row and
// whole-response hostname work independently of the JSON byte and row caps so
// a small number of newline-dense strings cannot drive unbounded PSL parsing,
// Set growth, or sorting before the result projection is truncated.
const MAX_CT_NAMES_PER_ROW = 1_000;
const MAX_CT_NAMES_EXAMINED = 100_000;

// Structured-match bounds.
const MAX_MATCHES = MAX_RESULTS; // 500
const MAX_HOSTNAMES_PER_MATCH = MAX_CT_RESPONSE_HOSTNAMES_PER_MATCH;
const MAX_CERTIFICATE_GROUPS = MAX_CT_RESPONSE_CERTIFICATE_GROUPS;
const MAX_DOMAINS_PER_CERTIFICATE_GROUP = MAX_CT_RESPONSE_DOMAINS_PER_GROUP;
const MAX_HOSTNAMES_PER_CERTIFICATE_GROUP = MAX_CT_RESPONSE_HOSTNAMES_PER_GROUP;

const HOSTNAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

// Maximum length for a digit-only certificate ID string before it is
// rejected as overlong. Bounds decimal crt.sh record identifiers before
// BigInt canonicalisation.
const MAX_ID_DIGITS = 32;

// Maximum length for a serial_number string before it is rejected.
const MAX_SERIAL_LENGTH = 128;

// Maximum length for an entry_timestamp string before it is rejected.
const MAX_TIMESTAMP_LENGTH = MAX_CT_RESPONSE_TIMESTAMP_LENGTH;

function normalizeHostname(raw: string): string | null {
  if (raw.length > 255) return null;
  let h = raw.trim().toLowerCase();
  if (h.startsWith('*.')) h = h.slice(2);
  return HOSTNAME_RE.test(h) && isValidAsciiHostname(h, { requireLowercase: true }) ? h : null;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return sleep(ms, undefined, signal ? { signal } : {});
}

async function fetchCrtSh(keyword: string, dependencies: CtDependencies = {}): Promise<CtRow[]> {
  dependencies.signal?.throwIfAborted();
  const fetcher = dependencies.fetcher || safeFetch;
  const wait = dependencies.delay || delay;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    dependencies.signal?.throwIfAborted();
    const controller = new AbortController();
    const signal = dependencies.signal ? AbortSignal.any([dependencies.signal, controller.signal]) : controller.signal;
    const timeout = setTimeout(() => controller.abort(), CRT_SH_TIMEOUT_MS);
    let retryDelay = 0;
    try {
      const res = await fetcher(`https://crt.sh/?q=${encodeURIComponent(keyword)}&output=json`, {
        headers: whoisleuthRequestHeaders({ Accept: 'application/json' }),
        signal,
      }, 0);
      if (res.ok && partialHttpRepresentation(res)) {
        await res.body?.cancel().catch(() => {});
        throw new CtCollectionError('CT_INVALID_RESPONSE');
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        if (RETRYABLE_STATUSES.has(res.status) && attempt < MAX_RETRIES) {
          retryDelay = RETRY_DELAY_MS * (attempt + 1);
        } else {
          throw new CtCollectionError(RETRYABLE_STATUSES.has(res.status) || res.status === 429 ? 'CT_OVERLOADED' : 'CT_UPSTREAM_ERROR');
        }
      } else {
        let text: string;
        try {
          const body = await readTextCapped(res, CRT_SH_MAX_BYTES, { fatalUtf8: true });
          signal.throwIfAborted();
          if (body.truncated) throw new CtCollectionError('CT_QUERY_TOO_BROAD');
          text = body.text;
        } catch (error) {
          // Preserve transport/deadline failures for the attempt retry below.
          if (error instanceof TypeError && !signal.aborted) {
            throw new CtCollectionError('CT_INVALID_RESPONSE');
          }
          throw error;
        }
        let data: unknown;
        try { data = JSON.parse(text); } catch { throw new CtCollectionError('CT_INVALID_RESPONSE'); }
        if (!Array.isArray(data)) throw new CtCollectionError('CT_INVALID_RESPONSE');
        if (data.length > MAX_CT_ROWS) throw new CtCollectionError('CT_QUERY_TOO_BROAD');
        return data as CtRow[];
      }
    } catch (error) {
      dependencies.signal?.throwIfAborted();
      if (!controller.signal.aborted && (!(error instanceof Error) || error.name !== 'AbortError')) throw error;
      if (attempt >= MAX_TIMEOUT_RETRIES) throw new CtCollectionError('CT_TIMEOUT');
    } finally {
      // End this attempt before delay/retry: body reads share the same deadline
      // as headers, and earlier timers cannot fire during a later attempt.
      clearTimeout(timeout);
    }
    if (retryDelay) await wait(retryDelay, dependencies.signal);
  }
  throw new CtCollectionError('CT_UPSTREAM_ERROR');
}

// ---------------------------------------------------------------------------
// Certificate identity
// ---------------------------------------------------------------------------

/**
 * crt.sh `id` identifies a certificate record. Rows with the same usable ID
 * are counted once within a registrable-domain group. When no stable
 * certificate fields exist, the row is counted as a distinct observation
 * based on its input position.
 *
 * Identity resolution (3-tier fallback):
 *   1. Usable crt.sh `id` → `id:<canonical>`
 *   2. Usable `issuer_ca_id` + `serial_number` → `issuer-serial:<ca>:<serial>`
 *   3. Row index → `row:<index>`
 *
 * All identities are namespace-prefixed so fallback forms cannot collide.
 *
 * @param {object} row - a single crt.sh JSON row
 * @param {number} index - row position in the input array
 * @returns {string}
 */
function resolveCertId(row: CtRow, index: number): string {
  const id = canonicalCertId(row.id);
  if (id !== null) return `id:${id}`;

  const issuerId = canonicalCertId(row.issuer_ca_id);
  const serial = normalizeSerial(row.serial_number);
  if (issuerId !== null && serial !== null) {
    return `issuer-serial:${issuerId}:${serial}`;
  }

  return `row:${index}`;
}

function suppliedCertificateIdentityMalformed(row: CtRow): boolean {
  const hasId = Object.hasOwn(row, 'id') && row.id !== null && row.id !== undefined;
  if (hasId) return canonicalCertId(row.id) === null;
  const hasIssuer = Object.hasOwn(row, 'issuer_ca_id') && row.issuer_ca_id !== null && row.issuer_ca_id !== undefined;
  const hasSerial = Object.hasOwn(row, 'serial_number') && row.serial_number !== null && row.serial_number !== undefined;
  return hasIssuer || hasSerial
    ? canonicalCertId(row.issuer_ca_id) === null || normalizeSerial(row.serial_number) === null
    : false;
}

/**
 * Canonicalises a crt.sh certificate ID field for use in identity comparison.
 * Accepts only safe positive integers or digit-only strings that can be
 * canonicalised without precision loss. Returns a normalised digit string
 * or null when the value is unusable.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function canonicalCertId(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return String(value);
  }

  if (typeof value === 'string') {
    if (value.length === 0 || value.length > MAX_ID_DIGITS) return null;
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    if (!/^[0-9]+$/.test(trimmed)) return null;
    // Canonicalise leading zeros via BigInt (safe for up to MAX_ID_DIGITS).
    let canonical;
    try {
      canonical = BigInt(trimmed).toString();
    } catch {
      return null;
    }
    if (canonical === '0') return null;
    return canonical;
  }

  return null;
}

/**
 * Normalises a crt.sh serial_number for use in the issuer-serial composite
 * identity. Returns null when the value is unusable.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function normalizeSerial(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > MAX_SERIAL_LENGTH) return null;
  // Reject control characters before trimming.
  if (/[\x00-\x1f\x7f]/.test(value)) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  // crt.sh serial numbers are hexadecimal.
  if (!/^[0-9a-fA-F]+$/.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

// ---------------------------------------------------------------------------
// Timestamp validation
// ---------------------------------------------------------------------------

/**
 * Validates and canonicalises a crt.sh `entry_timestamp`. Only accepts
 * strings that parse to a finite timestamp. Returns an ISO-8601 string or
 * null. CT observation timestamps are public-log metadata; they do not prove
 * registration, site activation, exact issuance time, or maliciousness.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function validateEntryTimestamp(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_TIMESTAMP_LENGTH
    ? normalizeCtTimestamp(value)
    : null;
}

// ---------------------------------------------------------------------------
// Pure summarizer
// ---------------------------------------------------------------------------

/**
 * Transforms a parsed crt.sh JSON array into a structured summary with both
 * legacy hostname list and registrable-domain-grouped provenance. Pure
 * function — no network, no side effects.
 *
 * @param {Array<object>} rows - parsed crt.sh JSON rows
 * @returns {{
 *   domains: string[],
 *   matches: Array<{
 *     domain: string,
 *     hostnames: string[],
 *     firstObservedAt: string | null,
 *     lastObservedAt: string | null,
 *     certificateCount: number
 *   }>,
 *   certificateGroups: CtCertificateGroup[],
 *   namesExamined: number,
 *   workTruncated: boolean,
 *   truncated: boolean
 * }}
 */
function summarizeCtResults(rows: unknown): { domains: string[]; matches: CtMatch[]; certificateGroups: CtCertificateGroup[]; certificateGroupsTruncated: boolean; namesExamined: number; workTruncated: boolean; rejectedRows: number; truncated: boolean } {
  if (!Array.isArray(rows)) {
    throw new Error('crt.sh returned an unexpected response format (expected a JSON array).');
  }
  if (rows.length > MAX_CT_ROWS) {
    throw new Error(`crt.sh returned too many rows (${rows.length}) - try a narrower keyword.`);
  }

  // --- Legacy domains (HOSTNAME_RE only, no tldts dependency) ---
  const legacyDomains = new Set<string>();

  // --- Structured matches ---
  // Cache public-suffix resolution because the same SANs commonly recur
  // across certificate rows.
  const registrableDomainByHostname = new Map<string, string | null>();

  // Map<registrableDomain, { hostnames: Set, certIds: Set,
  // firstObservedAt: string|null, lastObservedAt: string|null }>
  const groupMap = new Map<string, CtGroup>();
  const certificateMap = new Map<string, {
    domains: Set<string>;
    hostnames: Set<string>;
    observedAt: string | null;
    wildcardObserved: boolean;
  }>();
  let namesExamined = 0;
  let workTruncated = false;
  let rejectedRows = 0;
  // Consecutive entries can share a log timestamp. Keep only one bounded
  // value per response, including an invalid result, never a cross-query cache.
  let previousTime: string | undefined;
  let previousIso: string | null = null;

  rowLoop: for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as CtRow;
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      rejectedRows += 1;
      continue;
    }

    const missingNameFields = ![row.name_value, row.common_name]
      .some((value) => typeof value === 'string'
        && /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\u0000-\u001f\u007f-\u009f]/u.test(value));
    const malformedNameField = ['name_value', 'common_name'].some((field) => (
      Object.hasOwn(row, field) && typeof row[field] !== 'string'
    ));
    const time = row.entry_timestamp;
    const ts: string | null = typeof time === 'string' && time === previousTime ? previousIso : validateEntryTimestamp(time);
    if (typeof time === 'string' && time.length <= MAX_TIMESTAMP_LENGTH) {
      previousTime = time;
      previousIso = ts;
    }
    // A validity start is context only. Never use it as a log entry time.
    const start = ts === null ? row.not_before : undefined;
    const validityStart = ts === null ? validateEntryTimestamp(start) : null;
    const malformedTimestamp = (Object.hasOwn(row, 'entry_timestamp') && time != null && ts === null)
      || (Object.hasOwn(row, 'not_before') && start != null && validityStart === null);
    if (missingNameFields || malformedNameField || malformedTimestamp || suppliedCertificateIdentityMalformed(row)) {
      rejectedRows += 1;
    }

    const certId = resolveCertId(row, i);

    // Collect only direct string fields. Implicitly stringifying a nested
    // array or object would traverse attacker-controlled structure before any
    // hostname bound could take effect.
    const nameFields = [
      typeof row.name_value === 'string' ? row.name_value : '',
      typeof row.common_name === 'string' ? row.common_name : '',
    ];
    let certificate = certificateMap.get(certId);
    if (!certificate) {
      certificate = {
        domains: new Set<string>(),
        hostnames: new Set<string>(),
        observedAt: ts,
        wildcardObserved: false,
      };
      certificateMap.set(certId, certificate);
    } else if (ts !== null && (certificate.observedAt === null || ts > certificate.observedAt)) {
      certificate.observedAt = ts;
    }
    let rowNamesExamined = 0;
    for (const field of nameFields) {
      let offset = 0;
      while (offset <= field.length) {
        if (namesExamined >= MAX_CT_NAMES_EXAMINED) {
          workTruncated = true;
          break rowLoop;
        }
        if (rowNamesExamined >= MAX_CT_NAMES_PER_ROW) {
          workTruncated = true;
          continue rowLoop;
        }
        const newline = field.indexOf('\n', offset);
        const line = newline === -1 ? field.slice(offset) : field.slice(offset, newline);
        namesExamined += 1;
        rowNamesExamined += 1;
        const host = normalizeHostname(line);
        if (host) {
          if (line.trim().startsWith('*.')) certificate.wildcardObserved = true;

          // Legacy: always add if valid hostname.
          legacyDomains.add(host);

          // Structured: resolve registrable domain.
          let regDomain: string | null | undefined;
          if (registrableDomainByHostname.has(host)) {
            regDomain = registrableDomainByHostname.get(host);
          } else {
            regDomain = parse(host).domain || null;
            registrableDomainByHostname.set(host, regDomain);
          }
          if (regDomain) {
            certificate.hostnames.add(host);
            certificate.domains.add(regDomain);

            let group = groupMap.get(regDomain);
            if (!group) {
              group = {
                hostnames: new Set<string>(),
                certIds: new Set<string>(),
                firstObservedAt: null,
                lastObservedAt: null,
                firstValidFrom: null,
                lastValidFrom: null,
              };
              groupMap.set(regDomain, group);
            }
            group.hostnames.add(host);
            group.certIds.add(certId);
            if (ts !== null) {
              if (group.firstObservedAt === null || ts < group.firstObservedAt) {
                group.firstObservedAt = ts;
              }
              if (group.lastObservedAt === null || ts > group.lastObservedAt) {
                group.lastObservedAt = ts;
              }
            }
            if (validityStart !== null) {
              if (group.firstValidFrom === null || validityStart < group.firstValidFrom) group.firstValidFrom = validityStart;
              if (group.lastValidFrom === null || validityStart > group.lastValidFrom) group.lastValidFrom = validityStart;
            }
          }
        }
        if (newline === -1) break;
        offset = newline + 1;
      }
    }
  }

  // --- Build legacy sorted list ---
  const sortedLegacy = [...legacyDomains].sort();
  const legacyTruncated = sortedLegacy.length > MAX_RESULTS;

  // --- Build structured matches ---
  const matches: CtMatch[] = [];

  for (const [domain, group] of groupMap) {
    const sortedHostnames = [...group.hostnames].sort();

    matches.push({
      domain,
      hostnames: sortedHostnames.slice(0, MAX_HOSTNAMES_PER_MATCH),
      firstObservedAt: group.firstObservedAt,
      lastObservedAt: group.lastObservedAt,
      certificateCount: group.certIds.size,
      ...(group.firstValidFrom !== null && group.lastValidFrom !== null
        ? { firstValidFrom: group.firstValidFrom, lastValidFrom: group.lastValidFrom } : {}),
    });
  }

  // Sort matches: newest lastObservedAt first, then null timestamps to end,
  // then domain alphabetically.
  matches.sort((a, b) => {
    const aLast = a.lastObservedAt;
    const bLast = b.lastObservedAt;
    if (aLast && bLast) {
      const cmp = bLast.localeCompare(aLast);
      if (cmp !== 0) return cmp;
    } else if (aLast) {
      return -1;
    } else if (bLast) {
      return 1;
    }
    return a.domain.localeCompare(b.domain);
  });

  const certificateGroups = [...certificateMap.entries()]
    .map(([certificateKey, group]) => ({
      certificateKey: certificateKey.slice(0, 180),
      domains: [...group.domains].sort().slice(0, MAX_DOMAINS_PER_CERTIFICATE_GROUP),
      hostnames: [...group.hostnames].sort().slice(0, MAX_HOSTNAMES_PER_CERTIFICATE_GROUP),
      observedAt: group.observedAt,
      wildcardObserved: group.wildcardObserved,
      domainCount: group.domains.size,
      hostnameCount: group.hostnames.size,
    }))
    .filter((group) => group.domains.length > 0)
    .sort((left, right) => (
      right.domainCount - left.domainCount
      || right.hostnameCount - left.hostnameCount
      || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
      || left.certificateKey.localeCompare(right.certificateKey)
    ));
  const certificateGroupsTruncated = certificateGroups.length > MAX_CERTIFICATE_GROUPS
    || certificateGroups.some((group) => (
      group.domainCount > MAX_DOMAINS_PER_CERTIFICATE_GROUP
      || group.hostnameCount > MAX_HOSTNAMES_PER_CERTIFICATE_GROUP
    ));

  const matchTruncated = matches.length > MAX_MATCHES;
  const perMatchTruncated = matches.some(
    (m) => (groupMap.get(m.domain)?.hostnames.size || 0) > MAX_HOSTNAMES_PER_MATCH,
  );

  return {
    domains: sortedLegacy.slice(0, MAX_RESULTS),
    matches: matches.slice(0, MAX_MATCHES),
    certificateGroups: certificateGroups.slice(0, MAX_CERTIFICATE_GROUPS).map((group) => ({
      certificateKey: group.certificateKey,
      domains: group.domains,
      hostnames: group.hostnames,
      observedAt: group.observedAt,
      wildcardObserved: group.wildcardObserved,
    })),
    certificateGroupsTruncated,
    namesExamined,
    workTruncated,
    rejectedRows,
    truncated: rejectedRows > 0 || workTruncated || legacyTruncated || matchTruncated || perMatchTruncated,
  };
}

// ---------------------------------------------------------------------------
// Production search
// ---------------------------------------------------------------------------

async function searchCertificateTransparency(keyword: unknown, dependencies: CtDependencies = {}) {
  dependencies.signal?.throwIfAborted();
  const startedAt = Date.now();
  const trimmed = normalizeCtQuery(keyword);
  if (!trimmed) {
    return {
      domains: [], certCount: 0, truncated: false, matches: [], certificateGroups: [], certificateGroupsTruncated: false,
      namesExamined: 0, workTruncated: false, rejectedRows: 0,
      observation: createObservation({
        status: 'success', observedAt: new Date().toISOString(), source: 'certificate_transparency',
        durationMs: Date.now() - startedAt, complete: true, truncated: false,
        limitations: ['Certificate Transparency observations indicate public certificate logging, not current site activity or maliciousness.'],
        diagnostics: { certificateRows: 0, rejectedRows: 0, namesExamined: 0, workTruncated: false, matches: 0, certificateGroups: 0 },
      }),
    };
  }

  const data = await fetchCrtSh(trimmed, dependencies);
  const summary = summarizeCtResults(data);
  return {
    certCount: data.length,
    ...summary,
    observation: createObservation({
      status: summary.truncated || summary.certificateGroupsTruncated ? 'partial' : 'success',
      observedAt: new Date().toISOString(),
      source: 'certificate_transparency',
      durationMs: Date.now() - startedAt,
      complete: !summary.truncated && !summary.certificateGroupsTruncated,
      truncated: summary.truncated || summary.certificateGroupsTruncated,
      limitations: [
        'Certificate Transparency observations indicate public certificate logging, not current site activity or maliciousness.',
        ...(summary.rejectedRows ? [`${summary.rejectedRows} certificate row${summary.rejectedRows === 1 ? '' : 's'} contained rejected content; unusable rows or malformed fields were excluded, so retained results are partial.`] : []),
        ...(summary.workTruncated ? ['The response contained more hostname entries than the bounded local analysis could examine; retained results are partial.'] : []),
        ...(summary.certificateGroupsTruncated ? ['The optional certificate-group projection was capped independently of the registrable-domain result set.'] : []),
      ],
      diagnostics: { certificateRows: data.length, rejectedRows: summary.rejectedRows, namesExamined: summary.namesExamined, workTruncated: summary.workTruncated, matches: summary.matches.length, certificateGroups: summary.certificateGroups.length, certificateGroupsTruncated: summary.certificateGroupsTruncated },
    }),
  };
}

export { searchCertificateTransparency, summarizeCtResults };
