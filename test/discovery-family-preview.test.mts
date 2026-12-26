import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryFamilyPreviews, FAMILY_PREVIEW_REFERENCE } from '../frontend/src/lib/analysis/discovery-family-preview.ts';
import { generateTyposquatCandidateSet, GENERATION_PRESETS, MUTATION_FAMILY_IDS } from '../lib/typosquat-generator.mts';

test('every family has one example, and no example is a name that could be registered', () => {
  const previews = discoveryFamilyPreviews(MUTATION_FAMILY_IDS, 'qwerty');
  assert.deepEqual(previews.map(item => item.id), [...MUTATION_FAMILY_IDS]);
  for (const item of previews) {
    assert.ok(item.label);
    if (item.domain === null) assert.match(item.ending!.to, /^\.[a-z]+$/u, item.id);
    else {
      assert.match(item.domain, /\.(?:example|invalid)$/u, item.id);
      assert.notEqual(item.domain, FAMILY_PREVIEW_REFERENCE);
      assert.equal(Boolean(item.unicode), /(?:^|\.)xn--/u.test(item.domain), item.id);
    }
  }
});

test('an example is what the generator makes for that family alone', () => {
  for (const { id, domain } of discoveryFamilyPreviews(GENERATION_PRESETS.common!.mutationTypes, 'azerty')) {
    if (!domain) continue;
    const run = generateTyposquatCandidateSet(FAMILY_PREVIEW_REFERENCE, ['example', 'invalid'], { preset: 'custom', mutationTypes: [id], keyboardLayout: 'azerty', dictionaryTerms: '' });
    assert.ok(run.candidates.some(candidate => candidate.domain === domain && candidate.mutationTypes.includes(id)), id);
  }
  assert.deepEqual(discoveryFamilyPreviews([], 'qwerty'), []);
  assert.deepEqual(discoveryFamilyPreviews(['not-a-family'], 'qwerty'), []);
});
