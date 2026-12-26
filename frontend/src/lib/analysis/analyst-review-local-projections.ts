import { brandPostureObservationContext, currentDesiredPostureObservation, desiredPostureObservationIdentity, type BrandProfile } from './brand-profile-model.ts';
import { caseWorkspaceHref } from './case-response-stage.ts';
import { buildDesiredPostureComparisonsFromObservation } from './owned-domain-posture-review.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { latestObservationCohort } from '../../../../packages/evidence/latest-observations.mts';
import { sha256IdentityHex } from '../../../../packages/evidence/record-identity.mts';
import { MAX_CASES, MAX_CASE_EVIDENCE_PINS } from '../../../../packages/contracts/case-portability.mts';
import { readInfrastructureObservation, compareInfrastructureObservations, type InfrastructureObservation } from '../../../../packages/investigation/infrastructure-observation.mts';
import type { BulkSession } from './bulk-session-model.ts';
import type { CaseRecord } from './case-model.ts';
import type { DetectionRule } from './detection-rule-model.ts';
import { prepareDetectionRuleEvaluator } from './detection-rule-model.ts';
import type { WebsiteProfileSnapshot } from './website-snapshot-model.ts';
import type { WatchlistCollection } from './watchlist-store.ts';
import { analystReviewDecisionApplies } from '../../../../packages/monitoring/watchlist-context-review.mts';
import { buildComparisonLedgerReview, MAX_COMPARISON_LEDGER_INDEX_ITEMS, type ComparisonLedgerOwnerType } from './comparison-ledger.ts';
import { MAX_WATCHLISTS } from '../../../../packages/contracts/workspace-portability.mts';
import { formatEvidenceDate } from './evidence-time.ts';
import {
  analystReviewMaterialFingerprint,
  analystReviewAgeAt,
  analystReviewSubjectKey,
  prepareAnalystReviewLifecycle,
  type AnalystReviewCompleteness,
  type AnalystReviewEvidenceFamily,
  type AnalystReviewItem,
  type AnalystReviewKind,
  type AnalystReviewStateStore,
} from './analyst-review-state.ts';
import {
  retainTopAnalystReviewItems,
  type AnalystReviewProjectionAdmission,
} from './analyst-review-inbox.ts';

export type LocalAnalystReviewProjection = Readonly<{
  items: readonly AnalystReviewItem[];
  admission: AnalystReviewProjectionAdmission;
  limitations: readonly string[];
}>;

type ItemSeed = Readonly<{
  stable: readonly unknown[];
  material: readonly unknown[];
  kind: AnalystReviewKind;
  family: AnalystReviewEvidenceFamily;
  priority?: AnalystReviewItem['priority'];
  title: string;
  detail: string;
  source: string;
  sourceIds: readonly string[];
  observedAt: string;
  dueAt?: string | null;
  completeness: AnalystReviewCompleteness;
  nextAction?: AnalystReviewItem['nextAction'];
  href: string;
  retryHref?: string | null;
  caseId?: string | null;
  caseDomain?: string | null;
  campaignIds?: readonly string[];
  requiresExpiry?: boolean;
}>;

function timestamp(value: unknown, fallback: string): string {
  return normalizeExplicitIsoTimestamp(value) ?? fallback;
}

/** At most one bounded latest-pair review per Case; retained snapshots are never replaced. */
function infrastructureItems(cases: readonly CaseRecord[], now: string): AnalystReviewItem[] {
  const output: AnalystReviewItem[] = [];
  type Snapshot = { pinId: string; observation: InfrastructureObservation };
  const observedAt = (row: Snapshot) => row.observation.observedAt;
  for (const record of cases.slice(0, MAX_CASES)) {
    const snapshots: Snapshot[] = [];
    for (const pin of record.evidencePins.slice(0, MAX_CASE_EVIDENCE_PINS)) {
      const raw = pin.infrastructureObservation;
      if (!raw) continue;
      try { snapshots.push({ pinId: pin.id, observation: readInfrastructureObservation(raw) }); } catch { /* Future/malformed evidence remains unavailable. */ }
    }
    if (snapshots.length < 2) continue;
    const latest = latestObservationCohort(snapshots, observedAt);
    const after = latest.latest.length === 1 ? latest.latest[0] : undefined;
    // Prefer a stronger retained baseline. Failed/incomplete later observations
    // stay independently retained, and never become the next complete baseline.
    const prior = after ? snapshots.filter(row => row !== after) : [];
    const complete = prior.filter(row => row.observation.coverage.state === 'complete');
    const baseline = latestObservationCohort(complete.length ? complete : prior, observedAt);
    const before = baseline.latest.length === 1 ? baseline.latest[0] : undefined;
    if (!after || !before) {
      const position = after ? 'baseline' : 'latest';
      const candidates = after ? [...baseline.latest, after] : latest.latest;
      const encoder = new TextEncoder();
      output.push(item({
        stable: ['infrastructure-order', record.id, position],
        // Keep the material bounded and insensitive to array order or pin IDs.
        material: candidates.map(row => sha256IdentityHex(encoder.encode(JSON.stringify(row.observation)))).sort(),
        kind: 'comparison', family: 'comparison', title: 'Inconclusive infrastructure comparison',
        detail: `More than one ${position} snapshot has the same observation time. No unique pair was selected and no change was inferred.`,
        source: 'Retained infrastructure snapshots', sourceIds: ['infrastructure_snapshot'],
        observedAt: latest.observedAt ?? '', completeness: 'inconclusive', nextAction: 'review',
        href: caseWorkspaceHref(record.id, 'evidence'), caseId: record.id, caseDomain: record.domain,
      }, now));
      continue;
    }
    const comparison = compareInfrastructureObservations(before.observation, after.observation);
    const changed = comparison.rows.filter(row => ['changed', 'newly_observed', 'not_returned'].includes(row.state)).length;
    const unknown = comparison.rows.filter(row => ['unknown', 'incomparable'].includes(row.state)).length;
    if (!changed && !unknown && comparison.state === 'compared') continue;
    output.push(item({ stable: ['infrastructure', record.id, before.pinId, after.pinId], material: [before.observation, after.observation], kind: 'comparison', family: 'comparison', title: 'Source-qualified infrastructure review', detail: `${changed} changed/newly observed/not returned record groups; ${unknown} unknown or incomparable groups. Not returned is not disappearance. Review the exact snapshots and sources before acting.`, source: 'Retained infrastructure snapshots', sourceIds: ['infrastructure_snapshot'], observedAt: after.observation.observedAt, completeness: comparison.state === 'compared' ? 'complete' : 'partial', nextAction: comparison.state === 'compared' ? 'review' : 'refresh', href: caseWorkspaceHref(record.id, 'evidence'), caseId: record.id, caseDomain: record.domain }, now));
  }
  return output;
}

function item(seed: ItemSeed, now: string): AnalystReviewItem {
  const dueAt = normalizeExplicitIsoTimestamp(seed.dueAt);
  const priority = seed.priority ?? (dueAt && Date.parse(dueAt) <= Date.parse(now) ? 'high' : 'normal');
  const subjectKey = analystReviewSubjectKey(seed.family, seed.stable);
  return {
    id: `local-review:${subjectKey.slice(-64)}`,
    kind: seed.kind,
    evidenceFamily: seed.family,
    subjectKey,
    materialFingerprint: analystReviewMaterialFingerprint(seed.material),
    requiresExpiry: seed.requiresExpiry ?? true,
    priority,
    title: seed.title,
    detail: seed.detail,
    source: seed.source,
    sourceIds: seed.sourceIds,
    caseDomain: seed.caseDomain ?? null,
    observedAt: timestamp(seed.observedAt, ''),
    dueAt,
    age: analystReviewAgeAt(seed.observedAt, now),
    completeness: seed.completeness,
    nextAction: seed.nextAction ?? 'review',
    rankingReason: dueAt && Date.parse(dueAt) <= Date.parse(now)
      ? 'The explicit review or expiry time has arrived.'
      : 'This retained local evidence is ordered by due time, observation time, and stable identity.',
    href: seed.href,
    retryHref: seed.retryHref ?? null,
    caseId: seed.caseId ?? null,
    campaignIds: seed.campaignIds ?? [],
    dismissalTarget: null,
  };
}

function profileItems(profiles: readonly BrandProfile[], now: string): AnalystReviewItem[] {
  const output: AnalystReviewItem[] = [];
  for (const profile of profiles.slice(0, 100)) {
    for (const baseline of profile.desiredPostureBaselines.slice(0, 200)) {
      const href = `/brands?profile=${encodeURIComponent(profile.id)}&domain=${encodeURIComponent(baseline.domain)}#desired-posture-baseline`;
      for (const window of baseline.approvedChangeWindows) {
        output.push(item({
          stable: [profile.id, baseline.domain, 'approved-change-window', window.id],
          material: [window.startsAt, window.endsAt, window.summary],
          kind: 'change_window',
          family: 'change_window',
          title: `Review approved change window for ${baseline.domain}`,
          detail: `${window.summary} The retained window documents analyst intent only and does not establish that an observed change is authorised or complete.`,
          source: `Brand Profile · ${profile.name}`,
          sourceIds: ['brand_profile'],
          observedAt: baseline.updatedAt,
          dueAt: window.startsAt,
          completeness: 'complete',
          href,
          caseDomain: baseline.domain,
        }, now));
      }
      for (const suppression of baseline.suppressions) {
        output.push(item({
          stable: [profile.id, baseline.domain, 'suppression', suppression.field],
          material: [suppression.field, suppression.reason, suppression.expiresAt],
          kind: 'suppression',
          family: 'suppression',
          title: `Review ${suppression.field.replaceAll('_', ' ')} suppression for ${baseline.domain}`,
          detail: suppression.expiresAt
            ? `The reviewed exception expires ${suppression.expiresAt}. It changes only analyst triage and does not remove the underlying posture difference.`
            : 'This retained exception has no expiry. It remains an explicit review concern and cannot silently resolve the underlying posture difference.',
          source: `Brand Profile · ${profile.name}`,
          sourceIds: ['brand_profile'],
          observedAt: baseline.updatedAt,
          dueAt: suppression.expiresAt,
          completeness: suppression.expiresAt ? 'complete' : 'partial',
          href,
          caseDomain: baseline.domain,
        }, now));
      }
      const selected = currentDesiredPostureObservation(baseline);
      const observation = selected.observation;
      const context = profile.officialDomains.includes(baseline.domain) ? brandPostureObservationContext(profile, baseline.domain) : undefined;
      const comparisons = buildDesiredPostureComparisonsFromObservation(baseline, observation, now, { ...(context ? { context } : {}), limitation: selected.limitation });
      if (selected.limitation) output.push(item({
        stable: [profile.id, baseline.domain, 'posture-order'],
        material: selected.candidates.map(desiredPostureObservationIdentity).sort(),
        kind: 'desired_posture', family: 'desired_posture',
        title: `Review retained settings context for ${baseline.domain}`,
        detail: selected.limitation, source: `Retained Brand posture observations · ${profile.name}`,
        sourceIds: ['brand_posture'], observedAt: '', completeness: 'inconclusive', nextAction: 'refresh', href, caseDomain: baseline.domain,
      }, now));
      for (const check of observation?.checks ?? []) {
        const comparison = comparisons.find((value) => value.field === (check.id === 'registration_lock' ? 'registrarLock' : check.id));
        const relevantComparison = comparison && !['not_configured', 'aligned', 'observed'].includes(comparison.state);
        if (check.status !== 'danger' && check.status !== 'warning' && !relevantComparison) continue;
        output.push(item({
          stable: [profile.id, baseline.domain, 'desired-posture', check.id],
          material: [check.id, check.status, check.records, check.sourceContext, observation?.context, comparison?.desired, comparison?.state],
          kind: 'desired_posture',
          family: 'desired_posture',
          priority: check.status === 'danger' ? 'high' : 'normal',
          title: `Review ${check.id.replaceAll('_', ' ')} posture for ${baseline.domain}`,
          detail: relevantComparison ? comparison.explanation : 'The retained check is marked for review. Its status does not establish a difference from expected settings.',
          source: `Retained Brand posture observation · ${profile.name}`,
          sourceIds: ['brand_posture'],
          observedAt: check.sourceContext?.observedAt ?? '',
          completeness: relevantComparison && ['drift', 'review', 'approved_window', 'suppressed'].includes(comparison.state) ? 'complete' : 'partial',
          href,
          caseDomain: baseline.domain,
        }, now));
      }
    }
  }
  return output;
}

const MAX_COMPARED_VALUE_LENGTH = 80;

/** Website profile fields are stored as paths, such as `certificate.issuer`. */
function comparedFieldLabel(field: string): string {
  const words = field.replaceAll(/[._]+/gu, ' ').replaceAll(/([a-z\d])([A-Z])/gu, (_match, left: string, right: string) => `${left} ${right.toLowerCase()}`).trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function comparedValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'None';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? comparedValue(value.map(entry => typeof entry === 'object' ? 'recorded detail' : String(entry)).join(', ')) : 'None';
  if (typeof value === 'object') return 'recorded detail';
  const text = String(value).replaceAll(/[\u0000-\u001f\u007f-\u009f]+/gu, ' ').trim();
  return text.length > MAX_COMPARED_VALUE_LENGTH ? `${text.slice(0, MAX_COMPARED_VALUE_LENGTH - 1)}…` : text;
}

function fieldList(fields: readonly string[], maximum = 3): string {
  const shown = fields.length > maximum + 1 ? fields.slice(0, maximum) : fields;
  return fields.length > shown.length ? `${shown.join(', ')} and ${fields.length - shown.length} more`
    : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0] ?? '';
}

const COMPARISON_SUBJECTS: Partial<Record<ComparisonLedgerOwnerType, string>> = { case: 'Case snapshots', website_snapshot: 'website profiles' };

/**
 * A list's check is only listed here for a saved decision about it, because each changed domain has its own review. Without
 * such a decision the checks are read only when they could take a place that another comparison needs.
 */
function reviewedComparisons(input: Parameters<typeof buildComparisonLedgerReview>[0] & Readonly<{ watchlists: WatchlistCollection }>, decided: boolean) {
  const lists = Object.values(input.watchlists), checks = lists.reduce((total, entry) => total + entry.history.length + 1, 0);
  if (!decided && lists.length <= MAX_WATCHLISTS) {
    const others = buildComparisonLedgerReview({ ...input, watchlists: {} });
    if (others.entries.length + checks <= MAX_COMPARISON_LEDGER_INDEX_ITEMS) return others;
  }
  return buildComparisonLedgerReview(input);
}

function comparisonItems(input: Readonly<{
  cases: readonly CaseRecord[];
  websiteSnapshots: readonly WebsiteProfileSnapshot[];
  watchlists: WatchlistCollection;
  bulkSessions: readonly BulkSession[];
  reviewState?: AnalystReviewStateStore | undefined;
}>, now: string): { items: AnalystReviewItem[]; currentSubjectKeys: string[]; omittedAtLeast: number; totalIsLowerBound: boolean } {
  const decisions = prepareAnalystReviewLifecycle(input.reviewState, now), seen = new Set<string>();
  const { entries, omittedItems, totalIsLowerBound } = reviewedComparisons(input, decisions.records.some(record => record.evidenceFamily === 'comparison'));
  const items: AnalystReviewItem[] = [], currentSubjectKeys: string[] = [];
  for (const { item: entry, changed, limited, omittedRows } of entries) {
    const owner = `${entry.ownerType}\0${entry.ownerType === 'website_snapshot' ? '' : entry.ownerId}\0${entry.entityId}`, latest = !seen.has(owner);
    seen.add(owner);
    const fields = [...new Set(changed.map(row => comparedFieldLabel(row.field)))], unread = limited.map(comparedFieldLabel);
    const between = `${COMPARISON_SUBJECTS[entry.ownerType] ?? 'saved checks'} from ${formatEvidenceDate(entry.earlier.observedAt)} and ${formatEvidenceDate(entry.later.observedAt)}`;
    const projected = item({
      // A Case owns many adjacent snapshot pairs. Keep ownership separate from
      // the reviewed pair; old ambiguous decisions remain visible as orphaned.
      stable: [entry.ownerType, entry.ownerId, entry.entityId, entry.mode, ...(entry.ownerType === 'case' ? [entry.id] : [])],
      material: [entry.id, entry.earlier, entry.later, entry.completeness, entry.truncated, entry.limitations],
      kind: 'comparison',
      family: 'comparison',
      title: entry.ownerType === 'watchlist' ? `${entry.entityId}: check from ${formatEvidenceDate(entry.later.observedAt)}`
        : `${entry.entityId}: ${fields.length ? `${fieldList(fields)} changed` : unread.length ? `${fieldList(unread)} could not be compared` : 'no difference found'}`,
      detail: entry.ownerType === 'watchlist' ? 'You saved a decision about this check. Each changed domain now has its own review.' : [
        changed.length ? `${changed.slice(0, 3).map(row => `${comparedFieldLabel(row.field)}: ${comparedValue(row.before)} → ${comparedValue(row.after)}`).join('; ')}${changed.length > 3 ? `; ${changed.length - 3} more` : ''}.` : '',
        unread.length ? `Not comparable: ${fieldList(unread)}. This does not show that nothing changed.` : '',
        omittedRows ? `${omittedRows} more ${omittedRows === 1 ? 'row is' : 'rows are'} not shown.` : '',
        `Compares the ${between}.`,
        latest ? 'This is the latest saved comparison.' : 'A later comparison is also saved.',
      ].filter(Boolean).join(' '),
      source: `${entry.earlier.source} → ${entry.later.source}`,
      sourceIds: ['comparison_ledger'],
      observedAt: entry.later.observedAt ?? '',
      completeness: entry.completeness === 'complete' && !entry.truncated ? 'complete'
        : entry.completeness === 'partial' ? 'partial' : 'inconclusive',
      nextAction: entry.completeness === 'complete' && !entry.truncated ? 'review' : 'refresh',
      href: entry.ownerHref,
    }, now);
    currentSubjectKeys.push(projected.subjectKey);
    // A quiet comparison stays in the history. It returns here only to keep the date or expiry of a saved decision.
    const found = changed.length > 0 || limited.length > 0 || omittedRows > 0;
    if (found || analystReviewDecisionApplies(decisions.evaluate(projected))) items.push(projected);
  }
  return { items, currentSubjectKeys, omittedAtLeast: omittedItems, totalIsLowerBound };
}

/** The action itself is already in the inbox. Its handoff keeps an item only while a saved decision about it applies. */
function packetItems(cases: readonly CaseRecord[], reviewState: AnalystReviewStateStore | undefined, now: string): { items: AnalystReviewItem[]; currentSubjectKeys: string[] } {
  const decisions = prepareAnalystReviewLifecycle(reviewState, now);
  const all = cases.slice(0, MAX_CASES).flatMap((record) => record.actions
    .filter((action) => action.type.endsWith('_report') && !['submitted', 'acknowledged', 'terminal'].includes(action.state))
    .map((action) => item({
      stable: [record.id, action.id, 'response-packet-readiness'],
      material: [action.state, action.recipient, action.contactSource, action.contactLimitations, action.dueAt, action.followUpAt, action.updatedAt, action.history],
      kind: 'incomplete_packet',
      family: 'packet',
      priority: action.state === 'authorised' ? 'high' : 'normal',
      title: `Complete reviewed handoff for ${record.domain}`,
      detail: `The retained ${action.type.replaceAll('_', ' ')} action is ${action.state.replaceAll('_', ' ')}. Packet draft fields and authorisation remain transient until deliberate export, so this Review Item does not claim that a packet exists or was submitted.`,
      source: 'Saved Case response action',
      sourceIds: ['case_action'],
      observedAt: action.updatedAt,
      dueAt: action.followUpAt ?? action.dueAt,
      completeness: record.evidencePins.length ? 'partial' : 'inconclusive',
      nextAction: 'resume',
      href: `${caseWorkspaceHref(record.id, 'response')}#case-response-preflight-${encodeURIComponent(record.id)}`,
      caseId: record.id,
      caseDomain: record.domain,
    }, now)));
  return { currentSubjectKeys: all.map(entry => entry.subjectKey), items: all.filter(entry => decisions.evaluate(entry).decision !== null) };
}

function ruleItems(cases: readonly CaseRecord[], rules: readonly DetectionRule[], now: string): AnalystReviewItem[] {
  if (!cases.length || !rules.length) return [];
  const output: AnalystReviewItem[] = [];
  const evaluate = prepareDetectionRuleEvaluator(rules);
  for (const record of cases.slice(0, MAX_CASES)) {
    const evaluation = evaluate(record);
    for (const match of evaluation.matchedRules) {
      output.push(item({
        stable: [match.id, record.id],
        material: [match.id, record.updatedAt, match.appliedDelta, match.tag, record.disposition],
        kind: 'detection_rule',
        family: 'rule',
        title: `Review custom-rule match for ${record.domain}`,
        detail: `${match.name} matched retained Case evidence. This local heuristic does not change the built-in Risk score and is not proof of maliciousness.`,
        source: 'Saved custom detection rule',
        sourceIds: ['detection_rule'],
        observedAt: record.updatedAt,
        completeness: record.evidenceHistory.length || record.evidencePins.length ? 'partial' : 'inconclusive',
        href: `/monitor?view=rules&case=${encodeURIComponent(record.id)}&rule=${encodeURIComponent(match.id)}`,
        caseId: record.id,
        caseDomain: record.domain,
      }, now));
    }
  }
  return output;
}

export function buildLocalAnalystReviewProjection(input: Readonly<{
  cases?: readonly CaseRecord[];
  profiles?: readonly BrandProfile[];
  detectionRules?: readonly DetectionRule[];
  websiteSnapshots?: readonly WebsiteProfileSnapshot[];
  watchlists?: WatchlistCollection;
  bulkSessions?: readonly BulkSession[];
  reviewState?: AnalystReviewStateStore;
}>, nowRaw: unknown = new Date().toISOString()): LocalAnalystReviewProjection {
  const now = timestamp(nowRaw, '');
  const cases = input.cases ?? [];
  const comparison = comparisonItems({
    cases,
    websiteSnapshots: input.websiteSnapshots ?? [],
    watchlists: input.watchlists ?? {},
    bulkSessions: input.bulkSessions ?? [],
    reviewState: input.reviewState,
  }, now);
  const packets = packetItems(cases, input.reviewState, now);
  const all = [
    ...profileItems(input.profiles ?? [], now),
    ...comparison.items,
    ...infrastructureItems(cases, now),
    ...packets.items,
    ...ruleItems(cases, input.detectionRules ?? [], now),
  ];
  const retained = retainTopAnalystReviewItems(all, {
    now,
    ...(input.reviewState ? { reviewState: input.reviewState } : {}),
  });
  const omittedAtLeast: Partial<Record<AnalystReviewEvidenceFamily, number>> = {};
  for (const family of Object.keys(retained.candidateCounts) as AnalystReviewEvidenceFamily[]) {
    const omitted = retained.candidateCounts[family] - retained.retainedCounts[family];
    if (omitted > 0) omittedAtLeast[family] = omitted;
  }
  if (comparison.omittedAtLeast > 0) {
    omittedAtLeast.comparison = (omittedAtLeast.comparison ?? 0) + comparison.omittedAtLeast;
  }
  const lowerBoundFamilies = new Set<AnalystReviewEvidenceFamily>();
  if (comparison.totalIsLowerBound) lowerBoundFamilies.add('comparison');
  if ((input.cases?.length ?? 0) > MAX_CASES) {
    lowerBoundFamilies.add('packet');
    lowerBoundFamilies.add('rule');
  }
  const profiles = input.profiles ?? [];
  if (profiles.length > 100 || profiles.slice(0, 100).some((profile) => profile.desiredPostureBaselines.length > 200)) {
    lowerBoundFamilies.add('change_window');
    lowerBoundFamilies.add('suppression');
    lowerBoundFamilies.add('desired_posture');
  }
  return {
    items: retained.items,
    admission: {
      omittedAtLeast,
      lowerBoundFamilies: [...lowerBoundFamilies],
      currentSubjectKeys: [...new Set([...all.map((item) => item.subjectKey), ...comparison.currentSubjectKeys, ...packets.currentSubjectKeys])],
    },
    limitations: [
      'These Review Items are projections over saved records. They make no request and do not rewrite their source records.',
      'Custom-rule matches and desired-posture differences are analyst review leads, not proof of compromise, ownership, safety, or maliciousness.',
      'Response-packet draft inputs are transient; retained Case action readiness can prompt a handoff review but does not establish that a packet was exported or submitted.',
    ],
  };
}
