import assert from 'node:assert/strict';
import { test } from 'node:test';

import { caseResponseScopeReview } from '../packages/cases/case-response-scope.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { SCOPE_FIXTURE_TIME as NOW, responseScopeFixture as fixture } from './case-response-scope-fixture.mts';

test('removing an advert leaves its landing page, and says which other request covers it', () => {
  const { record, page, advertOnly, domainWide } = fixture();
  const review = caseResponseScopeReview(record, advertOnly)!;
  assert.deepEqual(review.unaddressed.map((item) => item.url), [page.url]);
  assert.deepEqual(review.unaddressed[0]?.otherActionIds, [domainWide]);
  assert.equal(review.broaderThanEvidence, false);
  assert.deepEqual(review.concerns, []);
});

test('a whole-domain request is broader than the page evidence and names retained collateral concerns only', () => {
  const { record, advert, domainWide } = fixture();
  const unknown = caseResponseScopeReview(record, domainWide)!;
  assert.equal(unknown.broaderThanEvidence, true);
  assert.deepEqual(unknown.unaddressed.map((item) => item.url), [advert.url]);
  // No retained snapshot: the mail effect is unknown, not absent.
  assert.equal(unknown.concerns.find((item) => item.id.startsWith('mail'))?.id, 'mail_unknown');
  assert.deepEqual(unknown.concerns.find((item) => item.id === 'other_hostnames')?.hostnames, ['mail.scope.example.test']);

  const snapshot = { ...record.evidenceHistory[0], capturedAt: NOW, hasMx: true } as CaseRecord['evidenceHistory'][number];
  const withMail = { ...record, evidenceHistory: [snapshot] } as CaseRecord;
  assert.equal(caseResponseScopeReview(withMail, domainWide)!.concerns[0]?.id, 'mail_observed');
  const noMail = { ...record, evidenceHistory: [{ ...snapshot, hasMx: false }] } as CaseRecord;
  assert.equal(caseResponseScopeReview(noMail, domainWide)!.concerns.some((item) => item.id.startsWith('mail')), false);
  assert.equal(caseResponseScopeReview(record, 'missing'), null);
});
