import { QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';
import { rdapPublicationTime, registrationClockRejected, registrationTime } from '../packages/evidence/registry-dates.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { whoisPublicationTime } from './whois-contracts.mts';

type Row = Readonly<Record<string, unknown>>;
type Field = 'fetchedAt' | 'queriedAt';

const row = (value: unknown): Row =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};

function validTime(diagnostic: Row, field: Field, boundary: unknown, portable: boolean) {
  const status = diagnostic.timeStatus;
  const time = diagnostic[field];
  if (status === 'after_export') {
    const exportedAt = normalizeExplicitIsoTimestamp(boundary);
    const reportedAt = normalizeExplicitIsoTimestamp(diagnostic.reportedAt);
    return portable && diagnostic.status === 'partial' && time === null && !!exportedAt
      && !!reportedAt && reportedAt === diagnostic.reportedAt && reportedAt > exportedAt;
  }
  if (Object.hasOwn(diagnostic, 'reportedAt')) return false;
  if (status === 'accepted' || (portable && status === 'legacy')) {
    return !!time && registrationTime(time, boundary === undefined ? time : boundary).observedAt === time;
  }
  if (status === 'missing') return time === null;
  return status === 'rejected' && time === null
    && !['success', 'complete', 'not_found'].includes(String(diagnostic.status));
}

/** Full private responses can carry raw, rejected times. With a marked
 * diagnostic, only an accepted clock can be used, and it must be the one
 * in the corresponding reply. Earlier documents have no such marker. */
export function validLookupRegistrationTimes(document: Row) {
  const diagnostics = row(document.diagnostics);
  const rdap = row(document.rdap);
  const registry = row(diagnostics.rdap);
  const registrar = row(registry.registrar);
  const whois = row(document.whois);
  const directory = row(diagnostics.whois);
  function matches(diagnostic: Row, field: Field, supplied: unknown) {
    if (!Object.hasOwn(diagnostic, 'timeStatus')) return true;
    if (!validTime(diagnostic, field, document.generatedAt, false)) return false;
    if (diagnostic.timeStatus === 'accepted') {
      return normalizeExplicitIsoTimestamp(supplied) === diagnostic[field];
    }
    return !['success', 'complete', 'not_found'].includes(String(diagnostic.status));
  }
  if (!matches(registry, 'fetchedAt', rdap.fetchedAt)) return false;
  const publication = row(rdap.registrarRdap);
  if (registrar.timeStatus !== undefined && registrar.status !== publication.status) return false;
  if (!matches(registrar, 'fetchedAt', publication.fetchedAt)) return false;
  if (directory.timeStatus === undefined) return true;
  if (directory.timeStatus === 'accepted' && whois.queriedAt != null
    && normalizeExplicitIsoTimestamp(whois.queriedAt) !== directory.queriedAt) return false;
  const authority = document.type === 'domain' ? row(whois.parsed).authoritativeHop : null;
  return matches(directory, 'queriedAt', whoisPublicationTime(whois.chain, authority, 'live'));
}

/** Both portable readers require the same positive evidence. An error
 * wrapper has no publication clock of its own. */
export function validPortableRegistrationTimes(
  version: number, diagnostics: Row, sources: Row, generatedAt: unknown,
) {
  const registry = row(diagnostics.rdap);
  const directory = row(diagnostics.whois);
  const registrar = row(registry.registrar);
  if (version < QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION) {
    return [registry, directory, registrar].every(item =>
      !Object.hasOwn(item, 'timeStatus') && !Object.hasOwn(item, 'reportedAt'));
  }
  function matches(diagnostic: Row, source: Row, field: Field) {
    return validTime(diagnostic, field, generatedAt, true)
      && (source.status === 'error' ? !Object.hasOwn(source, field) : source[field] === diagnostic[field]);
  }
  return matches(registry, row(sources.rdap), 'fetchedAt')
    && matches(directory, row(sources.whois), 'queriedAt')
    && (registry.registrar === undefined || validTime(registrar, 'fetchedAt', generatedAt, true));
}

/** Old exports could retain a raw time even when a partial diagnostic
 * cleared it. Keep the file readable without using that time for ordering. */
export function replayRegistrationTime(id: 'rdap' | 'whois', source: Row, diagnostic: Row, generatedAt: string) {
  const field = id === 'rdap' ? 'fetchedAt' : 'queriedAt';
  const supplied = source[field] ?? diagnostic[field];
  const clock = id === 'rdap'
    ? rdapPublicationTime(source, diagnostic, generatedAt)
    : registrationClockRejected('whois', diagnostic) ? null : registrationTime(supplied, generatedAt).observedAt;
  const ambiguous = diagnostic.timeStatus === undefined && supplied != null && !clock;
  const afterExport = diagnostic.timeStatus === 'after_export' && validTime(diagnostic, field, generatedAt, true)
    ? normalizeExplicitIsoTimestamp(diagnostic.reportedAt) : null;
  return { observedAt: clock || null, ambiguous, afterExport };
}
