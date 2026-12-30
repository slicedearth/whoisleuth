import { normalizeExplicitIsoTimestamp, qualifyObservationTime } from '../packages/evidence/observation.mts';
import { registrationClockRejected } from '../packages/evidence/registry-dates.mts';
import { registrationContactScope } from '../packages/evidence/registration-nameservers.mts';
import { parseLookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import { recordOrEmpty as row, recordOrNull, type UnknownRecord as Row } from './json-record.mts';
import { validLookupRegistrationTimes } from './lookup-registration-times.mts';
import { qualifyLookupObservations, validClockIssues } from './lookup-observation-times.mts';
import { registrarStandingObservedBy, resolveRegistrarIanaId, validRegistrarStanding } from './registrar-standing-contract.mts';
import { buildRegistryInsights } from './registry-insights.mts';

/** A source can settle before the system clock moves backwards. Only the
 * two fresh writers may downgrade such an otherwise consistent diagnostic.
 * Keep the original registration responses, not the derived date claims. */
function boundCollectedRegistration(document: Row, generatedAt: string): Row {
  const diagnostics = row(document.diagnostics);
  const rdap = row(document.rdap);
  const whois = row(document.whois);
  const registry = row(diagnostics.rdap);
  const registrar = row(registry.registrar);
  const directory = row(diagnostics.whois);
  function limit(source: Row, field: 'queriedAt' | 'fetchedAt'): Row {
    if (source.timeStatus !== 'accepted' || qualifyObservationTime(source[field], generatedAt).observedAt) return source;
    const status = ['success', 'complete', 'not_found'].includes(String(source.status)) ? 'partial' : source.status;
    return { ...source, status, [field]: null, timeStatus: 'rejected' };
  }
  const limitedRegistry = limit(registry, 'fetchedAt');
  const limitedRegistrar = limit(registrar, 'fetchedAt');
  const limitedDirectory = limit(directory, 'queriedAt');
  if (limitedRegistry === registry && limitedRegistrar === registrar && limitedDirectory === directory) return document;
  if (!validLookupRegistrationTimes({ ...document, generatedAt: undefined })) return document;

  const publication = row(rdap.registrarRdap);
  const result: Record<string, unknown> = {
    ...document,
    diagnostics: {
      ...diagnostics,
      rdap: limitedRegistrar === registrar ? limitedRegistry : { ...limitedRegistry, registrar: limitedRegistrar },
      whois: limitedDirectory,
    },
  };
  if (limitedRegistrar !== registrar) {
    result.rdap = { ...rdap, registrarRdap: { ...publication, status: limitedRegistrar.status, fetchedAt: null } };
  }
  const receipt = parseLookupCollectionReceipt(document.collectionReceipt);
  if (receipt) {
    // Limit only completed rows whose own diagnostic was just downgraded.
    // A failed, absent or unrelated attempt must keep its original outcome.
    const prior = new Map<string, unknown>();
    if (limitedRegistry.status !== registry.status) prior.set('rdap', registry.status);
    if (limitedRegistrar.status !== registrar.status) prior.set('registrar_rdap', registrar.status);
    if (limitedDirectory.status !== directory.status) prior.set('whois', directory.status);
    const outcome = (state: unknown) => state === 'complete' ? 'success' : state;
    result.collectionReceipt = {
      ...receipt,
      sources: receipt.sources.map(item => item.attempt === 'started'
        && outcome(prior.get(item.source)) === outcome(item.settlement)
        ? { ...item, settlement: 'partial', complete: false } : item),
    };
  }
  const availability = recordOrNull(document.availability);
  if (availability && ((availability.source === 'rdap' && limitedRegistry !== registry)
    || (availability.source === 'whois' && limitedDirectory !== directory))) {
    result.availability = {
      ...availability, createdDate: null, createdDateIso: null, domainAgeDays: null,
      expiryDate: null, expiryDateIso: null, expiresInDays: null,
    };
  }
  if (document.registryInsights) {
    result.registryInsights = buildRegistryInsights({
      generatedAt,
      rdapParsed: rdap.parsed, rdapStatus: limitedRegistry.status,
      rdapFetchedAt: registrationClockRejected('rdap', limitedRegistry) ? '' : registry.fetchedAt,
      registrarRdapParsed: publication.parsed, registrarRdapStatus: limitedRegistrar.status,
      registrarRdapFetchedAt: registrationClockRejected('rdap', limitedRegistrar) ? '' : registrar.fetchedAt,
      whoisParsed: whois.parsed, whoisStatus: limitedDirectory.status,
      whoisQueriedAt: registrationClockRejected('whois', limitedDirectory) ? '' : directory.queriedAt,
      contactTimes: registrationContactScope(result).contactTimes,
    });
  }
  return result;
}

/** For an observation that has no clock note of its own: withhold a refused time and say that the observation is limited. */
export function boundObservation(value: unknown, boundary: string) {
  const observation = recordOrNull(value);
  if (!observation || qualifyObservationTime(observation.observedAt, boundary).timeStatus !== 'rejected') return value;
  const notes = Array.isArray(observation.limitations) ? observation.limitations.slice(0, 9) : [];
  return {
    ...observation, observedAt: null, complete: false,
    limitations: ['The observation time could not be verified at collection.', ...notes],
  };
}

// These private arrays are never projected into a portable Lookup. Each
// route or provider has its own observation: don't borrow its parent's time.
function boundRelatedObservations(document: Row, generatedAt: string) {
  const bounded = (value: unknown) => boundObservation(value, generatedAt);
  let result = document;
  const network = row(document.networkContext);
  const routes = network.abuseRouting;
  if (Array.isArray(routes)) {
    const next = routes.map(bounded);
    if (next.some((item, index) => item !== routes[index])) result = { ...result, networkContext: { ...network, abuseRouting: next } };
  }
  const intelligence = row(document.threatIntelligence);
  const providers = intelligence.providers;
  if (Array.isArray(providers)) {
    const next = providers.map(item => {
      const provider = row(item);
      const observation = bounded(provider.observation);
      return observation === provider.observation ? item : { ...provider, observation };
    });
    if (next.some((item, index) => item !== providers[index])) result = { ...result, threatIntelligence: { ...intelligence, providers: next } };
  }
  return result;
}

/** Run only on bounded JSON or the collector's own data. Imported registration
 * diagnostics and standing must pass their original admission checks first. */
export function boundLookupClocks(input: Row, origin: 'collected' | 'retained'): Row {
  const generatedAt = normalizeExplicitIsoTimestamp(input.generatedAt);
  if (!generatedAt) return input;
  const registration = origin === 'collected' ? boundCollectedRegistration(input, generatedAt) : input;
  const document = boundRelatedObservations(registration, generatedAt);
  const boundary = { capturedAt: generatedAt, exportedAt: generatedAt, portable: false };
  const layers = { sources: document, diagnostics: row(document.diagnostics), availability: recordOrNull(document.availability) };
  const standing = document.registrarStanding;
  if (!validClockIssues(layers, standing, boundary)) {
    throw new TypeError('Lookup observation times contradict their diagnostics.');
  }
  const projected = qualifyLookupObservations(layers, boundary);
  const omitStanding = origin === 'collected' && validRegistrarStanding(standing)
    && standing.ianaId === resolveRegistrarIanaId(row(document.rdap).parsed, row(document.whois).parsed)
    && !registrarStandingObservedBy(standing, generatedAt);
  if (!omitStanding && !projected.changed) return document;
  const clockIssues = { ...row(layers.diagnostics.clockIssues), ...projected.issues };
  const result: Row = {
    ...projected.sources,
    ...(projected.availability ? { availability: projected.availability } : {}),
    diagnostics: { ...projected.diagnostics, clockIssues },
  };
  if (omitStanding) {
    delete result.registrarStanding;
    clockIssues['registrar-standing'] = { timeStatus: 'rejected' };
  }
  return result;
}
