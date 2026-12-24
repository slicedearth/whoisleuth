import { QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';
import { normalizeExplicitIsoTimestamp, qualifyPublishedTime } from '../packages/evidence/observation.mts';
import { recordOrNull as record } from './json-record.mts';

type Row = Record<string, unknown>;
type ClockIssue = { timeStatus: 'rejected' } | { timeStatus: 'after_export'; reportedAt: string };
export type ClockIssues = Partial<Record<Family, ClockIssue>>;

const labels = {
  availability: 'Availability',
  'reverse-dns': 'Reverse DNS',
  'network-context': 'Observed network context',
  'network-rdap': 'IP RDAP',
  'security-txt': 'security.txt',
  sslbl: 'Certificate warning comparison',
  dns: 'DNS',
  delegation: 'Direct nameserver samples',
  caa: 'Inherited CAA',
  http: 'HTTP',
  tls: 'TLS',
  'page-identity': 'Page identity',
  technology: 'Technology profile',
  'browser-libraries': 'Browser libraries',
  'security-posture': 'Passive security posture',
  credentialSurface: 'Credential surface',
  'structured-data': 'Structured data',
  'page-role': 'Page role',
  'client-behaviour': 'Client behaviour',
  'registrar-standing': 'Registrar standing',
};
type Family = keyof typeof labels;

// Lifecycle comparisons block both explicitly missing and rejected clocks.
// Publications must still distinguish an absent time from a withheld one.
export function registrationClockForReport(diagnostic: Row, clock: unknown) {
  return diagnostic.timeStatus === 'missing' ? null : clock;
}

export function clockLimitNote(label: string, status: ClockIssue['timeStatus'], assessment = false): string {
  const what = assessment ? 'assessment withheld' : 'observation time withheld';
  return label + ': ' + what + (status === 'after_export'
    ? ' because the reported time is later than the export.'
    : ' because the collection time could not be verified.');
}

export function clockIssueSummary(value: unknown): string[] {
  const issues = record(value);
  if (!issues) return [];
  const summaries: string[] = [];
  for (const [id, label] of Object.entries(labels)) {
    const issue = record(issues[id]);
    if (!issue) continue;
    if (issue.timeStatus === 'after_export' || issue.timeStatus === 'rejected') {
      summaries.push(clockLimitNote(label, issue.timeStatus, id === 'registrar-standing'));
    }
  }
  return summaries;
}

// Only collector clocks. Validity windows, registry events, publisher updates
// and catalogue dates inside individual records are not observation times.
const availabilityPaths = {
  dns: ['dns'],
  delegation: ['dns', 'delegation'],
  caa: ['dns', 'caaPolicy'],
  http: ['http'],
  tls: ['tls'],
  'page-identity': ['pageIdentity'],
  technology: ['technologyProfile'],
  'browser-libraries': ['technologyProfile', 'browserLibraryProfile'],
  'security-posture': ['securityPosture'],
  credentialSurface: ['credentialSurfaceProfile'],
  'structured-data': ['structuredDataIdentity'],
  'page-role': ['pageRoleProfile'],
  'client-behaviour': ['clientBehaviorProfile'],
} as const satisfies Partial<Record<Family, readonly string[]>>;

function clockPaths(portable: boolean): Partial<Record<Family, string[][]>> {
  const network = portable ? 'network' : 'networkContext';
  const paths: Partial<Record<Family, string[][]>> = {
    'reverse-dns': [['sources', 'reverseDns'], ['diagnostics', 'reverseDns']],
    'network-context': [['sources', network]],
    'network-rdap': [['sources', network, 'rdap'], ['diagnostics', 'network']],
    'security-txt': [['sources', 'securityTxt'], ['diagnostics', 'securityTxt']],
    sslbl: [['sources', 'sslbl'], ['diagnostics', 'sslbl']],
  };
  if (!portable) paths.availability = [['availability'], ['diagnostics', 'availability']];
  for (const [id, path] of Object.entries(availabilityPaths)) paths[id as Family] = [['availability', ...path]];
  return paths;
}

const privatePaths = clockPaths(false);
const portablePaths = clockPaths(true);

function at(root: Row, path: string[]) {
  return path.reduce<Row | null>((parent, key) => record(parent?.[key]), root);
}

function replaceAt(root: Row, path: string[], replacement: Row): Row {
  const [key, ...rest] = path;
  if (!key) throw new TypeError('Missing observation field.');
  return { ...root, [key]: rest.length ? replaceAt(root[key] as Row, rest, replacement) : replacement };
}

function readIssue(raw: unknown, exportedAt: string, portable: boolean): ClockIssue | null {
  const issue = record(raw);
  if (!issue) return null;
  const count = Object.keys(issue).length;
  if (issue.timeStatus === 'rejected' && count === 1) return { timeStatus: 'rejected' };
  const time = normalizeExplicitIsoTimestamp(issue.reportedAt);
  if (portable && count === 2 && issue.timeStatus === 'after_export' && time && time === issue.reportedAt && time > exportedAt) {
    return { timeStatus: 'after_export', reportedAt: time };
  }
  return null;
}

type Layers = { sources: Row; diagnostics: Row; availability: Row | null };
type Boundary = { capturedAt?: unknown; exportedAt: string; portable: boolean };

function clockFields(id: string) {
  if (id === 'network-rdap') return ['fetchedAt'];
  if (id === 'dns' || id === 'http' || id === 'tls') return ['observedAt', 'checkedAt'];
  return ['observedAt'];
}

function withheld(layers: Layers, id: string, paths: string[][]) {
  const records = paths.map(path => at(layers, path)).filter(row => row !== null);
  return records.length > 0 && records.every(row => clockFields(id).every(key => row[key] == null));
}

/** Copy just the affected paths. A second copy in diagnostics must not
 * restore an unusable clock. Preserve the collector's outcome separately. */
export function qualifyLookupObservations<T extends Layers>(layers: T, boundary: Boundary) {
  const { capturedAt, exportedAt, portable } = boundary;
  const paths = portable ? portablePaths : privatePaths;
  const issues: ClockIssues = {};
  let malformed = false;
  let result: Layers = layers;
  for (const [key, locations] of Object.entries(paths)) {
    const id = key as Family;
    const fields = clockFields(id);
    const values = locations.flatMap(path => {
      const source = at(result, path);
      return fields.map(field => source?.[field]);
    }).filter(value => value != null);
    if (!values.length) continue;
    const clock = qualifyPublishedTime(values[0], capturedAt, exportedAt);
    const normalised = values.map(normalizeExplicitIsoTimestamp);
    if (normalised.includes(null)) malformed = true;
    const disagree = normalised.some(value => value !== normalised[0]);
    if (clock.observedAt && !disagree) continue;
    issues[id] = !disagree && clock.timeStatus === 'after_export'
      ? { timeStatus: 'after_export', reportedAt: clock.reportedAt } : { timeStatus: 'rejected' };
    for (const path of locations) {
      const source = at(result, path);
      if (!source || fields.every(field => source[field] == null)) continue;
      const replacement = { ...source };
      for (const field of fields) {
        if (!Object.hasOwn(source, field)) continue;
        // A present but withheld clock must keep the shape of a versioned
        // profile. Do not add a clock to a legacy source that omitted it.
        replacement[field] = null;
      }
      result = replaceAt(result, path, replacement) as Layers;
    }
  }
  return { ...result as T, issues, malformed, changed: result !== layers };
}

/** A narrower projection may omit an entire family. Only carry a rejection
 * forward when the corresponding undated publication also survives. */
export function retainedClockIssues(value: unknown, layers: Layers): ClockIssues {
  const prior = record(value);
  const retained: ClockIssues = {};
  if (!prior) return retained;
  for (const [key, paths] of Object.entries(portablePaths)) {
    if (record(prior[key])?.timeStatus !== 'rejected') continue;
    if (withheld(layers, key, paths)) retained[key as Family] = { timeStatus: 'rejected' };
  }
  return retained;
}

export function validClockIssues(layers: Layers, standing: unknown, boundary: Boundary) {
  const { clockIssues } = layers.diagnostics;
  if (clockIssues === undefined) return true;
  const issues = record(clockIssues);
  if (!issues || !Object.keys(issues).length) return false;
  const paths = boundary.portable ? portablePaths : privatePaths;
  return Object.entries(issues).every(([key, value]) => {
    if (!readIssue(value, boundary.exportedAt, boundary.portable)) return false;
    if (key === 'registrar-standing') return standing == null;
    if (!Object.hasOwn(paths, key)) return false;
    return withheld(layers, key, paths[key as Family]!);
  });
}

/** Both current readers check before replay. Never silently repair a
 * contradictory current export. Earlier exports did not enforce this bound. */
export function portableLookupObservations(version: number, layers: Layers, standing: unknown, exportedAt: string) {
  const boundary = { portable: true, exportedAt };
  const result = qualifyLookupObservations(layers, boundary);
  // Older exports can predate a valid observation, but that is not
  // permission to repair a malformed source timestamp on import.
  if (result.malformed) return null;
  if (version < QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION) {
    return layers.diagnostics.clockIssues === undefined ? result : null;
  }
  if (result.changed || !validClockIssues(layers, standing, boundary)) return null;
  return { ...result, issues: (layers.diagnostics.clockIssues ?? {}) as ClockIssues };
}
