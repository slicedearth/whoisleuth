import { SORTED_JSON_V2, sha256ArtifactBytes, sha256ArtifactDigestV2 } from '../evidence/artifact-integrity.mts';
import { boundedJsonLimitsForBytes, parseBoundedJson } from '../analysis/bounded-json.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { MAIL_REPORT_SCHEMA, MAIL_REPORT_VERSION } from '../contracts/analyst-interchange.mts';
import { MAX_PROFILE_VALUES, MAX_PROFILE_VALUE_INPUTS } from '../contracts/workspace-portability.mts';
import { extractBoundedZipEntries } from './bounded-zip-extraction.mts';
import { decompressBoundedGzip } from './bounded-gzip.mts';
import { neutralizeUnsafeRetainedText } from './retained-text.mts';
import { canonicalIpAddress } from '../contracts/ip-address.mts';

export { MAIL_REPORT_SCHEMA, MAIL_REPORT_VERSION } from '../contracts/analyst-interchange.mts';

export const MAX_MAIL_REPORT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_MAIL_REPORT_EXPANDED_BYTES = 20 * 1024 * 1024;
export const MAX_MAIL_REPORT_ARCHIVE_ENTRIES = 32;
export const MAX_MAIL_REPORT_INPUT_FILES = 16;
export const MAX_MAIL_REPORT_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_MAIL_REPORT_REVIEW_REPORTS = MAX_MAIL_REPORT_INPUT_FILES * MAX_MAIL_REPORT_ARCHIVE_ENTRIES;
export const MAX_MAIL_REPORT_REVIEW_SOURCE_BYTES = MAX_MAIL_REPORT_EXPANDED_BYTES;
export const MAX_DMARC_RECORDS = 50_000;
export const MAX_TLS_POLICIES = 10_000;
export const MAX_TLS_FAILURE_DETAILS = 10_000;
export const MAX_TLS_MX_HOSTS = 10_000;
/** Retained TLS-RPT result-type labels are cut to this many characters, so a label of this length may be shortened. */
const MAX_TLS_FAILURE_TYPE_LABEL = 100;
const MAX_MAIL_REPORT_JSON_CONTAINER_ITEMS = 100_000;

export type MailInputCoverage = Readonly<{ supplied: number; inspected: number; retained: number; rejected: number }>;
type MailContainer = Readonly<{ format: 'plain' | 'gzip' | 'zip'; entries: MailInputCoverage }>;
type MailSource = Readonly<{
  name: string; bytes: number; digestSha256: string; container: MailContainer;
  /**
   * SHA-256 of the admitted report content with formatting removed: XML element
   * names, sorted attributes and exact character data, independent only of legal
   * tag spelling and whitespace between elements, or canonical JSON. Absent when
   * the XML cannot be tokenised for
   * comparison, which leaves the copy incomparable. It lets a resent copy be
   * recognised without keeping the raw content, and covers fields the review does
   * not otherwise retain, such as published policies.
   */
  contentDigestSha256?: string;
}>;

export type DmarcAggregateRecord = Readonly<{
  sourceIp: string | null;
  count: number;
  disposition: string | null;
  dkim: string | null;
  spf: string | null;
  headerFrom: string | null;
}>;

export type DmarcAggregateReport = Readonly<{
  kind: 'dmarc';
  source: MailSource;
  organization: string | null;
  reportId: string | null;
  domain: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  totalMessages: number;
  records: readonly DmarcAggregateRecord[];
  recordCoverage: MailInputCoverage;
  truncated: boolean;
}>;

export type TlsAggregatePolicy = Readonly<{
  policyType: string | null;
  policyDomain: string | null;
  mxHosts: readonly string[];
  successfulSessions: number;
  failedSessions: number;
  failureTypes: readonly Readonly<{ type: string; count: number }>[];
  failureDetailCoverage: MailInputCoverage;
  mxHostCoverage: MailInputCoverage;
}>;

export type TlsAggregateReport = Readonly<{
  kind: 'tls-rpt';
  source: MailSource;
  organization: string | null;
  reportId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  policies: readonly TlsAggregatePolicy[];
  policyCoverage: MailInputCoverage;
  successfulSessions: number;
  failedSessions: number;
  truncated: boolean;
}>;

type ReviewedMailReport = DmarcAggregateReport | TlsAggregateReport;
/** Tab-only identity digests, needed only when a display label lost information. */
type ComparisonKeys = Readonly<{ scope?: string; id?: string }>;
export type ParsedMailReport = ReviewedMailReport & Readonly<{ comparisonKeys?: ComparisonKeys }>;

/**
 * Reports that share one reporter, report ID, period and scope. Equivalent
 * complete copies are counted once; differing or truncated copies cannot be
 * reconciled, so none of them is counted and no copy is chosen.
 */
export type MailReportRetransmission = Readonly<{
  kind: ParsedMailReport['kind'];
  organization: string;
  reportId: string;
  periodStart: string | null;
  periodEnd: string | null;
  scope: readonly string[];
  state: 'equivalent' | 'conflicting' | 'incomparable';
  sourceDigests: readonly string[];
}>;

export type MailReportReview = Readonly<{
  schema: typeof MAIL_REPORT_SCHEMA;
  version: typeof MAIL_REPORT_VERSION;
  generatedAt: string;
  reports: readonly ReviewedMailReport[];
  retransmissions: readonly MailReportRetransmission[];
  summary: Readonly<{
    dmarcReports: number;
    tlsReports: number;
    dmarcMessages: number;
    dmarcDkimPass: number;
    dmarcSpfPass: number;
    dmarcBothFailed: number;
    tlsSuccessfulSessions: number;
    tlsFailedSessions: number;
    truncatedReports: number;
    /** Equivalent copies left out of the totals because the report is already counted. */
    equivalentCopies: number;
    /** Reports in a conflicting or incomparable identity group, none of which is counted. */
    uncountedReports: number;
    /** Pairs of counted reports from one reporter and scope whose periods overlap. */
    overlappingReportPairs: number;
  }>;
  profileScope: Readonly<{
    state: 'complete' | 'partial' | 'unscoped';
    officialDomains: readonly string[];
    outsideScopeDomains: readonly string[];
    unresolvedScopeDomains: readonly string[];
    coverage: MailInputCoverage;
  }>;
  limitations: readonly string[];
  integrity: Readonly<{ algorithm: 'SHA-256'; canonicalization: typeof SORTED_JSON_V2; digestSha256: string }>;
}>;

type ExpandedFile = Readonly<{ name: string; bytes: Uint8Array; container: MailContainer }>;
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function gunzipBounded(bytes: Uint8Array): Uint8Array {
  return decompressBoundedGzip(bytes, {
    maximumOutputBytes: MAX_MAIL_REPORT_EXPANDED_BYTES,
    exceededMessage: 'Expanded mail report exceeds the decompression limit.',
    invalidMessage: 'The gzip mail report could not be safely decompressed.',
    emptyMessage: 'The gzip mail report was empty.',
  });
}

function safeArchivePath(value: string): boolean {
  if (!value || value.length > 512 || value.startsWith('/') || value.includes('\\') || CONTROL_RE.test(value)) return false;
  const segments = (value.endsWith('/') ? value.slice(0, -1) : value).split('/');
  return !segments.some((segment) => !segment || segment === '.' || segment === '..' || ['__proto__', 'prototype', 'constructor'].includes(segment));
}

function unpackArchive(bytes: Uint8Array): ExpandedFile[] {
  let entries = 0;
  let declaredBytes = 0;
  const seen = new Set<string>();
  let unpacked: ReadonlyMap<string, Uint8Array>;
  try {
    unpacked = extractBoundedZipEntries(bytes, {
      inspect(file) {
        entries += 1;
        if (entries > MAX_MAIL_REPORT_ARCHIVE_ENTRIES) throw new Error(`Mail report archives are limited to ${MAX_MAIL_REPORT_ARCHIVE_ENTRIES} entries.`);
        if (!safeArchivePath(file.name)) throw new Error('The mail report archive contains an unsafe path.');
        const key = file.name.toLowerCase();
        if (seen.has(key)) throw new Error('The mail report archive repeats an entry path.');
        seen.add(key);
        if (!Number.isSafeInteger(file.originalSize) || file.originalSize < 0) throw new Error('The mail report archive contains invalid size metadata.');
        declaredBytes += file.originalSize;
        if (declaredBytes > MAX_MAIL_REPORT_EXPANDED_BYTES) throw new Error('Expanded mail reports exceed the decompression limit.');
        return {
          key,
          selected: !file.name.endsWith('/') && /\.(?:xml|json)$/i.test(file.name),
          maximumBytes: MAX_MAIL_REPORT_EXPANDED_BYTES,
          exceededMessage: 'Expanded mail report exceeds the decompression limit.',
        };
      },
      keyForName: (name) => name.toLowerCase(),
      maximumEntries: MAX_MAIL_REPORT_ARCHIVE_ENTRIES,
      maximumSelectedBytes: MAX_MAIL_REPORT_EXPANDED_BYTES,
      selectedBytesExceededMessage: 'Expanded mail reports exceed the decompression limit.',
      metadataMismatchMessage: 'The mail report archive contains inconsistent ZIP metadata.',
    }).files;
  } catch (cause) {
    if (cause instanceof Error && /limited|unsafe|repeats|invalid|inconsistent|exceed/.test(cause.message)) throw cause;
    throw new Error('The ZIP mail report archive could not be safely decompressed.');
  }
  const container: MailContainer = { format: 'zip', entries: { supplied: entries, inspected: entries, retained: unpacked.size, rejected: 0 } };
  const output = [...unpacked].map(([name, value]) => ({ name, bytes: value, container }));
  if (!output.length) throw new Error('The ZIP archive did not contain any XML or JSON mail reports.');
  return output;
}

function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2] ?? -1) && [0x04, 0x06, 0x08].includes(bytes[3] ?? -1);
}

function looksLikeGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function expandMailReportFile(name: string, input: Uint8Array): ExpandedFile[] {
  if (!(input instanceof Uint8Array) || input.byteLength < 1 || input.byteLength > MAX_MAIL_REPORT_FILE_BYTES) {
    throw new TypeError(`Mail report files must be between 1 byte and ${MAX_MAIL_REPORT_FILE_BYTES} bytes.`);
  }
  if (looksLikeZip(input)) return unpackArchive(input);
  const entries = { supplied: 1, inspected: 1, retained: 1, rejected: 0 };
  if (looksLikeGzip(input)) return [{ name: name.replace(/\.gz$/i, '') || 'report', bytes: gunzipBounded(input), container: { format: 'gzip', entries } }];
  return [{ name: name.slice(0, 180) || 'report', bytes: input.slice(), container: { format: 'plain', entries } }];
}

const XML_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** Interpret character references once. An escaped ampersand cannot introduce a second reference. */
function decodeXml(value: string): string {
  return value.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-fA-F]+);|&/gu, (_match, reference?: string) => {
    if (reference && reference[0] !== '#') return XML_ENTITIES[reference]!;
    if (reference) {
      const point = reference[1] === 'x' ? Number.parseInt(reference.slice(2), 16) : Number(reference.slice(1));
      if (point === 9 || point === 10 || point === 13 || (point >= 0x20 && point <= 0xd7ff)
        || (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff)) return String.fromCodePoint(point);
    }
    throw new TypeError('DMARC XML contains an invalid or undeclared character reference.');
  });
}

function removeXmlMarkup(value: string, boundary = ' '): string {
  let output = '';
  let insideMarkup = false;
  let quote: string | null = null;
  for (const character of value) {
    if (insideMarkup) {
      // A quoted attribute value may contain '>' without ending the tag.
      if (quote) { if (character === quote) quote = null; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === '>') { insideMarkup = false; output += boundary; }
      continue;
    }
    if (character === '<') {
      insideMarkup = true;
      output += boundary;
    } else {
      output += character;
    }
  }
  return output;
}

function cleanText(value: unknown, maximum = 300): string | null {
  if (typeof value !== 'string') return null;
  const normalized = neutralizeUnsafeRetainedText(value).replace(/\s+/g, ' ').trim().slice(0, maximum);
  return normalized || null;
}

function lexicalXmlElements(xml: string): string {
  let elements = xml.startsWith('\ufeff') ? xml.slice(1) : xml;
  if (elements.startsWith('<?xml')) {
    const declaration = /^<\?xml[\t\n\r ]+version[\t\n\r ]*=[\t\n\r ]*(["'])1\.[01]\1(?:[\t\n\r ]+encoding[\t\n\r ]*=[\t\n\r ]*(["'])[Uu][Tt][Ff]-8\2)?(?:[\t\n\r ]+standalone[\t\n\r ]*=[\t\n\r ]*(["'])(?:yes|no)\3)?[\t\n\r ]*\?>/u.exec(elements);
    if (!declaration) throw new TypeError('DMARC XML declaration is malformed.');
    elements = elements.slice(declaration[0].length);
  }
  if (/<!--|<!\[CDATA\[|<\?/u.test(elements)) {
    throw new TypeError('DMARC XML comments, CDATA, and processing instructions are not accepted.');
  }
  if (/<!/u.test(elements)) throw new TypeError('DMARC XML declarations are not accepted.');
  return elements;
}

const XML_NAME = '[A-Za-z_][\\w.:-]*';
const XML_TAG_RE = new RegExp(`<(\\/?)(${XML_NAME})((?:[\\t\\n\\r ]+${XML_NAME}[\\t\\n\\r ]*=[\\t\\n\\r ]*(?:"[^"<]*"|'[^'<]*'))*)[\\t\\n\\r ]*(\\/?)>`, 'gy');
const XML_ATTRIBUTE_RE = new RegExp(`(${XML_NAME})[\\t\\n\\r ]*=[\\t\\n\\r ]*(?:"([^"<]*)"|'([^'<]*)')`, 'g');
// Only these standard containers have structural indentation. In extension or
// mixed content, even a single space between children can change the text.
const DMARC_CONTAINERS = new Set(['feedback', 'report_metadata', 'date_range', 'policy_published', 'record',
  'row', 'policy_evaluated', 'reason', 'identifiers', 'auth_results', 'dkim', 'spf']);
const MAX_DMARC_COMPARISON_DEPTH = 64;

/**
 * The admitted XML element content, independent of legal tag formatting only:
 * whitespace inside tags, indentation in DMARC containers, attribute order
 * and quote characters, and self-closing spelling. Character data and attribute
 * values are kept exactly as written, entity references included, so two copies
 * whose text could differ are never made equal; such copies are withheld as
 * conflicting instead. Anything the tokenizer does not recognise yields null, so
 * the copy is left incomparable rather than called equivalent.
 */
function canonicalXmlContent(xml: string): string | null {
  const tokens: string[] = [];
  const stack: Array<{ name: string; structural: boolean; preserve: boolean; children: boolean; text: boolean }> = [];
  let rootPrefix: string | undefined;
  let offset = 0;
  while (offset < xml.length) {
    const next = xml.indexOf('<', offset);
    const text = xml.slice(offset, next < 0 ? xml.length : next);
    const parent = stack.at(-1);
    if (text) {
      if (/[^\t\n\r ]/u.test(text)) {
        if (!parent || (parent.structural && parent.children)) return null;
        parent.text = true;
        tokens.push(JSON.stringify(['t', text]));
      } else if (parent && (parent.preserve || !parent.structural || (!parent.children && xml.startsWith('</', next)))) {
        tokens.push(JSON.stringify(['t', text]));
      }
    }
    if (next < 0) break;
    XML_TAG_RE.lastIndex = next;
    const match = XML_TAG_RE.exec(xml);
    if (!match) return null;
    const [, closing, name = '', rawAttributes = '', selfClosing] = match;
    if (closing) {
      if (rawAttributes || selfClosing || stack.pop()?.name !== name) return null;
      tokens.push(JSON.stringify(['c', name]));
    } else {
      if (stack.length >= MAX_DMARC_COMPARISON_DEPTH || (!parent && rootPrefix !== undefined)) return null;
      if (parent) {
        if (parent.structural && parent.text) return null;
        parent.children = true;
      }
      const attributes = [...rawAttributes.matchAll(XML_ATTRIBUTE_RE)]
        .map((attribute) => [attribute[1]!, attribute[2] ?? attribute[3] ?? ''] as const)
        .sort(([left], [right]) => (left! < right! ? -1 : left! > right! ? 1 : 0));
      if (attributes.some(([key], i) => i > 0 && key === attributes[i - 1]?.[0])) return null;
      tokens.push(JSON.stringify(['o', name, attributes]));
      if (selfClosing) tokens.push(JSON.stringify(['c', name]));
      const prefix = name.slice(0, name.lastIndexOf(':') + 1);
      rootPrefix ??= prefix;
      if (!selfClosing) {
        const space = attributes.find(([key]) => key === 'xml:space')?.[1];
        // Unrecognised spellings retain whitespace conservatively.
        const preserve = space === undefined ? parent?.preserve ?? false : space !== 'default';
        const rebound = parent && attributes.some(([key]) => key === (prefix ? `xmlns:${prefix.slice(0, -1)}` : 'xmlns'));
        const localName = name.slice(prefix.length);
        const structural = prefix === rootPrefix && !rebound && (parent ? parent.structural : localName === 'feedback') && DMARC_CONTAINERS.has(localName);
        stack.push({ name, structural, preserve, children: false, text: false });
      }
    }
    offset = XML_TAG_RE.lastIndex;
  }
  return stack.length || rootPrefix === undefined ? null : `[${tokens.join(',')}]`;
}

type XmlBlock = Readonly<{ xml: string; namespace: string | null; bindings: ReadonlyMap<string, string> }>;

/** Direct children only, in the report's namespace. Extension fields cannot stand in for standard evidence. */
function xmlBlocks(parent: XmlBlock, tag: string, maximum: number, counted?: () => void): XmlBlock[] {
  const { xml } = parent;
  const expression = new RegExp(XML_TAG_RE);
  const values: XmlBlock[] = [], stack: string[] = [];
  let child: Omit<XmlBlock, 'xml'> & { start: number } | null = null;
  let roots = 0, offset = 0;
  const malformed = () => new TypeError('DMARC XML elements must be balanced and use bounded markup.');
  function retain(value: NonNullable<typeof child>, end: number) {
    counted?.();
    if (values.length < maximum) values.push({ xml: xml.slice(value.start, end), namespace: value.namespace, bindings: value.bindings });
  }
  for (let at = xml.indexOf('<'); at !== -1; at = xml.indexOf('<', expression.lastIndex)) {
    expression.lastIndex = at;
    const match = expression.exec(xml);
    if (!match) throw malformed();
    if (parent.namespace === null && !stack.length && xml.slice(offset, at).trim()) throw malformed();
    offset = expression.lastIndex;
    const [, closing, name = '', attributes = '', selfClosing] = match;
    if (closing) {
      if (attributes || selfClosing || stack.pop() !== name) throw malformed();
      if (!stack.length && child) { retain(child, at); child = null; }
      continue;
    }
    if (stack.length >= MAX_DMARC_COMPARISON_DEPTH) throw malformed();
    if (parent.namespace === null && !stack.length && ++roots > 1) throw new TypeError('DMARC XML must have one feedback root.');
    if (!stack.length && name.slice(name.lastIndexOf(':') + 1) === tag) {
      let bindings = parent.bindings;
      const declarations = [...attributes.matchAll(XML_ATTRIBUTE_RE)].filter(row => row[1] === 'xmlns' || row[1]?.startsWith('xmlns:'));
      if (declarations.length) {
        const next = new Map(bindings), seen = new Set<string>();
        for (const [, key = '', double, single] of declarations) {
          if (seen.has(key)) throw malformed();
          seen.add(key);
          next.set(key === 'xmlns' ? '' : key.slice(6), decodeXml(double ?? single ?? ''));
        }
        bindings = next;
      }
      const prefix = name.includes(':') ? name.split(':', 1)[0]! : '';
      const namespace = bindings.get(prefix) ?? (prefix ? null : '');
      if (namespace !== null && (parent.namespace === null || namespace === parent.namespace)) {
        const start = expression.lastIndex;
        const scoped = { namespace, bindings, start };
        if (selfClosing) retain(scoped, start); else child = scoped;
      }
    }
    if (!selfClosing) stack.push(name);
  }
  if (stack.length || (parent.namespace === null && xml.slice(offset).trim())) throw malformed();
  return values;
}

function singletonXmlBlock(xml: XmlBlock, tag: string, label: string): XmlBlock {
  const blocks = xmlBlocks(xml, tag, 2);
  if (blocks.length > 1) throw new TypeError(`${label} must appear at most once.`);
  return blocks[0] ?? { ...xml, xml: '' };
}

function requiredSingletonXmlBlock(xml: XmlBlock, tag: string, label: string): XmlBlock {
  const block = singletonXmlBlock(xml, tag, label);
  if (!block.xml.trim()) throw new TypeError(`${label} must appear once with content.`);
  return block;
}

function singletonXmlValue(xml: XmlBlock, tag: string, label: string, maximum = 300): string | null {
  const contents = singletonXmlBlock(xml, tag, label).xml;
  if (contents.includes('<')) return null;
  return cleanText(decodeXml(contents).replace(/[<>]/gu, ' '), maximum);
}

type IdentityLabel = Readonly<{ exact: string | null; label: string | null }>;

function xmlIdentity(xml: XmlBlock, tag: string, label: string, maximum: number): IdentityLabel {
  const block = singletonXmlBlock(xml, tag, label).xml.replace(/\r\n?/gu, '\n');
  if (tag !== 'org_name' && block.includes('<')) return { exact: null, label: null };
  const exact = decodeXml(removeXmlMarkup(block, ''));
  return { exact: exact.trim() ? exact : null, label: cleanText(exact.replace(/[<>]/gu, ' '), maximum) };
}

function jsonIdentity(value: unknown, maximum: number): IdentityLabel {
  const exact = typeof value === 'string' && value.trim() ? value : null;
  return { exact, label: cleanText(exact, maximum) };
}

async function mailIdentity(kind: ReviewedMailReport['kind'], org: IdentityLabel, id: IdentityLabel, domains: readonly IdentityLabel[]) {
  const keys: { scope?: string; id?: string } = {};
  if (org.exact !== org.label || domains.some((domain) => domain.exact?.toLowerCase() !== domain.label?.toLowerCase())) {
    const exactDomains = [...new Set(domains.flatMap((domain) => domain.exact ? [domain.exact.toLowerCase()] : []))].sort();
    keys.scope = await sha256ArtifactDigestV2([kind, org.exact, exactDomains]);
  }
  if (id.exact !== id.label) keys.id = await sha256ArtifactDigestV2(id.exact);
  return {
    organization: org.label ?? (org.exact ? '(not displayable)' : null),
    reportId: id.label ?? (id.exact ? '(not displayable)' : null),
    ...(keys.id || keys.scope ? { comparisonKeys: keys } : {}),
  };
}

function boundedCount(value: unknown, label: string): number {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d{1,10}$/u.test(value.trim())
      ? Number(value.trim())
      : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 1_000_000_000) {
    throw new TypeError(`${label} must be an integer from 0 to 1000000000.`);
  }
  return parsed;
}

function authenticationResult(value: unknown, label: string): 'pass' | 'fail' {
  const normalized = cleanText(value, 20)?.toLowerCase();
  if (normalized !== 'pass' && normalized !== 'fail') {
    throw new TypeError(`${label} must be pass or fail.`);
  }
  return normalized;
}

function dispositionResult(value: unknown): 'none' | 'pass' | 'quarantine' | 'reject' {
  const normalized = cleanText(value, 40)?.toLowerCase();
  if (normalized !== 'none' && normalized !== 'pass' && normalized !== 'quarantine' && normalized !== 'reject') {
    throw new TypeError('DMARC disposition must be none, pass, quarantine, or reject.');
  }
  return normalized;
}

function epoch(value: string | null): string | null {
  if (!value || !/^\d{1,12}$/.test(value)) return null;
  const date = new Date(Number(value) * 1_000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function sourceFor(file: ExpandedFile): Promise<MailSource> {
  const digestInput = new Uint8Array(file.bytes.byteLength);
  digestInput.set(file.bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', digestInput);
  return {
    name: cleanText(file.name, 180) ?? 'report',
    bytes: file.bytes.byteLength,
    container: file.container,
    digestSha256: `sha256:${[...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')}`,
  };
}

function dmarcBlocks(file: ExpandedFile) {
  const rawXml = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(rawXml)) throw new TypeError('DMARC XML containing document types or entities is not accepted.');
  const xml = lexicalXmlElements(rawXml);
  const feedback = requiredSingletonXmlBlock({ xml, namespace: null, bindings: new Map() }, 'feedback', 'DMARC feedback root');
  let suppliedRecords = 0;
  const allBlocks = xmlBlocks(feedback, 'record', MAX_DMARC_RECORDS, () => { suppliedRecords += 1; });
  if (!allBlocks.length) throw new TypeError('DMARC feedback must contain at least one record.');
  const truncated = suppliedRecords > allBlocks.length;
  return { xml, feedback, allBlocks, truncated, suppliedRecords };
}

async function parseDmarcAggregateReport(file: ExpandedFile): Promise<ParsedMailReport> {
  const { xml, feedback, allBlocks, truncated, suppliedRecords } = dmarcBlocks(file);
  const records = allBlocks.map((block): DmarcAggregateRecord => {
    const row = requiredSingletonXmlBlock(block, 'row', 'DMARC record row');
    const evaluated = singletonXmlBlock(row, 'policy_evaluated', 'DMARC policy evaluation');
    const identifiers = singletonXmlBlock(block, 'identifiers', 'DMARC identifiers');
    return {
      sourceIp: singletonXmlValue(row, 'source_ip', 'DMARC source IP', 64),
      count: boundedCount(singletonXmlValue(row, 'count', 'DMARC message count', 20), 'DMARC message count'),
      disposition: dispositionResult(singletonXmlValue(evaluated, 'disposition', 'DMARC disposition', 40)),
      dkim: authenticationResult(singletonXmlValue(evaluated, 'dkim', 'DMARC DKIM result', 20), 'DMARC DKIM result'),
      spf: authenticationResult(singletonXmlValue(evaluated, 'spf', 'DMARC SPF result', 20), 'DMARC SPF result'),
      headerFrom: singletonXmlValue(identifiers, 'header_from', 'DMARC header-from domain', 253)?.toLowerCase() ?? null,
    };
  });
  const metadata = singletonXmlBlock(feedback, 'report_metadata', 'DMARC report metadata');
  const dateRange = singletonXmlBlock(metadata, 'date_range', 'DMARC report date range');
  const policy = singletonXmlBlock(feedback, 'policy_published', 'DMARC published policy');
  const content = canonicalXmlContent(xml);
  const domain = xmlIdentity(policy, 'domain', 'DMARC policy domain', 253);
  return Object.freeze({
    kind: 'dmarc',
    source: { ...await sourceFor(file), ...(content === null ? {} : { contentDigestSha256: await sha256ArtifactBytes(new TextEncoder().encode(content)) }) },
    ...await mailIdentity('dmarc', xmlIdentity(metadata, 'org_name', 'DMARC reporting organisation', 200),
      xmlIdentity(metadata, 'report_id', 'DMARC report identifier', 300), [domain]),
    domain: domain.label?.toLowerCase() ?? null,
    periodStart: epoch(singletonXmlValue(dateRange, 'begin', 'DMARC period start', 20)),
    periodEnd: epoch(singletonXmlValue(dateRange, 'end', 'DMARC period end', 20)),
    totalMessages: records.reduce((total, record) => total + record.count, 0),
    records: Object.freeze(records),
    recordCoverage: { supplied: suppliedRecords, inspected: records.length, retained: records.length, rejected: 0 },
    truncated,
  });
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function strings(value: unknown, maximum: number, maximumInputs = maximum * 2): Readonly<{ values: string[]; coverage: MailInputCoverage }> {
  const input = Array.isArray(value) ? value : [];
  const values = new Set<string>();
  let inspected = 0;
  let rejected = 0;
  for (const raw of input.slice(0, maximumInputs)) {
    if (values.size >= maximum) break;
    inspected += 1;
    const normalized = typeof raw === 'string' ? cleanText(raw, 253)?.toLowerCase() : null;
    if (normalized && typeof raw === 'string' && normalized === raw.trim().toLowerCase()) values.add(normalized);
    else rejected += 1;
  }
  return { values: [...values], coverage: { supplied: input.length, inspected, retained: values.size, rejected } };
}

function reportTimestamp(value: unknown): string | null {
  const normalized = cleanText(value, 64);
  return normalized ? normalizeExplicitIsoTimestamp(normalized) : null;
}

async function parseTlsAggregateReport(file: ExpandedFile): Promise<ParsedMailReport> {
  const document = parseBoundedJson(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes), {
    label: 'TLS-RPT report',
    maximumBytes: MAX_MAIL_REPORT_EXPANDED_BYTES,
    limits: { ...boundedJsonLimitsForBytes(file.bytes.byteLength), maximumContainerItems: MAX_MAIL_REPORT_JSON_CONTAINER_ITEMS },
  });
  const root = object(document);
  const rawPolicies = Array.isArray(root.policies) ? root.policies : [];
  if (!Array.isArray(root.policies)) throw new TypeError('The JSON does not contain a TLS-RPT policies array.');
  const domains: IdentityLabel[] = [];
  const policies = rawPolicies.slice(0, MAX_TLS_POLICIES).map((value): TlsAggregatePolicy => {
    const item = object(value);
    const published = object(item.policy);
    const summary = object(item.summary);
    const failures = item['failure-details'];
    const malformedDetails = failures !== undefined && !Array.isArray(failures) ? 1 : 0;
    const rawFailures = Array.isArray(failures) ? failures : [];
    const inspectedFailures = rawFailures.slice(0, MAX_TLS_FAILURE_DETAILS);
    const counts = new Map<string, number>();
    let rejected = malformedDetails;
    for (const raw of inspectedFailures) {
      const failure = object(raw);
      const type = cleanText(failure['result-type'], MAX_TLS_FAILURE_TYPE_LABEL);
      if (!type) { rejected++; continue; }
      try {
        counts.set(type, (counts.get(type) ?? 0) + boundedCount(failure['failed-session-count'], 'TLS-RPT failed session count'));
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        rejected++;
      }
    }
    const mx = strings(published['mx-host'], MAX_TLS_MX_HOSTS);
    const domain = jsonIdentity(published['policy-domain'], 253);
    domains.push(domain);
    return {
      policyType: cleanText(published['policy-type'], 80),
      policyDomain: domain.label?.toLowerCase() ?? null,
      mxHosts: Object.freeze(mx.values),
      mxHostCoverage: mx.coverage,
      successfulSessions: boundedCount(summary['total-successful-session-count'], 'TLS-RPT successful session count'),
      failedSessions: boundedCount(summary['total-failure-session-count'], 'TLS-RPT failure session count'),
      failureTypes: Object.freeze([...counts].map(([type, count]) => Object.freeze({ type, count })).sort((left, right) => right.count - left.count || left.type.localeCompare(right.type))),
      failureDetailCoverage: { supplied: rawFailures.length + malformedDetails, inspected: inspectedFailures.length + malformedDetails,
        retained: inspectedFailures.length + malformedDetails - rejected, rejected },
    };
  });
  const dateRange = object(root['date-range']);
  const periodStart = reportTimestamp(dateRange['start-datetime']);
  const periodEnd = reportTimestamp(dateRange['end-datetime']);
  if (!periodStart || !periodEnd || periodStart > periodEnd) {
    throw new TypeError('TLS-RPT date range must contain ordered timestamps with explicit timezones.');
  }
  return Object.freeze({
    kind: 'tls-rpt',
    source: { ...await sourceFor(file), contentDigestSha256: await sha256ArtifactDigestV2(document) },
    ...await mailIdentity('tls-rpt', jsonIdentity(root['organization-name'], 200), jsonIdentity(root['report-id'], 300), domains),
    periodStart,
    periodEnd,
    policies: Object.freeze(policies),
    policyCoverage: { supplied: rawPolicies.length, inspected: policies.length, retained: policies.length, rejected: 0 },
    successfulSessions: policies.reduce((total, item) => total + item.successfulSessions, 0),
    failedSessions: policies.reduce((total, item) => total + item.failedSessions, 0),
    truncated: rawPolicies.length > policies.length || policies.some((policy) => (
      policy.failureDetailCoverage.supplied > policy.failureDetailCoverage.inspected
      || policy.mxHostCoverage.supplied > policy.mxHostCoverage.inspected
      || policy.mxHostCoverage.rejected > 0
    )),
  });
}

export async function parseMailReportFiles(name: string, input: Uint8Array): Promise<ParsedMailReport[]> {
  const expanded = expandMailReportFile(name, input);
  const reports: ParsedMailReport[] = [];
  for (const file of expanded) {
    const first = new TextDecoder().decode(file.bytes.slice(0, 200)).trimStart();
    reports.push(first.startsWith('<') ? await parseDmarcAggregateReport(file) : await parseTlsAggregateReport(file));
  }
  return reports;
}

function reportScope(report: ParsedMailReport): string[] {
  return report.kind === 'dmarc'
    ? report.domain ? [report.domain] : []
    : [...new Set(report.policies.map((policy) => policy.policyDomain).filter((value): value is string => Boolean(value)))].sort();
}

/** A report period with both boundaries, in order; anything else is unknown, not matching. */
function reportPeriod(report: ParsedMailReport): string | null {
  if (!report.periodStart || !report.periodEnd || !(Date.parse(report.periodStart) < Date.parse(report.periodEnd))) return null;
  return `${report.periodStart}/${report.periodEnd}`;
}

/** Reporter, report ID and scope; the period is compared separately (RFC 9990 §3.5.4). */
function reportIdentity(report: ParsedMailReport): string | null {
  const scope = reportingScopeKey(report);
  if (!scope || !report.reportId) return null;
  // The array tag keeps an opaque digest distinct from a literal report ID.
  return JSON.stringify([scope, report.comparisonKeys?.id ? [report.comparisonKeys.id] : report.reportId]);
}

function reportingScopeKey(report: ParsedMailReport): string | null {
  if (!report.organization) return null;
  const domains = reportScope(report);
  return !domains.length ? null : report.comparisonKeys?.scope ?? JSON.stringify([report.kind, report.organization, domains]);
}

function incompleteCopy(report: ParsedMailReport, checkFailureDetails = true): boolean {
  const coverage = report.kind === 'dmarc' ? report.recordCoverage : report.policyCoverage;
  return report.truncated || coverage.supplied !== coverage.retained || coverage.rejected > 0
    || (checkFailureDetails && report.kind === 'tls-rpt' && report.policies.some(policy => policy.failureDetailCoverage.rejected > 0));
}

/**
 * Copies of one report are equivalent only when every copy is complete and their
 * formatting-insensitive content digests match. A missing digest, a truncated copy
 * or a missing period makes the group incomparable; differing digests conflict.
 */
function copyState(copies: readonly ParsedMailReport[]): MailReportRetransmission['state'] {
  if (copies.some(copy => incompleteCopy(copy) || !copy.source.contentDigestSha256 || reportPeriod(copy) === null)) return 'incomparable';
  return new Set(copies.map((copy) => copy.source.contentDigestSha256)).size === 1 ? 'equivalent' : 'conflicting';
}

function classifyRetransmissions(reports: readonly ParsedMailReport[]): Readonly<{
  groups: MailReportRetransmission[];
  counted: ParsedMailReport[];
  equivalentCopies: number;
  uncountedReports: number;
}> {
  const byIdentity = new Map<string, ParsedMailReport[]>();
  for (const report of reports) {
    const identity = reportIdentity(report);
    if (identity) byIdentity.set(identity, [...(byIdentity.get(identity) ?? []), report]);
  }
  const groups: MailReportRetransmission[] = [];
  const omitted = new Set<ParsedMailReport>();
  let equivalentCopies = 0;
  let uncountedReports = 0;
  const record = (copies: readonly ParsedMailReport[], state: MailReportRetransmission['state']) => {
    const [first] = copies;
    if (state === 'equivalent') {
      for (const copy of copies.slice(1)) omitted.add(copy);
      equivalentCopies += copies.length - 1;
    } else {
      for (const copy of copies) omitted.add(copy);
      uncountedReports += copies.length;
    }
    // A group carries only the period bounds its copies share; each report keeps its own.
    const shared = (value: (copy: ParsedMailReport) => string | null) => new Set(copies.map(value)).size === 1 ? value(first!) : null;
    groups.push(Object.freeze({
      kind: first!.kind, organization: first!.organization!, reportId: first!.reportId!,
      periodStart: shared((copy) => copy.periodStart), periodEnd: shared((copy) => copy.periodEnd), scope: Object.freeze(reportScope(first!)),
      state, sourceDigests: Object.freeze(copies.map((copy) => copy.source.digestSha256)),
    }));
  };
  for (const copies of byIdentity.values()) {
    if (copies.length < 2) continue;
    // With a period missing, it cannot be known which copies describe the same report.
    if (copies.some((copy) => reportPeriod(copy) === null)) { record(copies, 'incomparable'); continue; }
    // The same report ID reused for different periods names separate reports.
    const byPeriod = new Map<string, ParsedMailReport[]>();
    for (const copy of copies) byPeriod.set(reportPeriod(copy)!, [...(byPeriod.get(reportPeriod(copy)!) ?? []), copy]);
    for (const samePeriod of byPeriod.values()) if (samePeriod.length > 1) record(samePeriod, copyState(samePeriod));
  }
  return { groups, counted: reports.filter((report) => !omitted.has(report)), equivalentCopies, uncountedReports };
}

/** Distinct counted reports can still describe the same messages; they are flagged, never subtracted. */
function overlappingReportPairs(reports: readonly ParsedMailReport[]): number {
  let pairs = 0;
  const periods = reports.flatMap((report) => {
    const scope = reportingScopeKey(report);
    return scope && reportPeriod(report) ? [{ scope, start: Date.parse(report.periodStart!), end: Date.parse(report.periodEnd!) }] : [];
  });
  for (const [left, a] of periods.entries()) {
    for (let right = left + 1; right < periods.length; right += 1) {
      const b = periods[right]!;
      if (a.scope === b.scope && a.start < b.end && b.start < a.end) pairs += 1;
    }
  }
  return pairs;
}

const SMTP_TLS_POLICY_TYPES = new Set(['sts', 'tlsa', 'no-policy-found']);

function policiesByScope(report: Extract<ParsedMailReport, { kind: 'tls-rpt' }>) {
  // An opaque report-wide scope cannot disambiguate individual shortened policy labels.
  if (report.comparisonKeys?.scope) return null;
  const policies = new Map<string, TlsAggregatePolicy>();
  for (const policy of report.policies) {
    if (!policy.policyDomain || !policy.policyType || !SMTP_TLS_POLICY_TYPES.has(policy.policyType)) return null;
    const key = JSON.stringify([policy.policyDomain, policy.policyType]);
    // Multiple configurations for one domain and type are not one denominator.
    if (policies.has(key)) return null;
    policies.set(key, policy);
  }
  return policies;
}

function dmarcOutcomeCounts(report: DmarcAggregateReport) {
  let dkimPass = 0, spfPass = 0, bothFailed = 0;
  for (const row of report.records) {
    if (row.dkim === 'pass') dkimPass += row.count;
    if (row.spf === 'pass') spfPass += row.count;
    if (row.dkim === 'fail' && row.spf === 'fail') bothFailed += row.count;
  }
  return { dkimPass, spfPass, bothFailed };
}

type MailPeriodOutcome = Readonly<{ count: number; total: number }>;
/**
 * One matched TLS policy's reported failure-detail types. A null count means that report lists no detail of that
 * type, which is not a reported zero. details is how many failure-detail entries each report supplied; with none, the
 * types are unavailable for that period rather than absent. Type counts are not distinct sessions and are never summed.
 * A label at the retained length bound may have been shortened, and different reported types can share it, so such
 * labels are listed per period in shortened and never paired across periods.
 */
type MailPeriodTypeCount = Readonly<{ type: string; count: number }>;
export type MailPeriodFailureTypes = Readonly<{
  earlierDetails: number;
  laterDetails: number;
  earlierPartial?: true;
  laterPartial?: true;
  types: readonly Readonly<{ type: string; earlier: number | null; later: number | null }>[];
  shortened: Readonly<{ earlier: readonly MailPeriodTypeCount[]; later: readonly MailPeriodTypeCount[] }>;
}>;
type MailPeriodRow = Readonly<{
  id: string;
  label: string;
  earlier: MailPeriodOutcome;
  later: MailPeriodOutcome;
  failureTypes?: MailPeriodFailureTypes;
}>;

function tlsFailureTypes(earlier: TlsAggregatePolicy, later: TlsAggregatePolicy): MailPeriodFailureTypes {
  const byType = new Map<string, { earlier: number | null; later: number | null }>();
  const shortened: { earlier: MailPeriodTypeCount[]; later: MailPeriodTypeCount[] } = { earlier: [], later: [] };
  for (const [side, policy] of [['earlier', earlier], ['later', later]] as const) {
    for (const { type, count } of policy.failureTypes) {
      if (type.length >= MAX_TLS_FAILURE_TYPE_LABEL) { shortened[side].push(Object.freeze({ type, count })); continue; }
      const entry = byType.get(type) ?? { earlier: null, later: null };
      entry[side] = count;
      byType.set(type, entry);
    }
  }
  const types = [...byType].map(([type, entry]) => Object.freeze({ type, ...entry }))
    .sort((left, right) => Math.max(right.earlier ?? 0, right.later ?? 0) - Math.max(left.earlier ?? 0, left.later ?? 0) || left.type.localeCompare(right.type));
  return Object.freeze({ earlierDetails: earlier.failureDetailCoverage.retained, laterDetails: later.failureDetailCoverage.retained,
    ...(earlier.failureDetailCoverage.rejected ? { earlierPartial: true as const } : {}),
    ...(later.failureDetailCoverage.rejected ? { laterPartial: true as const } : {}), types: Object.freeze(types),
    shortened: Object.freeze({ earlier: Object.freeze(shortened.earlier), later: Object.freeze(shortened.later) }) });
}

/** One report's rows for one canonical connecting IP: reported messages and those where both alignment checks failed. */
type MailSourceCounts = Readonly<{ rows: number; messages: number; bothFailed: number }>;
/** null means the IP is not listed in that report, which is not the same as a listed zero. */
export type MailPeriodSource = Readonly<{ ip: string; earlier: MailSourceCounts | null; later: MailSourceCounts | null }>;
export type MailPeriodSources = Readonly<{
  rows: readonly MailPeriodSource[];
  /** Rows whose source IP is missing or not a readable address; they stay counted here rather than attributed. */
  unattributed: Readonly<{ earlier: MailSourceCounts; later: MailSourceCounts }>;
}>;

/**
 * Group each selected report's retained, validated rows by canonical connecting IP, so equivalent spellings join.
 * The DMARC dkim and spf values are the policy-evaluated alignment results, not raw authentication results. This
 * describes what each report lists; it does not identify a sender, a cause, or activity outside the reports.
 */
// Identical source-IP strings repeat across rows; this pass reuses their canonical form up to a small bound and then
// canonicalises the rest directly. The reuse map lives only for one breakdown and is keyed by the exact retained string.
const MAX_REUSED_IP_SPELLINGS = 1024;

function dmarcSourcesByIp(earlier: DmarcAggregateReport, later: DmarcAggregateReport): MailPeriodSources {
  const empty = (): { rows: number; messages: number; bothFailed: number } => ({ rows: 0, messages: 0, bothFailed: 0 });
  const unattributed = { earlier: empty(), later: empty() };
  const byIp = new Map<string, { earlier: ReturnType<typeof empty> | null; later: ReturnType<typeof empty> | null }>();
  const canonical = new Map<string, string | null>();
  const canonicalOf = (value: string | null) => {
    if (typeof value !== 'string') return canonicalIpAddress(value);
    const known = canonical.get(value);
    if (known !== undefined) return known;
    const ip = canonicalIpAddress(value);
    if (canonical.size < MAX_REUSED_IP_SPELLINGS) canonical.set(value, ip);
    return ip;
  };
  for (const side of ['earlier', 'later'] as const) {
    for (const row of (side === 'earlier' ? earlier : later).records) {
      const ip = canonicalOf(row.sourceIp);
      const entry = byIp.get(ip ?? '') ?? { earlier: null, later: null };
      const counts = ip === null ? unattributed[side] : entry[side] ?? empty();
      counts.rows += 1;
      counts.messages += row.count;
      if (row.dkim === 'fail' && row.spf === 'fail') counts.bothFailed += row.count;
      if (ip !== null) { entry[side] = counts; byIp.set(ip, entry); }
    }
  }
  const rows = [...byIp].map(([ip, entry]) => Object.freeze({ ip, earlier: entry.earlier && Object.freeze({ ...entry.earlier }), later: entry.later && Object.freeze({ ...entry.later }) }))
    .sort((left, right) => ((right.earlier?.messages ?? 0) + (right.later?.messages ?? 0)) - ((left.earlier?.messages ?? 0) + (left.later?.messages ?? 0))
      || left.ip.localeCompare(right.ip));
  return Object.freeze({ rows: Object.freeze(rows), unattributed: Object.freeze({ earlier: Object.freeze(unattributed.earlier), later: Object.freeze(unattributed.later) }) });
}

/**
 * Compare two deliberately selected files. Do not combine other reporters or write a review artefact. The DMARC
 * connecting-IP breakdown is built only when requested, because it canonicalises every retained row of both reports.
 */
export function compareMailReportPeriods(reports: readonly ParsedMailReport[], earlierDigest: string, laterDigest: string,
  options: Readonly<{ connectingIps?: boolean }> = {}) {
  assertMailReviewCapacity(reports);
  const unavailable = (reason: 'selection' | 'scope' | 'period' | 'overlap' | 'order' | 'incomplete' | 'copies' | 'policies') => ({ state: 'incomparable' as const, reason });
  const earlier = reports.find(report => report.source.digestSha256 === earlierDigest);
  const later = reports.find(report => report.source.digestSha256 === laterDigest);
  if (!earlier || !later || earlierDigest === laterDigest) return unavailable('selection');
  const scope = reportingScopeKey(earlier);
  if (!scope || earlier.kind !== later.kind || scope !== reportingScopeKey(later)) return unavailable('scope');
  if (!reportPeriod(earlier) || !reportPeriod(later)) return unavailable('period');
  const left = { start: earlier.periodStart!, end: earlier.periodEnd! };
  const right = { start: later.periodStart!, end: later.periodEnd! };
  if (Date.parse(left.start) < Date.parse(right.end) && Date.parse(right.start) < Date.parse(left.end)) return unavailable('overlap');
  if (Date.parse(left.start) >= Date.parse(right.start)) return unavailable('order');
  if ([earlier, later].some(report => !reportIdentity(report) || incompleteCopy(report, false) || !report.source.contentDigestSha256)) return unavailable('incomplete');
  const { groups } = classifyRetransmissions(reports);
  if (groups.some(group => group.state !== 'equivalent' && group.sourceDigests.some(digest => digest === earlierDigest || digest === laterDigest))) {
    return unavailable('copies');
  }

  const rows: MailPeriodRow[] = [];
  let sources: MailPeriodSources | null = null;
  if (earlier.kind === 'dmarc' && later.kind === 'dmarc') {
    const before = dmarcOutcomeCounts(earlier), after = dmarcOutcomeCounts(later);
    // policy_evaluated reports DMARC alignment results, which are not the raw DKIM and SPF authentication results.
    for (const [id, label] of [['dkimPass', 'DKIM alignment passed'], ['spfPass', 'SPF alignment passed'], ['bothFailed', 'Both DMARC alignment checks failed']] as const) {
      rows.push({ id, label, earlier: { count: before[id], total: earlier.totalMessages }, later: { count: after[id], total: later.totalMessages } });
    }
    if (options.connectingIps) sources = dmarcSourcesByIp(earlier, later);
  } else if (earlier.kind === 'tls-rpt' && later.kind === 'tls-rpt') {
    const before = policiesByScope(earlier), after = policiesByScope(later);
    if (!before || !after || before.size !== after.size || [...before.keys()].some(key => !after.has(key))) return unavailable('policies');
    for (const [id, policy] of before) {
      const next = after.get(id)!;
      const sessions = (entry: TlsAggregatePolicy) => ({ count: entry.failedSessions, total: entry.successfulSessions + entry.failedSessions });
      rows.push({ id, label: `${policy.policyDomain} · ${policy.policyType} failed sessions`, earlier: sessions(policy), later: sessions(next),
        failureTypes: tlsFailureTypes(policy, next) });
    }
  }
  return { state: 'compared' as const, kind: earlier.kind, organization: earlier.organization!, scope: reportScope(earlier), earlier: left, later: right, rows, sources };
}

export async function buildMailReportReview(
  reports: readonly ParsedMailReport[],
  officialDomains: readonly string[] = [],
  generatedAt = new Date().toISOString(),
): Promise<MailReportReview> {
  const normalizedGeneratedAt = normalizeExplicitIsoTimestamp(generatedAt);
  if (!normalizedGeneratedAt) throw new TypeError('Mail report review time must include an explicit timezone.');
  assertMailReviewCapacity(reports);
  const bounded = [...reports];
  const copies = classifyRetransmissions(bounded);
  const overlaps = overlappingReportPairs(copies.counted);
  // Totals cover counted reports only; every retained report stays listed.
  const dmarc = copies.counted.filter((report): report is DmarcAggregateReport => report.kind === 'dmarc');
  const tls = copies.counted.filter((report): report is TlsAggregateReport => report.kind === 'tls-rpt');
  const dmarcTotals = dmarc.reduce((totals, report) => {
    const { dkimPass, spfPass, bothFailed } = dmarcOutcomeCounts(report);
    return { dkimPass: totals.dkimPass + dkimPass, spfPass: totals.spfPass + spfPass, bothFailed: totals.bothFailed + bothFailed };
  }, { dkimPass: 0, spfPass: 0, bothFailed: 0 });
  const scope = strings(officialDomains, MAX_PROFILE_VALUES, MAX_PROFILE_VALUE_INPUTS);
  const official = scope.values.sort();
  const scopeState = scope.coverage.supplied > scope.coverage.inspected || scope.coverage.rejected > 0 ? 'partial' : official.length ? 'complete' : 'unscoped';
  const observedDomains = [...new Set([
    ...bounded.flatMap((report) => report.kind === 'dmarc' ? [report.domain] : report.policies.map((policy) => policy.policyDomain)),
  ].filter((value): value is string => Boolean(value)))].sort();
  const unsigned = {
    schema: MAIL_REPORT_SCHEMA,
    version: MAIL_REPORT_VERSION,
    generatedAt: normalizedGeneratedAt,
    reports: bounded.map((report) => {
      if (!report.comparisonKeys) return report;
      const { comparisonKeys: _keys, ...publicReport } = report;
      return publicReport;
    }),
    retransmissions: copies.groups,
    summary: {
      dmarcReports: dmarc.length,
      tlsReports: tls.length,
      dmarcMessages: dmarc.reduce((total, report) => total + report.totalMessages, 0),
      dmarcDkimPass: dmarcTotals.dkimPass,
      dmarcSpfPass: dmarcTotals.spfPass,
      dmarcBothFailed: dmarcTotals.bothFailed,
      tlsSuccessfulSessions: tls.reduce((total, report) => total + report.successfulSessions, 0),
      tlsFailedSessions: tls.reduce((total, report) => total + report.failedSessions, 0),
      truncatedReports: bounded.filter((report) => report.truncated).length,
      equivalentCopies: copies.equivalentCopies,
      uncountedReports: copies.uncountedReports,
      overlappingReportPairs: overlaps,
    },
    profileScope: {
      state: scopeState,
      officialDomains: official,
      outsideScopeDomains: scopeState === 'complete' ? observedDomains.filter((domain) => !official.includes(domain)) : [],
      unresolvedScopeDomains: scopeState === 'partial' ? observedDomains.filter((domain) => !official.includes(domain)) : [],
      coverage: scope.coverage,
    },
    limitations: [
      ...(bounded.some((report) => report.truncated) ? ['Summary counts cover retained rows and policies only. Uninspected input may contain additional outcomes; failure-detail totals can be lower than a submitted policy summary.'] : []),
      ...(copies.equivalentCopies ? [`${copies.equivalentCopies} retransmitted ${copies.equivalentCopies === 1 ? 'copy matches a report that is' : 'copies match reports that are'} already counted; each file digest is kept and the report is counted once.`] : []),
      ...(copies.uncountedReports ? [`${copies.uncountedReports} ${copies.uncountedReports === 1 ? 'report shares' : 'reports share'} a reporter, report ID and scope with a copy whose contents differ, that is incomplete, or whose period is missing. None of those copies is counted in the totals.`] : []),
      ...(overlaps ? [`${overlaps} pair${overlaps === 1 ? '' : 's'} of reports from the same reporter and scope cover overlapping periods. Totals may count the same messages or sessions more than once; no adjustment is made.`] : []),
      ...(scopeState === 'partial' ? [`Profile scope inspected ${scope.coverage.inspected} of ${scope.coverage.supplied} domain values and rejected ${scope.coverage.rejected} invalid values. Domains absent from this partial scope are unresolved, not outside the profile.`] : []),
      'Reports are parsed locally and are not independently authenticated or verified against a reporting provider.',
      'Authentication and transport outcomes describe the submitted aggregate reports, not current domain safety or sender intent.',
      'No DNS, SMTP, mailbox, provider, or target request is made during this review.',
    ],
  } as const;
  return Object.freeze({ ...unsigned, integrity: Object.freeze({ algorithm: 'SHA-256', canonicalization: SORTED_JSON_V2, digestSha256: await sha256ArtifactDigestV2(unsigned) }) });
}

function assertMailReviewCapacity(reports: readonly ParsedMailReport[]): void {
  if (reports.length > MAX_MAIL_REPORT_REVIEW_REPORTS) throw new RangeError(`The review supports ${MAX_MAIL_REPORT_REVIEW_REPORTS} unique aggregate reports; no reports were added.`);
  let bytes = 0;
  for (const report of reports) {
    if (!Number.isSafeInteger(report.source.bytes) || report.source.bytes < 1) throw new TypeError('A mail report has invalid source-byte metadata.');
    bytes += report.source.bytes;
    if (bytes > MAX_MAIL_REPORT_REVIEW_SOURCE_BYTES) throw new RangeError(`The review supports ${MAX_MAIL_REPORT_REVIEW_SOURCE_BYTES / (1024 * 1024)} MiB of expanded report sources; no reports were added.`);
  }
}

export type MailReportInputFile = Readonly<{ name: string; bytes: Uint8Array }>;
export type MailReportImportResult = Readonly<{
  review: MailReportReview; retainedReports: readonly ParsedMailReport[]; loadedReports: number; duplicateReports: number;
}>;

/** The import is atomic to its caller; duplicate sources do not consume capacity. */
export async function importMailReportReview(
  files: readonly MailReportInputFile[],
  retained: readonly ParsedMailReport[],
  officialDomains: readonly string[],
  generatedAt?: string,
): Promise<MailReportImportResult> {
  if (!files.length || files.length > MAX_MAIL_REPORT_INPUT_FILES) throw new RangeError(`Select between 1 and ${MAX_MAIL_REPORT_INPUT_FILES} files at once.`);
  let inputBytes = 0;
  for (const file of files) {
    if (!(file.bytes instanceof Uint8Array)) throw new TypeError('Mail report input must contain file bytes.');
    inputBytes += file.bytes.byteLength;
    if (inputBytes > MAX_MAIL_REPORT_INPUT_BYTES) throw new RangeError(`Selected files are limited to ${MAX_MAIL_REPORT_INPUT_BYTES / (1024 * 1024)} MiB in total.`);
  }
  assertMailReviewCapacity(retained);
  const next = [...retained];
  const seen = new Set(next.map((report) => `${report.kind}:${report.source.digestSha256}`));
  let loadedReports = 0;
  let duplicateReports = 0;
  for (const file of files) {
    const parsed = await parseMailReportFiles(file.name, file.bytes);
    loadedReports += parsed.length;
    for (const report of parsed) {
      const key = `${report.kind}:${report.source.digestSha256}`;
      if (seen.has(key)) { duplicateReports += 1; continue; }
      next.push(report);
      assertMailReviewCapacity(next);
      seen.add(key);
    }
  }
  return { review: await buildMailReportReview(next, officialDomains, generatedAt), retainedReports: next, loadedReports, duplicateReports };
}

export type MailAuthentication = Readonly<{
  header: string | null; override: boolean;
  dkim: { domain: string | null; selector: string | null; result: string | null }[];
  spf: { domain: string | null; scope: string | null; result: string | null }[];
}>;

// Use the same namespace-aware XML reader as import. Do not add authentication
// identifiers to the durable review or infer them from an evaluated pass.
function authenticationFields(block: XmlBlock): MailAuthentication | null {
  try {
    const field = (node: XmlBlock, tag: string) => {
      const value = xmlIdentity(node, tag, tag, 253).exact;
      return value && value.length <= 253 ? value.trim().toLowerCase() : null;
    };
    const row = singletonXmlBlock(block, 'row', 'record row');
    const evaluation = singletonXmlBlock(row, 'policy_evaluated', 'policy evaluation');
    const raw = requiredSingletonXmlBlock(block, 'auth_results', 'authentication results');
    const dkim = xmlBlocks(raw, 'dkim', 17), spf = xmlBlocks(raw, 'spf', 3);
    if (dkim.length > 16 || spf.length > 2) return null;
    return {
      header: field(singletonXmlBlock(block, 'identifiers', 'identifiers'), 'header_from'),
      override: xmlBlocks(evaluation, 'reason', 1).length > 0,
      dkim: dkim.map(node => ({domain:field(node,'domain'), selector:field(node,'selector'), result:field(node,'result')})),
      spf: spf.map(node => ({domain:field(node,'domain'), scope:field(node,'scope'), result:field(node,'result')})),
    };
  } catch { return null; }
}

/** Re-open only a byte-identical member of the selected review. */
export async function inspectMailAuthentication(
  input: MailReportInputFile, retained: readonly ParsedMailReport[],
  visit: (row: DmarcAggregateRecord, auth: MailAuthentication | null) => void,
) {
  assertMailReviewCapacity(retained);
  const files = expandMailReportFile(input.name, input.bytes);
  if (files.length !== 1) throw new TypeError('Select one original DMARC report per period.');
  const file = files[0]!;
  const digest = (await sourceFor(file)).digestSha256;
  const report = retained.find(item => item.source.digestSha256 === digest);
  if (!report || report.kind !== 'dmarc' || !reportIdentity(report) || !reportPeriod(report) ||
      incompleteCopy(report, false) || !report.source.contentDigestSha256) {
    throw new TypeError('Select a complete, dated DMARC report already in the review.');
  }
  const { groups } = classifyRetransmissions(retained);
  if (groups.some(group => group.state !== 'equivalent' && group.sourceDigests.includes(digest))) {
    throw new TypeError('Resolve conflicting or incomplete copies before comparing selectors.');
  }
  const { allBlocks, truncated } = dmarcBlocks(file);
  if (truncated || allBlocks.length !== report.records.length) throw new TypeError('Not all rows could be reviewed.');
  allBlocks.forEach((block, index) => visit(report.records[index]!, authenticationFields(block)));
  return report;
}
