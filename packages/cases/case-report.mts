// Pure, framework-neutral analyst-case report builder. Produces structured
// JSON and readable Markdown from a single CaseRecord, using the committed
// case-model contracts (CaseEvidenceSnapshot, compareCaseEvidence,
// latestCaseEvidence). No browser globals, no DOM access — Node-testable with
// node --test.
//
// The Lookup evidence export (evidence-export.ts) is a separate format that
// contains raw RDAP/WHOIS material. This module deliberately excludes all raw
// registry/web responses, contacts, cookies, screenshots, and authentication
// data. Reports contain only the normalized case record.

import { claimSharingMarkings } from '../interchange/sharing-policy.mts';
import { caseEvidenceTimeline, caseEvidenceWithoutCollectionReceipts, compareCaseEvidence, currentCaseEvidence, publishedCaseEvidenceTimelineForVerification } from './case-evidence-model.mts';
import type { CaseEvidenceSnapshot, CaseRecord, EvidenceFactor } from './case-model.mts';
import { httpSecurityHeaderLabel } from './http-summary.mts';
import { webCollectionScoreLimitation } from '../evidence/collection-quality.mts';
import { analystInteroperabilityTags } from '../analysis/analyst-taxonomy.mts';
import { caseEvidenceLinkIssues } from './case-evidence-links.mts';
import { caseTypeSummary } from './case-type-presentation.mts';
import { withoutSightingContext } from './case-sighting-context.mts';
import { caseClosureHistoryQualification } from './case-response-outcomes.mts';
import {
  buildPortableGeneratorMetadata,
  portableGeneratorAttribution,
  type PortableGeneratorMetadata,
} from '../analysis/portable-generator.mts';
import { buildCaseResponseLifecycleSummary, CASE_EVIDENCE_RELATION_STANCES } from './case-response-model.mts';
import { normalizeCaseBrandProfileIds } from './case-brand-profile-references.mts';
import { EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { CASE_DELIVERY_RECEIPT_LIMITATION } from './case-packet-correction.mts';
import { CASE_RECHECK_CONDITIONS } from './case-recheck-model.mts';
import { currentCaseReviews } from './case-follow-ups.mts';
import { buildCaseObjectResults, caseFollowUpText, caseObjectName, caseQuestionStatus } from './case-object-results.mts';
import { escapeCaseMarkdownInline as escapeMarkdownInline } from './case-markdown.mts';
import {
  CASE_REPORT_SCHEMA,
  CASE_REPORT_SCHEMA_VERSION,
  LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION,
  PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION,
} from '../contracts/case-portability.mts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export { CASE_REPORT_SCHEMA, CASE_REPORT_SCHEMA_VERSION };

const PUBLISHED_V2_3_LIMITATIONS = Object.freeze([
  'This report contains normalised browser-local observations from WHOISleuth analyst cases.',
  'It is not a live lookup and does not contain raw WHOIS, RDAP, DNS, HTML, or responses collected during website checks.',
  'Absence of a signal (e.g. no MX record observed) does not prove nonexistence. It may not have been evaluated.',
  'Snapshot fingerprints are deduplication identifiers, not cryptographic evidence hashes.',
  'Scan-depth and scoring-model gates prevent misleading comparisons; "incomparable" means observations differ materially but one or more fields cannot be compared reliably.',
  'Brand Profile references record an explicit analyst-selected association only; they do not establish ownership, attribution, intent, safety, or maliciousness.',
  'Provider workflow outcomes and independently observed technical effects remain separately attributed. A provider outcome does not establish independent remediation, absence, or safety; neither evidence family establishes legal sufficiency or provider performance.',
  'Generated locally in the browser. Review the package before sharing it.',
]);
const LIMITATIONS_TEXT = [
  ...PUBLISHED_V2_3_LIMITATIONS.slice(0, 2),
  'Snapshot hostnames are excluded; supporting DNS, TLS and web observations need not concern the Case registration domain.',
  ...PUBLISHED_V2_3_LIMITATIONS.slice(2),
].join(' ');

// ---------------------------------------------------------------------------
// Markdown escaping — all stored strings are untrusted
// ---------------------------------------------------------------------------

/**
 * Escapes a single line of text so it cannot inject Markdown syntax
 * (headings, bold/italic, links, images, inline HTML, code spans, or fenced
 * blocks). Designed for short inline values like domains, tags, registrar
 * names, and field labels.
 * @param {string} text
 * @returns {string}
 */
type ReportOptions = {
  applicationVersion?: unknown;
  generatedAt?: string;
  includeAttribution?: boolean;
  includeNotes?: boolean;
};
type ReportReason = 'observation-context' | 'opportunity-model' | 'scan-depth' | 'risk-model' | 'collection-quality' | 'other';
type ReportChange = ReturnType<typeof compareCaseEvidence>[number];
type ReportSnapshot = Omit<CaseEvidenceSnapshot, 'inputHostname' | 'observationHostname' | 'collectionReceipt'>;
type ReportTimelineEntry = {
  snapshot: ReportSnapshot;
  isBaseline: boolean;
  hasRepeatedObservation: boolean;
  changes: ReportChange[] | null;
  hasIncomparableChange: boolean;
  incomparableReasons: ReportReason[];
};
type CaseReportJson = {
  schema: typeof CASE_REPORT_SCHEMA;
  schemaVersion: typeof CASE_REPORT_SCHEMA_VERSION;
  generatedAt: string;
  application: PortableGeneratorMetadata;
  case: {
    id: string;
    title: string;
    domain: string;
    status: CaseRecord['status'];
    disposition: CaseRecord['disposition'];
    reviewReasonCode: string | null;
    brandProfileIds: string[];
    interoperabilityTags: string[];
    tags: string[];
    source: CaseRecord['source'];
    openedAt: string;
    updatedAt: string;
    notesIncluded: boolean;
    notes?: Array<{ createdAt: string; body: string }>;
  };
  currentAssessment: ReportSnapshot | null;
  evidenceTimeline: ReportTimelineEntry[];
  analystResponse: {
    workflowMetadata?: CaseRecord['workflowMetadata'];
    evidencePins: CaseRecord['evidencePins'];
    evidenceLinks?: CaseRecord['evidenceLinks'];
    decisions: CaseRecord['decisions'];
    actions: CaseRecord['actions'];
    assertions: CaseRecord['assertions'];
    manualTrail: CaseRecord['manualTrail'];
    sightings: CaseRecord['sightings'];
    observedEffects: CaseRecord['observedEffects'];
    closures: CaseRecord['closures'];
    branches: NonNullable<CaseRecord['branches']>;
  };
  responseLifecycle: ReturnType<typeof buildCaseResponseLifecycleSummary>;
  limitations: string;
};

/**
 * Escapes a multiline note body for safe inclusion in a Markdown blockquote.
 * Each line is individually escaped and prefixed with `> `.
 * @param {string} text
 * @returns {string}
 */
function escapeMarkdownNote(text: unknown): string {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => `> ${escapeMarkdownInline(line)}`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Value formatting for reports
// ---------------------------------------------------------------------------

/**
 * Formats a snapshot field value for report output. Never returns raw `null`,
 * `undefined`, or `[object Object]`.
 * @param {unknown} value
 * @param {string} [field]
 * @returns {string}
 */
function formatReportValue(value: unknown, field?: string): string {
  if (value === null || value === undefined) return 'Not observed';
  if (typeof value === 'boolean') return value ? 'Detected' : 'Not detected';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None';
    if (field === 'riskFactors' || field === 'opportunityFactors') {
      return value.map((f) => {
        if (typeof f === 'object' && f !== null && 'label' in f && 'points' in f) {
          return `${f.label} (${f.points > 0 ? '+' : ''}${f.points})`;
        }
        return String(f);
      }).join(', ');
    }
    return value.join(', ');
  }
  if (typeof value === 'number') return String(value);
  return String(value);
}

function readableRiskScore(snapshot: ReportSnapshot): string {
  const value = escapeMarkdownInline(formatReportValue(snapshot.riskScore));
  const limitation = snapshot.riskScore === null ? null
    : webCollectionScoreLimitation(snapshot.webCollectionQuality, snapshot.scanDepth);
  return limitation ? `${value} — ${escapeMarkdownInline(limitation)}` : value;
}

/**
 * Returns a shallow clone of a snapshot containing only known schema fields.
 * Unknown/imported keys are never included.
 * @param {import('./case-model.ts').CaseEvidenceSnapshot} snapshot
 * @returns {object}
 */
function pickKnownSnapshotFields(snapshot: CaseEvidenceSnapshot): ReportSnapshot {
  const factors = (value: unknown): EvidenceFactor[] => Array.isArray(value)
    ? value.map((factor) => {
      const item = factor && typeof factor === 'object' ? factor as Record<string, unknown> : {};
      return { label: String(item.label ?? ''), points: Number(item.points) || 0 };
    })
    : [];
  return {
    id: snapshot.id,
    fingerprint: snapshot.fingerprint,
    ...(snapshot.factorOrder ? { factorOrder: snapshot.factorOrder } : {}),
    firstCapturedAt: snapshot.firstCapturedAt,
    capturedAt: snapshot.capturedAt,
    source: snapshot.source,
    scanDepth: snapshot.scanDepth,
    ...(snapshot.webCollectionQuality ? { webCollectionQuality: { ...snapshot.webCollectionQuality } } : {}),
    availability: snapshot.availability,
    confidence: snapshot.confidence,
    riskModelVersion: snapshot.riskModelVersion,
    riskScore: snapshot.riskScore,
    opportunityModelVersion: snapshot.opportunityModelVersion ?? null,
    opportunityScore: snapshot.opportunityScore,
    riskFactors: factors(snapshot.riskFactors),
    opportunityFactors: factors(snapshot.opportunityFactors),
    registrar: snapshot.registrar,
    createdDate: snapshot.createdDate,
    expiryDate: snapshot.expiryDate,
    nameservers: Array.isArray(snapshot.nameservers) ? [...snapshot.nameservers] : [],
    hasMx: snapshot.hasMx,
    hasSpf: snapshot.hasSpf,
    hasDmarc: snapshot.hasDmarc,
    activityStatus: snapshot.activityStatus,
    websiteProbeDetail: snapshot.websiteProbeDetail,
    pageTitle: snapshot.pageTitle,
    httpSummaryVersion: snapshot.httpSummaryVersion,
    httpEvidenceStatus: snapshot.httpEvidenceStatus,
    httpFinalOrigin: snapshot.httpFinalOrigin,
    httpResponseStatus: snapshot.httpResponseStatus,
    httpTransportSecurity: snapshot.httpTransportSecurity,
    httpRedirectCount: snapshot.httpRedirectCount,
    httpCrossOriginRedirect: snapshot.httpCrossOriginRedirect,
    httpHttpsDowngrade: snapshot.httpHttpsDowngrade,
    httpContentType: snapshot.httpContentType,
    httpSecurityHeaders: Array.isArray(snapshot.httpSecurityHeaders) ? [...snapshot.httpSecurityHeaders] : null,
    faviconMatch: snapshot.faviconMatch,
    faviconNearMatch: snapshot.faviconNearMatch,
    reusesOfficialAssets: snapshot.reusesOfficialAssets,
    hasPasswordField: snapshot.hasPasswordField,
    hasExternalFormAction: snapshot.hasExternalFormAction,
    ...(snapshot.hasExternalPasswordForm === undefined ? {} : { hasExternalPasswordForm: snapshot.hasExternalPasswordForm }),
    phishingLanguageMatch: snapshot.phishingLanguageMatch,
    privacyProtected: snapshot.privacyProtected ?? null,
    idnReferenceMatch: snapshot.idnReferenceMatch ?? null,
    pageBaselineMatch: snapshot.pageBaselineMatch ?? null,
    hasActiveBrandProfile: snapshot.hasActiveBrandProfile ?? null,
    profileContextState: snapshot.profileContextState ?? null,
    profileContextLimitation: snapshot.profileContextLimitation ?? null,
    mutationTypes: Array.isArray(snapshot.mutationTypes) ? [...snapshot.mutationTypes] : [],
  };
}

// ---------------------------------------------------------------------------
// Report schema construction
// ---------------------------------------------------------------------------

/**
 * Builds a case report object and its Markdown representation from a single
 * CaseRecord. The returned object is a plain JSON-safe value; the Markdown is
 * a single string. Does not mutate the source record.
 *
 * @param {CaseRecord} caseRecord
 * @param {ReportOptions} [options]
 * @returns {{ json: object, markdown: string }}
 */
export function buildCaseReport(
  caseRecord: CaseRecord,
  options: ReportOptions = {},
): { json: CaseReportJson; markdown: string } {
  return renderCaseReport(caseRecord, options, false);
}

function renderCaseReport(caseRecord: CaseRecord, options: ReportOptions, previousChronology: boolean) {
  const { generatedAt } = options;
  const includeNotes = options.includeNotes === true;
  const now = generatedAt || new Date().toISOString();
  const generator = buildPortableGeneratorMetadata(options.applicationVersion);

  // --- Build JSON report ---

  const sharedEvidence = { ...caseRecord, evidenceHistory: caseEvidenceWithoutCollectionReceipts(caseRecord) };
  const timeline = previousChronology
    ? publishedCaseEvidenceTimelineForVerification(sharedEvidence.evidenceHistory, 'current')
    : caseEvidenceTimeline(sharedEvidence.evidenceHistory);
  const timelineEntries = projectReportTimeline(timeline);
  const selection = currentCaseEvidence(sharedEvidence);
  const latest = selection.snapshot;
  const currentAssessment = latest ? pickKnownSnapshotFields(latest) : null;
  const responseLifecycle = buildCaseResponseLifecycleSummary(caseRecord);
  const observedEffects = caseRecord.observedEffects ?? {
    reviews: [],
    omitted: 0,
    preV13HistoryUnavailable: false,
    limitations: ['Observed-effect reviews are independent point-in-time records; provider workflow events do not create or replace them.'],
  };
  const closures = caseRecord.closures ?? {
    records: [],
    omitted: 0,
    preV13HistoryUnavailable: false,
    limitations: ['Closure records are deliberate analyst actions and do not establish absence, safety, provider performance, or legal sufficiency.'],
  };

  const json: CaseReportJson = {
    schema: CASE_REPORT_SCHEMA,
    schemaVersion: CASE_REPORT_SCHEMA_VERSION,
    generatedAt: now,
    application: generator,
    case: {
      id: caseRecord.id,
      title: caseRecord.title ?? '',
      domain: caseRecord.domain,
      status: caseRecord.status,
      disposition: caseRecord.disposition,
      reviewReasonCode: caseRecord.reviewReasonCode ?? null,
      brandProfileIds: normalizeCaseBrandProfileIds(caseRecord.brandProfileIds),
      interoperabilityTags: analystInteroperabilityTags(caseRecord.disposition, caseRecord.reviewReasonCode),
      tags: Array.isArray(caseRecord.tags) ? [...caseRecord.tags] : [],
      source: caseRecord.source,
      openedAt: caseRecord.createdAt,
      updatedAt: caseRecord.updatedAt,
      notesIncluded: includeNotes,
      ...(includeNotes && Array.isArray(caseRecord.notes) ? { notes: caseRecord.notes.map((n) => ({ createdAt: n.createdAt, body: n.body })) } : {}),
    },
    currentAssessment,
    evidenceTimeline: timelineEntries,
    analystResponse: {
      ...(caseRecord.workflowMetadata === undefined ? {} : { workflowMetadata: structuredClone(caseRecord.workflowMetadata) }),
      evidencePins: caseRecord.evidencePins.map((item) => ({ ...item, limitations: [...item.limitations] })),
      ...(caseRecord.evidenceLinks === undefined ? {} : { evidenceLinks: structuredClone(caseRecord.evidenceLinks) }),
      decisions: caseRecord.decisions.map((item) => ({ ...item, evidencePinIds: [...item.evidencePinIds] })),
      actions: caseRecord.actions.map((item) => ({
        ...item,
        contactLimitations: [...item.contactLimitations],
        history: item.history.map((event) => ({ ...event, limitations: [...event.limitations] })),
        historyLimitations: [...item.historyLimitations],
      })),
      assertions: caseRecord.assertions.map((item) => ({
        ...item,
        evidencePinIds: [...item.evidencePinIds],
        ...(item.evidenceRelations ? { evidenceRelations: item.evidenceRelations.map((relation) => ({ ...relation })) } : {}),
        ...(item.provenance ? {
          provenance: {
            ...item.provenance,
            labels: [...item.provenance.labels],
            markings: claimSharingMarkings(item.provenance),
          },
        } : {}),
      })),
      manualTrail: caseRecord.manualTrail.map((item) => ({ ...item })),
      sightings: caseRecord.sightings.map((item) => ({ ...withoutSightingContext(item), limitations: [...item.limitations] })),
      observedEffects: {
        reviews: observedEffects.reviews.map((item) => ({ ...item, limitations: [...item.limitations] })),
        omitted: observedEffects.omitted,
        preV13HistoryUnavailable: observedEffects.preV13HistoryUnavailable,
        limitations: [...observedEffects.limitations],
      },
      closures: {
        records: closures.records.map((item) => ({ ...item, limitations: [...item.limitations] })),
        omitted: closures.omitted,
        preV13HistoryUnavailable: closures.preV13HistoryUnavailable,
        limitations: [...closures.limitations],
      },
      branches: (caseRecord.branches ?? []).map((item) => ({
        ...item,
        evidencePinIds: [...item.evidencePinIds],
        checkpointIds: [...item.checkpointIds],
        assertionIds: [...item.assertionIds],
        actionIds: [...item.actionIds],
      })),
    },
    responseLifecycle,
    limitations: [LIMITATIONS_TEXT, selection.limitation, ...new Set(timeline.map((entry) => entry.orderingLimitation)),
      timeline.some(entry => entry.earlierEndpoint)
        ? 'A repeated snapshot has a first observation before another retained result. Comparisons use the preceding retained endpoint, not an assumption of continuous coverage.'
        : null].filter(Boolean).join(' '),
  };

  // --- Build Markdown ---

  const md = buildMarkdown(json, options.includeAttribution !== false, timeline);

  return { json, markdown: md };
}

function projectReportTimeline(timeline: ReturnType<typeof caseEvidenceTimeline>): ReportTimelineEntry[] {
  return timeline.map(entry => ({
    snapshot: pickKnownSnapshotFields(entry.snapshot), isBaseline: entry.isBaseline,
    hasRepeatedObservation: entry.hasRepeatedObservation,
    changes: entry.changes?.map(({ field, label, before, after, tone }) => ({ field, label, before, after, tone })) ?? null,
    hasIncomparableChange: entry.hasIncomparableChange, incomparableReasons: [...entry.incomparableReasons],
  }));
}

/** Exact earlier timeline for quality-aware reports, for verification only. */
export function publishedQualityTimeline(record: CaseRecord) {
  return projectReportTimeline(publishedCaseEvidenceTimelineForVerification(caseEvidenceWithoutCollectionReceipts(record), true));
}

export function buildCaseReportVerificationProjection(
  caseRecord: CaseRecord,
  options: ReportOptions,
  schemaVersion: number,
  previousChronology = false,
) {
  const generated = renderCaseReport(caseRecord, options, previousChronology || schemaVersion !== CASE_REPORT_SCHEMA_VERSION).json;
  if (schemaVersion === CASE_REPORT_SCHEMA_VERSION) return generated;
  if (caseRecord.assertions.some(assertion => assertion.provenance?.publisherValidity !== undefined)) {
    throw new TypeError('Published report formats before version 16 cannot declare publisher validity.');
  }
  if ([DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION, OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION,
    EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION].includes(schemaVersion)) {
    return { ...generated, schemaVersion, evidenceTimeline: publishedQualityTimeline(caseRecord) };
  }
  if (caseRecord.evidenceHistory.some(snapshot => snapshot.webCollectionQuality !== undefined)) {
    throw new TypeError('Published report formats cannot declare newer collection-quality fields.');
  }
  const current = { ...generated, evidenceTimeline: projectReportTimeline(publishedCaseEvidenceTimelineForVerification(caseRecord.evidenceHistory)) };
  if (schemaVersion === LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION) return { ...current, schemaVersion };
  if (schemaVersion !== PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION) {
    throw new TypeError('No strict Case report projection is defined for this version.');
  }
  const { title: _title, ...publishedCase } = current.case;
  return {
    ...current,
    case: publishedCase,
    schemaVersion,
    limitations: PUBLISHED_V2_3_LIMITATIONS.join(' ') + current.limitations.slice(LIMITATIONS_TEXT.length),
  };
}

// ---------------------------------------------------------------------------
// Markdown generation
// ---------------------------------------------------------------------------

/**
 * Builds a Markdown string from a case report JSON object.
 * @param {object} report
 * @returns {string}
 */
function buildMarkdown(report: CaseReportJson, includeAttribution: boolean, observations: ReturnType<typeof caseEvidenceTimeline>): string {
  const lines: string[] = [];

  // Title
  const domain = escapeMarkdownInline(report.case.domain || 'unknown');
  lines.push(`# Case Report: ${domain}`);
  lines.push('');
  if (report.case.title) { lines.push(`**Incident:** ${escapeMarkdownInline(report.case.title)}`); lines.push(''); }
  lines.push(`**Case ID:** ${escapeMarkdownInline(report.case.id)}`);

  // Metadata
  lines.push(`**Generated:** ${escapeMarkdownInline(report.generatedAt)}`);
  lines.push(`**Report schema:** ${escapeMarkdownInline(report.schema)} v${report.schemaVersion}`);
  lines.push('');

  // Status summary
  lines.push('## Status');
  lines.push('');
  lines.push(`| Field | Value |`);
  lines.push(`|-------|-------|`);
  lines.push(`| Status | ${escapeMarkdownInline(report.case.status)} |`);
  lines.push(`| Disposition | ${escapeMarkdownInline(report.case.disposition)} |`);
  if (report.case.reviewReasonCode) lines.push(`| Review reason | ${escapeMarkdownInline(report.case.reviewReasonCode.replaceAll('_', ' '))} |`);
  lines.push(`| Brand Profile references | ${report.case.brandProfileIds.length ? escapeMarkdownInline(report.case.brandProfileIds.join(', ')) : 'None'} |`);
  lines.push(`| Source | ${escapeMarkdownInline(report.case.source)} |`);
  lines.push(`| Opened | ${escapeMarkdownInline(report.case.openedAt)} |`);
  lines.push(`| Updated | ${escapeMarkdownInline(report.case.updatedAt)} |`);
  if (report.case.tags.length > 0) {
    lines.push(`| Tags | ${escapeMarkdownInline(report.case.tags.join(', '))} |`);
  }
  const caseTypes = caseTypeSummary(report.analystResponse.workflowMetadata ? { workflowMetadata: report.analystResponse.workflowMetadata } : {});
  if (caseTypes) lines.push(`| Case types | ${escapeMarkdownInline(caseTypes)} |`);
  const context = report.analystResponse.workflowMetadata?.investigationContext;
  if (context) {
    lines.push(`| Investigation objective | ${escapeMarkdownInline(context.objective)} |`);
    lines.push(`| Incident URL (${context.urlRetention === 'exact' ? 'exact' : 'origin only'}) | ${escapeMarkdownInline(context.incidentUrl)} |`);
  }
  for (const target of report.analystResponse.workflowMetadata?.incidentTargets ?? []) {
    lines.push(`| Incident link (${target.state}) | ${escapeMarkdownInline(target.url)} |`);
  }
  lines.push(`| Notes included | ${report.case.notesIncluded ? 'Yes' : 'No'} |`);
  lines.push('');

  // Current assessment
  lines.push('## Current Assessment');
  lines.push('');
  if (report.currentAssessment) {
    const a = report.currentAssessment;
    lines.push(`- **Availability:** ${escapeMarkdownInline(formatReportValue(a.availability))}`);
    lines.push(`- **Risk score:** ${readableRiskScore(a)}`);
    lines.push(`- **Risk model:** ${a.riskModelVersion === null ? 'Unversioned' : `v${escapeMarkdownInline(formatReportValue(a.riskModelVersion))}`}`);
    lines.push(`- **Brand Profile context:** ${escapeMarkdownInline(formatReportValue(a.profileContextState))}`);
    if (a.profileContextLimitation) lines.push(`- **Profile-context limitation:** ${escapeMarkdownInline(a.profileContextLimitation)}`);
    lines.push(`- **Opportunity model:** ${a.opportunityModelVersion == null ? 'Unversioned' : `v${escapeMarkdownInline(formatReportValue(a.opportunityModelVersion))}`}`);
    lines.push(`- **Registrar:** ${escapeMarkdownInline(formatReportValue(a.registrar))}`);
    lines.push(`- **Website activity:** ${escapeMarkdownInline(formatReportValue(a.activityStatus))}`);
    if (a.httpResponseStatus != null) lines.push(`- **HTTP response:** ${escapeMarkdownInline(formatReportValue(a.httpResponseStatus))}`);
    if (a.httpFinalOrigin) lines.push(`- **Final website origin:** ${escapeMarkdownInline(a.httpFinalOrigin)}`);
    lines.push(`- **Last captured:** ${escapeMarkdownInline(a.capturedAt)}`);
    lines.push(`- **Scan depth:** ${escapeMarkdownInline(formatReportValue(a.scanDepth))}`);
    lines.push(`- **Source:** ${escapeMarkdownInline(formatReportValue(a.source))}`);
  } else {
    lines.push(report.evidenceTimeline.length
      ? 'Retained snapshots have no unique latest assessment. Review the timeline and limitations.'
      : 'No evidence captured.');
  }
  lines.push('');

  // Evidence timeline
  lines.push('## Evidence Timeline');
  lines.push('');
  const timeline = report.evidenceTimeline || [];
  if (timeline.length === 0) {
    lines.push('No evidence snapshots recorded.');
    lines.push('');
  } else {
    lines.push(`${timeline.length} snapshot${timeline.length === 1 ? '' : 's'} (chronological order):`);
    lines.push('');

    for (let i = 0; i < timeline.length; i++) {
      const entry = timeline[i];
      if (!entry) continue;
      const snap = entry.snapshot;
      const index = i + 1;

      lines.push(`### ${index}. ${entry.isBaseline ? 'Baseline' : 'Observation'}: ${escapeMarkdownInline(snap.capturedAt)}`);
      lines.push('');

      if (entry.hasRepeatedObservation) {
        lines.push(`- **First observed:** ${escapeMarkdownInline(snap.firstCapturedAt)}`);
        lines.push(`- **Last observed:** ${escapeMarkdownInline(snap.capturedAt)}`);
      }
      lines.push(`- **Source:** ${escapeMarkdownInline(snap.source)}`);
      lines.push(`- **Scan depth:** ${escapeMarkdownInline(formatReportValue(snap.scanDepth))}`);

      if (entry.isBaseline) {
        lines.push(`- **Baseline:** first recorded observation`);
      }
      lines.push('');

      // Key evidence fields
      lines.push('**Key evidence:**');
      lines.push('');
      lines.push(`- Availability: ${escapeMarkdownInline(formatReportValue(snap.availability))}`);
      lines.push(`- Risk score: ${readableRiskScore(snap)}`);
      lines.push(`- Risk model: ${snap.riskModelVersion === null ? 'Unversioned' : `v${escapeMarkdownInline(formatReportValue(snap.riskModelVersion))}`}`);
      lines.push(`- Brand Profile context: ${escapeMarkdownInline(formatReportValue(snap.profileContextState))}`);
      if (snap.profileContextLimitation) lines.push(`- Profile-context limitation: ${escapeMarkdownInline(snap.profileContextLimitation)}`);
      lines.push(`- Registrar: ${escapeMarkdownInline(formatReportValue(snap.registrar))}`);
      lines.push(`- Website activity: ${escapeMarkdownInline(formatReportValue(snap.activityStatus))}`);
      if (snap.httpResponseStatus != null) lines.push(`- HTTP response: ${escapeMarkdownInline(formatReportValue(snap.httpResponseStatus))}`);
      if (snap.httpFinalOrigin) lines.push(`- Final website origin: ${escapeMarkdownInline(snap.httpFinalOrigin)}`);
      if (snap.httpTransportSecurity) lines.push(`- Website transport: ${escapeMarkdownInline(snap.httpTransportSecurity.toUpperCase())}`);
      if (snap.httpRedirectCount != null) lines.push(`- HTTP redirects: ${escapeMarkdownInline(formatReportValue(snap.httpRedirectCount))}`);
      if (snap.httpHttpsDowngrade === true) lines.push('- HTTPS downgrade: Detected');
      if (Array.isArray(snap.httpSecurityHeaders)) {
        const labels = snap.httpSecurityHeaders.map(httpSecurityHeaderLabel);
        lines.push(`- Observed security headers: ${escapeMarkdownInline(labels.length ? labels.join(', ') : 'None')}`);
      }
      if (snap.pageTitle) {
        lines.push(`- Page title: ${escapeMarkdownInline(formatReportValue(snap.pageTitle))}`);
      }
      if (Array.isArray(snap.nameservers) && snap.nameservers.length > 0) {
        lines.push(`- Nameservers: ${escapeMarkdownInline(snap.nameservers.join(', '))}`);
      }
      if (snap.hasMx !== null && snap.hasMx !== undefined) {
        lines.push(`- MX: ${escapeMarkdownInline(formatReportValue(snap.hasMx))}`);
      }
      if (snap.hasSpf !== null && snap.hasSpf !== undefined) {
        lines.push(`- SPF: ${escapeMarkdownInline(formatReportValue(snap.hasSpf))}`);
      }
      if (snap.hasDmarc !== null && snap.hasDmarc !== undefined) {
        lines.push(`- DMARC: ${escapeMarkdownInline(formatReportValue(snap.hasDmarc))}`);
      }
      if (snap.faviconMatch !== null && snap.faviconMatch !== undefined) {
        lines.push(`- Official favicon match: ${escapeMarkdownInline(formatReportValue(snap.faviconMatch))}`);
      }
      if (Array.isArray(snap.mutationTypes) && snap.mutationTypes.length > 0) {
        lines.push(`- Mutation types: ${escapeMarkdownInline(snap.mutationTypes.join(', '))}`);
      }
      if (Array.isArray(snap.riskFactors) && snap.riskFactors.length > 0) {
        lines.push(`- Risk factors: ${escapeMarkdownInline(formatReportValue(snap.riskFactors, 'riskFactors'))}`);
      }
      lines.push('');

      // Material changes
      const earlier = observations[i]?.earlierEndpoint;
      if (earlier && !observations[i]?.orderingLimitation) {
        lines.push(`Earlier observation retained in a repeated snapshot: ${escapeMarkdownInline(earlier.at)}`, '');
      }
      if (entry.changes && entry.changes.length > 0) {
        lines.push('**Material changes from previous observation:**');
        lines.push('');
        for (const change of entry.changes) {
          const beforeText = formatReportValue(change.before, change.field);
          const afterText = formatReportValue(change.after, change.field);
          lines.push(`- **${escapeMarkdownInline(change.label)}** (${escapeMarkdownInline(change.tone)}): ${escapeMarkdownInline(beforeText)} → ${escapeMarkdownInline(afterText)}`);
        }
        lines.push('');
      }
      if (entry.hasIncomparableChange) {
        const reasons = Array.isArray(entry.incomparableReasons) ? entry.incomparableReasons : [];
        if (reasons.includes('observation-context')) lines.push('> Observation targets differ or are unknown. Field-level additions, removals and beneficial changes are withheld because their scopes cannot be compared reliably. Exact hostnames remain excluded from this report.');
        if (reasons.includes('risk-model')) lines.push('> Risk scores and factors use different or unversioned models, so their numeric difference is not treated as a domain change.');
        if (reasons.includes('opportunity-model')) lines.push('> Opportunity scores and factors use different or unversioned models, so their numeric difference is not treated as a domain change.');
        if (reasons.includes('scan-depth')) lines.push('> Capture depths differ, so unevaluated deep signals are not treated as additions or removals.');
        if (reasons.includes('collection-quality')) lines.push('> Some observations are incomplete or lack comparable sources. Compact registration values do not identify their publisher; compare same-source checkpoints to verify a change.');
        if (reasons.length === 0 || reasons.includes('other')) lines.push('> The observations differ materially, but no reliable field-level comparison is available.');
        lines.push('');
      }
    }
  }

  lines.push('## Analyst Decision Packet');
  lines.push('');
  const response = report.analystResponse;
  if (!response.evidencePins.length && !response.evidenceLinks?.length && !response.sightings.length && !response.decisions.length && !response.actions.length && !response.assertions.length && !response.manualTrail.length && !response.observedEffects.reviews.length && !response.closures.records.length && !response.branches.length) {
    lines.push('No evidence pins, source-qualified sightings, structured assertions, decision records, response actions, independent effect reviews, closures, or manual investigation steps recorded.');
    lines.push('');
  } else {
    lines.push('### Evidence pins');
    lines.push('');
    if (!response.evidencePins.length) lines.push('No evidence pins recorded.');
    for (const pin of response.evidencePins) {
      lines.push(`- **${escapeMarkdownInline(pin.label)}:** ${escapeMarkdownInline(pin.value)}`);
      lines.push(`  Source: ${escapeMarkdownInline(pin.source)}; observed ${escapeMarkdownInline(pin.observedAt ?? 'Time unavailable')}; completeness ${escapeMarkdownInline(pin.completeness)}.`);
      if (pin.responseObject) lines.push(`  Exact object: ${escapeMarkdownInline(pin.responseObject.kind)} · ${escapeMarkdownInline(pin.responseObject.identifier)}`);
      if (pin.limitations.length) lines.push(`  Limitations: ${escapeMarkdownInline(pin.limitations.join('; '))}`);
    }
    lines.push('');
    lines.push('### Source-qualified sightings');
    lines.push('');
    if (!response.sightings.length) lines.push('No source-qualified sightings recorded.');
    for (const sighting of response.sightings) {
      lines.push(`- **${escapeMarkdownInline(sighting.state.replaceAll('_', ' '))}:** ${escapeMarkdownInline(sighting.category)} (${escapeMarkdownInline(sighting.observedAt ?? 'Observation time unavailable')})`);
      lines.push(`  Source: ${escapeMarkdownInline(sighting.source)}; class ${escapeMarkdownInline(sighting.sourceClass)}; completeness ${escapeMarkdownInline(sighting.completeness)}.`);
      if (sighting.evidencePinId) lines.push(`  Evidence pin: ${escapeMarkdownInline(sighting.evidencePinId)}`);
      if (sighting.limitations.length) lines.push(`  Limitations: ${escapeMarkdownInline(sighting.limitations.join('; '))}`);
    }
    lines.push('');
    for (const section of [
      { kind: 'verified_fact', heading: 'Verified facts' },
      { kind: 'hypothesis', heading: 'Hypotheses' },
      { kind: 'unknown', heading: 'Unknowns' },
      { kind: 'contradiction', heading: 'Contradictory evidence' },
      { kind: 'next_step', heading: 'Recommended next manual steps' },
    ] as const) {
      lines.push(`### ${section.heading}`);
      lines.push('');
      const assertions = response.assertions.filter((item) => item.kind === section.kind);
      if (!assertions.length) lines.push(`No ${section.heading.toLowerCase()} recorded.`);
      for (const assertion of assertions) {
        lines.push(`- **${escapeMarkdownInline(assertion.state)}:** ${escapeMarkdownInline(assertion.statement)}`);
        if (assertion.rationale) lines.push(`  ${escapeMarkdownInline(assertion.rationale)}`);
        if (assertion.recheck) {
          lines.push(`  Recheck target: ${escapeMarkdownInline(assertion.recheck.targetHostname)}; comparison conditions: ${escapeMarkdownInline(assertion.recheck.conditions)}`);
          if (assertion.recheck.baselinePinId) lines.push(`  Baseline evidence pin: ${escapeMarkdownInline(assertion.recheck.baselinePinId)}`);
        }
        if (assertion.provenance) {
          lines.push(`  External provenance: ${escapeMarkdownInline(assertion.provenance.format.toUpperCase())}; source ${escapeMarkdownInline(assertion.provenance.sourceName)}; file SHA-256 ${escapeMarkdownInline(assertion.provenance.sourceDigestSha256)}.`);
          if (assertion.provenance.publisher) lines.push(`  Publisher: ${escapeMarkdownInline(assertion.provenance.publisher)}`);
          if (assertion.provenance.externalId) lines.push(`  External ID: ${escapeMarkdownInline(assertion.provenance.externalId)}`);
          const validity = assertion.provenance.publisherValidity;
          if (validity) lines.push(`  Publisher validity: ${escapeMarkdownInline(validity.validFrom ?? 'unstated start')} to ${escapeMarkdownInline(validity.validUntil ?? 'no stated end')}`);
          if (assertion.provenance.observedAt) lines.push(`  Externally reported observation time: ${escapeMarkdownInline(assertion.provenance.observedAt)}`);
          if (assertion.provenance.labels.length) lines.push(`  Labels: ${escapeMarkdownInline(assertion.provenance.labels.join(', '))}`);
          if (assertion.provenance.markings.length) lines.push(`  Markings: ${escapeMarkdownInline(assertion.provenance.markings.join(', '))}`);
        }
        if (assertion.evidencePinIds.length) lines.push(`  Evidence pins: ${escapeMarkdownInline(assertion.evidencePinIds.join(', '))}`);
        if (assertion.evidenceRelations?.length) {
          for (const stance of CASE_EVIDENCE_RELATION_STANCES) {
            const pins = assertion.evidenceRelations.filter((item) => item.stance === stance).map((item) => item.evidencePinId);
            if (pins.length) lines.push(`  ${escapeMarkdownInline(stance)}: ${escapeMarkdownInline(pins.join(', '))}`);
          }
        }
      }
      lines.push('');
    }
    if (response.evidenceLinks?.length) {
      lines.push('### Analyst-declared evidence relationships', '');
      for (const { link, missingPinIds, cyclic } of caseEvidenceLinkIssues(response.evidenceLinks, response.evidencePins)) lines.push(
        `- ${escapeMarkdownInline(link.fromPinId)} ${link.kind === 'derived_from' ? 'derived from' : 'shares a source with'} ${escapeMarkdownInline(link.toPinId)} · recorded ${link.createdAt}`,
        `  Basis: ${escapeMarkdownInline(link.basis)}`,
        ...(link.withdrawal ? [`  Withdrawn ${link.withdrawal.at}: ${escapeMarkdownInline(link.withdrawal.reason)}`] : []),
        ...(missingPinIds.length ? [`  Referenced pins not retained: ${missingPinIds.map(escapeMarkdownInline).join(', ')}`] : []),
        ...(cyclic ? ['  Conflicting imported derivation cycle; no order is inferred.'] : []),
      );
      lines.push('These relationships record analyst attribution, not independent corroboration or added confidence.', '');
    }
    lines.push('### Decisions');
    lines.push('');
    if (!response.decisions.length) lines.push('No decision records recorded.');
    for (const decision of response.decisions) {
      lines.push(`- **${escapeMarkdownInline(decision.summary)}** (${escapeMarkdownInline(decision.createdAt)})`);
      lines.push(`  ${escapeMarkdownInline(decision.rationale)}`);
      lines.push(`  Analyst confidence: ${escapeMarkdownInline(decision.confidence)}${decision.confidenceBasis ? ` — ${escapeMarkdownInline(decision.confidenceBasis)}` : ''}.`);
      if (decision.evidencePinIds.length) lines.push(`  Evidence pins: ${escapeMarkdownInline(decision.evidencePinIds.join(', '))}`);
    }
    lines.push('');
    lines.push('### Actions and outcomes');
    lines.push('');
    if (!response.actions.length) lines.push('No case actions recorded.');
    for (const action of response.actions) {
      lines.push(`- **${escapeMarkdownInline(action.type.replaceAll('_', ' '))}:** ${escapeMarkdownInline(action.recipient)} (${escapeMarkdownInline(action.state)})`);
      lines.push(`  Contact source: ${escapeMarkdownInline(action.contactSource)}; updated ${escapeMarkdownInline(action.updatedAt)}.`);
      lines.push(`  Object binding: ${action.responseObjects?.length ? action.responseObjects.map(object => `${escapeMarkdownInline(object.kind)} · ${escapeMarkdownInline(object.identifier)}`).join('; ') : 'Unknown; historical or unbound actions do not establish exact-object coverage.'}`);
      if (action.routeObservedAt) lines.push(`  Route reviewed: ${escapeMarkdownInline(action.routeObservedAt)}`);
      if (action.routeReviewAfter) lines.push(`  Route review due: ${escapeMarkdownInline(action.routeReviewAfter)}`);
      if (action.originActionId) lines.push(`  Originating action: ${escapeMarkdownInline(action.originActionId)}`);
      if (action.amendment) lines.push(`  Amendment of submitted packet SHA-256: ${action.amendment.packetDigestSha256}; request events: ${action.amendment.requestEventIds.map(escapeMarkdownInline).join(', ')}`);
      if (action.correction) lines.push(`  ${action.correction.purpose === 'correction' ? 'Correction request' : 'Retraction request'} for delivery event ${escapeMarkdownInline(action.correction.deliveryEventId)}; packet v${action.correction.packetVersion} SHA-256: ${action.correction.packetDigestSha256}`,
        `  Reason: ${escapeMarkdownInline(action.correction.reason)}`, `  Previous statement: ${escapeMarkdownInline(action.correction.previousStatement)}`,
        `  Corrected statement: ${escapeMarkdownInline(action.correction.correctedStatement || 'Request to retract the previous statement')}`,
        `  Corrected evidence pins: ${action.correction.evidencePinIds.map(escapeMarkdownInline).join(', ')}`,
        '  Preparation is not delivery, recipient acceptance, restoration or independent recheck.');
      for (const event of action.history) if (event.evidenceRequest) {
        const request = event.evidenceRequest;
        lines.push(`  Requested evidence [${request.state}]: ${escapeMarkdownInline(request.summary)}; deadline: ${request.dueAt ?? 'not stated'}; original packet: ${request.packetDigestSha256}${event.applied ? '' : ' (retained conflict)'}`,
          `  Prepared pins: ${request.evidencePinIds.map(escapeMarkdownInline).join(', ') || 'none'}${request.rationale ? `; ${escapeMarkdownInline(request.rationale)}` : ''}`);
      }
      if (action.dueAt) lines.push(`  Due: ${escapeMarkdownInline(action.dueAt)}`);
      if (action.followUpAt) lines.push(`  Follow-up: ${escapeMarkdownInline(action.followUpAt)}`);
      if (action.reference) lines.push(`  Reference: ${escapeMarkdownInline(action.reference)}`);
      if (action.providerOutcome) lines.push(`  Latest typed provider outcome: ${escapeMarkdownInline(action.providerOutcome.replaceAll('_', ' '))}`);
      if (action.outcome) lines.push(`  ${action.providerOutcome ? 'Provider' : 'Legacy recorded'} outcome detail: ${escapeMarkdownInline(action.outcome)}`);
      if (action.contactLimitations.length) lines.push(`  Contact limitations: ${escapeMarkdownInline(action.contactLimitations.join('; '))}`);
      for (const event of action.history) {
        lines.push(`  - ${escapeMarkdownInline(event.occurredAt)} · ${escapeMarkdownInline(event.previousState ?? 'none')} → ${escapeMarkdownInline(event.nextState)} · ${escapeMarkdownInline(event.sourceClass)} · ${event.applied ? 'applied' : 'retained conflict'}`);
        if (event.providerOutcome) lines.push(`    Provider outcome at this time: ${escapeMarkdownInline(event.providerOutcome.replaceAll('_', ' '))}`);
        if (event.responseObjects?.length) lines.push(`    Objects at this event: ${event.responseObjects.map(object => `${escapeMarkdownInline(object.kind)} · ${escapeMarkdownInline(object.identifier)}`).join('; ')}`);
        if (event.objectOutcome) lines.push(`    Source-reported object outcome: ${escapeMarkdownInline(event.objectOutcome)}; not independent verification or causation.`);
        if (event.reference) lines.push(`    Event reference: ${escapeMarkdownInline(event.reference)}`);
        if (event.packetReceipt) lines.push(`    Retained packet v${event.packetReceipt.packetVersion}: ${event.packetReceipt.packetDigestSha256}; recipient ${escapeMarkdownInline(event.packetReceipt.recipient)}; audience ${escapeMarkdownInline(event.packetReceipt.profile)}; generated ${event.packetReceipt.packetGeneratedAt}`,
          `    ${CASE_DELIVERY_RECEIPT_LIMITATION}`);
        if (event.evidencePinId) lines.push(`    Evidence pin: ${escapeMarkdownInline(event.evidencePinId)}`);
        if (event.limitations.length) lines.push(`    Limitations: ${escapeMarkdownInline(event.limitations.join('; '))}`);
      }
      if (action.historyOmitted) lines.push(`  Earlier transition events omitted by bound: ${action.historyOmitted}`);
      if (action.historyLimitations.length) lines.push(`  History limitations: ${escapeMarkdownInline(action.historyLimitations.join('; '))}`);
    }
    lines.push('');
    lines.push('### Investigation branches');
    lines.push('');
    if (!response.branches.length) lines.push('No named investigation branches recorded.');
    for (const branch of response.branches) {
      lines.push(`- **${escapeMarkdownInline(branch.name)}** (${escapeMarkdownInline(branch.state)}; updated ${escapeMarkdownInline(branch.updatedAt)})`);
      lines.push(`  References: ${branch.evidencePinIds.length} evidence pins; ${branch.checkpointIds.length} checkpoints; ${branch.assertionIds.length} assertions; ${branch.actionIds.length} actions.`);
    }
    lines.push('');
    lines.push('### Explicit investigation trail');
    lines.push('');
    if (!response.manualTrail.length) lines.push('No manual pivots, handoffs, or review steps recorded. Browser navigation is not tracked.');
    for (const item of response.manualTrail) {
      lines.push(`- **${escapeMarkdownInline(item.kind)}** (${escapeMarkdownInline(item.createdAt)}): ${escapeMarkdownInline(item.summary)}`);
      if (item.target) lines.push(`  Target: ${escapeMarkdownInline(item.target)}`);
    }
    lines.push('');
  }

  lines.push('### Independent remediation review and closure');
  lines.push('');
  const providerOutcome = report.responseLifecycle.latestProviderOutcome;
  const observedEffect = report.responseLifecycle.latestObservedEffect;
  const latestReviewObject = response.observedEffects.reviews.find(review => review.id === observedEffect?.reviewId)?.responseObject;
  lines.push(providerOutcome
    ? `- Latest provider outcome time: ${escapeMarkdownInline(providerOutcome.occurredAt)} (${escapeMarkdownInline(providerOutcome.outcome.replaceAll('_', ' '))})`
    : `- Latest provider outcome time: Withheld because the typed event state is ${escapeMarkdownInline(report.responseLifecycle.providerOutcomeState)}.`);
  lines.push(report.responseLifecycle.latestObservedChangeAt
    ? `- Latest independently observed change time: ${escapeMarkdownInline(report.responseLifecycle.latestObservedChangeAt)}`
    : `- Latest independently observed change time: Withheld because the independent change state is ${escapeMarkdownInline(report.responseLifecycle.observedChangeState)}.`);
  if (observedEffect) lines.push(`- Latest independent review: ${escapeMarkdownInline(observedEffect.state.replaceAll('_', ' '))} at ${escapeMarkdownInline(observedEffect.observedAt)} from ${escapeMarkdownInline(observedEffect.source)}. It concerns ${latestReviewObject ? escapeMarkdownInline(caseObjectName(latestReviewObject)) : 'no recorded exact object'} only.`);
  else if (response.observedEffects.reviews.length) lines.push('- A single latest independent review cannot be selected from the retained observation times. Review the individual records below.');
  if (!response.observedEffects.reviews.length) lines.push('- No independent observed-effect review recorded.');
  const { workflowMetadata, ...retained } = response;
  const objectResults = buildCaseObjectResults({ ...retained, ...(workflowMetadata ? { workflowMetadata } : {}) }, report.generatedAt);
  if (objectResults.objects.length) {
    lines.push('', '#### Results by reported object', '', 'Each result concerns only that object. Provider statements and independent checks are separate, and a page that was not reproduced is not shown to be removed.', '');
    for (const row of objectResults.objects) {
      const provider = [...row.provider.latest, ...row.provider.undated].map(event => `${(event.outcome ?? event.state).replaceAll('_', ' ')} at ${event.occurredAt} (${event.sourceClass.replaceAll('_', ' ')} record)`);
      lines.push(`- **${escapeMarkdownInline(caseObjectName(row.object))}**: ${row.label}${row.checks.observedAt ? ` at ${escapeMarkdownInline(row.checks.observedAt)}` : ''}.`,
        `  Provider statement: ${provider.length ? escapeMarkdownInline(provider.join('; ')) : 'none recorded for this object'}.`);
      for (const item of row.questions) lines.push(`  Question: ${escapeMarkdownInline(item.question.statement)} (${caseQuestionStatus(item).toLowerCase()})`);
      for (const item of row.followUps) lines.push(`  ${escapeMarkdownInline(caseFollowUpText(item))}${item.question ? `, for the question ${escapeMarkdownInline(item.question)}` : ''}`);
    }
    lines.push('', '#### Individual reviews', '');
  }
  const standing = new Set(currentCaseReviews(retained).map(({ review }) => review.id));
  for (const review of response.observedEffects.reviews) {
    lines.push(`- **${escapeMarkdownInline(review.state.replaceAll('_', ' '))}** (${escapeMarkdownInline(review.observedAt)}): ${escapeMarkdownInline(review.source)}; class ${escapeMarkdownInline(review.sourceClass)}; completeness ${escapeMarkdownInline(review.completeness)}.`);
    if (review.responseObject) lines.push(`  Exact object: ${escapeMarkdownInline(review.responseObject.kind)} · ${escapeMarkdownInline(review.responseObject.identifier)}`);
    if (review.objectOutcome) lines.push(`  Independently recorded object outcome: ${escapeMarkdownInline(review.objectOutcome)}; point-in-time observation, not report causation or recurrence.`);
    if (review.recheck) {
      lines.push(`  Question ${escapeMarkdownInline(review.recheck.questionId)}: ${escapeMarkdownInline(review.recheck.question)}`);
      lines.push(`  Recheck target: ${escapeMarkdownInline(review.recheck.targetHostname)}; retained comparison conditions: ${escapeMarkdownInline(review.recheck.conditions)}`);
      lines.push(`  Condition comparison: ${escapeMarkdownInline(CASE_RECHECK_CONDITIONS[review.recheck.conditionsMatch])}`);
      if (review.recheck.baselinePinId) lines.push(`  Baseline evidence pin: ${escapeMarkdownInline(review.recheck.baselinePinId)}`);
    }
    if (review.evidencePinId) lines.push(`  Evidence pin: ${escapeMarkdownInline(review.evidencePinId)}`);
    if (review.sightingId) lines.push(`  Sighting: ${escapeMarkdownInline(review.sightingId)}`);
    if (review.followUpAt) lines.push(`  Scheduled local follow-up: ${escapeMarkdownInline(review.followUpAt)}${standing.has(review.id) ? '' : '; replaced by a later check'}`);
    if (review.limitations.length) lines.push(`  Limitations: ${escapeMarkdownInline(review.limitations.join('; '))}`);
  }
  if (response.observedEffects.omitted) lines.push(`- Independent reviews not retained: ${response.observedEffects.omitted}`);
  if (!response.closures.records.length) lines.push('- No deliberate analyst closure recorded.');
  for (const closure of response.closures.records) {
    lines.push(`- **Closure · ${escapeMarkdownInline(closure.reason.replaceAll('_', ' '))}** (${escapeMarkdownInline(closure.createdAt)}): ${escapeMarkdownInline(closure.summary)}`);
    lines.push(`  Scope: ${closure.responseObject ? `${escapeMarkdownInline(closure.responseObject.kind)} · ${escapeMarkdownInline(closure.responseObject.identifier)}; other objects and the Case remain independent.` : 'Whole Case analyst decision.'}`);
    if (closure.observedEffectReviewId) lines.push(`  Independent review: ${escapeMarkdownInline(closure.observedEffectReviewId)}`);
    if (closure.actionId) lines.push(`  Provider action: ${escapeMarkdownInline(closure.actionId)}`);
    const qualification = caseClosureHistoryQualification(closure, response.actions);
    if (qualification) lines.push(`  History qualification: ${escapeMarkdownInline(qualification)}`);
    if (closure.limitations.length) lines.push(`  Limitations: ${escapeMarkdownInline(closure.limitations.join('; '))}`);
  }
  if (response.closures.omitted) lines.push(`- Closure records not retained: ${response.closures.omitted}. ${escapeMarkdownInline(response.closures.limitations.join('; '))}`);
  lines.push('');

  // Analyst notes (only when included)
  if (report.case.notesIncluded && Array.isArray(report.case.notes) && report.case.notes.length > 0) {
    lines.push('## Analyst Notes');
    lines.push('');
    lines.push('> **Warning:** Notes may contain sensitive investigation detail. Review before sharing.');
    lines.push('');
    for (const note of report.case.notes) {
      lines.push(`**${escapeMarkdownInline(note.createdAt)}**`);
      lines.push('');
      lines.push(escapeMarkdownNote(note.body));
      lines.push('');
    }
  }

  // Limitations
  lines.push('---');
  lines.push('');
  lines.push('## Limitations & Provenance');
  lines.push('');
  lines.push(LIMITATIONS_TEXT);
  lines.push('');

  if (includeAttribution) {
    lines.push(portableGeneratorAttribution(report.application));
    lines.push('');
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Filename generation
// ---------------------------------------------------------------------------

/**
 * Produces a safe, bounded filesystem name for a case report download.
 * Contains no path separators, control characters, or unbounded user content.
 * @param {string} domain - the case domain
 * @param {'json' | 'md'} format
 * @param {string} [generatedAt] - ISO timestamp (injectable for tests)
 * @returns {string}
 */
export function caseReportFilename(
  domain: unknown,
  format: 'json' | 'md',
  generatedAt?: string,
): string {
  const safeDomain = String(domain || '')
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80) || 'case';

  const ext = format === 'md' ? 'md' : 'json';
  const ts = String(generatedAt || new Date().toISOString());
  const safeTs = ts
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'undated';

  return `whoisleuth-case-${safeDomain}-${safeTs}.${ext}`;
}
