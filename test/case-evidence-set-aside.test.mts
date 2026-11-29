import assert from 'node:assert/strict';
import { test } from 'node:test';

import { caseEvidenceSetAside, caseSetAsideExplanation } from '../packages/cases/case-evidence-set-aside.mts';
import { setAsideFixture as fixture } from './case-evidence-set-aside-fixture.mts';

test('separates other support from support that repeats the set-aside source', () => {
  const result = caseEvidenceSetAside(fixture(), 'report')!;
  assert.deepEqual(result.dependentPinIds, ['feed-a', 'feed-b']);
  const byId = Object.fromEntries(result.statements.map((item) => [item.id, item]));
  assert.equal(byId.impersonation?.standing, 'other_support_remains');
  assert.equal(byId.attribution?.standing, 'dependent_support_only');
  assert.deepEqual(byId.attribution?.dependentPinIds, ['feed-a', 'feed-b']);
  assert.equal(byId.decision?.standing, 'no_support_remains');
  // A citation classified as unresolved stays unresolved rather than becoming support.
  assert.equal(byId.unclassified?.stance, 'unresolved');
  assert.equal(byId.unclassified?.standing, 'not_supporting');
});

test('reads citations stored without a stance as support, as the Case model does', () => {
  const record = fixture();
  const legacy = { ...record, assertions: [{ ...record.assertions[0]!, evidenceRelations: [], evidencePinIds: ['report'] }] };
  assert.equal(caseEvidenceSetAside(legacy, 'report')!.statements[0]?.standing, 'no_support_remains');
});

test('shared collection or source context is not treated as other support, and decisions cite rather than support', () => {
  const record = fixture();
  // The screenshot now has the same declared source as the report, with no recorded link.
  const shared = { ...record, evidencePins: record.evidencePins.map((pin) => pin.id === 'screenshot' ? { ...pin, source: 'Fixture report' } : pin),
    decisions: [{ ...record.decisions[0]!, evidencePinIds: ['report', 'screenshot'] }] } as typeof record;
  const result = caseEvidenceSetAside(shared, 'report')!;
  assert.deepEqual(result.sharedContext.map((group) => group.pinIds), [['screenshot']]);
  const byId = Object.fromEntries(result.statements.map((item) => [item.id, item]));
  assert.equal(byId.impersonation?.standing, 'shared_context_only');
  assert.deepEqual(byId.impersonation?.sharedContextPinIds, ['screenshot']);
  assert.equal(byId.decision?.standing, 'shared_context_only');
  const unrelated = caseEvidenceSetAside({ ...record, decisions: [{ ...record.decisions[0]!, evidencePinIds: ['report', 'screenshot'] }] } as typeof record, 'report')!;
  assert.equal(unrelated.statements.find((item) => item.id === 'decision')?.standing, 'other_citation_remains');
});

test('a statement citing a derived pin and a shared-context pin names both', () => {
  const record = fixture();
  // The screenshot shares only the report's declared source; feed-a is recorded as derived from the report.
  const mixed = { ...record, evidencePins: record.evidencePins.map((pin) => pin.id === 'screenshot' ? { ...pin, source: 'Fixture report' } : pin),
    decisions: [{ ...record.decisions[0]!, evidencePinIds: ['report', 'feed-a', 'screenshot'] }] } as typeof record;
  const decision = caseEvidenceSetAside(mixed, 'report')!.statements.find((item) => item.id === 'decision')!;
  assert.equal(decision.standing, 'dependent_support_only');
  assert.deepEqual(decision.dependentPinIds, ['feed-a']);
  assert.deepEqual(decision.sharedContextPinIds, ['screenshot']);
  const text = caseSetAsideExplanation(decision, (id) => `[${id}]`);
  assert.match(text, /derived from or sharing a source with the set-aside pin: \[feed-a\]/u);
  assert.match(text, /shares collection or source context with it: \[screenshot\]/u);
  assert.doesNotMatch(text, /independent(?! of the set-aside pin is not recorded)/u);
});

test('a contradicting or unresolved citation still names the remaining pins\' relationships', () => {
  const record = fixture();
  for (const stance of ['contradicts', 'unresolved'] as const) {
    const mixed = { ...record,
      evidencePins: record.evidencePins.map((pin) => pin.id === 'screenshot' ? { ...pin, source: 'Fixture report' } : pin),
      assertions: [{ ...record.assertions[0]!, evidencePinIds: ['report', 'feed-a', 'screenshot'], evidenceRelations: [
        { evidencePinId: 'report', stance }, { evidencePinId: 'feed-a', stance: 'supports' }, { evidencePinId: 'screenshot', stance: 'supports' }] }],
      decisions: [] } as typeof record;
    const statement = caseEvidenceSetAside(mixed, 'report')!.statements[0]!;
    assert.equal(statement.standing, 'not_supporting');
    const text = caseSetAsideExplanation(statement, (id) => `[${id}]`);
    assert.match(text, stance === 'contradicts' ? /contradicted it; 2 supporting pins remain/u : /recorded as unresolved/u);
    assert.match(text, /derived from or sharing a source with the set-aside pin: \[feed-a\]/u);
    assert.match(text, /shares collection or source context with it: \[screenshot\]/u);
  }
});

test('is read-only and ignores unknown pins', () => {
  const record = fixture();
  const before = JSON.stringify(record);
  caseEvidenceSetAside(record, 'report');
  assert.equal(JSON.stringify(record), before);
  assert.equal(caseEvidenceSetAside(record, 'missing'), null);
  assert.deepEqual(caseEvidenceSetAside(record, 'screenshot')!.dependentPinIds, []);
});
