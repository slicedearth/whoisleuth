import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { expect, test, isLookupEndpointUrl } from './fixtures';
import { readBrowserLocalCollection } from './helpers';
import { openSeededTimelineCase } from './case-test-fixtures';
import { RETAINED_RECHECK_DOMAIN, retainedRecheckCase, retainedRecheckJourney } from './case-recheck-retained-fixtures';

test.use({ timezoneId: 'UTC' });

test('a saved question is answered from a retained Lookup original in browser storage without collection or pinning', async ({ page }, testInfo) => {
  const collection: string[] = [];
  page.on('request', (request) => { if (isLookupEndpointUrl(request.url())) collection.push(new URL(request.url()).pathname); });
  await openSeededTimelineCase(page, RETAINED_RECHECK_DOMAIN, [await retainedRecheckCase()], CASE_SCHEMA_VERSION);
  const caseValue = async () => (await readBrowserLocalCollection(page, 'cases')).records[0]!.value;
  await retainedRecheckJourney(page, testInfo, 'browser-storage',
    async () => (await caseValue()).observedEffects.reviews.length,
    async () => (await caseValue()).evidencePins.length);
  const saved = (await caseValue()).observedEffects.reviews[0]!;
  expect([saved.source, saved.observedAt, saved.completeness, saved.evidencePinId]).toEqual(['Registry RDAP', '2026-08-10T00:00:00.000Z', 'complete', null]);
  expect(collection).toEqual([]);
});
