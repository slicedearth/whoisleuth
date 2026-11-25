import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, migrateLegacyBrowserData, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { createCase } from '../packages/cases/case-model.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';

const NOW = '2026-10-03T10:00:00.000Z';

test('Bulk review shows an exact earlier sighting before another Case is created', async ({ page }) => {
  // The hostname was retained as evidence in a campaign Case for a different domain.
  const campaign = createCase({ domain: 'campaign.example.test', title: 'Campaign review', evidencePin: {
    label: 'Retained page', value: 'A retained page observation.', source: 'Fixture capture', sourceState: 'complete',
    completeness: 'complete', observedAt: NOW, observationHostname: 'lookalike-login.example' } }, NOW);
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [campaign] } }, { destination: '/bulk' });
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await runBulkScan(page, ['lookalike-login.example', 'unseen.example']);
  await selectBulkResultView(page, 'Review');

  const cockpit = page.getByRole('region', { name: 'Review one result' });
  const sightings = cockpit.getByRole('region', { name: /^Earlier sightings of / });
  await expect(cockpit.getByRole('button', { name: 'Create case', exact: true })).toBeVisible();
  await expect(sightings).toHaveCount(1);
  await expect(sightings.getByRole('link', { name: 'Campaign review' })).toHaveAttribute('href', new RegExp(encodeURIComponent(campaign.id)));
  await expect(sightings).toContainText('evidence pin');

  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page);
  }
  await page.setViewportSize({ width: 1280, height: 844 });
  await cockpit.getByRole('button', { name: 'Next unresolved' }).click();
  await expect(sightings).toHaveCount(0);
});
