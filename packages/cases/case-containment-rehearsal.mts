// Bounded, documented control profile: compares literal host and URL-path rules
// with explicitly selected inputs. It never evaluates configuration code,
// regular expressions or wildcards, contacts a gateway or applies a control.
import type { CaseRecord } from './case-record-contracts.mts';
import { readEditableCaseExport } from './case-export-input.mts';
import { caseIncidentObjects } from './case-object-coverage.mts';
import { readCaseResponseObject, sameCaseResponseObject, type CaseResponseObject } from './case-response-object.mts';
import { escapeCaseMarkdownInline } from './case-markdown.mts';
import { array, enumeration, exact, exactOptional, iso, text } from '../evidence/artifact-structure.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { sha256IdentityHex } from '../evidence/record-identity.mts';
import { readDnsExposureReplay, type DnsExposureReplay } from '../interchange/zeek-dns-preview.mts';

export const CONTAINMENT_REHEARSAL_SCHEMA = 'whoisleuth.containment-rehearsal';
export const CONTAINMENT_REHEARSAL_INPUT_SCHEMA = 'whoisleuth.containment-rehearsal.input';
export const CONTAINMENT_REHEARSAL_VERSION = 1;
export const CONTAINMENT_CONTROL_PROFILE = 'host-url-path-v1';
export const MAX_REHEARSAL_REPORTED_OBJECTS = 20;
export const MAX_REHEARSAL_PROTECTED_REFERENCES = 20;
export const MAX_REHEARSAL_LABEL_LENGTH = 80;
export const MAX_REHEARSAL_REFERENCE_LENGTH = 2_048;
export const MAX_REHEARSAL_OUTPUT_BYTES = 128 * 1024;

/** What each supported layer can see in this profile; anything else is unsupported. */
export const CONTAINMENT_CONTROL_LAYERS = Object.freeze({
  dns_resolver: Object.freeze({ label: 'DNS resolver policy', sees: 'The queried hostname only. No scheme, port, path or query.', scopes: ['exact_host', 'host_and_subdomains'] as const }),
  connection_host: Object.freeze({ label: 'Connection host (TLS server name or proxy host)', sees: 'The requested hostname. HTTPS paths and queries are not visible.', scopes: ['exact_host', 'host_and_subdomains'] as const }),
  http_url: Object.freeze({ label: 'HTTP URL policy', sees: 'Scheme, host, port and path. HTTPS paths only where the operator declares that this layer can read them.', scopes: ['exact_url', 'path_prefix'] as const }),
});
export type ContainmentControlLayer = keyof typeof CONTAINMENT_CONTROL_LAYERS;
export const CONTAINMENT_CONTROL_SCOPES = Object.freeze({
  exact_host: 'Exactly this hostname',
  host_and_subdomains: 'This hostname and every subdomain',
  exact_url: 'Exactly this scheme, host, port and path',
  path_prefix: 'This scheme, host and port, at or below this path segment',
});
export type ContainmentControlScope = keyof typeof CONTAINMENT_CONTROL_SCOPES;
export const CONTAINMENT_PATH_VISIBILITY = ['declared', 'not_declared'] as const;
export type ContainmentPathVisibility = typeof CONTAINMENT_PATH_VISIBILITY[number];

export type ContainmentControl = Readonly<{
  layer: string;
  scope: string;
  value: string;
  httpsPathVisibility: ContainmentPathVisibility;
}>;
export type ContainmentProtectedReference = Readonly<{ label: string; reference: string }>;
export type ContainmentRehearsalSelection = Readonly<{
  reportedObjects: readonly CaseResponseObject[];
  protectedReferences: readonly ContainmentProtectedReference[];
  control: ContainmentControl;
  exposure: DnsExposureReplay | null;
  includeExactPaths: boolean;
}>;

export type ControlSupport = 'supported' | 'unsupported_layer' | 'unknown_syntax';
export type InputOutcome = 'matches' | 'does_not_match' | 'cannot_test';
export const CONTAINMENT_CANNOT_TEST_REASONS = Object.freeze({
  unsupported_layer: 'The control layer is outside this profile, so no input was tested.',
  unknown_syntax: 'The control value or scope uses syntax this profile does not read, so no input was tested.',
  unreadable_reference: 'The reference is not an exact HTTP(S) URL or hostname this profile can read.',
  address_literal: 'Address literals are outside this host and path profile.',
  host_only_reference: 'The reference names a host, not a path. A URL rule’s effect on unnamed paths of that host was not tested.',
  path_not_visible: 'This layer was not declared able to read HTTPS paths, so a path rule cannot be tested against this HTTPS URL.',
});
export type CannotTestReason = keyof typeof CONTAINMENT_CANNOT_TEST_REASONS;

type ParsedReference =
  | Readonly<{ kind: 'host'; host: string }>
  | Readonly<{ kind: 'url'; scheme: 'http' | 'https'; host: string; port: string; path: string; queryPresent: boolean }>
  | Readonly<{ kind: 'unreadable'; reason: 'unreadable_reference' | 'address_literal' }>;
type ParsedControl =
  | Readonly<{ support: 'supported'; layer: 'dns_resolver' | 'connection_host'; scope: 'exact_host' | 'host_and_subdomains'; host: string }>
  | Readonly<{ support: 'supported'; layer: 'http_url'; scope: 'exact_url' | 'path_prefix'; scheme: 'http' | 'https'; host: string; port: string; path: string; httpsPathsVisible: boolean }>
  | Readonly<{ support: 'unsupported_layer' | 'unknown_syntax' }>;

const UNSUPPORTED_PATTERN = /[*^$|\\{}[\]\s<>"`]/u;
const DEFAULT_PORT = { http: '80', https: '443' } as const;

function addressLiteral(host: string): boolean {
  return host.startsWith('[') || /^\d+(?:\.\d+){3}$/u.test(host);
}

/** Literal parsing only: WHATWG URL host canonicalisation and dot-segment resolution. */
export function parseContainmentReference(value: string): ParsedReference {
  if (typeof value !== 'string' || !value || value.length > MAX_REHEARSAL_REFERENCE_LENGTH || /[\u0000-\u001f\u007f\s]/u.test(value)) return { kind: 'unreadable', reason: 'unreadable_reference' };
  if (value.includes('://')) {
    let url: URL;
    try { url = new URL(value); } catch { return { kind: 'unreadable', reason: 'unreadable_reference' }; }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return { kind: 'unreadable', reason: 'unreadable_reference' };
    if (addressLiteral(url.hostname)) return { kind: 'unreadable', reason: 'address_literal' };
    const host = normalizeDomain(url.hostname);
    if (!host || host !== url.hostname.replace(/\.$/u, '')) return { kind: 'unreadable', reason: 'unreadable_reference' };
    const scheme = url.protocol === 'https:' ? 'https' : 'http';
    return { kind: 'url', scheme, host, port: url.port || DEFAULT_PORT[scheme], path: url.pathname || '/', queryPresent: Boolean(url.search) };
  }
  if (/[/:@?#%]/u.test(value)) return addressLiteral(value) ? { kind: 'unreadable', reason: 'address_literal' } : { kind: 'unreadable', reason: 'unreadable_reference' };
  if (addressLiteral(value)) return { kind: 'unreadable', reason: 'address_literal' };
  const host = normalizeDomain(value);
  return host ? { kind: 'host', host } : { kind: 'unreadable', reason: 'unreadable_reference' };
}

export function parseContainmentControl(control: ContainmentControl): ParsedControl {
  if (!Object.hasOwn(CONTAINMENT_CONTROL_LAYERS, control.layer)) return { support: 'unsupported_layer' };
  const layer = control.layer as ContainmentControlLayer;
  if (!(CONTAINMENT_CONTROL_LAYERS[layer].scopes as readonly string[]).includes(control.scope)) return { support: 'unknown_syntax' };
  const value = control.value;
  if (!value || value.length > MAX_REHEARSAL_REFERENCE_LENGTH || UNSUPPORTED_PATTERN.test(value) || /[\u0000-\u001f\u007f]/u.test(value)) return { support: 'unknown_syntax' };
  if (layer === 'dns_resolver' || layer === 'connection_host') {
    if (value.startsWith('.') || value.includes('://')) return { support: 'unknown_syntax' };
    const parsed = parseContainmentReference(value);
    return parsed.kind === 'host' ? { support: 'supported', layer, scope: control.scope as 'exact_host' | 'host_and_subdomains', host: parsed.host } : { support: 'unknown_syntax' };
  }
  if (/[?#]/u.test(value)) return { support: 'unknown_syntax' };
  const parsed = parseContainmentReference(value);
  if (parsed.kind !== 'url') return { support: 'unknown_syntax' };
  return { support: 'supported', layer, scope: control.scope as 'exact_url' | 'path_prefix', scheme: parsed.scheme, host: parsed.host, port: parsed.port, path: parsed.path,
    httpsPathsVisible: control.httpsPathVisibility === 'declared' };
}

function hostMatches(scope: 'exact_host' | 'host_and_subdomains', ruleHost: string, host: string): boolean {
  return host === ruleHost || (scope === 'host_and_subdomains' && host.endsWith(`.${ruleHost}`));
}

/** A path prefix stops at a real segment boundary: /login matches /login/a, not /login2. */
export function pathPrefixMatches(rulePath: string, path: string): boolean {
  return rulePath.endsWith('/') ? path.startsWith(rulePath) : path === rulePath || path.startsWith(`${rulePath}/`);
}

export function evaluateContainmentInput(control: ParsedControl, reference: ParsedReference): Readonly<{ outcome: InputOutcome; reason: CannotTestReason | null }> {
  if (control.support !== 'supported') return { outcome: 'cannot_test', reason: control.support };
  if (reference.kind === 'unreadable') return { outcome: 'cannot_test', reason: reference.reason };
  if (control.layer !== 'http_url') {
    return { outcome: hostMatches(control.scope, control.host, reference.host) ? 'matches' : 'does_not_match', reason: null };
  }
  if (reference.kind === 'host') return { outcome: 'cannot_test', reason: 'host_only_reference' };
  if (reference.scheme !== control.scheme || reference.host !== control.host || reference.port !== control.port) return { outcome: 'does_not_match', reason: null };
  if (reference.scheme === 'https' && !control.httpsPathsVisible) return { outcome: 'cannot_test', reason: 'path_not_visible' };
  const matches = control.scope === 'exact_url' ? reference.path === control.path : pathPrefixMatches(control.path, reference.path);
  return { outcome: matches ? 'matches' : 'does_not_match', reason: null };
}

function digestText(value: string): string {
  return `sha256:${sha256IdentityHex(new TextEncoder().encode(value))}`;
}

export function containmentObjectKey(object: CaseResponseObject): string {
  return JSON.stringify([object.kind, object.identifier, object.incidentTargetId]);
}

function readLabel(value: unknown, label: string): string {
  const result = text(value, label, MAX_REHEARSAL_LABEL_LENGTH);
  if (!result.trim() || result.trim() !== result || /[\u2028\u2029]/u.test(result)) throw new TypeError(`${label} must be a short single-line label.`);
  return result;
}

export function readContainmentRehearsalSelection(raw: unknown): ContainmentRehearsalSelection {
  // Exact identifiers are opt-in: an absent choice keeps paths redacted.
  const value = exactOptional(raw, ['reportedObjects', 'protectedReferences', 'control'], ['exposure', 'includeExactPaths'], 'Containment rehearsal selection');
  const reportedObjects = array(value.reportedObjects, 'Reported objects', MAX_REHEARSAL_REPORTED_OBJECTS, 1).map(item => readCaseResponseObject(item)!);
  if (new Set(reportedObjects.map(containmentObjectKey)).size !== reportedObjects.length) throw new TypeError('Reported objects must be unique.');
  const protectedReferences = array(value.protectedReferences, 'Protected references', MAX_REHEARSAL_PROTECTED_REFERENCES).map(item => {
    const reference = exact(item, ['label', 'reference'], 'Protected reference');
    return { label: readLabel(reference.label, 'Protected reference label'), reference: text(reference.reference, 'Protected reference', MAX_REHEARSAL_REFERENCE_LENGTH) };
  });
  if (new Set(protectedReferences.map(item => item.reference)).size !== protectedReferences.length) throw new TypeError('Protected references must be unique.');
  const control = exact(value.control, ['layer', 'scope', 'value', 'httpsPathVisibility'], 'Proposed control');
  if (value.includeExactPaths !== undefined && typeof value.includeExactPaths !== 'boolean') throw new TypeError('Choose whether exact paths are included.');
  return {
    reportedObjects, protectedReferences,
    control: { layer: text(control.layer, 'Control layer', 40), scope: text(control.scope, 'Control scope', 40),
      value: text(control.value, 'Control value', MAX_REHEARSAL_REFERENCE_LENGTH),
      httpsPathVisibility: enumeration(control.httpsPathVisibility, CONTAINMENT_PATH_VISIBILITY, 'HTTPS path visibility') },
    exposure: value.exposure === undefined || value.exposure === null ? null : readDnsExposureReplay(value.exposure),
    includeExactPaths: value.includeExactPaths === true,
  };
}

function exposureRelation(control: ParsedControl, hostname: string) {
  if (control.support !== 'supported') return 'not_assessed' as const;
  if (control.layer === 'http_url') return control.host === hostname ? 'path_impact_not_verifiable' as const : 'host_not_in_rule' as const;
  return hostMatches(control.scope, control.host, hostname) ? 'host_matched_by_rule' as const : 'host_not_matched' as const;
}

export const CONTAINMENT_REHEARSAL_LIMITATIONS = Object.freeze([
  'This rehearsal compares one literal proposed rule with the selected inputs only. It does not apply, schedule or verify a control, and makes no request.',
  'No result claims enforcement, blocking or protection for traffic, paths or hosts that were not selected. Unselected legitimate paths can still be affected.',
  'Cannot-test results, unsupported layers and unreadable syntax are not misses and not safe results. Regular expressions, wildcards and configuration code are never evaluated.',
  'Paths are compared case-sensitively after URL dot-segment resolution. Queries are not evaluated, and a percent-encoded path is compared as written.',
  'A connection-host layer can lose sight of the hostname when encrypted client hello or a tunnel is used. A DNS layer sees only names resolved through it.',
  'Only admitted parts are reported: host, scheme, port and, if you opt in, the path. Rejected input, credentials, queries and fragments are never included. Path digests identify exact values for later comparison; they are not anonymisation for short or guessable paths.',
] as const);

function summariseRehearsal(
  inputs: readonly { role: 'reported' | 'protected'; outcome: InputOutcome }[],
  support: ControlSupport,
) {
  const reported = inputs.filter(item => item.role === 'reported'), protectedInputs = inputs.filter(item => item.role === 'protected');
  const counts = {
    intendedMatches: reported.filter(item => item.outcome === 'matches').length,
    protectedMatches: protectedInputs.filter(item => item.outcome === 'matches').length,
    missedTargets: reported.filter(item => item.outcome === 'does_not_match').length,
    protectedNotMatched: protectedInputs.filter(item => item.outcome === 'does_not_match').length,
    cannotTest: inputs.filter(item => item.outcome === 'cannot_test').length,
  };
  const flags = [
    ...(counts.protectedMatches ? ['touches_protected_reference' as const] : []),
    ...(counts.missedTargets ? ['misses_selected_target' as const] : []),
    ...(counts.cannotTest ? ['inputs_not_tested' as const] : []),
  ];
  const result = support !== 'supported' || counts.cannotTest === inputs.length ? 'not_assessed' as const
    : flags[0] ?? 'distinguishes_selected_inputs' as const;
  return { counts, flags, result };
}

/** Select the reported objects from the Case’s exact object coverage; never invent one. */
export function previewContainmentRehearsal(record: CaseRecord, raw: unknown, generatedAt: string) {
  iso(generatedAt, 'Rehearsal generation time');
  const selection = readContainmentRehearsalSelection(raw);
  const retained = caseIncidentObjects(record).map(item => item.object);
  for (const object of selection.reportedObjects)
    if (!retained.some(candidate => sameCaseResponseObject(candidate, object)))
      throw new TypeError('A selected reported object is not retained in this Case. Refresh the selection.');
  const control = parseContainmentControl(selection.control);
  // Only admitted, parsed parts leave the evaluator: never a raw reference, a rejected
  // input, credentials, a query or a fragment. Exact paths are an explicit opt-in.
  const describe = (role: 'reported' | 'protected', index: number, reference: string, extra: { label: string | null; objectKind: CaseResponseObject['kind'] | null; objectDigest: string | null }) => {
    const parsed = parseContainmentReference(reference);
    const evaluation = evaluateContainmentInput(control, parsed);
    const path = parsed.kind === 'url' ? parsed.path : null;
    return {
      id: `${role}-${index + 1}`, role, ...extra,
      host: parsed.kind === 'unreadable' ? null : parsed.host,
      scheme: parsed.kind === 'url' ? parsed.scheme : null,
      port: parsed.kind === 'url' ? parsed.port : null,
      path: selection.includeExactPaths ? path : null,
      pathDigest: path === null ? null : digestText(path),
      queryPresent: parsed.kind === 'url' ? parsed.queryPresent : false,
      outcome: evaluation.outcome,
      reason: evaluation.reason,
    };
  };
  const inputs = [
      ...selection.reportedObjects.map((object, index) => describe('reported', index, object.identifier, {
        label: null, objectKind: object.kind, objectDigest: digestText(containmentObjectKey(object)) })),
      ...selection.protectedReferences.map((item, index) => describe('protected', index, item.reference, {
        label: item.label, objectKind: null, objectDigest: null })),
  ];
  const { counts, flags, result } = summariseRehearsal(inputs, control.support);
  // Control identity uses the admitted form; an unsupported control is identified only
  // by its layer, scope and support state, so a rejected value is never echoed or digested.
  const admittedControl = control.support !== 'supported' ? { layer: selection.control.layer, scope: selection.control.scope, support: control.support }
    : control.layer === 'http_url' ? { layer: control.layer, scope: control.scope, scheme: control.scheme, host: control.host, port: control.port, path: control.path,
      httpsPathVisibility: selection.control.httpsPathVisibility }
      : { layer: control.layer, scope: control.scope, host: control.host };
  const controlPath = control.support === 'supported' && control.layer === 'http_url' ? control.path : null;
  const report = {
    schema: CONTAINMENT_REHEARSAL_SCHEMA,
    version: CONTAINMENT_REHEARSAL_VERSION,
    profile: CONTAINMENT_CONTROL_PROFILE,
    generatedAt,
    case: { id: record.id, domain: record.domain },
    control: {
      layer: control.support === 'supported' ? control.layer : null,
      scope: control.support === 'supported' ? control.scope : null,
      httpsPathVisibility: selection.control.httpsPathVisibility,
      support: control.support as ControlSupport,
      visibility: control.support === 'supported' ? CONTAINMENT_CONTROL_LAYERS[control.layer].sees : null,
      scheme: control.support === 'supported' && control.layer === 'http_url' ? control.scheme : null,
      host: control.support === 'supported' ? control.host : null,
      port: control.support === 'supported' && control.layer === 'http_url' ? control.port : null,
      path: selection.includeExactPaths ? controlPath : null,
      pathDigest: controlPath === null ? null : digestText(controlPath),
      digest: digestText(JSON.stringify(admittedControl)),
    },
    result,
    flags,
    counts,
    inputs,
    dnsExposure: selection.exposure ? {
      unit: 'rows' as const,
      window: selection.exposure.window,
      rowsExamined: selection.exposure.coverage.rowsExamined,
      // Only cohort rows contribute sensor labels; excerpt-wide coverage is counts only.
      sensors: [...new Set(selection.exposure.sightings.flatMap(sighting => sighting.sensors.map(item => item.value)))].sort(),
      sensorRecordedRows: selection.exposure.coverage.sensorRecordedRows,
      sensorNotRecordedRows: selection.exposure.coverage.sensorNotRecordedRows,
      hostnames: selection.exposure.sightings.map(sighting => ({
        hostname: sighting.hostname, rows: sighting.rows, state: sighting.state, firstAt: sighting.firstAt, lastAt: sighting.lastAt,
        relation: exposureRelation(control, sighting.hostname),
      })),
      note: 'DNS rows show names that were queried in the examined excerpt. They cannot show which URL paths were requested or establish that anyone visited a page.',
    } : null,
    exactPathsIncluded: selection.includeExactPaths,
    enforcement: 'not_assessed' as const,
    actionsPerformed: false as const,
    limitations: [...CONTAINMENT_REHEARSAL_LIMITATIONS],
  };
  if (new TextEncoder().encode(JSON.stringify(report)).byteLength > MAX_REHEARSAL_OUTPUT_BYTES)
    throw new TypeError('The selected rehearsal exceeds 128 KiB. Choose fewer inputs; nothing was silently omitted.');
  return report;
}

export type ContainmentRehearsal = ReturnType<typeof previewContainmentRehearsal>;

export function readContainmentRehearsalInput(raw: unknown, generatedAt: string): ContainmentRehearsal {
  const input = exact(raw, ['schema', 'version', 'caseExport', 'caseId', 'selection'], 'Containment rehearsal input');
  if (input.schema !== CONTAINMENT_REHEARSAL_INPUT_SCHEMA || input.version !== CONTAINMENT_REHEARSAL_VERSION)
    throw new TypeError('Unsupported containment rehearsal input version.');
  const caseId = text(input.caseId, 'Selected Case ID', 240);
  const selected = readEditableCaseExport(JSON.stringify(input.caseExport)).filter(record => record.id === caseId);
  if (selected.length !== 1) throw new TypeError('Select one unambiguous Case from the supported export.');
  return previewContainmentRehearsal(selected[0]!, input.selection, generatedAt);
}

export const CONTAINMENT_REHEARSAL_RESULT_LABELS = Object.freeze({
  touches_protected_reference: 'Touches a protected reference',
  misses_selected_target: 'Misses a selected reported object',
  inputs_not_tested: 'Some selected inputs could not be tested',
  distinguishes_selected_inputs: 'Distinguishes the selected inputs only',
  not_assessed: 'Not assessed',
});
export const CONTAINMENT_EXPOSURE_RELATION_LABELS = Object.freeze({
  host_matched_by_rule: 'Rule matches this queried hostname',
  host_not_matched: 'Rule does not match this queried hostname',
  path_impact_not_verifiable: 'DNS rows cannot verify URL-path impact',
  host_not_in_rule: 'Hostname is not the rule host',
  not_assessed: 'Not assessed',
});

/** Display name from admitted parts only; a withheld path shows its digest prefix. */
export function containmentAdmittedName(item: Readonly<{ scheme: string | null; host: string | null; port: string | null; path: string | null; pathDigest: string | null }>): string {
  if (!item.host) return 'unreadable reference (not shown)';
  if (!item.scheme) return item.host;
  const port = item.port && item.port !== (item.scheme === 'https' ? '443' : '80') ? `:${item.port}` : '';
  return `${item.scheme}://${item.host}${port}${item.path ?? (item.pathDigest ? ` · path ${item.pathDigest.slice(0, 19)}…` : '')}`;
}

function inputLine(item: ContainmentRehearsal['inputs'][number]): string {
  const escape = escapeCaseMarkdownInline;
  const name = containmentAdmittedName(item);
  const reason = item.reason ? ` — ${CONTAINMENT_CANNOT_TEST_REASONS[item.reason]}` : '';
  return `- ${escape(item.label ?? item.objectKind ?? item.role)} (${item.id}): ${escape(name)}${item.queryPresent ? ' · query not evaluated' : ''}${reason}`;
}

export function formatContainmentRehearsal(report: ContainmentRehearsal): string {
  const escape = escapeCaseMarkdownInline;
  const group = (title: string, items: ContainmentRehearsal['inputs']) => ['', `## ${title} (${items.length})`, '', ...(items.length ? items.map(inputLine) : ['- None in the selected inputs.'])];
  const layer = report.control.layer ? CONTAINMENT_CONTROL_LAYERS[report.control.layer].label : 'Unsupported or unreadable rule';
  const lines = [
    '# Containment rehearsal',
    '',
    `Case: ${escape(report.case.domain)} · ${escape(report.case.id)} · generated ${report.generatedAt}`,
    `Proposed control: ${escape(layer)}${report.control.scope ? ` · ${escape(CONTAINMENT_CONTROL_SCOPES[report.control.scope])}` : ''}${report.control.host ? ` · ${escape(containmentAdmittedName(report.control))}` : ''} · control ${report.control.support.replaceAll('_', ' ')}`,
    ...(report.control.visibility ? [`Layer visibility: ${report.control.visibility}`] : []),
    `Result: ${CONTAINMENT_REHEARSAL_RESULT_LABELS[report.result]} · enforcement not assessed · no actions performed`,
    ...group('Protected references matched', report.inputs.filter(item => item.role === 'protected' && item.outcome === 'matches')),
    ...group('Reported objects the control misses', report.inputs.filter(item => item.role === 'reported' && item.outcome === 'does_not_match')),
    ...group('Inputs that cannot be tested', report.inputs.filter(item => item.outcome === 'cannot_test')),
    ...group('Intended matches', report.inputs.filter(item => item.role === 'reported' && item.outcome === 'matches')),
    ...group('Protected references not matched by this rule', report.inputs.filter(item => item.role === 'protected' && item.outcome === 'does_not_match')),
  ];
  if (report.dnsExposure) {
    lines.push('', `## Selected DNS rows (${report.dnsExposure.window.start} to ${report.dnsExposure.window.end}; ${report.dnsExposure.rowsExamined} examined rows)`, '');
    for (const item of report.dnsExposure.hostnames)
      lines.push(`- ${escape(item.hostname)}: ${item.rows} rows · ${CONTAINMENT_EXPOSURE_RELATION_LABELS[item.relation]}`);
    lines.push(`- ${report.dnsExposure.note}`);
  }
  lines.push('', '## Boundaries', '', ...report.limitations.map(value => `- ${value}`));
  return `${lines.join('\n')}\n`;
}

const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/u;
const nullableDigest = (value: unknown, label: string) => {
  if (value !== null && (typeof value !== 'string' || !SHA256_DIGEST.test(value))) throw new TypeError(`${label} is malformed.`);
  return value as string | null;
};

/**
 * Admit a retained rehearsal file as a reviewed proposal. Only identity, control
 * and per-input outcomes are needed later; the reader refuses unknown fields,
 * versions and malformed digests rather than repairing them.
 */
export function readContainmentRehearsalDocument(raw: unknown) {
  const root = exact(raw, ['schema', 'version', 'profile', 'generatedAt', 'case', 'control', 'result', 'flags', 'counts', 'inputs', 'dnsExposure', 'exactPathsIncluded', 'enforcement', 'actionsPerformed', 'limitations'], 'Retained containment rehearsal');
  if (root.schema !== CONTAINMENT_REHEARSAL_SCHEMA || root.version !== CONTAINMENT_REHEARSAL_VERSION || root.profile !== CONTAINMENT_CONTROL_PROFILE
    || root.enforcement !== 'not_assessed' || root.actionsPerformed !== false || typeof root.exactPathsIncluded !== 'boolean') {
    throw new TypeError('Unsupported retained containment rehearsal.');
  }
  iso(root.generatedAt, 'Rehearsal generation time');
  const caseRef = exact(root.case, ['id', 'domain'], 'Rehearsal Case');
  const control = exact(root.control, ['layer', 'scope', 'httpsPathVisibility', 'support', 'visibility', 'scheme', 'host', 'port', 'path', 'pathDigest', 'digest'], 'Rehearsal control');
  const digest = nullableDigest(control.digest, 'Control digest');
  if (!digest) throw new TypeError('A retained rehearsal requires its control digest.');
  const inputs = array(root.inputs, 'Rehearsal inputs', MAX_REHEARSAL_REPORTED_OBJECTS + MAX_REHEARSAL_PROTECTED_REFERENCES, 1).map(value => {
    const item = exact(value, ['id', 'role', 'label', 'objectKind', 'objectDigest', 'host', 'scheme', 'port', 'path', 'pathDigest', 'queryPresent', 'outcome', 'reason'], 'Rehearsal input');
    const role = enumeration(item.role, ['reported', 'protected'] as const, 'Rehearsal input role');
    const objectDigest = nullableDigest(item.objectDigest, 'Reported object digest');
    if ((role === 'reported') !== (objectDigest !== null)) throw new TypeError('Only reported objects carry an object digest.');
    if (item.label !== null) readLabel(item.label, 'Protected reference label');
    return { id: text(item.id, 'Rehearsal input ID', 24), role, label: item.label as string | null, objectDigest,
      host: item.host === null ? null : text(item.host, 'Rehearsal input host', 253),
      outcome: enumeration(item.outcome, ['matches', 'does_not_match', 'cannot_test'] as const, 'Rehearsal input outcome') };
  });
  const reported = inputs.filter(input => input.role === 'reported');
  if (!reported.length || reported.length > MAX_REHEARSAL_REPORTED_OBJECTS
    || inputs.length - reported.length > MAX_REHEARSAL_PROTECTED_REFERENCES) {
    throw new TypeError('Invalid number of reported objects or protected references.');
  }
  if (new Set(inputs.map(input => input.id)).size !== inputs.length
    || new Set(reported.map(input => input.objectDigest)).size !== reported.length) {
    throw new TypeError('Rehearsal input IDs and reported objects must be unique.');
  }
  const support = enumeration(control.support, ['supported', 'unsupported_layer', 'unknown_syntax'] as const, 'Control support');
  const { counts, flags, result } = summariseRehearsal(inputs, support);
  const suppliedCounts = exact(root.counts, Object.keys(counts), 'Rehearsal summary counts');
  const suppliedFlags = array(root.flags, 'Rehearsal summary flags', flags.length, flags.length);
  if (root.result !== result || flags.some((flag, index) => flag !== suppliedFlags[index])
    || Object.entries(counts).some(([key, count]) => suppliedCounts[key] !== count)
    || (support !== 'supported' && counts.cannotTest !== inputs.length)) {
    throw new TypeError('The retained rehearsal summary does not match its inputs.');
  }
  return {
    generatedAt: root.generatedAt as string,
    caseId: text(caseRef.id, 'Rehearsal Case ID', 240),
    domain: text(caseRef.domain, 'Rehearsal Case domain', 253),
    control: { layer: control.layer === null ? null : enumeration(control.layer, Object.keys(CONTAINMENT_CONTROL_LAYERS) as ContainmentControlLayer[], 'Control layer'),
      scope: control.scope === null ? null : enumeration(control.scope, Object.keys(CONTAINMENT_CONTROL_SCOPES) as ContainmentControlScope[], 'Control scope'),
      support,
      host: control.host === null ? null : text(control.host, 'Control host', 253), digest },
    result,
    inputs,
  };
}

export type RetainedContainmentRehearsal = ReturnType<typeof readContainmentRehearsalDocument>;
export { CONTAINMENT_REHEARSAL_FILE_NAME } from './case-containment-proposal.mts';
