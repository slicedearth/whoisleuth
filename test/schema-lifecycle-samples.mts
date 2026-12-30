import { buildCliDomainControlReview } from '../cli/domain-control-observations.mts';
import { buildDomainControlFlightRecorder } from '../lib/domain-control-flight-recorder.mts';
import { buildDomainControlManifest, reviewDomainControlManifest } from '../lib/domain-control-manifest.mts';
import { buildCaseExport } from '../packages/cases/case-storage-model.mts';
import { mergeCases, normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { INVESTIGATION_CACAO_SPEC_VERSION } from '../packages/contracts/analyst-interchange.mts';
import {
  CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
  CASE_EXPORT_LIFECYCLE_SCHEMA,
  WORKSPACE_ARCHIVE_SCHEMA,
} from '../packages/contracts/case-portability.mts';
import { DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA } from '../packages/contracts/domain-control-flight-recorder.mts';
import { DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA } from '../packages/contracts/domain-control-manifest.mts';
import { CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA, DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA } from '../packages/contracts/domain-control-review.mts';
import {
  CERTIFICATE_OBSERVATION_ROWS_SCHEMA,
  DNS_OBSERVATION_ROWS_SCHEMA,
  DOMAIN_OBSERVATION_ROWS_SCHEMA,
  EXTERNAL_FINDING_ROWS_SCHEMA,
} from '../packages/contracts/external-observation-interchange.mts';
import { SCHEDULED_MONITOR_SCHEMA } from '../packages/contracts/monitoring-portability.mts';
import { REVIEW_SESSION_SCHEMA } from '../packages/contracts/review-session-contract.mts';
import type { SchemaLifecycleFixture } from '../packages/contracts/schema-lifecycle.mts';
import { convertExternalFindingRows, convertSupportedExternalFindings } from '../packages/interchange/external-findings-converters.mts';
import { buildCacaoInvestigationPlaybook, parseCacaoInvestigationPlaybook } from '../packages/interchange/investigation-playbook-interchange.mts';
import { normalizeScheduledMonitorState } from '../packages/monitoring/scheduled-monitor-model.mts';
import * as brand from '../packages/workspace/brand-profile-model.mts';
import * as bulkReview from '../packages/workspace/bulk-review-model.mts';
import * as bulkSession from '../packages/workspace/bulk-session-model.mts';
import * as campaign from '../packages/workspace/campaign-model.mts';
import * as ctHistory from '../packages/workspace/ct-history.mts';
import * as detection from '../packages/workspace/detection-rule-model.mts';
import * as template from '../packages/workspace/investigation-template-model.mts';
import * as relationship from '../packages/workspace/relationship-observation-model.mts';
import { normalizeReviewSessionStore } from '../packages/workspace/review-session.mts';
import * as shortlist from '../packages/workspace/shortlist-model.mts';
import * as watchlist from '../packages/workspace/watchlist-store.mts';
import * as website from '../packages/workspace/website-snapshot-model.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';

export const WORKSPACE_NORMALIZERS = {
  brand: brand.normalizeBrandProfileStore,
  bulk: bulkSession.normalizeBulkSessionStore,
  campaign: campaign.normalizeCampaignStore,
  ct: ctHistory.normalizeCtHistoryStore,
  detection: detection.normalizeDetectionRuleStore,
  relationship: relationship.normalizeRelationshipObservationStore,
  review: bulkReview.normalizeBulkReviewStore,
  shortlist: shortlist.normalizeShortlistStore,
  template: template.normalizeInvestigationTemplateStore,
  watchlist: watchlist.normalizeWatchlistStore,
  website: website.normalizeWebsiteSnapshotStore,
} as const;

const WORKSPACE_BUILDERS = {
  brand: brand.buildBrandProfileExport,
  bulk: bulkSession.buildBulkSessionExport,
  campaign: campaign.buildCampaignExport,
  detection: detection.buildDetectionRuleExport,
  relationship: relationship.buildRelationshipObservationExport,
  review: bulkReview.buildBulkReviewExport,
  shortlist: shortlist.buildShortlistExport,
  template: template.buildInvestigationTemplateExport,
  watchlist: watchlist.buildWatchlistExport,
  website: website.buildWebsiteSnapshotExport,
} as const;

const WORKSPACE_PORTABLE_READERS: Record<keyof typeof WORKSPACE_BUILDERS, (raw: unknown, at: string) => unknown> = {
  brand: (raw, at) => brand.mergeBrandProfiles([], raw, { nowIso: at }).profiles,
  bulk: (raw) => bulkSession.mergeBulkSessions([], raw).sessions,
  campaign: (raw) => campaign.mergeCampaigns([], raw).campaigns,
  detection: (raw) => detection.mergeDetectionRules([], raw).rules,
  relationship: (raw) => relationship.mergeRelationshipObservations([], raw).observations,
  review: (raw) => bulkReview.mergeBulkReviewStores([], raw).store,
  shortlist: (raw) => shortlist.mergeShortlistStores([], raw).entries,
  template: (raw) => template.mergeInvestigationTemplates([], raw).templates,
  watchlist: (raw) => watchlist.mergeWatchlistStores({}, raw).watchlists,
  website: (raw) => website.mergeWebsiteSnapshots([], raw).snapshots,
};

/** Read one workspace sample and return the document that the current writer makes from it. */
export function rewriteWorkspaceSample(fixtureId: string, raw: unknown, at: string): unknown {
  const [, plane, slug = ''] = fixtureId.split('.');
  if (plane === 'browser' && Object.hasOwn(WORKSPACE_NORMALIZERS, slug)) {
    return WORKSPACE_NORMALIZERS[slug as keyof typeof WORKSPACE_NORMALIZERS](raw);
  }
  if (plane === 'portable' && Object.hasOwn(WORKSPACE_BUILDERS, slug)) {
    const key = slug as keyof typeof WORKSPACE_BUILDERS;
    return WORKSPACE_BUILDERS[key](WORKSPACE_PORTABLE_READERS[key](raw, at), at);
  }
  throw new Error(`${fixtureId} names no workspace reader.`);
}

async function rewriteWorkspaceArchive(raw: unknown, at: string): Promise<unknown> {
  const { sections } = await readWorkspaceArchive(raw);
  const merged = mergeReadyWorkspaceArchiveData({}, sections.filter((section) => section.id !== 'settings'), at);
  return buildWorkspaceArchive({
    ...Object.fromEntries(merged.map((section) => [section.id, section.document])),
    settings: sections.find((section) => section.id === 'settings')?.data,
  }, { generatedAt: at });
}

const READERS: Readonly<Record<string, (raw: unknown, at: string, text: string) => unknown>> = {
  [CASE_BROWSER_STORE_LIFECYCLE_SCHEMA]: (raw) => normalizeCaseStore(raw),
  [CASE_EXPORT_LIFECYCLE_SCHEMA]: (raw, at) => buildCaseExport(mergeCases([], raw).cases, at),
  [WORKSPACE_ARCHIVE_SCHEMA]: rewriteWorkspaceArchive,
  [REVIEW_SESSION_SCHEMA]: (raw) => normalizeReviewSessionStore(raw),
  [SCHEDULED_MONITOR_SCHEMA]: (raw) => normalizeScheduledMonitorState(raw),
  [INVESTIGATION_CACAO_SPEC_VERSION]: (raw) => buildCacaoInvestigationPlaybook(parseCacaoInvestigationPlaybook(raw)),
  [DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA]: (raw, at) => buildDomainControlManifest(raw, at),
  [DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA]: (raw, at) => reviewDomainControlManifest(raw, at),
  [CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA]: (_raw, at, text) => buildCliDomainControlReview(text, at),
  [DOMAIN_CONTROL_FLIGHT_RECORDER_INPUT_SCHEMA]: (raw, at) => buildDomainControlFlightRecorder(raw, at),
  [EXTERNAL_FINDING_ROWS_SCHEMA]: (raw) => convertExternalFindingRows(raw),
  [DOMAIN_OBSERVATION_ROWS_SCHEMA]: (raw) => convertSupportedExternalFindings(raw, 'domain-observations-v1').document,
  [DNS_OBSERVATION_ROWS_SCHEMA]: (raw) => convertSupportedExternalFindings(raw, 'dns-observations-v1').document,
  [CERTIFICATE_OBSERVATION_ROWS_SCHEMA]: (raw) => convertSupportedExternalFindings(raw, 'certificate-observations-v1').document,
};

/**
 * Read an earlier sample with the reader the application uses, and return the
 * current document that its writer makes from it, as parsed JSON.
 */
export async function rewriteLifecycleSample(
  fixture: Pick<SchemaLifecycleFixture, 'id' | 'schema'>,
  text: string,
  at: string,
): Promise<unknown> {
  const raw = JSON.parse(text) as unknown;
  const read = READERS[fixture.schema];
  const current = await (read ? read(raw, at, text) : rewriteWorkspaceSample(fixture.id, raw, at));
  return JSON.parse(JSON.stringify(current)) as unknown;
}
