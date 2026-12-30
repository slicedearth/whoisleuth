import {
  INVESTIGATION_RECIPES,
  normalizeInvestigationGuideTemplateSnapshot,
  SAFE_TEMPLATE_ID_RE,
  type InvestigationGuideTemplateSnapshot,
  type InvestigationRecipeId,
} from './investigation-guide-template.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { assertWorkspaceDeclaredVersion, assertWorkspaceInputGraph, assertWorkspacePortableVersion, ordinaryWorkspaceRecord } from './hostile-input.mts';
import { exact, HEX_DIGEST_RE, text } from '../evidence/artifact-structure.mts';
import { SORTED_JSON_V2 } from '../evidence/artifact-integrity.mts';
import {
  INVESTIGATION_TEMPLATE_SCHEMA,
  INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS,
  INVESTIGATION_TEMPLATE_VERSION,
  MAX_INVESTIGATION_TEMPLATES,
  MAX_INVESTIGATION_TEMPLATE_STORE_BYTES,
} from '../contracts/workspace-portability.mts';

export {
  INVESTIGATION_TEMPLATE_SCHEMA,
  INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS,
  INVESTIGATION_TEMPLATE_VERSION,
  MAX_INVESTIGATION_TEMPLATES,
  MAX_INVESTIGATION_TEMPLATE_IMPORT_BYTES,
  MAX_INVESTIGATION_TEMPLATE_STORE_BYTES,
} from '../contracts/workspace-portability.mts';

export interface InvestigationTemplate extends InvestigationGuideTemplateSnapshot {
  createdAt: string;
  updatedAt: string;
  lessonRevision?: InvestigationTemplateLessonRevision;
}

export interface InvestigationTemplateLessonRevision {
  parentTemplateId: string;
  parentContentSha256: string;
  lessonContentSha256: string;
  canonicalization: typeof SORTED_JSON_V2;
  applicability: string;
  rationale: string;
}

export function readTemplateLessonRevision(raw: unknown): InvestigationTemplateLessonRevision | undefined {
  if (raw === undefined) return undefined;
  assertWorkspaceInputGraph(raw, 'Template revision provenance');
  const value = exact(raw, ['parentTemplateId', 'parentContentSha256', 'lessonContentSha256', 'canonicalization', 'applicability', 'rationale'], 'Template revision provenance');
  if (typeof value.parentTemplateId !== 'string' || !SAFE_TEMPLATE_ID_RE.test(value.parentTemplateId)
    || value.canonicalization !== SORTED_JSON_V2
    || typeof value.parentContentSha256 !== 'string' || !HEX_DIGEST_RE.test(value.parentContentSha256)
    || typeof value.lessonContentSha256 !== 'string' || !HEX_DIGEST_RE.test(value.lessonContentSha256)) throw new TypeError('Template revision provenance is invalid.');
  const applicability = text(value.applicability, 'Template applicability', 400).trim();
  const rationale = text(value.rationale, 'Template revision reason', 400).trim();
  if (!applicability || !rationale) throw new TypeError('Template applicability and revision reason must not be empty.');
  return { parentTemplateId: value.parentTemplateId, parentContentSha256: value.parentContentSha256, lessonContentSha256: value.lessonContentSha256,
    canonicalization: SORTED_JSON_V2, applicability, rationale };
}

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return ordinaryWorkspaceRecord(value, 'Investigation-template input');
}

function timestamp(value: unknown): string {
  return normalizeExplicitIsoTimestamp(value) ?? '';
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function template(raw: unknown): InvestigationTemplate | null {
  const value = record(raw);
  const snapshot = normalizeInvestigationGuideTemplateSnapshot(value);
  const createdAt = timestamp(value?.createdAt);
  const updatedAt = timestamp(value?.updatedAt);
  const lessonRevision = readTemplateLessonRevision(value?.lessonRevision);
  return snapshot && createdAt && updatedAt
    ? { ...snapshot, createdAt, updatedAt, ...(lessonRevision ? { lessonRevision } : {}) }
    : null;
}

export function normalizeInvestigationTemplate(raw: unknown): InvestigationTemplate | null {
  assertWorkspaceInputGraph(raw, 'Investigation template');
  return template(raw);
}

export function normalizeInvestigationTemplateStore(raw: unknown) {
  assertWorkspaceInputGraph(raw, 'Investigation-template store');
  assertWorkspaceDeclaredVersion(raw, 'Investigation-template store');
  const value = record(raw);
  if (value?.schema === INVESTIGATION_TEMPLATE_SCHEMA
    && !(INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS as readonly number[]).includes(Number(value.version))) {
    throw new Error(`Investigation-template schema ${String(value.version)} is unsupported; no data was changed.`);
  }
  const source = Array.isArray(raw) ? raw : Array.isArray(value?.templates) ? value.templates : [];
  if (value?.version === 2 && source.some(candidate => record(candidate)?.lessonRevision !== undefined)) {
    throw new Error('Template revision provenance requires schema 3; no data was changed.');
  }
  const templates: InvestigationTemplate[] = [];
  const seen = new Set<string>();
  for (const candidate of source.slice(0, MAX_INVESTIGATION_TEMPLATES * 2)) {
    const normalized = template(candidate);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    templates.push(normalized);
  }
  templates.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return {
    schema: INVESTIGATION_TEMPLATE_SCHEMA,
    version: INVESTIGATION_TEMPLATE_VERSION,
    templates: templates.slice(0, MAX_INVESTIGATION_TEMPLATES),
  };
}

export function investigationTemplateStoreVersion(raw: unknown): number {
  const value = record(raw);
  return Number.isSafeInteger(value?.version) ? Number(value?.version) : INVESTIGATION_TEMPLATE_VERSION;
}

export function serializeInvestigationTemplateStore(raw: unknown): string {
  const serialized = JSON.stringify(normalizeInvestigationTemplateStore(raw));
  if (byteLength(serialized) > MAX_INVESTIGATION_TEMPLATE_STORE_BYTES) {
    throw new Error('Investigation templates exceed the 256 KiB browser-local limit.');
  }
  return serialized;
}

export function createInvestigationTemplate(
  raw: unknown,
  options: {
    now?: string;
    makeId?: () => string;
  } = {},
): InvestigationTemplate {
  const value = record(raw);
  const now = timestamp(options.now ?? new Date().toISOString());
  const recipeId = value?.recipeId as InvestigationRecipeId;
  const recipe = INVESTIGATION_RECIPES.find((candidate) => candidate.id === recipeId);
  const id = typeof value?.id === 'string' && value.id
    ? value.id
    : (options.makeId ?? (() => crypto.randomUUID()))();
  const createdAt = timestamp(value?.createdAt) || now;
  const candidate = normalizeInvestigationTemplate({
    ...value,
    id,
    recipeId: recipe?.id,
    createdAt,
    updatedAt: now,
  });
  if (!candidate) throw new Error('The investigation template is incomplete or invalid.');
  return candidate;
}

export function saveInvestigationTemplate(localRaw: unknown, candidateRaw: unknown) {
  const candidate = normalizeInvestigationTemplate(candidateRaw);
  if (!candidate) throw new Error('The investigation template is incomplete or invalid.');
  const local = normalizeInvestigationTemplateStore(localRaw).templates;
  if (!local.some((item) => item.id === candidate.id) && local.length >= MAX_INVESTIGATION_TEMPLATES) {
    throw new Error(`Investigation-template storage is full (${MAX_INVESTIGATION_TEMPLATES} templates). Export and remove a template before saving another; no templates were changed.`);
  }
  return normalizeInvestigationTemplateStore([
    candidate,
    ...local.filter((item) => item.id !== candidate.id),
  ]).templates;
}

export function deleteInvestigationTemplate(localRaw: unknown, id: string) {
  return normalizeInvestigationTemplateStore(localRaw).templates.filter((item) => item.id !== id);
}

export function buildInvestigationTemplateExport(raw: unknown, generatedAt = new Date().toISOString()) {
  return {
    ...normalizeInvestigationTemplateStore(raw),
    generatedAt: timestamp(generatedAt) || new Date().toISOString(),
    limitations: [
      'Templates contain allowlisted WHOISleuth tool steps and analyst-authored guidance only.',
      'A template cannot run code, start collection, submit evidence, change a case, or bypass a required request approval gate.',
      'Workflow outcomes are analyst progress markers and are not findings about a target.',
    ],
  };
}

function strictImport(raw: unknown) {
  const value = record(raw);
  if (value?.schema !== INVESTIGATION_TEMPLATE_SCHEMA || !Number.isSafeInteger(value.version)) {
    throw new Error('Expected a versioned WHOISleuth investigation-template export.');
  }
  if (Number(value.version) > INVESTIGATION_TEMPLATE_VERSION) {
    throw new Error('This investigation-template export uses a newer schema and cannot be imported safely.');
  }
  if (!(INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS as readonly number[]).includes(Number(value.version))) {
    throw new Error(`Expected investigation-template schema ${INVESTIGATION_TEMPLATE_VERSION}.`);
  }
  return normalizeInvestigationTemplateStore(value).templates;
}

export function mergeInvestigationTemplates(localRaw: unknown, incomingRaw: unknown) {
  assertWorkspaceInputGraph(localRaw, 'Local investigation-template store');
  assertWorkspaceInputGraph(incomingRaw, 'Imported investigation-template document');
  assertWorkspacePortableVersion(
    incomingRaw,
    INVESTIGATION_TEMPLATE_VERSION,
    'Imported investigation-template document',
  );
  const local = normalizeInvestigationTemplateStore(localRaw).templates;
  const incoming = strictImport(incomingRaw);
  const byId = new Map(local.map((item) => [item.id, item]));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const item of incoming) {
    const existing = byId.get(item.id);
    if (existing) {
      if (item.updatedAt <= existing.updatedAt) { skipped += 1; continue; }
      updated += 1;
    } else {
      if (byId.size >= MAX_INVESTIGATION_TEMPLATES) { skipped += 1; continue; }
      added += 1;
    }
    byId.set(item.id, item);
  }
  const templates = normalizeInvestigationTemplateStore([...byId.values()]).templates;
  return {
    templates,
    added,
    updated,
    skipped,
    pruned: 0,
  };
}
