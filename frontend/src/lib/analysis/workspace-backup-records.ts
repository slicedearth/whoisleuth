import { readEditableCaseExport } from '../../../../packages/cases/case-export-input.mts';
import { normalizeCaseStore } from '../../../../packages/cases/case-migration-model.mts';
import { safeId } from '../../../../packages/cases/case-record-core.mts';
import { CASE_DISPOSITIONS, CASE_STATUSES } from '../../../../packages/cases/case-record-decisions.mts';
import { CASE_DECISION_CONFIDENCE_LEVELS } from '../../../../packages/cases/case-response-records.mts';
import { MAX_CASES, MAX_CASE_DECISIONS, PUBLISHED_V2_3_CASE_SCHEMA_VERSION } from '../../../../packages/contracts/case-portability.mts';
import { ANALYST_REVIEW_DISPOSITION_OPTIONS } from '../../../../packages/contracts/analyst-review-state-contract.mts';
import { MAX_PROFILES, MAX_WATCHLISTS } from '../../../../packages/contracts/workspace-portability.mts';
import { sha256ArtifactDigestV2 } from '../../../../packages/evidence/artifact-integrity.mts';
import { normalizeAnalystReviewStateStore } from '../../../../packages/monitoring/analyst-review-state-store.mts';
import { normalizeBrandProfileStore } from '../../../../packages/workspace/brand-profile-model.mts';
import { watchlistActiveDomains } from '../../../../packages/workspace/watchlist-history.mts';
import { normalizeWatchlistName, normalizeWatchlistStore } from '../../../../packages/workspace/watchlist-store.mts';
import type { WorkspaceArchiveSection } from './workspace-archive.ts';
import type { BackupRecordSection } from './workspace-backup-selection.ts';

// Only these field names and the closed categories below can appear in a comparison.
const labels = {
  cases: {
    domain: 'Domain', title: 'Title', status: 'Status', disposition: 'Disposition', reviewReasonCode: 'Review reason',
    brandProfileIds: 'Brand links', tags: 'Tags', workflowMetadata: 'Workflow', notes: 'Notes', source: 'Source',
    evidenceHistory: 'Evidence history', evidencePins: 'Evidence pins', checkpointCollectionReceipts: 'Collection receipts',
    evidenceLinks: 'Evidence links', decisions: 'Decisions', actions: 'Actions', assertions: 'Assertions',
    manualTrail: 'Manual trail', sightings: 'Sightings', observedEffects: 'Observed effects', closures: 'Closures',
    branches: 'Branches', attachments: 'Attachment references', analystContext: 'Analyst context',
    createdAt: 'Created', updatedAt: 'Last update',
  },
  watchlists: {
    activeDomains: 'Active membership', domainMetadata: 'Member details', results: 'Retained observations',
    baseline: 'Baseline', history: 'History', outstanding: 'Changes awaiting review',
    membershipRecovery: 'Membership recovery', updatedAt: 'Last update',
  },
  analystReviewState: {
    disposition: 'Disposition', rationale: 'Rationale', reviewedFingerprint: 'Reviewed evidence',
    evidenceFamily: 'Evidence family', reviewedAt: 'Reviewed', reviewDueAt: 'Review due', expiresAt: 'Expiry',
    caseIds: 'Case links', campaignIds: 'Campaign links', history: 'Prior decisions', historyOmitted: 'Omitted history',
  },
  brandProfiles: {
    name: 'Name', officialDomains: 'Official domains', officialChannels: 'Official channels',
    customerActionReferences: 'Customer action references', productNames: 'Products', tlds: 'Suffixes',
    approvedPartnerDomains: 'Partner domains', allowlistedDomains: 'Allowed domains', allowlistedRegistrars: 'Allowed registrars',
    candidateObservations: 'Candidate observations', candidateExceptions: 'Candidate exceptions', keywordCampaigns: 'Keyword campaigns',
    dkimSelectors: 'DKIM selectors', retiredDkimSelectors: 'Retired selectors', mailProtectionProfile: 'Mail profile',
    protectionAttestations: 'Protection attestations', desiredPostureBaselines: 'Posture baselines',
    trademarkOwner: 'Trade mark owner', trademarkRegistration: 'Trade mark registration', rightsReferences: 'Rights references',
    officialFaviconHash: 'Icon hash', officialFaviconPHash: 'Perceptual icon hash', pageBaseline: 'Page baseline',
    createdAt: 'Created', updatedAt: 'Last update',
  },
} satisfies Record<BackupRecordSection, Record<string, string>>;
const decisionLabels = { summary: 'Summary', rationale: 'Rationale', confidence: 'Confidence',
  confidenceBasis: 'Confidence basis', evidencePinIds: 'Evidence pin links', createdAt: 'Created' };
type Row = Record<string, unknown>;
type Source = { raw: Row; fields: Row };
export const isBackupRecordSection = (id: string): id is BackupRecordSection => Object.hasOwn(labels, id);

/** Use the original records for identity and recovery. Open packed lists for field comparisons only. */
export function backupRecordSources(section: WorkspaceArchiveSection): ReadonlyMap<string, Source> {
  const data = section.data as Row;
  const records = new Map<string, Source>();
  function add(key: string, raw: Row, fields = raw) {
    if (!key || records.has(key)) throw new TypeError('Ambiguous record identifier.');
    records.set(key, { raw, fields });
  }
  if (section.status !== 'ready' || section.reason) throw new TypeError('Section unavailable.');
  if (section.id === 'cases' && Array.isArray(data.cases) && data.cases.length <= MAX_CASES) {
    // Published domain-centred imports predate exact Case editing. Never compare a repaired ID or new default.
    const admitted = section.version < PUBLISHED_V2_3_CASE_SCHEMA_VERSION ? normalizeCaseStore(data).cases : readEditableCaseExport(JSON.stringify(data));
    const domains = new Map(admitted.map(row => [row.id, row.domain]));
    for (const row of data.cases) {
      const key = safeId(row.id);
      if (!key || !domains.has(key) || domains.get(key) !== row.domain) throw new TypeError('Ambiguous Case identity.');
      add(key, row);
    }
  } else if (section.id === 'watchlists' && data.watchlists && typeof data.watchlists === 'object'
      && !Array.isArray(data.watchlists) && Object.keys(data.watchlists).length <= MAX_WATCHLISTS) {
    const opened = normalizeWatchlistStore(data).watchlists;
    const names = new Set<string>();
    for (const [name, raw] of Object.entries(data.watchlists)) {
      const entry = opened[name];
      if (!entry || normalizeWatchlistName(name) !== name || names.has(name.toLowerCase())) throw new TypeError('Ambiguous Watchlist.');
      names.add(name.toLowerCase());
      add(name, raw, { ...entry, ...(entry.membershipRecovery ? {} : { activeDomains: watchlistActiveDomains(entry) }) });
    }
  } else if (section.id === 'brandProfiles' && Array.isArray(data.profiles) && data.profiles.length <= MAX_PROFILES) {
    const profiles = new Map(normalizeBrandProfileStore(data).profiles.map(profile => [profile.id, profile.name]));
    for (const raw of data.profiles) {
      if (!profiles.has(raw.id) || profiles.get(raw.id) !== raw.name) throw new TypeError('Ambiguous Brand Profile.');
      add(raw.id, raw);
    }
  } else if (section.id === 'analystReviewState') {
    normalizeAnalystReviewStateStore(data);
    for (const raw of data.records as Row[]) add(raw.subjectKey as string, raw);
  } else throw new TypeError('No record comparison for this section.');
  if (records.size !== section.recordCount) throw new TypeError('Incomplete record index.');
  return records;
}

function summary(section: BackupRecordSection, field: string, value: unknown) {
  if (value === null) return 'Not set';
  if (Array.isArray(value)) return value.length + (value.length === 1 ? ' item' : ' items');
  if (field === 'confidence') return CASE_DECISION_CONFIDENCE_LEVELS.find(item => item === value) ?? 'Unknown';
  if (field === 'status') return CASE_STATUSES.find(item => item.value === value)?.label ?? 'Unknown';
  if (field === 'disposition') {
    const options = section === 'cases' ? CASE_DISPOSITIONS : ANALYST_REVIEW_DISPOSITION_OPTIONS;
    return options.find(item => item.value === value)?.label ?? 'Unknown';
  }
  return 'Recorded';
}

type FieldIndex = Map<string, { digest: string; description: string }>;
async function indexFields(section: BackupRecordSection, row: Row, fields: Record<string, string>): Promise<FieldIndex> {
  // Concurrency is bounded by one record's fixed list of fields.
  const entries = Object.entries(fields).filter(([field]) => Object.hasOwn(row, field) && row[field] !== undefined);
  return new Map(await Promise.all(entries.map(async ([field, label]) => [label, {
    digest: await sha256ArtifactDigestV2(row[field]), description: summary(section, field, row[field]),
  }] as const)));
}

type Fingerprint = { digest: string; fields: FieldIndex; decisions?: Map<string, Fingerprint> };
type RecordsByKey = Map<string, Fingerprint>;
export async function recordIndex(section: WorkspaceArchiveSection): Promise<RecordsByKey | null> {
  const id = section.id;
  if (!isBackupRecordSection(id)) return null;
  const index: RecordsByKey = new Map();
  try {
    for (const [key, { raw, fields }] of backupRecordSources(section)) {
      const entry: Fingerprint = { digest: await sha256ArtifactDigestV2(raw), fields: await indexFields(id, fields, labels[id]) };
      if (id === 'cases' && Array.isArray(raw.decisions) && raw.decisions.length <= MAX_CASE_DECISIONS) {
        entry.decisions = new Map();
        for (const decision of raw.decisions) {
          const decisionId = safeId(decision.id);
          if (!decisionId || entry.decisions.has(decisionId)) return null;
          entry.decisions.set(decisionId, { digest: await sha256ArtifactDigestV2(decision), fields: await indexFields(id, decision, decisionLabels) });
        }
      }
      index.set(key, entry);
    }
    return index;
  } catch { return null; }
}

type FieldChange = { label: string; a: string; b: string };
type Change = { key: string; state: 'Only A' | 'Only B' | 'Changed' | 'Identity conflict'; fields?: FieldChange[]; decisions?: Change[] };
function uniqueRecord(key: string, record: Fingerprint, state: 'Only A' | 'Only B'): Change {
  const decisions = record.decisions?.size ? [...record.decisions.keys()].map(id => ({ key: id, state })) : null;
  return { key, state, ...(decisions ? { decisions } : {}) };
}

export function compareRecords(a: RecordsByKey, b: RecordsByKey): Change[] {
  const changes: Change[] = [];
  for (const [key, left] of a) {
    const right = b.get(key);
    if (!right) { changes.push(uniqueRecord(key, left, 'Only A')); continue; }
    if (left.digest === right.digest) continue;
    if (left.fields.get('Domain')?.digest !== right.fields.get('Domain')?.digest) {
      changes.push({ key, state: 'Identity conflict' });
      continue;
    }
    const fields: FieldChange[] = [];
    for (const label of new Set([...left.fields.keys(), ...right.fields.keys()])) {
      const earlier = left.fields.get(label), later = right.fields.get(label);
      if (earlier?.digest !== later?.digest) fields.push({ label, a: earlier?.description ?? 'Not recorded', b: later?.description ?? 'Not recorded' });
    }
    const decisions = left.decisions && right.decisions ? compareRecords(left.decisions, right.decisions) : [];
    changes.push({ key, state: 'Changed', fields, ...(decisions.length ? { decisions } : {}) });
  }
  for (const [key, right] of b) if (!a.has(key)) changes.push(uniqueRecord(key, right, 'Only B'));
  return changes;
}
