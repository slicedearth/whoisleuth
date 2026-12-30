import AxeBuilder from '@axe-core/playwright';

import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { richBulkSessionStore } from '../test/bulk-session-fixture.mts';
import { openCaseSection } from './console-navigation';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, currentBulkSessionBrowserStore, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';

const RDAP_AT = '2026-08-01T00:00:00.000Z', WHOIS_AT = '2026-08-01T00:05:00.000Z', DOMAIN = 'shop.example';
const lookup = (domain = DOMAIN) => serializeCliLookupDocument(buildCliLookupDocument(domain, classifyQuery(domain), {
  type: 'domain', query: domain, inputHostname: domain, registrableDomain: domain,
  rdap: { fetchedAt: RDAP_AT, parsed: { domain, registrar: { name: 'Example Registrar' }, nameservers: ['ns1.host.example'],
    events: [{ action: 'registration', date: '2020-01-01T10:30:00Z' }, { action: 'expiration', date: '2030-01-01T10:30:00Z' }] } },
  whois: { queriedAt: WHOIS_AT, parsed: { domainName: domain, registrar: 'Example Registrar', nameservers: ['ns1.host.example'], createdDate: '2020-01-01', expiryDate: '2031-06-01' }, chain: [] },
  diagnostics: { rdap: { status: 'success', observedAt: RDAP_AT }, whois: { status: 'complete', queriedAt: WHOIS_AT } },
}, '2026-08-01T01:00:00.000Z', 'deep'));
const file = (name: string, text: string) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });

test('a Case explains why Bulk shows another expiry date once a saved Lookup is added, and changes nothing', async ({ page }) => {
  await page.clock.setFixedTime('2026-08-05T00:00:00.000Z');
  const record = createCase({ domain: DOMAIN, source: 'lookup',
    evidence: { capturedAt: WHOIS_AT, source: 'lookup', registrar: 'Example Registrar', expiryDate: '2030-01-01', createdDate: '2020-01-01' } }, RDAP_AT);
  const session = richBulkSessionStore(2).sessions[0]!;
  Object.assign(session.results[0]!, { domain: DOMAIN, expiryDate: '2031-06-01', registrationSource: 'whois', observedAt: '2026-08-03T00:00:00.000Z', observedAtBasis: 'receipt' });
  session.domains[0] = DOMAIN;
  const requests: string[] = [];
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [record] }),
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]) }, { clearStorage: true, destination: `/cases?case=${record.id}` });
  await openCaseSection(page, 'History');
  const before = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records;
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });

  await page.getByText('Explain a registration date, registrar or nameserver difference', { exact: true }).click();
  const tool = page.getByRole('region', { name: 'Field history', exact: true }), copies = tool.locator('ol > li');
  await expect(copies).toHaveCount(2);
  await expect(copies.nth(1)).toContainText('Different value');
  await expect(copies.nth(1), 'neither copy records why').toContainText('do not record why the values differ');

  await tool.getByLabel('Add saved files', { exact: true }).setInputFiles(file('saved-lookup.json', lookup()));
  await expect(copies).toHaveCount(3);
  await copies.nth(2).getByRole('button', { name: /^Compare with this copy/u }).click();
  await expect(tool.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(copies.nth(0)).toContainText('Registry RDAP is read before WHOIS.');
  const bulk = copies.filter({ hasText: 'Bulk result' });
  await expect(bulk).toContainText('Copy 1 also holds the same day as');
  await expect(bulk).toContainText('Observation time not recorded');
  await expect(copies.filter({ hasText: 'Case checkpoint' })).toContainText('Same day, with less detail');

  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.field-history').analyze()).violations).toEqual([]);
  }

  // A file for another domain, or one that cannot be read, adds nothing.
  for (const [name, text] of [['other.json', lookup('other.example')], ['broken.json', '{']] as const) {
    await tool.getByLabel('Add saved files', { exact: true }).setInputFiles([file('saved-lookup.json', lookup()), file(name, text)]);
    await expect(tool.getByRole('alert')).toContainText(`${name}:`);
    await expect(copies).toHaveCount(3);
  }
  await tool.getByRole('button', { name: 'Remove added files', exact: true }).click();
  await expect(copies).toHaveCount(2);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before);
  expect(requests).toEqual([]);
});
