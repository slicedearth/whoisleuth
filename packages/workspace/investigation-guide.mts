import { normalizeDomain } from '../evidence/domain-name.mts';
import { parse } from 'tldts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import {
  type InvestigationGuideTemplateSnapshot, type InvestigationRecipeId, type InvestigationRecipeStage,
  type InvestigationWorkspaceId, type UnknownRecord, investigationGuideRecipe, normalizeInvestigationGuideTemplateSnapshot,
  record,
} from './investigation-guide-template.mts';
export {
  INVESTIGATION_RECIPES, type InvestigationGuideTemplateSnapshot, type InvestigationRecipe, type InvestigationRecipeId,
  type InvestigationRecipeStage, type InvestigationWorkspaceId, SAFE_TEMPLATE_ID_RE, investigationGuideRecipe,
  normalizeInvestigationGuideTemplateSnapshot,
} from './investigation-guide-template.mts';

export const INVESTIGATION_GUIDE_SCHEMA = 'whoisleuth.investigation-recipe';
export const INVESTIGATION_GUIDE_VERSION = 5;
export const INVESTIGATION_GUIDE_EXPORT_VERSION = 4;
export const INVESTIGATION_GUIDE_SUPPORTED_VERSIONS = [INVESTIGATION_GUIDE_VERSION] as const;
export const INVESTIGATION_GUIDE_EXPORT_SCHEMA = 'whoisleuth.investigation-recipe-summary';
export const MAX_INVESTIGATION_GUIDE_DOMAIN_LENGTH = 253;
export const MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS = 25;
export const MAX_INVESTIGATION_GUIDE_REVIEW_NOTE_LENGTH = 500;
export const MAX_INVESTIGATION_GUIDE_SERIALIZED_BYTES = 12_288;
export const MAX_INVESTIGATION_GUIDE_EXPORT_BYTES = 16_384;
export type InvestigationGuideStatus = 'active' | 'paused';
export type InvestigationGuideOutcome = 'pending' | 'complete' | 'partial' | 'skipped';

export interface InvestigationGuideStageProgress {
  id: string;
  outcome: InvestigationGuideOutcome;
  approvedAt: string | null;
  openedAt: string | null;
  reviewNote: string | null;
  updatedAt: string;
}

export interface InvestigationGuide {
  version: typeof INVESTIGATION_GUIDE_VERSION;
  recipeId: InvestigationRecipeId;
  template: InvestigationGuideTemplateSnapshot | null;
  domain: string;
  focusDomain: string | null;
  reviewDomains: string[];
  reviewDomainsTruncated: boolean;
  status: InvestigationGuideStatus;
  createdAt: string;
  updatedAt: string;
  stages: InvestigationGuideStageProgress[];
}

export interface InvestigationGuideSummary {
  schema: typeof INVESTIGATION_GUIDE_EXPORT_SCHEMA;
  version: typeof INVESTIGATION_GUIDE_EXPORT_VERSION;
  generatedAt: string;
  recipe: {
    id: InvestigationRecipeId;
    label: string;
  };
  template: {
    id: string;
    label: string;
  } | null;
  target: {
    type: 'domain';
    value: string;
  };
  status: InvestigationGuideStatus;
  createdAt: string;
  updatedAt: string;
  stages: Array<{
    id: string;
    workspace: InvestigationWorkspaceId;
    outcome: InvestigationGuideOutcome;
    approved: boolean;
    opened: boolean;
    reviewNote: string | null;
    updatedAt: string;
  }>;
  limitations: string[];
}
const GUIDE_STATUSES = new Set<InvestigationGuideStatus>(['active', 'paused']);
const GUIDE_OUTCOMES = new Set<InvestigationGuideOutcome>(['pending', 'complete', 'partial', 'skipped']);

function registrableGuideDomain(domain: string): string {
  return parse(domain).domain || domain;
}

function normalizeReviewDomains(values: unknown): { domains: string[]; truncated: boolean } {
  if (!Array.isArray(values)) return { domains: [], truncated: false };
  const domains: string[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for (const value of values.slice(0, MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS + 1)) {
    const domain = normalizeInvestigationGuideDomain(value);
    if (!domain || seen.has(domain)) continue;
    if (domains.length >= MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS) {
      truncated = true;
      break;
    }
    seen.add(domain);
    domains.push(domain);
  }
  if (values.length > MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS + 1) truncated = true;
  return { domains, truncated };
}

function timestamp(value: unknown): string {
  return normalizeExplicitIsoTimestamp(value) ?? '';
}

function nullableTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return timestamp(value) || null;
}

function boundedReviewNote(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_INVESTIGATION_GUIDE_REVIEW_NOTE_LENGTH * 4) return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  return normalized ? normalized.slice(0, MAX_INVESTIGATION_GUIDE_REVIEW_NOTE_LENGTH).trim() || null : null;
}

export function investigationGuideStagesForGuide(value: unknown): readonly InvestigationRecipeStage[] {
  const guide = record(value);
  const recipe = investigationGuideRecipe(guide?.recipeId);
  if (!recipe) return [];
  return normalizeInvestigationGuideTemplateSnapshot(guide?.template, recipe.id)?.stages || recipe.stages;
}

function investigationGuideStageForGuide(value: unknown, stageId: unknown): InvestigationRecipeStage | null {
  return typeof stageId === 'string'
    ? investigationGuideStagesForGuide(value).find((candidate) => candidate.id === stageId) || null
    : null;
}

export function investigationGuideStageForGuidePath(value: unknown, pathname: unknown): InvestigationRecipeStage | null {
  if (typeof pathname !== 'string') return null;
  return investigationGuideStagesForGuide(value)
    .find((candidate) => pathname === candidate.path || pathname.startsWith(`${candidate.path}/`)) || null;
}

function guideStatus(value: unknown): InvestigationGuideStatus {
  return typeof value === 'string' && GUIDE_STATUSES.has(value as InvestigationGuideStatus)
    ? value as InvestigationGuideStatus
    : 'active';
}

function guideOutcome(value: unknown): InvestigationGuideOutcome {
  return typeof value === 'string' && GUIDE_OUTCOMES.has(value as InvestigationGuideOutcome)
    ? value as InvestigationGuideOutcome
    : 'pending';
}

/**
 * The launcher accepts one bare DNS hostname only. Unlike evidence-import
 * normalization, it does not silently strip a URL, path, port, or userinfo.
 */
export function normalizeInvestigationGuideDomain(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_INVESTIGATION_GUIDE_DOMAIN_LENGTH
    || /[\x00-\x1f\x7f\s\\/%@:?#]/u.test(value)) return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return normalizeDomain(trimmed);
}

export function investigationGuideStagesForRecipe(value: unknown): readonly InvestigationRecipeStage[] {
  return investigationGuideRecipe(value)?.stages || [];
}

export function investigationGuideStage(value: unknown, recipeId: unknown = 'new_domain_triage'): InvestigationRecipeStage | null {
  return typeof value === 'string'
    ? investigationGuideStagesForRecipe(recipeId).find((candidate) => candidate.id === value) || null
    : null;
}

export function investigationGuideStageForPath(pathname: unknown, recipeId: unknown = 'new_domain_triage'): InvestigationRecipeStage | null {
  if (typeof pathname !== 'string') return null;
  return investigationGuideStagesForRecipe(recipeId)
    .find((candidate) => pathname === candidate.path || pathname.startsWith(`${candidate.path}/`)) || null;
}

export function investigationGuideHref(
  stageId: unknown,
  domain: unknown,
  recipeId: unknown = 'new_domain_triage',
  focusDomain: unknown = null,
): string {
  const stageDefinition = investigationGuideStage(stageId, recipeId);
  const normalized = normalizeInvestigationGuideDomain(domain);
  const normalizedFocus = normalizeInvestigationGuideDomain(focusDomain);
  if (!stageDefinition || !normalized) return '/dashboard';
  const workingDomain = normalizedFocus || normalized;
  if (stageDefinition.workspace === 'lookup') {
    if (recipeId === 'brand_sweep' && !normalizedFocus) return '/bulk#results';
    return `/lookup?q=${encodeURIComponent(workingDomain)}&depth=deep#query`;
  }
  if (stageDefinition.workspace === 'discover') return `/discover?q=${encodeURIComponent(registrableGuideDomain(normalized))}#discovery-seed`;
  if (stageDefinition.workspace === 'bulk') return `/bulk?investigation=${encodeURIComponent(normalized)}#domains`;
  if (stageDefinition.workspace === 'monitor') {
    const response = typeof recipeId === 'string' && recipeId.endsWith('_response') ? '&response=1' : '';
    return `/monitor?view=cases&investigation=1${response}&domain=${encodeURIComponent(workingDomain)}#case-review-queue`;
  }
  if (stageDefinition.workspace === 'brands') {
    return typeof recipeId === 'string' && recipeId.endsWith('_response')
      ? '/brands'
      : `/brands?new=1&domain=${encodeURIComponent(normalized)}#official-domains`;
  }
  return stageDefinition.path;
}

export function investigationGuideApprovedHref(guide: InvestigationGuide, stageId: unknown): string {
  const stageDefinition = investigationGuideStageForGuide(guide, stageId);
  if (!stageDefinition) return '/dashboard';
  if (stageDefinition.workspace === 'bulk'
    && guide.recipeId === 'brand_sweep'
    && guide.reviewDomains.length > 0) {
    return '/bulk?source=discover#domains';
  }
  return investigationGuideHref(stageDefinition.id, guide.domain, guide.recipeId, guide.focusDomain);
}

function createStageProgress(stageDefinition: InvestigationRecipeStage, now: string): InvestigationGuideStageProgress {
  return { id: stageDefinition.id, outcome: 'pending', approvedAt: null, openedAt: null, reviewNote: null, updatedAt: now };
}

export function createInvestigationGuide(
  domain: unknown,
  recipeId: unknown = 'new_domain_triage',
  now: unknown = new Date().toISOString(),
  templateValue: unknown = null,
): InvestigationGuide | null {
  const normalized = normalizeInvestigationGuideDomain(domain);
  const recipe = investigationGuideRecipe(recipeId);
  const createdAt = timestamp(now);
  if (!normalized || !recipe || !createdAt) return null;
  const template = templateValue === null || templateValue === undefined
    ? null
    : normalizeInvestigationGuideTemplateSnapshot(templateValue, recipe.id);
  if (templateValue !== null && templateValue !== undefined && !template) return null;
  const stages = template?.stages || recipe.stages;
  return {
    version: INVESTIGATION_GUIDE_VERSION,
    recipeId: recipe.id,
    template,
    domain: normalized,
    focusDomain: null,
    reviewDomains: recipe.id === 'brand_sweep' ? [] : [normalized],
    reviewDomainsTruncated: false,
    status: 'active',
    createdAt,
    updatedAt: createdAt,
    stages: stages.map((stageDefinition) => createStageProgress(stageDefinition, createdAt)),
  };
}

export function parseInvestigationGuide(value: unknown): InvestigationGuide | null {
  const input = record(value);
  if (!input) return null;
  if (!INVESTIGATION_GUIDE_SUPPORTED_VERSIONS.includes(input.version as typeof INVESTIGATION_GUIDE_VERSION)) return null;
  const recipe = investigationGuideRecipe(input.recipeId);
  const domain = normalizeInvestigationGuideDomain(input.domain);
  const createdAt = timestamp(input.createdAt);
  const updatedAt = timestamp(input.updatedAt);
  if (!recipe || !domain || !createdAt || !updatedAt) return null;
  const template = input.template !== null && input.template !== undefined
    ? normalizeInvestigationGuideTemplateSnapshot(input.template, recipe.id)
    : null;
  if (input.template !== null && input.template !== undefined && !template) return null;
  const stageDefinitions = template?.stages || recipe.stages;
  const normalizedReview = normalizeReviewDomains(input.reviewDomains);
  const reviewDomains = normalizedReview.domains.length
    ? normalizedReview.domains
    : recipe.id === 'brand_sweep' ? [] : [domain];

  const supplied = new Map<string, UnknownRecord>();
  for (const candidate of (Array.isArray(input.stages) ? input.stages : []).slice(0, stageDefinitions.length * 2)) {
    const item = record(candidate);
    if (item && typeof item.id === 'string' && !supplied.has(item.id)) supplied.set(item.id, item);
  }

  return {
    version: INVESTIGATION_GUIDE_VERSION,
    recipeId: recipe.id,
    template,
    domain,
    focusDomain: recipe.id === 'brand_sweep' ? normalizeInvestigationGuideDomain(input.focusDomain) || null : null,
    reviewDomains,
    reviewDomainsTruncated: normalizedReview.truncated || input.reviewDomainsTruncated === true,
    status: guideStatus(input.status),
    createdAt,
    updatedAt,
    stages: stageDefinitions.map((stageDefinition) => {
      const item = supplied.get(stageDefinition.id);
      return {
        id: stageDefinition.id,
        outcome: guideOutcome(item?.outcome),
        approvedAt: nullableTimestamp(item?.approvedAt),
        openedAt: nullableTimestamp(item?.openedAt),
        reviewNote: boundedReviewNote(item?.reviewNote),
        updatedAt: timestamp(item?.updatedAt) || updatedAt,
      };
    }),
  };
}

export function setInvestigationGuideFocusDomain(
  value: unknown,
  domain: unknown,
  now: unknown = new Date().toISOString(),
): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const focusDomain = normalizeInvestigationGuideDomain(domain);
  const updatedAt = timestamp(now);
  if (!guide || guide.recipeId !== 'brand_sweep' || !focusDomain || !updatedAt || guide.status === 'paused') return guide;
  if (guide.focusDomain === focusDomain) return guide;
  return { ...guide, focusDomain, updatedAt };
}

export function setInvestigationGuideReviewDomains(
  value: unknown,
  domains: unknown,
  now: unknown = new Date().toISOString(),
): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const updatedAt = timestamp(now);
  if (!guide || !updatedAt || guide.status === 'paused') return guide;
  const reviewDomains = Array.isArray(domains) ? domains : [];
  const normalized = normalizeReviewDomains(guide.recipeId === 'brand_sweep'
    ? reviewDomains
    : [guide.domain, ...reviewDomains]);
  const reviewDomainsTruncated = normalized.truncated;
  if (
    guide.reviewDomainsTruncated === reviewDomainsTruncated
    && guide.reviewDomains.length === normalized.domains.length
    && guide.reviewDomains.every((domain, index) => domain === normalized.domains[index])
  ) return guide;
  return { ...guide, reviewDomains: normalized.domains, reviewDomainsTruncated, updatedAt };
}

function updateStage(
  value: unknown,
  stageId: unknown,
  now: unknown,
  updater: (progress: InvestigationGuideStageProgress, updatedAt: string) => InvestigationGuideStageProgress,
): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const updatedAt = timestamp(now);
  const stageDefinition = investigationGuideStageForGuide(guide, stageId);
  if (!guide || !updatedAt || !stageDefinition) return guide;
  return {
    ...guide,
    updatedAt,
    stages: guide.stages.map((progress) => progress.id === stageDefinition.id ? updater(progress, updatedAt) : progress),
  };
}

export function visitInvestigationGuide(value: unknown, pathname: unknown, now: unknown = new Date().toISOString()): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const stageDefinition = investigationGuideStageForGuidePath(guide, pathname);
  if (!guide || guide.status === 'paused' || !stageDefinition) return guide;
  const progress = guide.stages.find((item) => item.id === stageDefinition.id);
  if (stageDefinition.requiresApproval && !progress?.approvedAt) return guide;
  if (progress?.openedAt) return guide;
  return updateStage(guide, stageDefinition.id, now, (current, updatedAt) => ({ ...current, openedAt: updatedAt, updatedAt }));
}

export function approveInvestigationGuideStage(value: unknown, stageId: unknown, now: unknown = new Date().toISOString()): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const stageDefinition = investigationGuideStageForGuide(guide, stageId);
  if (!guide || guide.status === 'paused' || !stageDefinition?.requiresApproval) return guide;
  const progress = guide.stages.find((item) => item.id === stageDefinition.id);
  if (progress?.approvedAt) return guide;
  return updateStage(guide, stageDefinition.id, now, (current, updatedAt) => ({ ...current, approvedAt: updatedAt, updatedAt }));
}

export function setInvestigationGuideStageOutcome(
  value: unknown,
  stageId: unknown,
  outcome: unknown,
  now: unknown = new Date().toISOString(),
  reviewNote: unknown = null,
): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const normalizedOutcome = guideOutcome(outcome);
  const normalizedReviewNote = boundedReviewNote(reviewNote);
  const stageDefinition = investigationGuideStageForGuide(guide, stageId);
  if (!guide || guide.status === 'paused' || !stageDefinition) return guide;
  const progress = guide.stages.find((item) => item.id === stageDefinition.id);
  if (!progress || ((normalizedOutcome === 'complete' || normalizedOutcome === 'partial') && !progress.openedAt)) return guide;
  if ((normalizedOutcome === 'partial' || normalizedOutcome === 'skipped') && !normalizedReviewNote) return guide;
  const nextReviewNote = normalizedOutcome === 'pending' ? null : normalizedReviewNote;
  if (progress.outcome === normalizedOutcome && progress.reviewNote === nextReviewNote) return guide;
  return updateStage(guide, stageDefinition.id, now, (current, updatedAt) => ({
    ...current,
    outcome: normalizedOutcome,
    reviewNote: nextReviewNote,
    updatedAt,
  }));
}

export function setInvestigationGuideStatus(
  value: unknown,
  status: unknown,
  now: unknown = new Date().toISOString(),
): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  const updatedAt = timestamp(now);
  if (!guide || !updatedAt || typeof status !== 'string' || !GUIDE_STATUSES.has(status as InvestigationGuideStatus)) return guide;
  if (guide.status === status) return guide;
  return { ...guide, status: status as InvestigationGuideStatus, updatedAt };
}

export function restartInvestigationGuide(value: unknown, now: unknown = new Date().toISOString()): InvestigationGuide | null {
  const guide = parseInvestigationGuide(value);
  return guide ? createInvestigationGuide(guide.domain, guide.recipeId, now, guide.template) : null;
}

export function buildInvestigationGuideSummary(
  value: unknown,
  generatedAt: unknown = new Date().toISOString(),
): InvestigationGuideSummary | null {
  const guide = parseInvestigationGuide(value);
  const recipe = investigationGuideRecipe(guide?.recipeId);
  const normalizedGeneratedAt = timestamp(generatedAt);
  if (!guide || !recipe || !normalizedGeneratedAt) return null;
  const stages: InvestigationGuideSummary['stages'] = [];
  for (const stageDefinition of investigationGuideStagesForGuide(guide)) {
    const progress = guide.stages.find((candidate) => candidate.id === stageDefinition.id);
    if (!progress) return null;
    stages.push({
      id: stageDefinition.id,
      workspace: stageDefinition.workspace,
      outcome: progress.outcome,
      approved: progress.approvedAt !== null,
      opened: progress.openedAt !== null,
      reviewNote: progress.reviewNote,
      updatedAt: progress.updatedAt,
    });
  }
  return {
    schema: INVESTIGATION_GUIDE_EXPORT_SCHEMA,
    version: INVESTIGATION_GUIDE_EXPORT_VERSION,
    generatedAt: normalizedGeneratedAt,
    recipe: { id: recipe.id, label: recipe.label },
    template: guide.template ? { id: guide.template.id, label: guide.template.label } : null,
    target: { type: 'domain', value: guide.domain },
    status: guide.status,
    createdAt: guide.createdAt,
    updatedAt: guide.updatedAt,
    stages,
    limitations: [
      'This compact summary records analyst-controlled recipe progress and bounded stage-review notes only. It contains no raw evidence, case notes, credentials, provider responses, or scan results.',
      'Opened, approved, complete, partial, and skipped states are analyst workflow markers, not findings or claims about the target.',
      'The recipe never starts collection, submits a target, exports evidence, or changes a case disposition automatically.',
    ],
  };
}

export function investigationGuideSummaryFilename(value: unknown, generatedAt: unknown = new Date().toISOString()): string {
  const guide = parseInvestigationGuide(value);
  const normalizedGeneratedAt = timestamp(generatedAt);
  if (!guide || !normalizedGeneratedAt) return 'whoisleuth-investigation-recipe.json';
  const safeDomain = guide.domain.replace(/[^a-z0-9.-]+/giu, '-').replace(/\.{2,}/gu, '.').slice(0, 120) || 'domain';
  return `whoisleuth-recipe-${safeDomain}-${normalizedGeneratedAt.replace(/[:.]/gu, '-')}.json`;
}
