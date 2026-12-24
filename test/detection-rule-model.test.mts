import { requiredValue } from './value-assertions.mts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import {
  assertDetectionRuleStoreBudget,
  buildDetectionRuleExport,
  conditionMatchesCase,
  createDetectionRule,
  DETECTION_RULE_SCHEMA_VERSION,
  detectionRuleStoreVersion,
  evaluateDetectionRules,
  evaluateRuleSet,
  previewDetectionRule,
  MAX_CUSTOM_RISK_TOTAL,
  MAX_DETECTION_RULES,
  MAX_RULE_CONDITIONS,
  mergeDetectionRules,
  normalizeDetectionRule,
  normalizeDetectionRuleStore,
  recoverDetectionRuleStore,
  normalizeRuleCondition,
  operatorsForRuleField,
  prepareDetectionRuleEvaluator,
  serializeDetectionRuleStore,
  updateDetectionRule,
} from '../frontend/src/lib/analysis/detection-rule-model.ts';

function snapshot(overrides = {}) {
  return {
    id: 'evidence-1', fingerprint: 'fp-1', firstCapturedAt: '2026-07-14T00:00:00.000Z', capturedAt: '2026-07-14T00:00:00.000Z', source: 'lookup', inputHostname: null, scanDepth: 'deep',
    availability: 'registered', confidence: 'high', riskModelVersion: 4, riskScore: 65, opportunityScore: null, riskFactors: [], opportunityFactors: [], registrar: 'Example Registrar', createdDate: null, expiryDate: null, nameservers: ['ns1.host.invalid'], hasMx: true, hasSpf: null, hasDmarc: false, activityStatus: 'active', websiteProbeDetail: null, pageTitle: 'Secure account login', httpSummaryVersion: 1, httpEvidenceStatus: 'success', httpFinalOrigin: null, httpResponseStatus: 200, httpTransportSecurity: 'https', httpRedirectCount: 0, httpCrossOriginRedirect: false, httpHttpsDowngrade: false, httpContentType: 'text/html', httpSecurityHeaders: ['strict-transport-security'], faviconMatch: true, faviconNearMatch: false, reusesOfficialAssets: true, hasPasswordField: true, hasExternalFormAction: true, phishingLanguageMatch: 'verify account', mutationTypes: ['unicode_homoglyph'],
    ...overrides,
  };
}

function caseRecord(overrides = {}) {
  return { id: 'case-1', domain: 'example.invalid', status: 'reviewing', disposition: 'suspicious', tags: ['priority'], notes: [], source: 'lookup', evidenceHistory: [snapshot()], createdAt: '2026-07-14T00:00:00.000Z', updatedAt: '2026-07-14T00:00:00.000Z', ...overrides };
}

function rule(overrides = {}) {
  return { id: 'rule-1', name: 'Login impersonation', enabled: true, match: 'all', conditions: [{ field: 'hasPasswordField', operator: 'equals', value: true }], riskDelta: 15, tag: 'custom-match', ...overrides };
}

test('field operators are fixed by field kind and unknown fields expose none', () => {
  assert.deepEqual(operatorsForRuleField('riskScore'), ['equals', 'at_least', 'at_most']);
  assert.deepEqual(operatorsForRuleField('pageTitle'), ['contains', 'equals', 'present']);
  assert.deepEqual(operatorsForRuleField('hasMx'), ['equals']);
  assert.deepEqual(operatorsForRuleField('unknown'), []);
});

test('normalizes allowlisted conditions and rejects executable or malformed input', () => {
  assert.deepEqual(normalizeRuleCondition({ field: 'pageTitle', operator: 'contains', value: '  LOGIN  ' }), { field: 'pageTitle', operator: 'contains', value: 'login' });
  assert.deepEqual(normalizeRuleCondition({ field: 'hasMx', operator: 'equals', value: 'false' }), { field: 'hasMx', operator: 'equals', value: false });
  assert.equal(normalizeRuleCondition({ field: 'constructor', operator: 'equals', value: 'x' }), null);
  assert.equal(normalizeRuleCondition({ field: 'riskScore', operator: 'eval', value: 'process.exit()' }), null);
  assert.equal(normalizeRuleCondition({ field: 'pageTitle', operator: 'contains', value: 'bad\nvalue' }), null);
});

test('normalizes and bounds a complete rule', () => {
  const conditions = Array.from({ length: MAX_RULE_CONDITIONS }, () => ({ field: 'hasMx', operator: 'equals', value: true }));
  const result = normalizeDetectionRule(rule({ name: '  Match   mail  ', conditions, riskDelta: 999, tag: ' REVIEW ' }));
  assert.ok(result);
  assert.equal(result.name, 'Match mail');
  assert.equal(result.conditions.length, MAX_RULE_CONDITIONS);
  assert.equal(result.riskDelta, 0);
  assert.equal(result.tag, 'review');
});

test('rejects rules without names, ids, or valid conditions at the right boundaries', () => {
  assert.equal(normalizeDetectionRule(rule({ name: '' })), null);
  assert.equal(normalizeDetectionRule(rule({ conditions: [{ field: 'bad', operator: 'equals', value: 1 }] })), null);
  const preservedInvalidId = normalizeDetectionRule(rule({ id: '../bad' }));
  const generatedId = normalizeDetectionRule(rule({ id: '../bad' }), { generateId: true });
  assert.ok(preservedInvalidId);
  assert.ok(generatedId);
  assert.equal(preservedInvalidId.id, null);
  assert.ok(typeof generatedId.id === 'string');
  assert.match(generatedId.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(normalizeDetectionRule(rule({ conditions: Array.from({ length: MAX_RULE_CONDITIONS + 1 }, () => ({ field: 'hasMx', operator: 'equals', value: true })) })), null);
});

test('evaluates boolean, numeric, enum, text, list and case-level conditions', () => {
  const record = normalizeCaseStore([caseRecord()]).cases[0];
  assert.ok(record);
  assert.equal(conditionMatchesCase({ field: 'hasPasswordField', operator: 'equals', value: true }, record), true);
  assert.equal(conditionMatchesCase({ field: 'riskScore', operator: 'at_least', value: 60 }, record), true);
  assert.equal(conditionMatchesCase({ field: 'availability', operator: 'equals', value: 'registered' }, record), true);
  assert.equal(conditionMatchesCase({ field: 'pageTitle', operator: 'contains', value: 'account' }, record), true);
  assert.equal(conditionMatchesCase({ field: 'mutationTypes', operator: 'contains', value: 'unicode' }, record), true);
  assert.equal(conditionMatchesCase({ field: 'tags', operator: 'contains', value: 'priority' }, record), true);
  assert.equal(conditionMatchesCase({ field: 'hasDmarc', operator: 'equals', value: true }, record), false);
  assert.equal(conditionMatchesCase({ field: 'status', operator: 'equals', value: 'reviewing' }, record), true);
  assert.deepEqual(normalizeRuleCondition({ field: 'disposition', operator: 'equals', value: 'expected' }), { field: 'disposition', operator: 'equals', value: 'expected' });
  assert.equal(normalizeRuleCondition({ field: 'status', operator: 'equals', value: 'investigating' }), null);
  assert.equal(normalizeRuleCondition({ field: 'disposition', operator: 'equals', value: 'benign' }), null);
});

test('missing evidence fails safely instead of matching a negative finding', () => {
  const record = caseRecord({ evidenceHistory: [] });
  assert.equal(conditionMatchesCase({ field: 'hasMx', operator: 'equals', value: false }, record), false);
  assert.equal(conditionMatchesCase({ field: 'pageTitle', operator: 'present', value: true }, record), false);
});

test('form-attribution rules require the new epoch and do not infer association from page-wide flags', () => {
  const attributedRule = rule({ conditions: [{ field: 'hasExternalPasswordForm', operator: 'equals', value: true }] });
  const oldStore = { version: 1, rules: [rule()] };
  assert.equal(normalizeDetectionRuleStore(oldStore).rules.length, 1);
  assert.throws(() => normalizeDetectionRuleStore({ version: 1, rules: [attributedRule] }), /schema 2/u);
  assert.throws(() => mergeDetectionRules([], { schema: 'whoisleuth.detection-rules', version: 1, rules: [attributedRule] }), /schema 2/u);
  const imported = mergeDetectionRules([], { schema: 'whoisleuth.detection-rules', version: 2, rules: [attributedRule] });
  assert.equal(imported.added, 1);
  assert.equal(evaluateDetectionRules(caseRecord(), imported.rules).matchedRules.length, 0);
  const current = caseRecord({ evidenceHistory: [snapshot({ hasExternalPasswordForm: true })] });
  assert.deepEqual(evaluateDetectionRules(current, imported.rules).matchedRules.map(item => item.id), ['rule-1']);
});

test('all and any matching, disabled rules, tags and score separation are explicit', () => {
  const rules = [
    rule(),
    rule({ id: 'rule-2', name: 'Either', match: 'any', conditions: [{ field: 'hasDmarc', operator: 'equals', value: true }, { field: 'faviconMatch', operator: 'equals', value: true }], riskDelta: 10, tag: 'visual' }),
    rule({ id: 'rule-3', name: 'Disabled', enabled: false, riskDelta: 25 }),
  ];
  const result = evaluateDetectionRules(caseRecord(), rules);
  assert.equal(result.builtInRiskScore, 65);
  assert.equal(result.customRiskDelta, 25);
  assert.equal(result.contextualRiskScore, 90);
  assert.deepEqual(result.matchedRules.map((item) => item.id), ['rule-1', 'rule-2']);
  assert.deepEqual(result.suggestedTags, ['custom-match', 'visual']);
});

test('aggregate custom contribution is capped without changing built-in evidence', () => {
  const record = caseRecord();
  const before = structuredClone(record);
  const rules = Array.from({ length: 4 }, (_, index) => rule({ id: `rule-${index}`, riskDelta: 25 }));
  const result = evaluateDetectionRules(record, rules);
  assert.equal(result.customRiskDelta, MAX_CUSTOM_RISK_TOTAL);
  assert.equal(result.contextualRiskScore, 100);
  const lastMatch = result.matchedRules.at(-1);
  assert.ok(lastMatch);
  assert.equal(lastMatch.appliedDelta, 0);
  assert.deepEqual(record, before);
});

test('rule-set evaluation is bounded, deterministic and does not mutate inputs', () => {
  const records = [caseRecord(), caseRecord({ id: 'case-2', domain: 'two.invalid' })];
  const before = structuredClone(records);
  const result = evaluateRuleSet(records, [rule()]);
  assert.deepEqual(result.map((item) => item.domain), ['example.invalid', 'two.invalid']);
  assert.deepEqual(records, before);
});

test('prepared rules do not reinterpret later edits or select either of two tied snapshots', () => {
  const selected = rule();
  const evaluate = prepareDetectionRuleEvaluator([selected]);
  selected.enabled = false;
  assert.equal(evaluate(caseRecord()).matchedRules.length, 1);
  assert.equal(evaluateDetectionRules(caseRecord(), [selected]).matchedRules.length, 0);
  const prior = snapshot();
  const competing = snapshot({ id: 'different', fingerprint: 'different', hasPasswordField: false, riskScore: 31 });
  for (const evidenceHistory of [[prior, competing], [competing, prior]]) {
    const result = evaluate(caseRecord({ evidenceHistory }));
    assert.deepEqual(result.matchedRules, []);
    assert.equal(result.builtInRiskScore, null);
    assert.equal(result.contextualRiskScore, null);
  }
});

test('rule preview reports affected dispositions and collisions without changing the rule store', () => {
  const reviewed = caseRecord({ id: 'reviewed', disposition: 'false_positive' });
  const unreviewed = caseRecord({ id: 'unreviewed', disposition: 'unreviewed' });
  const existing = [rule({ id: 'existing', name: 'Existing rule' })];
  const before = JSON.stringify(existing);
  const preview = previewDetectionRule([reviewed, unreviewed], existing, {
    name: 'Draft rule',
    conditions: existing[0]?.conditions,
    riskDelta: 4,
    tag: 'review',
  });
  assert.equal(preview?.matchCount, 2);
  assert.equal(preview?.affectedDispositionCounts.false_positive, 1);
  assert.equal(preview?.unreviewedMatchCount, 1);
  assert.deepEqual(preview?.collisionRuleIds, ['existing']);
  assert.equal(JSON.stringify(existing), before);
  assert.match(preview?.limitation ?? '', /does not save/u);
});

test('creates, updates, toggles and caps rules without source mutation', () => {
  const source = [rule()];
  const created = createDetectionRule(source, { name: 'New rule', conditions: [{ field: 'hasMx', operator: 'equals', value: true }], riskDelta: 5, tag: '' });
  assert.equal(source.length, 1);
  assert.equal(created.rules.length, 2);
  const updated = updateDetectionRule(created.rules, created.record.id, { enabled: false });
  const updatedRecord = updated.find((item) => item.id === created.record.id);
  assert.ok(updatedRecord);
  assert.equal(updatedRecord.enabled, false);
  assert.throws(() => createDetectionRule(Array.from({ length: MAX_DETECTION_RULES }, (_, index) => rule({ id: `r-${index}` })), rule()), /limited to/);
  const mixed = [{ field: 'hasMx', operator: 'equals', value: true }, { field: 'riskScore', operator: 'at_least', value: 101 }];
  assert.throws(() => createDetectionRule([], rule({ match: 'all', conditions: mixed })), /Condition 2/);
  assert.throws(() => createDetectionRule([], rule({ match: 'any', conditions: mixed })), /Condition 2/);
  assert.throws(() => updateDetectionRule(created.rules, created.record.id, { conditions: mixed }), /Condition 2/);
});

test('store recovery drops invalid, duplicate and excess records', () => {
  const input = [rule(), rule({ name: 'Duplicate' }), { name: 'Bad', conditions: [] }, ...Array.from({ length: MAX_DETECTION_RULES + 5 }, (_, index) => rule({ id: `extra-${index}` }))];
  const result = normalizeDetectionRuleStore({ version: 99, rules: input });
  assert.equal(result.version, DETECTION_RULE_SCHEMA_VERSION);
  assert.equal(result.rules.length, MAX_DETECTION_RULES);
  assert.equal(requiredValue(result.rules[0]).name, 'Login impersonation');
  const recovery = recoverDetectionRuleStore({ rules: [rule(), rule({ id: 'mixed', conditions: [rule().conditions[0], { field: 'riskScore', operator: 'at_least', value: 101 }] })] });
  assert.equal(recovery.store.rules.some((item) => item.id === 'mixed'), false);
  assert.equal(recovery.rejected, 1);
});

test('import validates schema and version and merges by stable id', () => {
  assert.throws(() => mergeDetectionRules([], { schema: 'other', rules: [] }), /not a WHOISleuth/);
  assert.throws(() => mergeDetectionRules([], { schema: 'whoisleuth.detection-rules', version: 3, rules: [] }), /newer schema/);
  const incoming = { schema: 'whoisleuth.detection-rules', version: 1, rules: [rule({ name: 'Replacement' }), rule({ id: 'rule-2' }), { name: 'invalid' }] };
  const kept = mergeDetectionRules([rule({ enabled: false })], incoming);
  assert.equal(kept.rulesKept, 1);
  assert.equal(kept.rules[0]?.enabled, false);
  assert.equal(kept.updated, 0);
  assert.equal(kept.added, 1);
  assert.equal(mergeDetectionRules([rule()], { ...incoming, rules: [rule()] }).rulesKept, 0);
  assert.throws(() => mergeDetectionRules([], { ...incoming, rules: [rule(), rule({ enabled: false })] }), /same ID/);
  const result = mergeDetectionRules([rule()], incoming, 'replace');
  assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 1, updated: 1, skipped: 1 });
  const replacement = result.rules.find((item) => item.id === 'rule-1');
  assert.ok(replacement);
  assert.equal(replacement.name, 'Replacement');
  const mixed = rule({ id: 'mixed', conditions: [rule().conditions[0], { field: 'riskScore', operator: 'at_least', value: 101 }] });
  const rejected = mergeDetectionRules([], { schema: 'whoisleuth.detection-rules', version: 1, rules: [mixed] });
  assert.deepEqual({ rules: rejected.rules, skipped: rejected.skipped }, { rules: [], skipped: 1 });
});

test('serialization, budget and export expose only normalized portable data', () => {
  const parsed = JSON.parse(serializeDetectionRuleStore([{ ...rule(), secret: 'drop' }]));
  assert.equal(parsed.version, DETECTION_RULE_SCHEMA_VERSION);
  assert.equal(parsed.rules[0].secret, undefined);
  assert.doesNotThrow(() => assertDetectionRuleStoreBudget(parsed.rules));
  const exported = buildDetectionRuleExport(parsed.rules, '2026-07-14T12:00:00Z');
  assert.equal(exported.schema, 'whoisleuth.detection-rules');
  assert.equal(exported.exportedAt, '2026-07-14T12:00:00.000Z');
  assert.match(exported.limitations, /do not alter built-in risk scores/);
});

test('reports store versions without coercion', () => {
  assert.equal(detectionRuleStoreVersion({ version: 1 }), 1);
  assert.equal(detectionRuleStoreVersion({ version: '1' }), null);
  assert.equal(detectionRuleStoreVersion(null), null);
});
