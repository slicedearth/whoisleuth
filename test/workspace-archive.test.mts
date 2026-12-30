import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_WORKSPACE_ARCHIVE_BYTES,
  WORKSPACE_ARCHIVE_SCHEMA,
  WORKSPACE_ARCHIVE_SECTION_IDS,
  WORKSPACE_ARCHIVE_VERSION,
  buildWorkspaceArchive,
  mergeReadyWorkspaceArchiveData,
  prepareWorkspaceArchive,
  previewWorkspaceArchive,
  readWorkspaceArchive,
} from '../frontend/src/lib/analysis/workspace-archive.ts';
import { MAX_BULK_REVIEW_PRESETS, MAX_RELATIONSHIP_OBSERVATIONS, MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN } from '../packages/contracts/workspace-portability.mts';
import { createRelationshipObservation } from '../frontend/src/lib/analysis/relationship-observation-model.ts';
import { sha256ArtifactDigest } from '../frontend/src/lib/analysis/artifact-integrity.ts';
import { analystReviewMaterialFingerprint, analystReviewSubjectKey } from '../frontend/src/lib/analysis/analyst-review-state.ts';
import { CASE_SCHEMA_VERSION, MAX_EVIDENCE_SNAPSHOTS_PER_CASE, MAX_NOTES_PER_CASE, createCase, mergeCases, normalizeCaseStore, updateCase, type CaseRecord } from '../frontend/src/lib/analysis/case-model.ts';
import { mergeBrandProfiles } from '../frontend/src/lib/analysis/brand-profile-model.ts';
import { compareWorkspaceMergeRecord, prepareWorkspaceRecordMergeReview } from '../frontend/src/lib/analysis/workspace-record-merge-review.ts';
import {
  BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION,
  mergeBulkSessions,
  summarizeBulkProfileContexts,
} from '../frontend/src/lib/analysis/bulk-session-model.ts';

const NOW = '2026-07-19T02:00:00.000Z';

function recordValue(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function caseRecord(domain = 'archive-one.invalid', id = 'case-one') {
  return {
    id,
    domain,
    status: 'new',
    disposition: 'unreviewed',
    brandProfileIds: ['profile-one'],
    tags: ['review'],
    notes: [],
    source: 'lookup',
    evidenceHistory: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function campaign() {
  return {
    id: 'campaign-one',
    name: 'Archive review',
    description: 'Portable fixture',
    domains: ['archive-one.invalid'],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function profile() {
  return {
    id: 'profile-one',
    name: 'Archive profile',
    officialDomains: ['official.invalid'],
    productNames: [],
    tlds: [],
    approvedPartnerDomains: [],
    allowlistedDomains: [],
    allowlistedRegistrars: [],
    dkimSelectors: [],
    trademarkOwner: '',
    trademarkRegistration: '',
    officialFaviconHash: '',
    officialFaviconPHash: '',
    pageBaseline: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

test('reviews actual Brand and Watchlist merge results and rejects same-time or cross-workspace changes', async () => {
  const later = '2026-07-20T02:00:00.000Z';
  const stored = (domain: string, updatedAt = NOW) => ({ updatedAt, results: [{ domain, scanDepth: 'fast', availability: 'registered' }] });
  const local = { brandProfiles: [profile(), { ...profile(), id: 'private', name: 'Not in backup' }],
    watchlists: { Weekly: stored('saved.example') } };
  const backup = await buildWorkspaceArchive({
    brandProfiles: [{ ...profile(), officialDomains: ['older-value.example'] }, { ...profile(), id: 'added', name: 'Added profile' }],
    watchlists: { Weekly: { ...stored('incoming.example', later), history: [{ checkedAt: later, mode: 'fast', changes: [{
      domain: 'history-only.example', field: 'registrarName', before: 'Earlier registrar', after: 'Later registrar',
    }] }] } },
  }, { generatedAt: later });
  const selection = ['brandProfiles', 'watchlists'];
  const preview = await previewWorkspaceArchive(backup, local, { selectedSectionIds: selection });
  const review = prepareWorkspaceRecordMergeReview('workspace-one', local, preview.sections, preview.generatedAt);
  const brand = requiredValue(review.groups.find(group => group.id === 'brandProfiles'));
  assert.deepEqual(brand.records.map(({ name, state }) => [name, state]), [['Archive profile', 'kept'], ['Added profile', 'new']]);
  assert.deepEqual(brand.records[0]?.after?.officialDomains, ['official.invalid']);
  const watch = requiredValue(review.groups.find(group => group.id === 'watchlists'));
  assert.equal(watch.records[0]?.state, 'changed');
  const comparison = compareWorkspaceMergeRecord(requiredValue(watch.records[0]));
  assert.deepEqual(comparison.rows.filter(row => row.field === 'activeDomains').map(({ recordId, state }) => [recordId, state]), [
    ['saved.example', 'unchanged'], ['incoming.example', 'comparison_only'],
  ]);
  assert.ok(comparison.rows.some(row => row.field === 'results' && row.recordId === 'saved.example' && row.state === 'baseline_only'));
  assert.ok(comparison.rows.some(row => row.field === 'history' && JSON.stringify(row.comparison)?.includes('history-only.example')));
  const ready = preview.sections.filter(section => section.selected && section.status === 'ready');
  assert.equal(review.isCurrent('workspace-one', structuredClone(local), ready), true);
  assert.equal(review.isCurrent('workspace-two', local, ready), false);
  assert.equal(review.isCurrent('workspace-one', local, ready.filter(section => section.id !== 'watchlists')), false);
  assert.equal(review.isCurrent('workspace-one', { ...local, watchlists: { Weekly: stored('peer.example') } }, ready), false);
});

function relationshipObservation() {
  return createRelationshipObservation({
    type: 'ip_address',
    label: 'Shared IP address',
    method: 'Exact normalized address',
    normalizedValue: '192.0.2.20',
    value: '192.0.2.20',
    domains: ['archive-one.invalid', 'archive-two.invalid'],
    description: 'Bounded archive fixture.',
  }, {
    observedAt: NOW,
    retainedAt: NOW,
    complete: true,
    sourceVersion: 2,
  });
}

function bulkSession() {
  return {
    id: 'bulk-session-one',
    name: 'Archive Bulk review',
    mode: 'fast',
    state: 'partial',
    inputDigest: `sha256:${'a'.repeat(64)}`,
    domains: ['archive-one.invalid'],
    results: [],
    profileContext: summarizeBulkProfileContexts([]),
    startedAt: NOW,
    updatedAt: NOW,
    completedAt: null,
  };
}

function bulkSessionWithProfileClaims() {
  const profileContext = {
    sourceState: 'ready' as const,
    activeProfileId: 'profile-one',
    profileUpdatedAt: NOW,
    limitation: '',
  };
  return {
    id: 'bulk-profile-claims',
    name: 'Archive profile claims',
    mode: 'deep' as const,
    state: 'complete' as const,
    inputDigest: `sha256:${'b'.repeat(64)}`,
    domains: ['profile-claims.invalid'],
    results: [{
      domain: 'profile-claims.invalid',
      status: 'complete',
      scanDepth: 'deep',
      trusted: 'official',
      risk: 95,
      riskModelVersion: 7,
      riskFactors: [{ label: 'Profile-derived match', points: 95 }],
      faviconMatch: true,
      faviconNearMatch: true,
      reusesOfficialAssets: true,
      idnReferenceMatch: true,
      pageBaselineMatch: true,
      hasActiveBrandProfile: true,
      relationship: {
        version: 2,
        officialAssetHosts: ['assets.profile-claims.invalid'],
      },
      sourceCoverage: [{ source: 'rdap', state: 'complete' }],
      profileContext,
    }],
    profileContext,
    startedAt: NOW,
    updatedAt: NOW,
    completedAt: NOW,
  };
}

function bulkSessionWithoutActiveProfileRisk() {
  const profileContext = {
    sourceState: 'ready' as const,
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: '',
  };
  return {
    id: 'bulk-no-active-profile-risk',
    name: 'Archive generic Risk',
    mode: 'deep' as const,
    state: 'complete' as const,
    inputDigest: `sha256:${'d'.repeat(64)}`,
    domains: ['generic-risk.invalid'],
    results: [{
      domain: 'generic-risk.invalid',
      status: 'complete',
      scanDepth: 'deep',
      trusted: null,
      risk: 44,
      riskModelVersion: 7,
      riskFactors: [{ label: 'Generic observed context', points: 44 }],
      faviconMatch: false,
      faviconNearMatch: false,
      reusesOfficialAssets: false,
      idnReferenceMatch: false,
      pageBaselineMatch: false,
      hasActiveBrandProfile: false,
      relationship: { version: 2, officialAssetHosts: [] },
      sourceCoverage: [{ source: 'rdap', state: 'complete' }],
      profileContext,
    }],
    profileContext,
    startedAt: NOW,
    updatedAt: NOW,
    completedAt: NOW,
  };
}

function websiteSnapshot() {
  return {
    id: 'website-snapshot-one',
    domain: 'archive-one.invalid',
    observedAt: NOW,
    savedAt: NOW,
    complete: true,
    truncated: false,
    technologies: [{ id: 'cms-one', name: 'CMS One', category: 'cms', confidence: 'high' }],
    posture: [{ id: 'https', state: 'observed' }],
    identity: {
      normalizedHtml: 'a'.repeat(64),
      visibleText: null,
      domStructure: null,
      formStructure: null,
      resourceHosts: null,
      trackingIdentifiers: null,
      faviconHash: null,
    },
    sources: [{ source: 'page', state: 'success' }],
  };
}

function investigationTemplate() {
  return {
    id: 'template-one',
    label: 'Archive review template',
    summary: 'A portable bounded guide template.',
    recipeId: 'new_domain_triage',
    stages: [{
      id: 'lookup',
      label: 'Collect evidence',
      detail: 'Review one bounded target.',
      expectedEvidence: 'Separately attributed evidence.',
      completionCriteria: 'Source states were reviewed.',
      instructions: ['Run a Deep lookup.'],
      requiresApproval: true,
    }],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function bulkReview() {
  return {
    schema: 'whoisleuth.bulk-review' as const,
    version: 1 as const,
    presets: [{
      kind: 'preset' as const,
      id: 'priority-review',
      name: 'Priority review',
      view: {
        primaryFilter: 'high_risk',
        mutationFilter: '',
        signalFilters: [],
        sourceFilter: '',
        lifecycleFilter: '',
        ageFilter: '',
        mailFilter: '',
        registrarFilter: '',
        caseDispositionFilter: '',
        reviewStateFilter: 'reviewing' as const,
        groupBy: '',
        sortKey: 'risk' as const,
        sortDirection: -1 as const,
      },
      createdAt: NOW,
      updatedAt: NOW,
    }],
    rows: [{
      kind: 'row' as const,
      id: 'd-archive-one.invalid',
      domain: 'archive-one.invalid',
      state: 'reviewing' as const,
      updatedAt: NOW,
    }],
  };
}

/** The Brands saved here, and whether a backup can show that they are the ones it refers to. */
type SavedBrands = readonly [brandProfiles: ReturnType<typeof profile>[], confirmed: boolean];

type WorkspaceFixture = {
  cases: Array<ReturnType<typeof caseRecord> | CaseRecord>;
  campaigns: ReturnType<typeof campaign>[];
  brandProfiles: ReturnType<typeof profile>[];
  watchlists: Record<string, unknown>;
  shortlist: Record<string, unknown>[];
  detectionRules: Record<string, unknown>[];
  relationshipObservations: ReturnType<typeof relationshipObservation>[];
  bulkSessions: unknown[];
  websiteSnapshots: ReturnType<typeof websiteSnapshot>[];
  investigationTemplates: ReturnType<typeof investigationTemplate>[];
  bulkReview: ReturnType<typeof bulkReview>;
  analystReviewState: { schema: 'whoisleuth.analyst-review-state'; version: 1; records: [] };
  settings: { activeProfileId: string; theme: string };
};

function input(): WorkspaceFixture {
  return {
    cases: [caseRecord()],
    campaigns: [campaign()],
    brandProfiles: [profile()],
    watchlists: {
      Review: { updatedAt: NOW, results: [], baseline: [], history: [] },
    },
    shortlist: [{ domain: 'archive-one.invalid', availability: 'unknown', mutationTypes: [], savedAt: NOW }],
    detectionRules: [{
      id: 'rule-one',
      name: 'Review new cases',
      enabled: true,
      match: 'all',
      conditions: [{ field: 'status', operator: 'equals', value: 'new' }],
      riskDelta: 0,
      tag: 'review',
    }],
    relationshipObservations: [relationshipObservation()],
    bulkSessions: [bulkSession()],
    websiteSnapshots: [websiteSnapshot()],
    investigationTemplates: [investigationTemplate()],
    bulkReview: bulkReview(),
    analystReviewState: { schema: 'whoisleuth.analyst-review-state', version: 1, records: [] },
    settings: { activeProfileId: 'profile-one', theme: 'light' },
  };
}

function emptyInput(): WorkspaceFixture {
  return {
    cases: [], campaigns: [], brandProfiles: [], watchlists: {}, shortlist: [], detectionRules: [], relationshipObservations: [], bulkSessions: [], websiteSnapshots: [], investigationTemplates: [],
    bulkReview: { schema: 'whoisleuth.bulk-review', version: 1, presets: [], rows: [] },
    analystReviewState: { schema: 'whoisleuth.analyst-review-state', version: 1, records: [] },
    settings: { activeProfileId: '', theme: 'dark' },
  };
}

async function retargetSectionVersion(archive: Awaited<ReturnType<typeof buildWorkspaceArchive>>, id: string, version: number): Promise<void> {
  const entry = archive.manifest.sections.find((section) => section.id === id);
  assert.ok(entry);
  const section = recordValue(archive.sections[id as keyof typeof archive.sections]);
  Reflect.set(section, 'version', version);
  entry.version = version;
  entry.bytes = new TextEncoder().encode(JSON.stringify(section)).byteLength;
  entry.checksum = await sha256ArtifactDigest(section);
}

async function refreshSectionIntegrity(archive: Awaited<ReturnType<typeof buildWorkspaceArchive>>, id: string): Promise<void> {
  const entry = archive.manifest.sections.find((section) => section.id === id);
  assert.ok(entry);
  const section = recordValue(archive.sections[id as keyof typeof archive.sections]);
  entry.bytes = new TextEncoder().encode(JSON.stringify(section)).byteLength;
  entry.checksum = await sha256ArtifactDigest(section);
}

function removeSections(archive: Awaited<ReturnType<typeof buildWorkspaceArchive>>, ids: readonly string[]): void {
  const removed = archive.manifest.sections.filter((section) => ids.includes(section.id));
  archive.manifest.sections = archive.manifest.sections.filter((section) => !ids.includes(section.id));
  archive.manifest.sectionCount -= removed.length;
  archive.manifest.totalRecords -= removed.reduce((sum, section) => sum + section.recordCount, 0);
  for (const id of ids) Reflect.deleteProperty(archive.sections, id);
}

describe('portable workspace archive', () => {
  test('preview and save keep local rules disabled and account for campaign members without a free slot', async () => {
    const current = input();
    current.detectionRules[0]!.enabled = false;
    const localDomains = Array.from({ length: 50 }, (_, i) => `local-${i}.example`).sort();
    current.campaigns[0]!.domains = localDomains;
    const incoming = input();
    incoming.campaigns[0]!.domains = [localDomains[0]!, 'first.example', 'second.example'];
    const backup = await buildWorkspaceArchive(incoming, { generatedAt: NOW });
    const preview = await previewWorkspaceArchive(backup, current, { selectedSectionIds: ['campaigns', 'detectionRules'] });
    const selected = preview.sections.filter(item => item.selected);
    assert.equal(selected.find(row => row.id === 'campaigns')?.campaignDomainsOmitted, 2);
    assert.equal(selected.find(row => row.id === 'detectionRules')?.rulesKept, 1);
    const saved = mergeReadyWorkspaceArchiveData(current, selected, NOW);
    assert.equal(saved.find(row => row.id === 'campaigns')?.campaignDomainsOmitted, 2);
    assert.equal(saved.find(row => row.id === 'detectionRules')?.rulesKept, 1);
    assert.deepEqual(saved.find(row => row.id === 'campaigns')?.document, current.campaigns);
    assert.deepEqual(saved.find(row => row.id === 'detectionRules')?.document, current.detectionRules);
  });

  test('a backup replaces a saved relationship only with newer evidence', async () => {
    const id = 'relationshipObservations', later = '2026-07-19T03:00:00.000Z', saved = relationshipObservation();
    const undated = { ...saved, observedAt: null, retainedAt: later, complete: false }, older = { ...saved, observedAt: '2026-07-18T02:00:00.000Z', retainedAt: later };
    for (const [held, incoming] of [[saved, undated], [undated, saved], [saved, older], [older, saved]]) {
      const local = { [id]: [held] }, archive = await buildWorkspaceArchive({ [id]: [incoming] }, { generatedAt: NOW });
      const section = requiredValue((await previewWorkspaceArchive(archive, local)).sections.find(item => item.id === id));
      assert.deepEqual([section.status, section.updated, section.skipped], ['ready', incoming === saved ? 1 : 0, incoming === saved ? 0 : 1]);
      const document = requiredValue(mergeReadyWorkspaceArchiveData(local, [section], NOW)[0]).document;
      assert.deepEqual((document as { observedAt: string | null }[]).map(item => item.observedAt), [NOW]);
    }
  });

  test('blocks merging relationship groups that would displace current saved groups', async () => {
    const example = relationshipObservation();
    const groups = Array.from({ length: MAX_RELATIONSHIP_OBSERVATIONS }, (_, i) => ({
      ...example, domains: [`member-${i}.example`, 'peer.example'],
    }));
    const incoming = { ...example, domains: ['new.example', 'peer.example'], retainedAt: '2026-07-19T03:00:00.000Z' };
    const backup = await buildWorkspaceArchive({ relationshipObservations: [incoming] }, { generatedAt: NOW });
    const selection = { selectedSectionIds: ['relationshipObservations'] };
    const review = await prepareWorkspaceArchive(backup);
    const initial = { relationshipObservations: groups.slice(1) };
    const approved = review.preview(initial, selection).sections.find(section => section.id === 'relationshipObservations')!;
    assert.equal(approved.status, 'ready');
    assert.equal(mergeReadyWorkspaceArchiveData(initial, [approved], NOW)[0]?.added, 1);
    const current = { relationshipObservations: groups };
    assert.equal(review.preview(current, selection).sections.find(section => section.id === approved.id)?.status, 'blocked');
    assert.throws(() => mergeReadyWorkspaceArchiveData(current, [approved], NOW), /remove saved relationship groups/u);
  });

  test('Case preview and merge agree on omitted imports while retaining local notes and evidence', async () => {
    const record = createCase({ domain: 'preserved.example' }, NOW);
    const localCases = normalizeCaseStore([{ ...record,
      notes: Array.from({ length: MAX_NOTES_PER_CASE }, (_, i) => ({ id: `local-${i}`, body: `Note ${i}`, createdAt: NOW })),
      evidenceHistory: Array.from({ length: MAX_EVIDENCE_SNAPSHOTS_PER_CASE }, (_, i) => ({ registrar: `Registrar ${i}`, scanDepth: 'fast', capturedAt: NOW })),
    }]).cases;
    const local = { ...emptyInput(), cases: localCases };
    const incoming = { ...emptyInput(), cases: [updateCase([record], record.id, { note: 'Imported note', evidence: { registrar: 'Imported registrar' } }, NOW).record] };
    const archive = await buildWorkspaceArchive(incoming, { generatedAt: NOW });
    const preview = await previewWorkspaceArchive(archive, local, { selectedSectionIds: ['cases'] });
    const section = requiredValue(preview.sections.find(item => item.id === 'cases'));
    assert.equal(section.status, 'ready');
    assert.equal(section.authoredHistoryOmitted, 1);
    assert.equal(section.evidenceHistoryOmitted, 1);
    const result = requiredValue(mergeReadyWorkspaceArchiveData(local, [section], NOW)[0]);
    assert.equal(result.authoredHistoryOmitted, section.authoredHistoryOmitted);
    assert.equal(result.evidenceHistoryOmitted, section.evidenceHistoryOmitted);
    assert.deepEqual(result.document, localCases);
  });

  test('a newly conflicting website snapshot blocks a previously reviewed restore', async () => {
    const source = { ...emptyInput(), websiteSnapshots: [websiteSnapshot()] };
    const archive = await buildWorkspaceArchive(source, { generatedAt: NOW });
    const review = await prepareWorkspaceArchive(archive);
    const selection = { selectedSectionIds: ['websiteSnapshots'] };
    const local = emptyInput();
    const approved = requiredValue(review.preview(local, selection).sections.find(section => section.id === 'websiteSnapshots'));
    assert.equal(approved.status, 'ready');
    assert.equal(approved.selected, true);
    assert.equal(approved.added, 1);

    local.websiteSnapshots.push({ ...websiteSnapshot(), domain: 'another.example' });
    const before = structuredClone(local);
    const blocked = requiredValue(review.preview(local, selection).sections.find(section => section.id === approved.id));
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.selected, false);
    assert.equal(blocked.skipped, 1);
    assert.throws(() => mergeReadyWorkspaceArchiveData(local, [approved], NOW), /different domain/u);
    assert.deepEqual(local, before);
  });

  test('preview and application preserve full local saved-view and snapshot collections', async () => {
    const local = emptyInput();
    local.bulkReview = { ...bulkReview(), rows: [], presets: Array.from({ length: MAX_BULK_REVIEW_PRESETS }, (_, index) => ({
      ...bulkReview().presets[0]!, id: `local-${index}`,
    })) };
    local.websiteSnapshots = Array.from({ length: MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN }, (_, index) => ({
      ...websiteSnapshot(), id: `local-${index}`,
    }));
    const incoming = emptyInput();
    incoming.bulkReview = { ...bulkReview(), rows: [] };
    incoming.websiteSnapshots = [{ ...websiteSnapshot(), savedAt: '2026-07-20T02:00:00.000Z' }];
    const archive = await buildWorkspaceArchive(incoming, { generatedAt: NOW });
    const selectedSectionIds = ['bulkReview', 'websiteSnapshots'];
    const preview = await previewWorkspaceArchive(archive, local, { selectedSectionIds });
    const selected = preview.sections.filter(section => selectedSectionIds.includes(section.id));
    const applied = mergeReadyWorkspaceArchiveData(local, selected, NOW);
    assert.equal(selected.length, 2);
    assert.equal(applied.length, 2);
    for (const section of selected) {
      assert.equal(section.selected, true);
      assert.equal(section.status, 'ready');
      assert.deepEqual({ added: section.added, updated: section.updated, skipped: section.skipped, pruned: section.pruned },
        { added: 0, updated: 0, skipped: 1, pruned: 0 });
      assert.match(section.reason, /capacity.*preserved/u);
      const result = applied.find(item => item.id === section.id)!;
      assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 0, updated: 0, skipped: 1 });
      const records = section.id === 'bulkReview' ? recordValue(result.document).presets : result.document;
      assert.ok(Array.isArray(records));
      assert.deepEqual(new Set(records.map(item => recordValue(item).id)), new Set(
        (section.id === 'bulkReview' ? local.bulkReview.presets : local.websiteSnapshots).map(item => item.id),
      ));
    }
  });

  test('builds a deterministic versioned manifest for every supported section', async () => {
    const source = input();
    const before = structuredClone(source);
    const left = await buildWorkspaceArchive(source, { generatedAt: NOW });
    const right = await buildWorkspaceArchive(source, { generatedAt: NOW });

    assert.deepEqual(left, right);
    assert.deepEqual(source, before);
    assert.equal(left.schema, WORKSPACE_ARCHIVE_SCHEMA);
    assert.equal(left.version, WORKSPACE_ARCHIVE_VERSION);
    assert.deepEqual(left.manifest.sections.map((section) => section.id), [...WORKSPACE_ARCHIVE_SECTION_IDS]);
    assert.equal(left.manifest.sectionCount, WORKSPACE_ARCHIVE_SECTION_IDS.length);
    assert.equal(left.manifest.totalRecords, 13);
    assert.ok(left.manifest.sections.every((section) => /^sha256:[a-f0-9]{64}$/.test(section.checksum)));
    const settings = recordValue(left.sections.settings);
    assert.equal(settings.activeProfileId, 'profile-one');
    assert.equal(settings.theme, 'light');
  });

  test('reads and verifies every manifest byte count and checksum', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const parsed = await readWorkspaceArchive(archive);

    assert.equal(parsed.generatedAt, NOW);
    assert.equal(parsed.sections.length, WORKSPACE_ARCHIVE_SECTION_IDS.length);
    assert.equal(parsed.sections.every((section) => section.status === 'ready'), true);
    const cases = parsed.sections.find((section) => section.id === 'cases');
    const relationships = parsed.sections.find((section) => section.id === 'relationshipObservations');
    assert.ok(cases);
    assert.ok(relationships);
    assert.equal(cases.recordCount, 1);
    assert.equal(relationships.recordCount, 1);
    assert.ok(parsed.bytes > 0 && parsed.bytes < MAX_WORKSPACE_ARCHIVE_BYTES);
    assert.deepEqual(archive.sections.cases.cases[0]?.brandProfileIds, ['profile-one']);
  });

  test('restores populated current collections through serialisation, preview and the actual merge path', async () => {
    const source = input();
    const before = structuredClone(source);
    const archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive(source, { generatedAt: NOW })));
    const target = emptyInput();
    const preview = await previewWorkspaceArchive(archive, target, { selectedSectionIds: [...WORKSPACE_ARCHIVE_SECTION_IDS] });
    assert.equal(preview.unsupportedCount, 0);
    assert.ok(preview.sections.every(section => section.status === 'ready'));
    const restored = mergeReadyWorkspaceArchiveData(target, preview.sections.filter(section => section.id !== 'settings'), NOW);
    const document = (id: string) => {
      const result = restored.find(section => section.id === id);
      assert.ok(result, `${id}: restoration result`);
      return result.document;
    };
    const first = (id: string) => {
      const records = document(id);
      assert.ok(Array.isArray(records), id);
      assert.equal(records.length, 1, id);
      return recordValue(records[0]);
    };
    // Independent retained values catch a reader silently returning defaults
    // even when an empty lifecycle fixture would still round-trip.
    assert.equal(first('cases').domain, 'archive-one.invalid');
    assert.deepEqual(first('cases').brandProfileIds, ['profile-one']);
    assert.equal(first('campaigns').name, 'Archive review');
    assert.deepEqual(first('brandProfiles').officialDomains, ['official.invalid']);
    assert.equal(first('shortlist').availability, 'unknown');
    assert.deepEqual(first('detectionRules').conditions, [{ field: 'status', operator: 'equals', value: 'new' }]);
    assert.deepEqual(first('relationshipObservations').domains, ['archive-one.invalid', 'archive-two.invalid']);
    assert.equal(first('bulkSessions').state, 'partial');
    assert.equal(first('websiteSnapshots').domain, 'archive-one.invalid');
    assert.equal(first('investigationTemplates').id, 'template-one');
    assert.ok(Object.hasOwn(recordValue(document('watchlists')), 'Review'));
    assert.equal((recordValue(document('bulkReview')).rows as unknown[]).length, 1);
    assert.deepEqual(preview.sections.find(section => section.id === 'settings')?.normalizedSettings,
      { activeProfileId: 'profile-one', theme: 'light' });
    assert.deepEqual(source, before);
    assert.deepEqual(target, emptyInput());
  });

  test('accepts an exact version 5 archive and migrates it to an empty Review Item section', async () => {
    const archive = structuredClone(await buildWorkspaceArchive(input(), { generatedAt: NOW }));
    removeSections(archive, ['analystReviewState', 'caseViews']);
    Reflect.set(archive, 'version', 5);

    const parsed = await readWorkspaceArchive(archive);
    assert.equal(parsed.sourceVersion, 5);
    assert.equal(parsed.version, WORKSPACE_ARCHIVE_VERSION);
    assert.equal(parsed.sections.length, WORKSPACE_ARCHIVE_SECTION_IDS.length);
    const reviewState = parsed.sections.find((section) => section.id === 'analystReviewState');
    assert.equal(reviewState?.status, 'ready');
    assert.equal(reviewState?.recordCount, 0);
    assert.deepEqual(reviewState?.data, {
      schema: 'whoisleuth.analyst-review-state',
      version: 1,
      records: [],
    });
    assert.match(reviewState?.reason ?? '', /invent.*no analyst decisions/iu);

    const preview = await previewWorkspaceArchive(archive, emptyInput());
    assert.equal(preview.sections.find((section) => section.id === 'analystReviewState')?.added, 0);
  });

  test('preserves an outer v6 archive containing a migratable Brand Profile v6 section', async () => {
    const archive = structuredClone(await buildWorkspaceArchive(input(), { generatedAt: NOW }));
    const brandSection = recordValue(archive.sections.brandProfiles);
    // Author the historical profile shape rather than backdating generated fields.
    brandSection.profiles = [{
      ...profile(),
      desiredPostureBaselines: [{
        domain: 'official.invalid',
        approvedChangeWindows: [{
          startsAt: '2026-07-20T02:00:00.000Z',
          endsAt: '2026-07-20T03:00:00.000Z',
          summary: 'Reviewed archived maintenance',
        }],
        updatedAt: NOW,
      }],
    }];
    await retargetSectionVersion(archive, 'brandProfiles', 6);
    removeSections(archive, ['caseViews']);
    Reflect.set(archive, 'version', 6);

    const parsed = await readWorkspaceArchive(archive);
    assert.equal(parsed.sourceVersion, 6);
    assert.equal(parsed.version, WORKSPACE_ARCHIVE_VERSION);
    const section = requiredValue(parsed.sections.find((item) => item.id === 'brandProfiles'));
    assert.equal(section.status, 'ready');
    const migrated = mergeBrandProfiles([], section.data, { nowIso: NOW });
    const changeWindow = requiredValue(migrated.profiles[0]?.desiredPostureBaselines[0]?.approvedChangeWindows[0]);
    assert.match(changeWindow.id, /^cw-[a-f0-9]{32}$/u);
    assert.equal(changeWindow.summary, 'Reviewed archived maintenance');
    assert.equal(Object.hasOwn(migrated, 'analystDecisions'), false);
  });

  test('preserves and existing-first unions current Case Brand Profile references', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const local = emptyInput();
    local.cases = [{ ...caseRecord('archive-one.invalid', 'case-one'), brandProfileIds: ['local-profile'] }];
    const preview = await previewWorkspaceArchive(archive, local);
    const cases = preview.sections.find((section) => section.id === 'cases');
    assert.ok(cases);
    assert.equal(cases.status, 'ready');
    assert.equal(cases.brandProfileReferencesOmitted, 0);
    const merged = mergeCases(normalizeCaseStore(local.cases).cases, archive.sections.cases);
    assert.equal(merged.cases.length, 1);
    assert.equal(merged.cases[0]?.id, 'case-one');
    assert.deepEqual(merged.cases[0]?.brandProfileIds, ['local-profile', 'profile-one']);
  });

  test('does not union Brand Profile references across separate same-domain incidents', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const local = normalizeCaseStore([
      { ...caseRecord('archive-one.invalid', 'local-case'), brandProfileIds: ['local-profile'] },
    ]).cases;
    const before = structuredClone(local);
    const merged = mergeCases(local, archive.sections.cases);
    assert.equal(merged.cases.length, 2);
    assert.deepEqual(merged.cases.find(record => record.id === 'local-case'), before[0]);
    assert.deepEqual(merged.cases.find(record => record.id === 'case-one')?.brandProfileIds, ['profile-one']);
    assert.deepEqual(local, before);
  });

  test('keeps the archive envelope while round-tripping current embedded Case lifecycle histories', async () => {
    let record = createCase({
      domain: 'response-archive.invalid',
      source: 'lookup',
      evidence: {
        inputHostname: 'login.response-archive.invalid',
        scanDepth: 'deep',
        availability: 'registered',
      },
    }, NOW);
    record = updateCase([record], record.id, {
      action: { type: 'registrar_report', recipient: 'Reviewed response route', contactSource: 'analyst supplied' },
    }, NOW).record;
    const actionId = record.actions[0]!.id;
    record = updateCase([record], record.id, {
      actionUpdate: {
        id: actionId,
        transition: { nextState: 'ready_for_review', sourceClass: 'analyst', provenance: 'archive_fixture_review' },
      },
    }, '2026-07-19T02:01:00.000Z').record;
    record = updateCase([record], record.id, {
      observedEffectReview: {
        state: 'not_checked', observedAt: '2026-07-19T02:02:00.000Z', sourceClass: 'analyst',
        source: 'Scheduled local follow-up', completeness: 'unknown', followUpAt: '2026-07-26T02:02:00.000Z',
        limitations: ['No request was made.'],
      },
    }, '2026-07-19T02:02:00.000Z').record;
    record = updateCase([record], record.id, {
      closure: {
        reason: 'monitoring_transferred', summary: 'Monitoring was deliberately transferred to the local follow-up calendar.',
        limitations: ['No remediation or absence conclusion was made.'],
      },
    }, '2026-07-19T02:03:00.000Z').record;

    const source = input();
    source.cases = [record];
    const archive = await buildWorkspaceArchive(source, { generatedAt: '2026-07-19T02:04:00.000Z' });
    assert.equal(archive.version, WORKSPACE_ARCHIVE_VERSION);
    assert.equal(archive.sections.cases.version, CASE_SCHEMA_VERSION);
    const parsed = await readWorkspaceArchive(archive);
    const cases = parsed.sections.find((section) => section.id === 'cases');
    assert.equal(cases?.status, 'ready');
    const restored = mergeCases([], cases?.data).cases[0]!;
    assert.equal(restored.evidenceHistory[0]?.inputHostname, 'login.response-archive.invalid');
    assert.equal(restored.actions[0]?.history.length, 2);
    assert.equal(restored.actions[0]?.history[1]?.id, record.actions[0]?.history[1]?.id);
    assert.equal(restored.observedEffects.reviews[0]?.id, record.observedEffects.reviews[0]?.id);
    assert.equal(restored.closures.records[0]?.id, record.closures.records[0]?.id);
    assert.equal(restored.status, 'resolved');
  });

  test('quarantines profile-derived Bulk claims that arrive through a workspace section', async () => {
    const source = input();
    source.bulkSessions = [bulkSessionWithProfileClaims()];
    const archive = await buildWorkspaceArchive(source, { generatedAt: NOW });
    const parsed = await readWorkspaceArchive(archive);
    const bulkSection = parsed.sections.find((section) => section.id === 'bulkSessions');
    const merged = mergeBulkSessions([], bulkSection?.data);
    const imported = merged.sessions[0];
    assert.equal(imported?.profileContext.limitation, BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION);
    assert.equal(imported?.results[0]?.trusted, null);
    assert.equal(imported?.results[0]?.risk, null);
    assert.equal(imported?.results[0]?.faviconMatch, null);
    assert.deepEqual(imported?.results[0]?.relationship.officialAssetHosts, []);
  });

  test('retains legitimate no-profile Risk in an ordinary archive while quarantining it on import', async () => {
    const source = input();
    source.bulkSessions = [bulkSessionWithoutActiveProfileRisk()];
    const archive = await buildWorkspaceArchive(source, { generatedAt: NOW });
    const parsed = await readWorkspaceArchive(archive);
    const bulkSection = parsed.sections.find((section) => section.id === 'bulkSessions');
    const stored = recordValue(bulkSection?.data);
    const storedSession = requiredValue((stored.sessions as Array<Record<string, unknown>>)[0]);
    const storedRow = requiredValue((storedSession.results as Array<Record<string, unknown>>)[0]);
    assert.equal(storedRow.risk, 44);
    assert.equal(storedRow.riskModelVersion, 7);
    assert.deepEqual(storedRow.riskFactors, [{ label: 'Generic observed context', points: 44 }]);

    const imported = mergeBulkSessions([], bulkSection?.data).sessions[0]?.results[0];
    assert.equal(imported?.risk, null);
    assert.equal(imported?.riskModelVersion, null);
    assert.deepEqual(imported?.riskFactors, []);
  });

  test('preserves public Bulk row-context requirements and current compact defaults through workspace preview', async () => {
    const attacks: Array<{ label: string; currentDefault?: boolean; mutate: (session: Record<string, unknown>) => void }> = [
      {
        label: 'missing row context',
        currentDefault: true,
        mutate: (session) => Reflect.deleteProperty(requiredValue(session.results as Array<Record<string, unknown>>)[0]!, 'profileContext'),
      },
      {
        label: 'malformed row context',
        mutate: (session) => {
          requiredValue(session.results as Array<Record<string, unknown>>)[0]!.profileContext = {
            sourceState: 'ready', activeProfileId: null, profileUpdatedAt: NOW, limitation: '',
          };
        },
      },
      { label: 'missing session context', mutate: (session) => Reflect.deleteProperty(session, 'profileContext') },
      {
        label: 'duplicate result',
        mutate: (session) => {
          const rows = session.results as unknown[];
          rows.push(structuredClone(requiredValue(rows[0])));
        },
      },
      {
        label: 'out-of-domain result',
        mutate: (session) => { requiredValue(session.results as Array<Record<string, unknown>>)[0]!.domain = 'outside.invalid'; },
      },
      {
        label: 'missing declared domain',
        mutate: (session) => { (session.domains as string[]).push('missing.invalid'); },
      },
      {
        label: 'fully settled partial session',
        mutate: (session) => { session.state = 'partial'; session.completedAt = null; },
      },
      {
        label: 'fully settled cancelled session',
        mutate: (session) => { session.state = 'cancelled'; session.completedAt = null; },
      },
    ];
    for (const version of [4, 5]) for (const attack of attacks) {
      const source = input();
      source.bulkSessions = [bulkSessionWithoutActiveProfileRisk()];
      const archive = structuredClone(await buildWorkspaceArchive(source, { generatedAt: NOW }));
      const section = recordValue(archive.sections.bulkSessions);
      const storedSession = requiredValue((section.sessions as Array<Record<string, unknown>>)[0]);
      for (const row of storedSession.results as Array<Record<string, unknown>>) {
        // Neither field existed in the public schema 4/5 compact row shape.
        Reflect.deleteProperty(row, 'hasExternalPasswordForm');
        Reflect.deleteProperty(row, 'webCollectionQuality');
        row.profileContext = structuredClone(storedSession.profileContext);
        if (version === 4) row.relationship = { ...recordValue(row.relationship), version: 2 };
      }
      await retargetSectionVersion(archive, 'bulkSessions', version);
      assert.equal(mergeBulkSessions([], section).added, 1, `${version}: valid historical base`);
      attack.mutate(storedSession);
      await refreshSectionIntegrity(archive, 'bulkSessions');

      const preview = await previewWorkspaceArchive(archive, emptyInput(), { selectedSectionIds: ['bulkSessions'] });
      const bulk = preview.sections.find((item) => item.id === 'bulkSessions');
      assert.equal(bulk?.status, 'ready', attack.label);
      assert.deepEqual(
        { added: bulk?.added, updated: bulk?.updated, skipped: bulk?.skipped },
        { added: version === 5 && attack.currentDefault ? 1 : 0, updated: 0, skipped: version === 5 && attack.currentDefault ? 0 : 1 },
        `${version}: ${attack.label}`,
      );
    }

    for (const state of ['partial', 'cancelled'] as const) {
      const source = input();
      source.bulkSessions = [bulkSessionWithoutActiveProfileRisk()];
      const archive = structuredClone(await buildWorkspaceArchive(source, { generatedAt: NOW }));
      const section = recordValue(archive.sections.bulkSessions);
      const storedSession = requiredValue((section.sessions as Array<Record<string, unknown>>)[0]);
      storedSession.state = state;
      storedSession.completedAt = null;
      (storedSession.domains as string[]).push('pending.invalid');
      await refreshSectionIntegrity(archive, 'bulkSessions');
      const preview = await previewWorkspaceArchive(archive, emptyInput(), { selectedSectionIds: ['bulkSessions'] });
      const bulk = preview.sections.find((item) => item.id === 'bulkSessions');
      assert.deepEqual(
        { added: bulk?.added, updated: bulk?.updated, skipped: bulk?.skipped },
        { added: 1, updated: 0, skipped: 0 },
        `valid ${state} subset`,
      );
    }
  });

  test('does not remap an opaque Case reference when a profile name collides', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const local = emptyInput();
    local.brandProfiles = [{ ...profile(), id: 'local-profile' }];

    const mergedProfiles = mergeBrandProfiles(local.brandProfiles, archive.sections.brandProfiles, { nowIso: NOW });
    const mergedCases = mergeCases(normalizeCaseStore(local.cases).cases, archive.sections.cases);

    assert.deepEqual(mergedProfiles.profiles.map((item) => item.id), ['local-profile']);
    assert.deepEqual(mergedCases.cases[0]?.brandProfileIds, ['profile-one']);
    assert.equal(mergedProfiles.profiles.some((item) => item.id === 'profile-one'), false);
  });

  test('preserves Brand Profile content across deletion and restore', async () => {
    const source = input();
    source.brandProfiles[0]!.updatedAt = '2026-07-18T01:02:03.000Z';
    const archive = await buildWorkspaceArchive(source, { generatedAt: NOW });

    const restored = mergeBrandProfiles([], archive.sections.brandProfiles, {
      nowIso: '2026-07-20T04:05:06.000Z',
    });
    const reExported = await buildWorkspaceArchive(
      { ...emptyInput(), brandProfiles: restored.profiles },
      { generatedAt: '2026-07-20T04:05:06.000Z' },
    );

    assert.deepEqual(
      reExported.sections.brandProfiles.profiles,
      archive.sections.brandProfiles.profiles,
    );
  });

  test('archive preview blocks a Case whose retained pin would change identity', async () => {
    const original = createCase({ domain: 'review.example', evidencePin: { label: 'Registrar', value: 'Local' } }, NOW);
    const returned = { ...original, evidencePins: [{ ...requiredValue(original.evidencePins[0]), value: 'Other' }] };
    const archive = await buildWorkspaceArchive({ cases: [returned] }, { generatedAt: NOW });
    const preview = await previewWorkspaceArchive(archive, { cases: [original] });
    const section = requiredValue(preview.sections.find(section => section.id === 'cases'));
    assert.equal(section.status, 'blocked');
    assert.match(section.reason, /different retained pins/u);
  });

  test('watchlist-only restore checks Brand contexts and candidate matches against exact local identities', async () => {
    const local = { brandProfiles: [{ ...profile(), name: 'Different local profile' }] };
    const domain = 'review.example';
    const brandProfileId = profile().id;
    const selection = { selectedSectionIds: ['watchlists'] };
    const context = { brandProfileId, priority: 'p1', reason: 'Review', changedAt: NOW };
    const candidate = { domain, matches: [{ brandProfileId, ruleKey: 'rule-one', term: 'review', reason: 'Match' }], sources: [] };
    for (const metadata of [{ domain, contexts: [context] }, { domain, contexts: [], candidate }]) {
      const archive = await buildWorkspaceArchive({
        brandProfiles: [profile()], watchlists: { Review: { results: [], domainMetadata: [metadata] } },
      }, { generatedAt: NOW });
      const prepared = await prepareWorkspaceArchive(archive);
      const oneShot = await previewWorkspaceArchive(archive, local, selection);
      const cached = prepared.preparePreview(local).summary(selection);
      for (const preview of [oneShot, cached]) {
        const section = requiredValue(preview.sections.find(section => section.id === 'watchlists'));
        assert.equal(section.status, 'blocked');
        assert.equal(section.selected, false);
        assert.match(section.reason, /Brand Profile identifier collision/u);
      }
      const reviewed = prepared.preview({ brandProfiles: [profile()] }, selection);
      const approved = requiredValue(reviewed.sections.find(section => section.id === 'watchlists'));
      assert.equal(approved.status, 'ready');
      assert.throws(() => mergeReadyWorkspaceArchiveData(local, [approved], NOW, archive.sections.brandProfiles),
        /Brand Profile identifier collision/u);
    }
    const unrelated = await buildWorkspaceArchive({
      brandProfiles: [profile()], watchlists: { Review: { results: [{ domain, availability: 'registered', scanDepth: 'fast' }] } },
    }, { generatedAt: NOW });
    const preview = await previewWorkspaceArchive(unrelated, local, selection);
    assert.equal(preview.sections.find(section => section.id === 'watchlists')?.status, 'ready');
  });

  test('blocks profile, Case, and Settings sections atomically when one exact profile id names a different profile', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const local = emptyInput();
    local.brandProfiles = [{ ...profile(), id: 'profile-one', name: 'Local distinct profile' }];
    local.cases = [{ ...caseRecord('local-associated.invalid', 'local-associated-case'), brandProfileIds: ['profile-one'] }];
    const before = structuredClone(local);

    const preview = await previewWorkspaceArchive(archive, local);
    const profiles = preview.sections.find((section) => section.id === 'brandProfiles');
    const cases = preview.sections.find((section) => section.id === 'cases');
    const settings = preview.sections.find((section) => section.id === 'settings');

    assert.equal(profiles?.status, 'blocked');
    assert.match(profiles?.reason ?? '', /one exact identifier for different normalised profile names/iu);
    assert.equal(cases?.status, 'blocked');
    assert.match(cases?.reason ?? '', /opaque references can be imported safely/iu);
    assert.equal(settings?.status, 'blocked');
    assert.equal(settings?.selected, false);
    assert.equal(settings?.normalizedSettings, null);
    assert.match(settings?.reason ?? '', /active Brand Profile preference.*different local profile/iu);
    assert.deepEqual(local, before);
    assert.equal(local.brandProfiles[0]?.name, 'Local distinct profile');
    assert.deepEqual(local.cases[0]?.brandProfileIds, ['profile-one']);
  });

  test('Cases and settings need the same Brand behind each identifier, whatever else stops the Brand import', async () => {
    const original = profile();
    // Candidate decisions make the second Brand fail for another reason when its name is held under a different identifier.
    const second = { ...profile(), id: 'profile-two', name: 'Second Brand', candidateObservations: [{ domain: 'review.example',
      matches: [{ brandProfileId: 'profile-two', ruleKey: 'rule-one', term: 'review', reason: 'Match' }], sources: [] }] };
    const renamed = { ...original, name: 'Different local profile' }, secondElsewhere = { ...profile(), id: 'profile-three', name: second.name };
    const cases = [{ ...caseRecord('review.example', 'case-one'), brandProfileIds: [original.id] }];
    for (const brandProfiles of [[original, second], [second, original]]) {
      const archive = await buildWorkspaceArchive({ brandProfiles, cases, settings: { activeProfileId: original.id, theme: 'light' } }, { generatedAt: NOW });
      const prepared = await prepareWorkspaceArchive(archive);
      const reviewed = await previewWorkspaceArchive(archive, { brandProfiles: [original] }, { selectedSectionIds: ['cases', 'settings'] });
      const approved = requiredValue(reviewed.sections.find(section => section.id === 'cases'));
      const saved: readonly SavedBrands[] = [
        [[original], true], [[{ ...original, name: original.name.toUpperCase() }], true], [[], true], [[original, secondElsewhere], true],
        [[renamed], false], [[renamed, secondElsewhere], false], [[secondElsewhere, renamed], false],
      ];
      for (const [local, same] of saved) {
        const label = JSON.stringify([brandProfiles, local].map(list => list.map(item => [item.id, item.name])));
        for (const selectedSectionIds of [['cases'], ['settings'], ['cases', 'settings'], ['brandProfiles', 'cases', 'settings']]) {
          for (const preview of [
            await previewWorkspaceArchive(archive, { brandProfiles: local }, { selectedSectionIds }),
            prepared.preparePreview({ brandProfiles: local }).summary({ selectedSectionIds }),
          ]) {
            for (const id of ['cases', 'settings']) {
              const section = requiredValue(preview.sections.find(section => section.id === id));
              assert.equal(section.status, same ? 'ready' : 'blocked', `${label} ${id}`);
              assert.equal(section.selected, same && selectedSectionIds.includes(id), `${label} ${id}`);
            }
          }
        }
        // The write repeats the check over the Brands saved by then.
        const write = () => mergeReadyWorkspaceArchiveData({ brandProfiles: local }, [approved], NOW, archive.sections.brandProfiles);
        if (same) assert.deepEqual((requiredValue(write()[0]).document as CaseRecord[]).map(item => item.brandProfileIds), [[original.id]], label);
        else assert.throws(write, /Brand Profile identifier collision/u, label);
      }
    }
  });

  test('only records that may refer to an unconfirmed Brand are held back, also when the Brand section is newer than this version', async () => {
    const original = profile(), renamed = { ...original, name: 'Different local profile' };
    const domain = 'review.example', ids = ['cases', 'settings', 'watchlists', 'analystReviewState', 'shortlist'], referring = ids.slice(0, 4);
    const decision = (family: 'rule' | 'case', parts: readonly unknown[]) => ({ subjectKey: analystReviewSubjectKey(family, parts), evidenceFamily: family,
      reviewedFingerprint: analystReviewMaterialFingerprint(parts), disposition: 'resolved', rationale: 'Reviewed', reviewedAt: NOW, reviewDueAt: null, expiresAt: null,
      caseIds: [], campaignIds: [], history: [], historyOmitted: 0 });
    const source = (brand: string | null) => ({
      ...input(), brandProfiles: [original],
      cases: [{ ...caseRecord(domain), brandProfileIds: brand ? [brand] : [] }],
      settings: { activeProfileId: brand ?? '', theme: 'light' },
      watchlists: { Review: { results: [{ domain, availability: 'registered', scanDepth: 'fast' }],
        domainMetadata: [{ domain, contexts: brand ? [{ brandProfileId: brand, priority: 'p1', reason: 'Review', changedAt: NOW }] : [] }] } },
      analystReviewState: { schema: 'whoisleuth.analyst-review-state', version: 1,
        records: [brand === original.id ? decision('rule', ['brand_candidate', brand, domain]) : decision('case', ['case', 'case-one', 'case-one', domain])] },
    });
    // An identifier that no saved Brand uses cannot attach a record to the wrong one.
    for (const [brand, linked] of [[original.id, true], [null, false], ['profile-elsewhere', false]] as const) {
      for (const readable of [true, false]) {
        const archive = await buildWorkspaceArchive(source(brand), { generatedAt: NOW });
        if (!readable) await retargetSectionVersion(archive, 'brandProfiles', 99);
        const prepared = await prepareWorkspaceArchive(archive), selection = { selectedSectionIds: ids };
        const approved = prepared.preview({}, selection).sections;
        assert.deepEqual(ids.map(id => approved.find(item => item.id === id)?.status), ids.map(() => 'ready'));
        const saved: readonly SavedBrands[] = [[[], true], [[original], readable], [[renamed], false]];
        for (const [brandProfiles, confirmed] of saved) {
          const label = JSON.stringify([brand, readable, brandProfiles.map(item => item.name)]), blocked = linked && !confirmed ? referring : [];
          for (const preview of [await previewWorkspaceArchive(archive, { brandProfiles }, selection), prepared.preparePreview({ brandProfiles }).summary(selection)]) {
            for (const id of ids) {
              const section = requiredValue(preview.sections.find(item => item.id === id));
              assert.deepEqual([section.status, section.selected], blocked.includes(id) ? ['blocked', false] : ['ready', true], `${label} ${id}`);
              if (blocked.includes(id)) assert.match(section.reason, readable ? /identifier/u : /update the app/iu, `${label} ${id}`);
            }
          }
          // The write repeats the check for each section over the Brands saved by then.
          for (const section of approved.filter(item => ids.includes(item.id) && item.id !== 'settings')) {
            const write = () => mergeReadyWorkspaceArchiveData({ brandProfiles }, [section], NOW, readable ? archive.sections.brandProfiles : null);
            if (blocked.includes(section.id)) assert.throws(write, readable ? /identifier/u : /update the app/iu, `${label} ${section.id}`);
            else assert.equal(requiredValue(write()[0]).added, 1, `${label} ${section.id}`);
          }
        }
      }
    }
  });

  test('skips malformed workspace profile identifiers consistently in preview', async () => {
    const archive = structuredClone(await buildWorkspaceArchive(input(), { generatedAt: NOW }));
    const profileSection = archive.sections.brandProfiles as unknown as { profiles: Array<Record<string, unknown>> };
    profileSection.profiles[0]!.id = ' malformed-profile';
    const entry = archive.manifest.sections.find((section) => section.id === 'brandProfiles');
    assert.ok(entry);
    entry.bytes = new TextEncoder().encode(JSON.stringify(archive.sections.brandProfiles)).byteLength;
    entry.checksum = await sha256ArtifactDigest(archive.sections.brandProfiles);

    const preview = await previewWorkspaceArchive(archive, emptyInput());
    const profiles = preview.sections.find((section) => section.id === 'brandProfiles');
    const settings = preview.sections.find((section) => section.id === 'settings');
    assert.equal(profiles?.status, 'ready');
    assert.deepEqual({ added: profiles?.added, skipped: profiles?.skipped }, { added: 0, skipped: 1 });
    assert.equal(settings?.normalizedSettings?.activeProfileId, '');
    assert.equal(settings?.skipped, 1);
  });

  test('keeps Settings preview selection-aware when imported Profiles are deselected', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const local = emptyInput();
    local.brandProfiles = [{ ...profile(), id: 'local-profile', name: 'Local profile' }];
    local.settings.activeProfileId = 'local-profile';
    const prepared = await prepareWorkspaceArchive(archive);
    const { full: select, summary } = prepared.preparePreview(local);

    const withoutProfiles = await previewWorkspaceArchive(archive, local, {
      selectedSectionIds: ['settings'],
    });
    const settingsWithoutProfiles = withoutProfiles.sections.find((section) => section.id === 'settings');
    assert.equal(settingsWithoutProfiles?.selected, true);
    assert.equal(settingsWithoutProfiles?.skipped, 1);
    assert.equal(settingsWithoutProfiles?.normalizedSettings?.activeProfileId, 'local-profile');
    assert.match(settingsWithoutProfiles?.reason ?? '', /not available in the selected Profile data/iu);
    assert.deepEqual(select({ selectedSectionIds: ['settings'] }), withoutProfiles);
    const summaryWithoutProfiles = summary({ selectedSectionIds: ['settings'] });
    assert.deepEqual(summaryWithoutProfiles.sections.find(section => section.id === 'settings')?.normalizedSettings,
      settingsWithoutProfiles?.normalizedSettings);
    assert.ok(summaryWithoutProfiles.sections.every(section => !Object.hasOwn(section, 'data')));

    const withProfiles = await previewWorkspaceArchive(archive, local, {
      selectedSectionIds: ['brandProfiles', 'settings'],
    });
    const settingsWithProfiles = withProfiles.sections.find((section) => section.id === 'settings');
    assert.equal(settingsWithProfiles?.skipped, 0);
    assert.equal(settingsWithProfiles?.normalizedSettings?.activeProfileId, 'profile-one');
    assert.deepEqual(select({ selectedSectionIds: ['brandProfiles', 'settings'] }), withProfiles);

    const edited = select({ selectedSectionIds: ['brandProfiles', 'settings'] });
    edited.sections.length = 0;
    local.settings.activeProfileId = '';
    assert.deepEqual(select({ selectedSectionIds: ['settings'] }), withoutProfiles);
    assert.deepEqual(select({ selectedSectionIds: ['brandProfiles', 'settings'] }), withProfiles);
    const fresh = prepared.preparePreview(local).full({ selectedSectionIds: ['settings'] });
    assert.equal(fresh.sections.find(section => section.id === 'settings')?.normalizedSettings?.activeProfileId, '');
  });

  test('distinguishes an intentional Settings clear from missing, non-string, and invalid active-profile values', async () => {
    const local = emptyInput();
    local.brandProfiles = [{ ...profile(), id: 'local-profile', name: 'Local retained profile' }];
    local.settings = { activeProfileId: 'local-profile', theme: 'light' };

    for (const mutation of ['missing', 'non-string', 'invalid'] as const) {
      const archive = structuredClone(await buildWorkspaceArchive(input(), { generatedAt: NOW }));
      const settingsData = recordValue(archive.sections.settings);
      if (mutation === 'missing') Reflect.deleteProperty(settingsData, 'activeProfileId');
      else if (mutation === 'non-string') Reflect.set(settingsData, 'activeProfileId', 42);
      else Reflect.set(settingsData, 'activeProfileId', ' malformed-profile');
      await refreshSectionIntegrity(archive, 'settings');

      const preview = await previewWorkspaceArchive(archive, local, { selectedSectionIds: ['settings'] });
      const settings = preview.sections.find((section) => section.id === 'settings');
      assert.equal(settings?.selected, true, mutation);
      assert.equal(settings?.skipped, 1, mutation);
      assert.equal(settings?.updated, 0, mutation);
      assert.equal(settings?.normalizedSettings?.activeProfileId, 'local-profile', mutation);
      assert.equal(settings?.normalizedSettings?.theme, 'light', mutation);
      assert.match(settings?.reason ?? '', /missing or malformed.*preserved/iu, mutation);
    }

    const clearArchive = structuredClone(await buildWorkspaceArchive(input(), { generatedAt: NOW }));
    clearArchive.sections.settings.activeProfileId = '';
    await refreshSectionIntegrity(clearArchive, 'settings');
    const clearPreview = await previewWorkspaceArchive(clearArchive, local, { selectedSectionIds: ['settings'] });
    const clearSettings = clearPreview.sections.find((section) => section.id === 'settings');
    assert.equal(clearSettings?.selected, true);
    assert.equal(clearSettings?.skipped, 0);
    assert.equal(clearSettings?.updated, 1);
    assert.equal(clearSettings?.normalizedSettings?.activeProfileId, '');
    assert.equal(clearSettings?.reason, '');
  });

  test('rejects a changed section even when its manifest still looks valid', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const casesSection = recordValue(archive.sections.cases);
    assert.ok(Array.isArray(casesSection.cases));
    const firstCase = recordValue(casesSection.cases[0]);
    await assert.doesNotReject(readWorkspaceArchive(archive));
    const originalBytes = Buffer.byteLength(JSON.stringify(archive.sections.cases));
    firstCase.domain = 'archive-two.invalid';
    assert.equal(Buffer.byteLength(JSON.stringify(archive.sections.cases)), originalBytes);
    await assert.rejects(readWorkspaceArchive(archive), /cases failed its archive checksum check/u);
  });

  test('rejects an incorrect declared byte count', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    requiredValue(archive.manifest.sections[0]).bytes += 1;
    await assert.rejects(readWorkspaceArchive(archive), /byte-count check/);
  });

  test('rejects malformed checksum metadata', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    requiredValue(archive.manifest.sections[0]).checksum = 'sha256:nope';
    await assert.rejects(readWorkspaceArchive(archive), /invalid, duplicate, or missing section/);
  });

  test('closes versioned workspace envelopes, manifests, and manifest entries before integrity claims', async () => {
    const attacks: Array<{ label: string; mutate: (archive: Awaited<ReturnType<typeof buildWorkspaceArchive>>) => void }> = [
      { label: `version ${WORKSPACE_ARCHIVE_VERSION} envelope`, mutate: (archive) => { Reflect.set(archive, 'rawWhoisPayload', { credential: 'private material' }); } },
      { label: 'manifest', mutate: (archive) => { Reflect.set(archive.manifest, 'uncheckedPolicy', 'private material'); } },
      { label: 'manifest section entry', mutate: (archive) => { Reflect.set(archive.manifest.sections[0]!, 'credential', 'private material'); } },
    ];
    for (const attack of attacks) {
      const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
      attack.mutate(archive);
      await assert.rejects(readWorkspaceArchive(archive), new RegExp(`${attack.label} contains missing or undeclared fields`, 'iu'));
    }
  });

  test('rejects a future archive envelope before inspecting sections', async () => {
    const archive = {
      ...await buildWorkspaceArchive(input(), { generatedAt: NOW }),
      version: WORKSPACE_ARCHIVE_VERSION + 1,
    };
    await assert.rejects(
      readWorkspaceArchive(archive),
      new RegExp(`schema ${WORKSPACE_ARCHIVE_VERSION + 1} is newer than the supported schema ${WORKSPACE_ARCHIVE_VERSION}`),
    );
  });

  test('rejects a retired archive envelope without mutating it', async () => {
    const archive = {
      schema: WORKSPACE_ARCHIVE_SCHEMA,
      version: 4,
      generatedAt: NOW,
    };
    const before = structuredClone(archive);
    await assert.rejects(
      readWorkspaceArchive(archive),
      /schema 4 is retired.*no data was changed/,
    );
    assert.deepEqual(archive, before);
  });

  test('reports a future section as unsupported without reinterpreting it', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    await retargetSectionVersion(archive, 'watchlists', 999);
    const preview = await previewWorkspaceArchive(archive, emptyInput());
    const section = preview.sections.find((item) => item.id === 'watchlists');

    assert.ok(section);
    assert.equal(section.status, 'unsupported');
    assert.match(section.reason, /newer schema 999/);
    assert.equal(section.selected, false);
    assert.equal(preview.unsupportedCount, 1);
  });

  test('isolates a checksummed future Case section as unsupported', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    await retargetSectionVersion(archive, 'cases', 999);
    const parsed = await readWorkspaceArchive(archive);
    assert.equal(parsed.sections.find((section) => section.id === 'cases')?.status, 'unsupported');
    const preview = await previewWorkspaceArchive(archive, emptyInput());
    const cases = preview.sections.find((section) => section.id === 'cases');
    assert.equal(cases?.status, 'unsupported');
    assert.equal(cases?.selected, false);
    assert.match(cases?.reason ?? '', /newer schema 999/iu);
  });

  test('isolates a checksummed unsupported Case v11 section with explicit non-destructive guidance', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    await retargetSectionVersion(archive, 'cases', 11);
    const before = structuredClone(archive);
    const preview = await previewWorkspaceArchive(archive, emptyInput());
    const cases = preview.sections.find((section) => section.id === 'cases');
    assert.equal(cases?.status, 'unsupported');
    assert.equal(cases?.selected, false);
    assert.match(cases?.reason ?? '', /retired schema 11.*last broad-reader release.*no data was changed/iu);
    assert.deepEqual(archive, before);
  });

  test('binds every checksummed section contract to its manifest declaration', async () => {
    const manifestAhead = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const casesEntry = manifestAhead.manifest.sections.find((section) => section.id === 'cases');
    assert.ok(casesEntry);
    casesEntry.version = 999;
    await assert.rejects(readWorkspaceArchive(manifestAhead), /section contract does not match/iu);

    const sectionAhead = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    Reflect.set(sectionAhead.sections.cases, 'version', 999);
    const sectionAheadEntry = sectionAhead.manifest.sections.find((section) => section.id === 'cases');
    assert.ok(sectionAheadEntry);
    sectionAheadEntry.bytes = new TextEncoder().encode(JSON.stringify(sectionAhead.sections.cases)).byteLength;
    sectionAheadEntry.checksum = await sha256ArtifactDigest(sectionAhead.sections.cases);
    await assert.rejects(readWorkspaceArchive(sectionAhead), /section contract does not match/iu);

    const schemaMismatch = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const watchlistDocument = recordValue(schemaMismatch.sections.watchlists);
    Reflect.set(watchlistDocument, 'schema', 'whoisleuth.other-contract');
    const watchlistEntry = schemaMismatch.manifest.sections.find((section) => section.id === 'watchlists');
    assert.ok(watchlistEntry);
    watchlistEntry.bytes = new TextEncoder().encode(JSON.stringify(watchlistDocument)).byteLength;
    watchlistEntry.checksum = await sha256ArtifactDigest(watchlistDocument);
    await assert.rejects(readWorkspaceArchive(schemaMismatch), /section contract does not match/iu);
  });

  test('rejects a checksummed unknown section from a current archive', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const index = archive.manifest.sections.findIndex((section) => section.id === 'settings');
    archive.manifest.sections[index] = {
      ...requiredValue(archive.manifest.sections[index]),
      id: 'futureSection',
    };
    Reflect.set(archive.sections, 'futureSection', archive.sections.settings);
    Reflect.deleteProperty(archive.sections, 'settings');
    await assert.rejects(
      readWorkspaceArchive(archive),
      /does not contain its exact required section set/,
    );
  });

  test('rejects undeclared section data', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    Reflect.set(archive.sections, 'extra', {});
    await assert.rejects(readWorkspaceArchive(archive), /not declared/);
  });

  test('rejects manifest total drift', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    archive.manifest.totalRecords += 1;
    await assert.rejects(readWorkspaceArchive(archive), /manifest totals/);
  });

  test('rejects archives above the serialized byte budget', async () => {
    const archive = {
      schema: WORKSPACE_ARCHIVE_SCHEMA,
      version: WORKSPACE_ARCHIVE_VERSION,
      generatedAt: NOW,
      padding: 'x'.repeat(MAX_WORKSPACE_ARCHIVE_BYTES),
    };
    await assert.rejects(
      readWorkspaceArchive(archive),
      /aggregate text exceeds the string ceiling|limited to \d+ MiB/,
    );
  });

  test('fails explicitly when checksum support is unavailable', async () => {
    await assert.rejects(
      buildWorkspaceArchive(emptyInput(), { generatedAt: NOW, cryptoProvider: {} }),
      /checksums are unavailable/,
    );
  });

  test('rejects a cyclic imported archive instead of traversing it indefinitely', async () => {
    const archive: Record<string, unknown> = {
      schema: WORKSPACE_ARCHIVE_SCHEMA,
      version: WORKSPACE_ARCHIVE_VERSION,
      generatedAt: NOW,
    };
    archive.self = archive;
    await assert.rejects(readWorkspaceArchive(archive), /cannot be serialised/);
  });

  for (const [localId, expectedCases] of [
    ['case-one', { added: 0, updated: 1, skipped: 0 }],
    ['different-local-id', { added: 1, updated: 0, skipped: 0 }],
  ] as const) test(`previews Case identity ${localId} without mutating either side`, async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const local = emptyInput();
    local.cases = [caseRecord('archive-one.invalid', localId)];
    local.settings.theme = 'dark';
    const beforeArchive = structuredClone(archive);
    const beforeLocal = structuredClone(local);
    const preview = await previewWorkspaceArchive(archive, local);

    const cases = preview.sections.find((section) => section.id === 'cases');
    const campaigns = preview.sections.find((section) => section.id === 'campaigns');
    const settings = preview.sections.find((section) => section.id === 'settings');
    assert.ok(cases);
    assert.ok(campaigns);
    assert.ok(settings);
    assert.deepEqual({ added: cases.added, updated: cases.updated, skipped: cases.skipped }, expectedCases);
    assert.deepEqual({ added: campaigns.added, updated: campaigns.updated }, { added: 1, updated: 0 });
    assert.equal(settings.updated, 1);
    assert.equal(settings.skipped, 0);
    assert.deepEqual(archive, beforeArchive);
    assert.deepEqual(local, beforeLocal);
  });

  test('keeps the active profile setting only when the merged profile exists', async () => {
    const archive = await buildWorkspaceArchive(input(), { generatedAt: NOW });
    const settingsEntry = archive.manifest.sections.find((section) => section.id === 'settings');
    assert.ok(settingsEntry);
    archive.manifest.sections = [
      settingsEntry,
      ...archive.manifest.sections.filter((section) => section.id !== 'settings'),
    ];
    const preview = await previewWorkspaceArchive(archive, emptyInput());
    const settings = preview.sections.find((section) => section.id === 'settings');

    assert.ok(settings);
    const normalizedSettings = recordValue(settings.normalizedSettings);
    assert.deepEqual(preview.sections.map((section) => section.id), [...WORKSPACE_ARCHIVE_SECTION_IDS]);
    assert.equal(settings.skipped, 0);
    assert.equal(normalizedSettings.activeProfileId, 'profile-one');
    assert.equal(normalizedSettings.theme, 'light');
  });

  test('sanitizes unsupported theme and dangling active-profile settings at export', async () => {
    const source = emptyInput();
    source.settings = { activeProfileId: 'missing-profile', theme: 'neon' };
    const archive = await buildWorkspaceArchive(source, { generatedAt: NOW });

    assert.deepEqual(archive.sections.settings, {
      schema: 'whoisleuth.workspace-settings',
      version: 1,
      activeProfileId: '',
      theme: 'system',
    });
  });
});
