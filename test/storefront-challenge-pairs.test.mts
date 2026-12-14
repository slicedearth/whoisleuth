import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyStorefrontCategory, reviewStorefront, STOREFRONT_CATEGORY_OUTCOMES, STOREFRONT_FIELDS } from '../packages/investigation/storefront-review.mts';

// Each pair differs in one observation, so a classifier that ignores that observation fails one side.
const ASSET = 'a'.repeat(64), TEMPLATE_ASSET = 'b'.repeat(64);
const pairs = [
  { name: 'overlap explained by the platform versus overlap the reference lacks',
    left: [[ASSET], [ASSET], [ASSET]], right: [[ASSET], [ASSET], [TEMPLATE_ASSET]], outcomes: ['shared_template', 'distinctive_overlap'] },
  { name: 'a different value the platform also shows versus one it does not',
    left: [['card'], ['card', 'wallet'], ['card', 'wallet']], right: [['card'], ['card', 'wallet'], ['card']], outcomes: ['shared_template', 'meaningful_difference'] },
  { name: 'a reviewed candidate category versus one that was not reviewed',
    left: [['Example Store'], ['Example Store'], ['Example Store']], right: [['Example Store'], null, ['Example Store']], outcomes: ['shared_template', 'could_not_compare'] },
  { name: 'a reference that inspected the category versus one that did not',
    left: [[ASSET], [ASSET], []], right: [[ASSET], [ASSET], null], outcomes: ['distinctive_overlap', 'template_not_checked'] },
  { name: 'differing values both on the selected example versus actual overlap also on it',
    left: [['card'], ['wallet'], ['card', 'wallet']], right: [['card'], ['card', 'wallet'], ['card', 'wallet']], outcomes: ['differences_on_example', 'shared_template'] },
  { name: 'a value only one reviewed side recorded, on the selected example, versus a candidate that was not reviewed',
    left: [['card'], [], ['card']], right: [['card'], null, ['card']], outcomes: ['differences_on_example', 'could_not_compare'] },
  { name: 'a one-sided value on the selected example versus one the example does not show',
    left: [['card'], [], ['card']], right: [['card'], [], []], outcomes: ['differences_on_example', 'meaningful_difference'] },
  { name: 'values recorded on both sides versus none recorded on either side',
    left: [['card'], ['card'], ['card']], right: [[], [], ['card']], outcomes: ['shared_template', 'could_not_compare'] },
] as const;

for (const pair of pairs) {
  test(`challenge pair: ${pair.name}`, () => {
    const [left, right] = [pair.left, pair.right].map(([official, candidate, reference]) => classifyStorefrontCategory(official, candidate, reference));
    assert.deepEqual([left!.outcome, right!.outcome], pair.outcomes);
    assert.notEqual(left!.outcome, right!.outcome);
  });
}

test('classification keeps every underlying value and never treats missing evidence as a difference or a template', () => {
  const mixed = classifyStorefrontCategory(['Example Store', 'Official Outlet'], ['Example Store', 'Example Discounts'], ['Example Store']);
  assert.equal(mixed.outcome, 'meaningful_difference');
  assert.deepEqual(mixed.templateShared, ['Example Store']);
  assert.deepEqual(mixed.unexplainedDifferences, ['Example Discounts', 'Official Outlet']);
  const copied = classifyStorefrontCategory([ASSET, TEMPLATE_ASSET], [ASSET, TEMPLATE_ASSET, 'c'.repeat(64)], [TEMPLATE_ASSET, 'c'.repeat(64)]);
  assert.deepEqual([copied.outcome, copied.distinctiveShared, copied.explainedDifferences], ['distinctive_overlap', [ASSET], ['c'.repeat(64)]]);
  for (const [official, candidate] of [[null, [ASSET]], [[ASSET], null], [null, null]] as const) {
    const unknown = classifyStorefrontCategory(official, candidate, [ASSET]);
    assert.equal(unknown.outcome, 'could_not_compare');
    assert.deepEqual([unknown.shared, unknown.differing, unknown.templateShared], [[], [], null]);
  }
  // Nothing shared is never labelled shared, even when the example shows every differing value.
  const disjoint = classifyStorefrontCategory(['card'], ['wallet'], ['card', 'wallet']);
  assert.deepEqual([disjoint.outcome, disjoint.shared, disjoint.templateShared, disjoint.explainedDifferences], ['differences_on_example', [], [], ['wallet', 'card']]);
  assert.match(STOREFRONT_CATEGORY_OUTCOMES[disjoint.outcome], /selected example/u);
  // Only the official side recorded a value: the same outcome, and its label claims nothing about the other side.
  const oneSided = classifyStorefrontCategory(['card'], [], ['card']);
  assert.deepEqual([oneSided.outcome, oneSided.shared, oneSided.differing, oneSided.explainedDifferences], ['differences_on_example', [], ['card'], ['card']]);
  assert.doesNotMatch(STOREFRONT_CATEGORY_OUTCOMES.differences_on_example, /\bboth\b|shared/iu);
  // A reviewed side with no values is distinct from a side that was not reviewed.
  assert.deepEqual([classifyStorefrontCategory(['card'], null, ['card']).reason, classifyStorefrontCategory([], [], ['card']).reason], ['candidate_not_reviewed', 'no_values']);
  const unchecked = classifyStorefrontCategory([ASSET], [ASSET]);
  assert.deepEqual([unchecked.outcome, unchecked.reason, unchecked.shared], ['template_not_checked', 'no_reference', [ASSET]]);
});

test('the retained storefront report is unchanged by display classification', () => {
  const observation = (hostname: string, assetHashes: string[] | null) => ({ hostname, observedAt: '2026-08-01T00:00:00.000Z', source: 'Analyst capture',
    ...Object.fromEntries(STOREFRONT_FIELDS.map(field => [field.id, []])), assetHashes });
  const input = { official: observation('official.example', [ASSET]), candidate: observation('candidate.example', [ASSET]), authorisedComparator: true,
    resellerStatus: 'unknown', resellerSource: null, reference: observation('reference.example', [ASSET]) };
  const before = reviewStorefront(structuredClone(input), '2026-08-02T00:00:00.000Z');
  classifyStorefrontCategory(input.official.assetHashes, input.candidate.assetHashes, input.reference.assetHashes);
  assert.deepEqual(reviewStorefront(input, '2026-08-02T00:00:00.000Z'), before);
  assert.deepEqual(Object.keys(before).sort(), ['kind', 'limitations', 'nextSteps', 'observations', 'reviewedAt', 'schema', 'state', 'summary', 'title', 'version']);
});
