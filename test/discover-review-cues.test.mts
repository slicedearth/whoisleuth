import assert from 'node:assert/strict';
import test from 'node:test';
import {
  discoverReviewCues,
  MAX_DISCOVER_REVIEW_CUES,
} from '../frontend/src/lib/analysis/discover-review-cues.ts';

test('builds a fixed explainable cue list from already-derived candidate evidence', () => {
  assert.deepEqual(discoverReviewCues({
    referenceMatch: 'reference',
    mixedScript: true,
    internationalized: true,
    generationPathCount: 3,
    certificateObserved: true,
  }), [
    'source or profile character match',
    'mixed writing scripts',
    'internationalised domain',
    'multiple generation paths',
    'certificate-log observation',
  ]);
});

test('names a seed comparison without changing the number of review cues', () => {
  assert.deepEqual(discoverReviewCues({
    referenceMatch: 'seed',
    mixedScript: false,
    internationalized: false,
    generationPathCount: 1,
    certificateObserved: false,
  }), ['visual match to the generation seed']);
});

test('does not create a cue from a single generation path or absent evidence', () => {
  assert.deepEqual(discoverReviewCues({
    referenceMatch: null,
    mixedScript: false,
    internationalized: false,
    generationPathCount: 1,
    certificateObserved: false,
  }), []);
  assert.equal(MAX_DISCOVER_REVIEW_CUES, 5);
});
