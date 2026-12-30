import { normalizeDomain } from '../evidence/domain-name.mts';
import type { CaseRecord } from './case-record-contracts.mts';

/** `onlyIfNone` allows a new Case only while its domain has none, so a Case that this view has not shown is never reused. */
export type CaseOpenSelection = Readonly<{ caseId?: string; newIncident?: boolean; onlyIfNone?: boolean }>;
export class CaseSelectionError extends Error {
  constructor(message: string) { super(message); this.name = 'CaseSelectionError'; }
}

export function casesForDomain(records: readonly CaseRecord[], value: unknown): CaseRecord[] {
  const domain = normalizeDomain(value);
  return domain ? records.filter(record => record.domain === domain) : [];
}

export function casesForDomains(records: readonly CaseRecord[], domains: readonly string[]): CaseRecord[] {
  const selected = new Set(domains.map(normalizeDomain).filter(Boolean));
  return records.filter(record => selected.has(record.domain));
}

/** A domain pivot cannot choose between independent analyst investigations. */
export function selectExistingCase(records: readonly CaseRecord[], domain: string, selection: CaseOpenSelection = {}): CaseRecord | null {
  if (selection.newIncident && selection.caseId) throw new CaseSelectionError('Choose an existing Case or create a new incident, not both.');
  if (selection.newIncident) return null;
  const matches = casesForDomain(records, domain);
  if (selection.caseId) {
    const selected = matches.find(record => record.id === selection.caseId);
    if (!selected) throw new CaseSelectionError('The selected Case is no longer available for this domain. No data was changed.');
    return selected;
  }
  if (matches.length > 1) throw new CaseSelectionError(`Several Cases use ${domain}. Select the intended incident before saving evidence or decisions.`);
  if (matches.length && selection.onlyIfNone) throw new CaseSelectionError(`A Case for ${domain} was saved after this view was read. No data was changed. Review that Case before trying again.`);
  return matches[0] ?? null;
}

/** One exact-domain grouping of a loaded Case snapshot, in snapshot order. It is never a parent or suffix match. */
export function groupCasesByDomain(records: readonly CaseRecord[]): ReadonlyMap<string, readonly CaseRecord[]> {
  const grouped = new Map<string, CaseRecord[]>();
  for (const record of records) {
    const group = grouped.get(record.domain);
    if (group) group.push(record); else grouped.set(record.domain, [record]);
  }
  return grouped;
}

/** The Cases for exactly this domain from a grouping, matching casesForDomain on the same snapshot. */
export function casesInGroup(grouped: ReadonlyMap<string, readonly CaseRecord[]>, value: unknown): readonly CaseRecord[] {
  const domain = normalizeDomain(value);
  return (domain && grouped.get(domain)) || [];
}

/** Only explicit or unambiguous selections may carry Case decisions into a domain view. */
export function selectedCasesByDomain(records: readonly CaseRecord[], selections: ReadonlyMap<string, string> = new Map()): Map<string, CaseRecord> {
  return selectedCasesFromGroups(groupCasesByDomain(records), selections);
}

/** The same selection rule over an existing grouping, so a view can keep one grouping for presence and choices. */
export function selectedCasesFromGroups(grouped: ReadonlyMap<string, readonly CaseRecord[]>, selections: ReadonlyMap<string, string> = new Map()): Map<string, CaseRecord> {
  const selected = new Map<string, CaseRecord>();
  for (const [domain, group] of grouped) {
    const id = selections.get(domain);
    const record = id ? group.find(item => item.id === id) : group.length === 1 ? group[0] : undefined;
    if (record) selected.set(domain, record);
  }
  return selected;
}
