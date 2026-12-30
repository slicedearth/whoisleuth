import { isValidAsciiHostname } from '../packages/contracts/domain-name.mts';
import { HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION, QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';
import { validLookupObservationScope } from '../packages/evidence/lookup-target.mts';
import { registrationPublicationMatchesDomain } from '../packages/evidence/registration-nameservers.mts';
import { recordOrNull as record, type UnknownRecord } from './json-record.mts';

export const UNRELATED_DECISION_NOTE = 'The availability decision in this earlier export names another registration, so it is withheld.';

// The decision itself. Any other availability field can hold something collected.
const decisionFields = new Set(['applicable', 'domain', 'state', 'confidence', 'detail', 'source', 'registryContactsExcluded']);
const notCollected = new Set<unknown>(['unsupported', 'unavailable', 'skipped']);

/** Every outcome that a source states must agree that nothing was collected. A failed request still examined a host. */
function holdsObservation(value: unknown): boolean {
  if (value == null) return false;
  const source = record(value);
  const outcomes = [source?.state, source?.status, source?.outcome].filter(outcome => outcome != null);
  return !outcomes.length || !outcomes.every(outcome => notCollected.has(outcome)) || source?.fingerprintSha1 != null;
}

/** Earlier exports did not bind the availability decision to the Lookup registration.
 * One that names another registration stays readable only if it holds no host observation. */
function unrelatedDecision(query: UnknownRecord, availability: UnknownRecord, sources: UnknownRecord): boolean {
  const { domain } = availability;
  return typeof domain === 'string' && isValidAsciiHostname(domain)
    && query.registrableDomain != null && !registrationPublicationMatchesDomain(domain, query.registrableDomain)
    && Object.keys(availability).every(key => decisionFields.has(key))
    && ![sources.reverseDns, sources.network, sources.securityTxt, sources.sslbl].some(holdsObservation);
}

/** How every reader treats the availability record in a Lookup evidence export.
 * `withheld` keeps the export readable without its decision; `refused` means that the export must not be read. */
export function lookupEvidenceScope(
  version: unknown, query: UnknownRecord, availability: UnknownRecord, sources: UnknownRecord,
): 'accepted' | 'withheld' | 'refused' {
  const before = (schemaVersion: number) => typeof version === 'number' && version < schemaVersion;
  if (before(HOSTNAME_SCOPED_LOOKUP_EVIDENCE_SCHEMA_VERSION)
    && (availability.observationHostname !== undefined || availability.webObservationMode !== undefined)) return 'refused';
  if (validLookupObservationScope(availability, query)) return 'accepted';
  return before(QUALIFIED_TIME_LOOKUP_EVIDENCE_SCHEMA_VERSION) && unrelatedDecision(query, availability, sources) ? 'withheld' : 'refused';
}
