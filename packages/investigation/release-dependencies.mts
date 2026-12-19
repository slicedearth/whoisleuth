import { array, enumeration, exact, exactOptional, integer, record, text } from '../evidence/artifact-structure.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { parseCredentialFreeHttpUrl } from '../evidence/lookup-target.mts';
import { RELEASE_INPUT_SCHEMA } from '../contracts/release-dependencies.mts';

const MAX_RELEASES = 40;
const MAX_ENDPOINTS = 80;

function alias(value: unknown): string {
  const id = text(value, 'release alias', 64);
  if (!/^[a-z0-9][a-z0-9._+-]*$/iu.test(id)) throw new TypeError('Use short release aliases without account details.');
  return id;
}

function time(value: unknown, latest?: string) {
  const at = normalizeExplicitIsoTimestamp(value);
  if (!at || (latest && at > latest)) throw new TypeError('Check release dates, including the review time.');
  return at;
}

function host(value: unknown) {
  const input = text(value, 'endpoint host', 254);
  const canonical = normalizeDomain(input);
  if (!canonical || canonical !== input.toLowerCase().replace(/\.$/u, '')) throw new TypeError('Enter an exact hostname, not a URL.');
  return canonical;
}

// Only explicitly selected, top-level CycloneDX 1.6 services are in scope.
// Never project service names, other BOM metadata or endpoint paths into results.
function serviceEndpoints(value: unknown) {
  const input = exact(value, ['bom', 'selection'], 'service selection');
  const bom = record(input.bom, 'service inventory');
  if (bom.bomFormat !== 'CycloneDX' || bom.specVersion !== '1.6') throw new TypeError('Choose a CycloneDX 1.6 service inventory.');
  const services = array(bom.services, 'services', 100, 1).map(item => record(item, 'service'));
  const selection = new Set<string>();
  let missing = false;
  const endpoints: { host: string; role: string }[] = [];
  for (const item of array(input.selection, 'selection', 20, 1)) {
    const selected = exact(item, ['ref', 'role'], 'selected service');
    const ref = text(selected.ref, 'service reference', 256);
    if (selection.has(ref)) throw new TypeError('Choose each service reference once.');
    selection.add(ref);
    const role = alias(selected.role);
    const matches = services.filter(service => service['bom-ref'] === ref);
    if (matches.length !== 1) throw new TypeError('Select an unambiguous top-level service reference.');
    const service = matches[0]!;
    const urls = array(service.endpoints ?? [], 'service endpoints', MAX_ENDPOINTS);
    if (!urls.length || service.services !== undefined) missing = true;
    for (const url of urls) {
      const parsed = parseCredentialFreeHttpUrl(url, 2048);
      const name = parsed && normalizeDomain(parsed.hostname);
      if (!name) { missing = true; continue; }
      if (endpoints.length >= MAX_ENDPOINTS) throw new TypeError('Too many selected service endpoints.');
      endpoints.push({ host: name, role });
    }
  }
  return { endpoints, missing };
}

export function reviewReleaseDependencies(raw: unknown, now: string) {
  const input = exact(raw, ['schema', 'version', 'service', 'target', 'policy', 'releases', 'sightings'], 'release inventory');
  if (input.schema !== RELEASE_INPUT_SCHEMA || input.version !== 1) throw new TypeError('Unsupported release inventory.');
  const reviewedAt = time(now);
  const service = alias(input.service);
  const target = host(input.target);
  const policy = enumeration(input.policy, ['all_releases', 'supported_releases'] as const, 'review policy');
  const releases = array(input.releases, 'release list', MAX_RELEASES, 1).map(value => {
    const release = exactOptional(value, ['version', 'sequence', 'observedAt', 'support', 'coverage', 'dependencies'], ['cycloneDx'], 'release');
    const version = alias(release.version);
    const sequence = integer(release.sequence, 'release sequence', 1, 1_000_000);
    const observedAt = time(release.observedAt, reviewedAt);
    const window = release.support === null ? null : exact(release.support, ['from', 'until'], 'support interval');
    const support = window && { from: time(window.from), until: time(window.until) };
    if (support && support.from >= support.until) throw new TypeError('Support must end after it starts.');
    const status = !support ? 'unknown' : reviewedAt < support.from ? 'upcoming' : reviewedAt < support.until ? 'supported' : 'ended';
    const coverage = enumeration(release.coverage, ['complete', 'partial'] as const, 'release coverage');
    const direct = array(release.dependencies, 'dependencies', MAX_ENDPOINTS).map(item => {
      const dep = exact(item, ['host', 'role'], 'endpoint');
      return { host: host(dep.host), role: alias(dep.role) };
    });
    const selected = release.cycloneDx === undefined ? null : serviceEndpoints(release.cycloneDx);
    const matching = [...direct, ...(selected?.endpoints ?? [])].filter(entry => entry.host === target);
    const complete = coverage === 'complete' && !selected?.missing;
    return { version, sequence, observedAt, support, status, complete,
      roles: [...new Set(matching.map(item => item.role))].sort(),
      reference: matching.length ? 'listed' : complete ? 'not_listed' : 'unknown' };
  }).sort((a, b) => a.sequence - b.sequence);
  if (new Set(releases.map(r => r.version)).size !== releases.length || new Set(releases.map(r => r.sequence)).size !== releases.length) {
    throw new TypeError('Each version and release position must be unique.');
  }
  const sightings = array(input.sightings, 'sightings', 100).map(row => {
    const sighting = exact(row, ['host', 'source', 'observedAt'], 'sighting');
    return { host: host(sighting.host), source: enumeration(sighting.source, ['dns', 'har'] as const, 'sighting source'),
      observedAt: time(sighting.observedAt, reviewedAt) };
  }).filter(row => row.host === target);
  let previouslyListed = false;
  const rows = releases.map((release, index) => {
    const prior = releases[index - 1];
    const gap = prior !== undefined && (release.sequence !== prior.sequence + 1 || release.observedAt < prior.observedAt);
    if (gap || release.reference === 'unknown') previouslyListed = false;
    const reintroduced = previouslyListed && release.reference === 'listed' && prior?.reference === 'not_listed';
    if (release.reference === 'listed') previouslyListed = true;
    const inScope = policy === 'all_releases' || release.status !== 'ended';
    return { ...release, gap, reintroduced, inScope };
  });
  const covered = rows.filter(row => row.inScope);
  const references = covered.filter(row => row.reference === 'listed').length;
  const incomplete = !covered.length || rows.some(row => row.gap)
    || covered.some(row => !row.complete || (policy === 'supported_releases' && row.status === 'unknown'));
  const state = references ? 'reference_found' : incomplete ? 'incomplete' : 'not_listed';
  return { service, target, policy, reviewedAt, rows, sightings, references, incomplete, state,
    gate: { pass: state === 'not_listed' } };
}

export type ReleaseReview = ReturnType<typeof reviewReleaseDependencies>;

export function formatReleaseReview(result: ReleaseReview) {
  return [
    `Which releases still name ${result.target}? · ${result.service} · ${result.policy}`,
    `${result.references} in-scope releases list this host. Coverage: ${result.incomplete ? 'incomplete' : 'as declared'}.`,
    ...result.rows.map(row => `  ${row.version} · ${row.status} · ${row.reference.replace('_', ' ')} ${row.roles.join(', ')} · ${row.observedAt}${row.reintroduced ? ' · reintroduced' : ''}${row.gap ? ' · gap or dates out of order' : ''}`),
    `${result.sightings.length} separate sightings. A host match does not identify a client release.`,
    'Check older clients and missing versions before changing the endpoint. This does not establish that a registration can be surrendered.', '',
  ].join('\n');
}
