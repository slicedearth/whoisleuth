import { downloadLocalFile } from './download-local-file.ts';
// Browser-only custom-rule persistence. The pure model owns every validation,
// evaluation, import/export, collection bound, and byte-budget decision.
import {
  buildDetectionRuleExport,
  createDetectionRule as createRule,
  evaluateDetectionRules,
  evaluateRuleSet,
  previewDetectionRule as previewRule,
  mergeDetectionRules,
  RULE_FIELD_DEFINITIONS,
  serializeDetectionRuleStore,
  updateDetectionRule as updateRule,
} from './analysis/detection-rule-model.ts';
import { readBrowserLocalData, updateBrowserLocalData } from './browser-local-data-service.ts';
import { assertLocalRecordCurrent, LocalRecordConflictError } from './local-mutation-outcome.ts';
import { LEGACY_DETECTION_RULES_KEY } from './browser-local-data-contract.ts';
import type { CaseRecord } from './cases.ts';
import type {
  DetectionRule,
  DetectionRuleEvaluation,
} from './analysis/detection-rule-model.ts';
import { serialiseWorkspacePortableJson } from '../../../packages/contracts/workspace-portability.mts';

export {
  MAX_RULE_IMPORT_BYTES,
  MAX_RULE_CONDITIONS,
  MAX_RULE_NAME_LENGTH,
  MAX_RULE_RISK_DELTA,
  MAX_RULE_TAG_LENGTH,
  operatorsForRuleField,
  RULE_FIELD_DEFINITIONS,
} from './analysis/detection-rule-model.ts';

export type {
  DetectionRule,
  DetectionRuleEvaluation,
  DetectionRuleMatch,
  RuleCondition as DetectionRuleCondition,
  DetectionRulePreview,
} from './analysis/detection-rule-model.ts';

export async function loadDetectionRules(): Promise<DetectionRule[]> {
  return readBrowserLocalData('detection_rules');
}

function boundedRules(rules: DetectionRule[]): DetectionRule[] {
  return JSON.parse(serializeDetectionRuleStore(rules)).rules as DetectionRule[];
}

export async function createDetectionRule(input: Omit<DetectionRule, 'id'>): Promise<DetectionRule[]> {
  return updateBrowserLocalData('detection_rules', (current) => {
    const rules = boundedRules(createRule(current, input).rules);
    return { document: rules, result: rules };
  });
}

export async function editDetectionRule(id: string, patch: Partial<Omit<DetectionRule, 'id'>>, expected: DetectionRule | null = null): Promise<DetectionRule[]> {
  return updateBrowserLocalData('detection_rules', (current) => {
    assertLocalRecordCurrent(current.find((rule) => rule.id === id), expected, 'custom rule');
    const rules = boundedRules(updateRule(current, id, patch));
    return { document: rules, result: rules };
  });
}

export async function deleteDetectionRule(id: string, expected: DetectionRule | null = null): Promise<DetectionRule[]> {
  return updateBrowserLocalData('detection_rules', (current) => {
    assertLocalRecordCurrent(current.find((rule) => rule.id === id), expected, 'custom rule');
    const rules = boundedRules(current.filter((rule) => rule.id !== id));
    return { document: rules, result: rules };
  });
}

export async function prepareDetectionRuleImport(raw: unknown) {
  const local = await loadDetectionRules();
  const expected = serializeDetectionRuleStore(local);
  const byId = new Map(local.map(rule => [rule.id, rule]));
  const result = mergeDetectionRules(local, raw, 'replace');
  const rules = boundedRules(result.rules);
  const replacements = rules.flatMap(incoming => {
    const saved = byId.get(incoming.id);
    return saved && JSON.stringify(saved) !== JSON.stringify(incoming) ? [{ saved, incoming }] : [];
  });
  return {
    replacements,
    added: result.added,
    updated: result.updated,
    skipped: result.skipped,
    save: () => updateBrowserLocalData('detection_rules', (current) => {
      if (serializeDetectionRuleStore(current) !== expected) throw new LocalRecordConflictError('custom rule collection');
      return { document: rules, result: rules };
    }),
  };
}

export async function exportDetectionRules(): Promise<void> {
  const blob = new Blob([serialiseWorkspacePortableJson(buildDetectionRuleExport(await loadDetectionRules()))], { type: 'application/json' });
  downloadLocalFile(blob, `whoisleuth-custom-rules-${new Date().toISOString().slice(0, 10)}.json`);
}

export function evaluateCasesAgainstRules(records: CaseRecord[], rules: DetectionRule[] = []): DetectionRuleEvaluation[] {
  return evaluateRuleSet(records, rules);
}

export function previewDetectionRule(records: CaseRecord[], rules: DetectionRule[], candidate: unknown) {
  return previewRule(records, rules, candidate);
}

export function ruleFieldDefinition(field: string) {
  return RULE_FIELD_DEFINITIONS.find((item: { value: string }) => item.value === field) ?? null;
}
