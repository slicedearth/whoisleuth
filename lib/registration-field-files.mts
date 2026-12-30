// Reads one selected file for the field history. Every format keeps its own reader and limits, and a file that its reader
// refuses is never read another way. The browser worker and the offline CLI use this same step.

import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import { readEditableCaseExport } from '../packages/cases/case-export-input.mts';
import { MAX_EDITABLE_CASE_INPUT_BYTES } from '../packages/contracts/case-portability.mts';
import { MAX_CLI_LOOKUP_BYTES } from '../packages/contracts/cli-lookup.mts';
import { BULK_SESSION_SCHEMA } from '../packages/contracts/workspace-portability.mts';
import { mergeBulkSessions } from '../packages/workspace/bulk-session-model.mts';
import { parseLookupEvidenceReplay } from './lookup-evidence-replay.mts';
import { bulkRegistrationCopy, caseRegistrationCopies, evidenceRegistrationCopy, lookupRegistrationCopy, type RetainedRegistrationCopy } from './registration-field-history.mts';
import { canonicalSavedLookup, isLookupEvidenceText, isSavedDomainLookup, selectSavedLookupReviewInput, type SavedLookupAdmission } from './saved-lookup-document.mts';

export const MAX_REGISTRATION_FILE_BYTES = Math.max(MAX_CLI_LOOKUP_BYTES, MAX_EDITABLE_CASE_INPUT_BYTES);
const DOMAIN_ONLY = 'The field history reads domain Lookups only.';

/** `position` keeps the copies of separate files apart. A Case or Bulk file can hold copies of several domains. */
export async function readRegistrationCopies(raw: string, position: number, admission: SavedLookupAdmission): Promise<RetainedRegistrationCopy[]> {
  const own = (copy: RetainedRegistrationCopy) => ({ ...copy, inputFile: position, id: `${position}:${copy.id}` });
  const evidence = async () => {
    const copy = evidenceRegistrationCopy(await parseLookupEvidenceReplay(raw, { includeRegistrationReadings: true }), 'evidence');
    if (!copy) throw new TypeError(DOMAIN_ONLY);
    return [own(copy)];
  };
  if (isLookupEvidenceText(raw)) return evidence();
  const root = parseBoundedJsonObject(raw, { label: 'The selected file', maximumBytes: MAX_REGISTRATION_FILE_BYTES, limits: boundedJsonLimitsForBytes(MAX_REGISTRATION_FILE_BYTES) });
  if (root.schema === BULK_SESSION_SCHEMA) {
    const { sessions, skipped, pruned } = mergeBulkSessions([], root);
    if (skipped || pruned) throw new TypeError('This Bulk session export holds sessions that cannot be read completely.');
    return sessions.flatMap(session => session.results.map(result => own(bulkRegistrationCopy(session, result))));
  }
  if (root.schema === undefined && Array.isArray(root.cases)) return readEditableCaseExport(raw).flatMap(record => caseRegistrationCopies(record).map(own));
  const selected = selectSavedLookupReviewInput(raw, admission);
  if (selected.kind === 'lookup_evidence') return evidence();
  if (!isSavedDomainLookup(selected.document)) throw new TypeError(DOMAIN_ONLY);
  return [own(lookupRegistrationCopy(canonicalSavedLookup(selected.document), 'lookup'))];
}

/** The one domain that every copy can be compared for, or null when the reader has to choose. */
export function sharedRegistrationDomain(files: readonly (readonly RetainedRegistrationCopy[])[]): string | null {
  const held = files.filter(copies => copies.length).map(copies => new Set(copies.map(copy => copy.domain)));
  const common = held.length ? [...held[0]!].filter(domain => held.every(domains => domains.has(domain))) : [];
  return common.length === 1 ? common[0]! : null;
}
