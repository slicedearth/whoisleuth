import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { boundingBox, expandLookupFamilies, expectCentredStatusMarks, expectNoHorizontalOverflow, lookupDomainIdentity, migrateLegacyBrowserData, openLookupOverviewReviews, openLookupOptionalSources, openLookupOptions, readBrowserLocalCollection, useTheme } from './helpers';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../frontend/src/lib/analysis/evidence-export';
import {
  THREAT_INTELLIGENCE_CONTRACT_VERSION,
  THREAT_INTELLIGENCE_SCHEMA,
} from '../lib/threat-intelligence-types.mts';
import { BRAND_PROFILE_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { RISK_MODEL_VERSION } from '../packages/analysis/risk-scoring.mts';
import { INVESTIGATION_CAPSULE_VERSION, LOOKUP_INVESTIGATION_BRIEF_VERSION } from '../packages/contracts/investigation-portability.mts';
import { buildRegistryInsights } from '../lib/registry-insights.mts';
import { CONFUSABLE_MAPPING_VERSION } from '../lib/idn-confusables.mts';
import { GENERATED_CONFUSABLE_SOURCE as CONFUSABLE_MAPPING_SOURCE } from '../lib/generated/unicode-confusables.mts';
import { parseRdap } from '../lib/rdap.mts';
import { REGISTRAR_REPORTING_ROUTE_CATALOGUE } from '../packages/investigation/registrar-reporting-routes.mts';
import { buildRegistrarStanding } from '../lib/registrar-standing.mts';
import { inspectInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { decryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { verifyOfflineInvestigationPackage } from '../cli/investigation-package-review.mts';

const packageVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

// Valid suffix and registry scenarios use injected API responses; invalid
// inputs are rejected locally. No registry, WHOIS or DNS service is contacted.
// The routing-pivot scenario needs a public address to exercise its admission
// policy; documentation ranges are deliberately ineligible for those links.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('whoisleuth:lookup-presentation:v1', JSON.stringify({
      version: 1,
      density: 'standard',
      task: 'general',
    }));
  });
  await page.goto('/lookup');
});

test('long registration comparisons retain complete source values and a usable review link', async ({ page }, testInfo) => {
  const nameservers = (prefix: string) => Array.from({ length: 8 }, (_, index) => (
    `${prefix}-${index}.${'n'.repeat(50)}.example.test`
  ));
  const registryNames = nameservers('registry');
  const whoisNames = nameservers('whois');
  let requests = 0;
  await page.route('**/api/lookup?*', async (route) => {
    requests += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      query: 'example.test', type: 'domain', registrableDomain: 'example.test',
      rdap: { parsed: { domain: 'EXAMPLE.TEST', nameservers: registryNames } },
      whois: { parsed: { domainName: 'EXAMPLE.TEST', nameservers: whoisNames, contactsByRole: {} }, chain: [] },
      availability: { state: 'registered', domain: 'example.test' },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
    }) });
  });
  await page.locator('#query').fill('example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await openLookupOverviewReviews(page);
  const review = page.locator('.next-action[data-action-id="review-priority-conflict"]');
  await expect(review).toBeVisible();
  await expect(review).toHaveAttribute('data-contributing-fact-ids', 'lookup-decision:registry-whois-name-servers');
  await review.focus();
  await review.press('Enter');
  await expect(page).toHaveURL(/#registry$/u);
  const comparison = page.locator('details.comparison');
  await expect(comparison).toBeVisible();
  await expect(comparison).toHaveAttribute('open', '');
  const row = comparison.getByRole('row').filter({
    has: page.getByRole('rowheader').filter({ hasText: /^Name servers$/u }),
  });
  await expect(row).toHaveCount(1);
  for (const name of [...registryNames, ...whoisNames]) await expect(row).toContainText(name);
  const summary = comparison.locator(':scope > summary');
  await summary.focus();
  await summary.press('Enter');
  await expect(row).toBeHidden();
  await summary.press('Enter');
  await expect(row).toBeVisible();
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      await expectNoHorizontalOverflow(page);
      await expect(row.getByRole('cell').filter({ hasText: registryNames.at(-1)! })).toBeVisible();
      await expect(row.getByRole('cell').filter({ hasText: whoisNames.at(-1)! })).toBeVisible();
      await row.getByRole('rowheader').scrollIntoViewIfNeeded();
      await expect(row.getByRole('rowheader')).toBeInViewport();
      const textGeometry = await row.evaluate((element) => {
        const lines = (selector: string) => {
          const cell = element.querySelector(selector);
          if (!cell) throw new Error(`Required comparison content is missing: ${selector}`);
          const range = document.createRange();
          range.selectNodeContents(cell);
          return range.getClientRects().length;
        };
        const source = element.querySelector('td');
        if (!source) throw new Error('The first publication cell is missing.');
        const range = document.createRange();
        range.selectNodeContents(source);
        return { fieldLines: lines('th'), badgeLines: lines('.chip'),
          publicationTextWidth: range.getBoundingClientRect().width, publicationCellWidth: source.getBoundingClientRect().width };
      });
      expect(textGeometry.fieldLines).toBeLessThanOrEqual(2);
      expect(textGeometry.badgeLines).toBe(1);
      if (viewport.width <= 390) {
        expect(textGeometry.publicationTextWidth).toBeGreaterThan(textGeometry.publicationCellWidth * 0.7);
      }
      if (viewport.width === 320 || viewport.width === 1280) {
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`long-registration-${viewport.width}-${theme}.png`) }); }
      }
    }
  }
  expect(requests).toBe(1);
});

test('an open question sits under the fact it concerns and returns there after its evidence is read', async ({ page }) => {
  const domain = 'question.invalid';
  await page.route('**/api/lookup?*', route => route.fulfill({ json: {
    query: domain, type: 'domain', registrableDomain: domain, observedAt: '2026-10-03T10:00:00.000Z',
    rdap: { parsed: { domain, registrar: { name: 'Example Registrar One' }, createdDate: '2026-10-04', expiryDate: '2027-10-04', nameservers: ['ns1.example.test', 'ns2.example.test'] } },
    whois: { parsed: { domainName: domain, registrar: 'Example Registrar Two', nameservers: ['ns1.example.test', 'ns2.example.test'], contactsByRole: {} }, chain: [] },
    availability: { state: 'registered', domain },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
  } }));
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/lookup');
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    const facts = page.getByRole('region', { name: 'Key facts', exact: true });
    const registrar = facts.locator('[data-fact-id="registration.registrar"]');
    const question = registrar.getByText('Why do Registry RDAP and WHOIS differ?');
    await expect(question).toBeVisible();
    // The nameservers agree, so that fact has nothing to ask.
    await expect(facts.locator('[data-fact-id="registration.nameservers"]')).not.toContainText('differ?');
    const link = registrar.getByRole('link', { name: 'Compare the sources', exact: true });
    await link.focus();
    await link.press('Enter');
    await expect(page).toHaveURL(/#registry$/u);
    await expect(page.locator('#registry')).toBeInViewport();
    const back = page.getByRole('button', { name: 'Back to question', exact: true });
    await back.click();
    await expect(link).toBeFocused();
    await expect(question).toBeInViewport();
    await expectNoHorizontalOverflow(page);
  }
});

test('lifecycle explanations preserve supplied values and missing provenance across lookup replacement', async ({ page }, testInfo) => {
  const requests: string[] = [];
  const parsed = parseRdap('domain', { objectClassName: 'domain', ldhName: 'example.test',
    events: [{ eventAction: 'registration', eventDate: '2024-03-14T01:00:00+10:00' },
      { eventAction: 'expiration', eventDate: '2027-03-14T01:00:00+10:00' },
      { eventAction: 'registrar expiration', eventDate: '2026-03-14T01:00:00+10:00' }] });
  await page.route('**/api/lookup?*', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    requests.push(domain);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      query: domain, type: 'domain', registrableDomain: domain,
      rdap: { parsed: domain === 'example.test' ? parsed : {} },
      whois: { parsed: domain === 'example.test' ? { createdDate: '03.04.2024', domainName: domain } : {}, chain: [] },
      availability: { state: 'registered', domain },
      diagnostics: { rdap: { status: 'success' }, whois: { status: domain === 'example.test' ? 'partial' : 'disabled' }, availability: { status: 'complete' } },
    }) });
  });
  const copies: string[] = [];
  let rejectCopy = false;
  await page.exposeFunction('recordDateCopy', (value: string) => {
    if (rejectCopy) throw new Error('private clipboard failure');
    copies.push(value);
  });
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: (value: string) => (window as unknown as { recordDateCopy(value: string): Promise<void> }).recordDateCopy(value),
  } }));
  const casesBefore = await readBrowserLocalCollection(page, 'cases');
  await page.locator('#query').fill('example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const explanation = page.locator('.date-explanation');
  await explanation.locator(':scope > summary').focus(); await explanation.locator(':scope > summary').press('Enter');
  const registry = explanation.getByRole('region', { name: 'Registry RDAP date explanation', exact: true });
  const whois = explanation.getByRole('region', { name: 'WHOIS date explanation', exact: true });
  await expect(registry).toContainText('The current parser reproduces the supplied ISO companion.');
  await expect(whois).toContainText('No usable ISO companion was supplied');
  await expect(whois).toContainText('2024-04-03T00:00:00.000Z');
  await expect(explanation.getByRole('region', { name: 'Registrar RDAP date explanation', exact: true })).toContainText('Publication: not collected');
  const sourceCopy = registry.getByRole('button', { name: /^(?:Copy|Copied) Registry RDAP parsed\.lifecycle\.createdDate source text$/u });
  await sourceCopy.focus(); await sourceCopy.press('Enter');
  await expect.poll(() => copies).toEqual(['2024-03-14T01:00:00+10:00']);
  await expect(sourceCopy).toBeFocused();
  rejectCopy = true;
  await registry.getByRole('button', { name: 'Copy Registry RDAP parsed.lifecycle.createdDate ISO companion', exact: true }).click();
  await expect(registry.locator('.copy-fallback')).toHaveText('2024-03-13T15:00:00.000Z');
  await expect(explanation).not.toContainText('private clipboard failure');
  await whois.getByText('Selection and provenance', { exact: true }).click();
  await expect(whois).toContainText('does not identify the selected WHOIS hop or line');
  await expect(whois).toContainText('Publication state: partial');
  await expect(explanation).toContainText('date-only value becomes midnight for comparison');
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    await sourceCopy.focus(); await expect(sourceCopy).toBeInViewport(); await expectNoHorizontalOverflow(page);
    await explanation.getByRole('combobox', { name: 'Lifecycle date' }).evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    expect((await new AxeBuilder({ page }).include('.date-explanation').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`registry-date-${width}-${theme}.png`) });
  }
  await explanation.getByLabel('Lifecycle date').selectOption('expiryDate');
  await expect(registry.locator('dt', { hasText: 'Registry expiry event' }).locator('+ dd')).toContainText('2027-03-14T01:00:00+10:00');
  await expect(registry.locator('dt', { hasText: 'Registrar registration expiration event' }).locator('+ dd')).toContainText('2026-03-14T01:00:00+10:00');
  await expect(whois).not.toContainText('Registrar registration expiration event');
  await explanation.getByLabel('Lifecycle date').selectOption('createdDate');
  expect(requests).toEqual(['example.test']);
  await page.locator('#query').fill('replacement.test'); await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  if (!(await explanation.evaluate(element => (element as HTMLDetailsElement).open))) await explanation.locator(':scope > summary').click();
  await expect(explanation).not.toContainText('2024-03-14T01:00:00+10:00');
  await expect(whois).toContainText('Publication: disabled');
  await expect(explanation.getByRole('button')).toHaveCount(0);
  expect(requests).toEqual(['example.test', 'replacement.test']);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(casesBefore);
});

test('registry interpretation retains late lifecycle evidence and role-scoped disclosure', async ({ page }, testInfo) => {
  const parsed = parseRdap('domain', {
    objectClassName: 'domain', ldhName: 'example.test',
    status: [...Array.from({ length: 98 }, (_, index) => `status-${index}`), 'pending delete', 'pending restore'],
    entities: [{ roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'Published Contact']]] }],
    redacted: [{ name: { description: 'Technical Email' }, method: 'removal' }],
    events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z', eventActor: 'x'.repeat(161) }],
  });
  expect(parsed).not.toBeNull();
  expect(parsed?.statuses).toHaveLength(100);
  expect(parsed?.eventsTruncated).toBe(true);
  const insights = buildRegistryInsights({ rdapParsed: parsed, rdapStatus: 'success' });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({
      query: 'example.test', type: 'domain', registrableDomain: 'example.test',
      rdap: { parsed }, whois: { parsed: {}, chain: [] }, registryInsights: insights,
      availability: { state: 'registered', domain: 'example.test' },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }),
  }));
  await page.locator('#query').fill('example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const interpretation = page.locator('details.registry-insights');
  await interpretation.locator(':scope > summary').click();
  await expect(interpretation.locator('summary').first()).toContainText('Restoration pending');
  await expect(interpretation.locator('.acquisition-path')).toContainText(/current registrant.*sponsoring registrar/isu);
  await expect(interpretation.getByText('Redemption: unavailable · pending delete: observed', { exact: true })).toBeVisible();
  await expect(interpretation.getByText('RDAP: public · WHOIS: unavailable', { exact: true })).toBeVisible();
  await expect(interpretation.locator('.raw-statuses code')).toHaveCount(40);
  await expect(interpretation.getByText(/40 of 100 distinct statuses/u)).toBeVisible();
  await interpretation.locator('.publication-quality > summary').click();
  await expect(interpretation.getByText('The normalised event inventory contains omitted or rejected fields.', { exact: true })).toBeVisible();
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      await expectNoHorizontalOverflow(page);
      const disclosure = interpretation.getByText('RDAP: public · WHOIS: unavailable', { exact: true });
      await disclosure.scrollIntoViewIfNeeded();
      await expect(disclosure).toBeInViewport();
      if (viewport.width === 320) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`registry-interpretation-${theme}.png`) }); }
    }
  }
});

test('bounded RDAP contact roles and repeated channels render in Lookup', async ({ page }) => {
  const generatedAt = '2026-07-13T03:05:00.000Z';
  await page.clock.setFixedTime('2026-07-13T03:00:00.000Z');
  const rdapParsed = {
    domain: 'EXAMPLE.COM', handle: 'DOMAIN-1', statuses: ['active'], nameservers: ['NS1.EXAMPLE.COM'],
    nameserverDetails: [{ name: 'NS1.EXAMPLE.COM', addresses: ['192.0.2.10'] }],
    dsData: [{ keyTag: 12345, algorithm: 13, digestType: 2, digest: 'ABCDEF' }],
    objectClassName: 'domain', language: 'en', conformance: ['rdap_level_0', 'redacted_0'],
    lifecycle: { databaseUpdatedDate: '2026-07-13T03:04:05.000Z' },
    serverTruncated: true,
    serverTruncationReasons: ['object truncated due to authorization'],
    redactions: [{ name: 'Registrant Email', method: 'removal', reason: 'Server Policy', prePath: '$.entities[0]' }],
    variants: [{ relation: ['registered'], idnTable: 'Example table', variantNames: [{ unicodeName: 'éxample.com' }] }],
    entitiesByRole: {
      registrant: [{
        handle: 'CONTACT-1', name: 'Example Contact', organizations: ['Example Org'],
        emails: ['first@example.com', 'second@example.com'], phones: ['+61 1', '+61 2'],
        addresses: ['1 Main St', '2 Branch St'], publicIds: [], links: [],
      }],
      abuse: [{
        handle: 'ABUSE-1', name: null, organizations: [], emails: ['abuse@example.com'],
        phones: [], addresses: [], publicIds: [], links: [],
      }],
    },
  };
  const partialRegistryInsights = buildRegistryInsights({
    rdapParsed,
    rdapStatus: 'success',
    whoisParsed: {},
    whoisStatus: 'partial',
  });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'example.com', type: 'domain', registrableDomain: 'example.com',
      generatedAt,
      observedAt: '2026-07-13T03:04:30.000Z',
      availability: { state: 'registered', confidence: 'high', domain: 'example.com' },
      rdap: {
        upstreamStatus: 200,
        fetchedAt: '2026-07-13T03:04:05.000Z',
        rdapServer: 'https://rdap.example/domain/example.com',
        attempts: [
          { outcome: 'rate_limited', selected: false },
          { outcome: 'success', selected: true },
        ],
        parsed: rdapParsed,
      },
      whois: { parsed: {}, chain: [] },
      registryInsights: partialRegistryInsights,
      diagnostics: {
        rdap: { status: 'success', attempts: [{ outcome: 'rate_limited' }, { outcome: 'success' }] },
        whois: { status: 'partial' }, availability: { status: 'complete' },
      },
    }),
  }));

  await page.locator('#query').fill('example.com');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const registryInsightsDetails = page.locator('details.registry-insights');
  await registryInsightsDetails.locator(':scope > summary').click();
  await expect(registryInsightsDetails.getByText('Redemption: unavailable · pending delete: unavailable')).toBeVisible();
  await expect(registryInsightsDetails.getByText('Client lock state unavailable · Server lock state unavailable')).toBeVisible();
  const rdapSection = page.locator('.sources > details').first();
  await expect(rdapSection).not.toHaveAttribute('open', '');
  const publishedContacts = rdapSection.getByText('Published contacts · 2 roles', { exact: true });
  await expect(publishedContacts).toHaveCount(1);
  await expect(publishedContacts).toBeHidden();
  await rdapSection.locator(':scope > summary').click();
  await expect(rdapSection).toHaveAttribute('open', '');
  await expect(publishedContacts).toBeVisible();
  const contactInventory = rdapSection.locator('details.contact-inventory');
  const contactSummary = contactInventory.locator(':scope > summary');
  await expect(contactSummary).toBeVisible();
  await contactSummary.dispatchEvent('click');
  await expect(contactInventory).toHaveAttribute('open', '');
  await expect(rdapSection.getByText('rdap_level_0, redacted_0', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText(/Registrant Email · removal · Server Policy/)).toBeVisible();
  await expect(rdapSection.getByText(/registered, Example table: éxample.com/)).toBeVisible();
  await expect(rdapSection.getByText('12345 13 2 ABCDEF', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText('NS1.EXAMPLE.COM: 192.0.2.10', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText(/Server-declared partial response/)).toBeVisible();
  await expect(rdapSection.getByText(/object truncated due to authorization/)).toBeVisible();
  await expect(rdapSection.locator('time[datetime="2026-07-13T03:04:05.000Z"]')).toBeVisible();
  await expect(page.getByText('Email: first@example.com, second@example.com')).toBeVisible();
  await expect(page.getByText('Phone: +61 1, +61 2')).toBeVisible();
  await expect(page.getByText('Email: abuse@example.com')).toBeVisible();
  await expect(page.getByText(/attempts: rate limited → success/)).toBeVisible();
  await page.locator('details.detailed-assessment > summary').click();
  const capsule = page.locator('details.capsule');
  await expect(capsule.getByText('Portable investigation capsule')).toBeVisible();
  await capsule.locator(':scope > summary').click();
  await expect(capsule.getByRole('button', { name: 'Download capsule' })).toBeEnabled();
  await expect(capsule.getByRole('checkbox', { name: /Include 0 analyst decision and assertion records/u })).toBeDisabled();
  const capsuleDownloadPromise = page.waitForEvent('download');
  await capsule.getByRole('button', { name: 'Download capsule' }).click();
  const capsuleDownload = await capsuleDownloadPromise;
  const capsulePath = await capsuleDownload.path();
  expect(capsulePath).not.toBeNull();
  const capsuleArtifact = JSON.parse(await readFile(capsulePath!, 'utf8'));
  expect(capsuleArtifact.schemaVersion).toBe(INVESTIGATION_CAPSULE_VERSION);
  expect.soft(capsuleArtifact.generatedAt).toBe(generatedAt);
  expect.soft(capsuleArtifact.investigationBrief.generatedAt).toBe(generatedAt);
  expect(capsuleArtifact.investigationBrief.schemaVersion).toBe(LOOKUP_INVESTIGATION_BRIEF_VERSION);
  expect(capsuleArtifact.sourceContracts.find((item: { id: string }) => item.id === 'investigation-brief')?.version).toBe(LOOKUP_INVESTIGATION_BRIEF_VERSION);
  const capsuleFacts = capsuleArtifact.investigationBrief.decisionFacts;
  expect(capsuleFacts.total).toBe(capsuleFacts.displayed + capsuleFacts.omitted);
  expect(capsuleFacts.facts).toHaveLength(capsuleFacts.displayed);
  expect(capsuleFacts.total).toBeGreaterThan(0);
  expect(capsuleArtifact.investigationBrief).not.toHaveProperty('verifiedFacts');
  const packageDownloadPromise = page.waitForEvent('download');
  await capsule.getByRole('button', { name: 'Download evidence package', exact: true }).click();
  const packageDownload = await packageDownloadPromise;
  const packageBytes = Buffer.concat(await (await packageDownload.createReadStream()).toArray());
  const packageReview = await inspectInvestigationPackage(packageBytes);
  expect.soft(packageReview.manifest.generatedAt).toBe(generatedAt);
  expect.soft(packageReview.manifest.steps).toMatchObject([{ occurredAt: generatedAt }, { occurredAt: generatedAt }]);
  const packagedCapsule = JSON.parse(new TextDecoder().decode(packageReview.contents.get('artifact-1')));
  expect.soft(packagedCapsule.generatedAt).toBe(generatedAt);
  expect(packageReview.identityVerified).toBe(true);
  expect(packageReview.links).toEqual([{ capsuleEntryId: 'artifact-1', sourceEntryId: 'artifact-2', state: 'linked' }]);
  const sourceFile = JSON.parse(new TextDecoder().decode(packageReview.contents.get('artifact-2')));
  expect(sourceFile.schemaVersion).toBe(LOOKUP_EVIDENCE_SCHEMA_VERSION);
  expect(sourceFile.generatedAt).toBe(generatedAt);
  expect(sourceFile.query.submitted).toBe(capsuleArtifact.target.value);
  expect((await verifyOfflineInvestigationPackage(packageBytes)).state).toBe('verified');
  const packagePassphrase = 'capsule package fixture passphrase';
  await capsule.getByRole('checkbox', { name: 'Encrypt package download', exact: true }).check();
  await capsule.getByLabel('Package passphrase', { exact: true }).fill(packagePassphrase);
  await capsule.getByLabel('Confirm package passphrase', { exact: true }).fill('different capsule fixture passphrase');
  await capsule.getByRole('button', { name: 'Download evidence package', exact: true }).click();
  await expect(capsule.getByRole('alert')).toContainText('passphrases do not match');
  await expect(capsule.getByLabel('Package passphrase', { exact: true })).toHaveValue(packagePassphrase);
  await capsule.getByLabel('Confirm package passphrase', { exact: true }).fill(packagePassphrase);
  const encryptedDownloadPromise = page.waitForEvent('download');
  await capsule.getByRole('button', { name: 'Download evidence package', exact: true }).click();
  const encryptedDownload = await encryptedDownloadPromise;
  expect(encryptedDownload.suggestedFilename()).toMatch(/\.wlep$/u);
  const encryptedBytes = Buffer.concat(await (await encryptedDownload.createReadStream()).toArray());
  const encryptedReview = (await decryptInvestigationPackage(encryptedBytes, packagePassphrase)).review;
  expect.soft(encryptedReview.manifest.generatedAt).toBe(generatedAt);
  expect(encryptedReview.links).toEqual(packageReview.links);
  expect(encryptedReview.contents.get('artifact-2')).toEqual(packageReview.contents.get('artifact-2'));
  expect((await verifyOfflineInvestigationPackage(encryptedBytes, packagePassphrase)).checks.authenticatedEncryption).toBe('verified');
  await expect(capsule.getByLabel('Package passphrase', { exact: true })).toHaveValue('');
  const comparison = page.locator('.comparison');
  await expect(comparison.getByText(/0 source-only · 0 redacted · 4 not comparable/)).toBeVisible();
  await comparison.locator('summary').click();
  const nameservers = comparison.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Name servers' }) });
  await expect(nameservers.getByText('RDAP and WHOIS incomplete', { exact: true })).toBeVisible();
  await expect(nameservers.getByText('Not observed (partial source)', { exact: true })).toBeVisible();

  const disclosurePlanner = page.locator('details.disclosure-planner');
  await expect(disclosurePlanner).not.toHaveAttribute('open', '');
  await disclosurePlanner.locator(':scope > summary').click();
  await expect(disclosurePlanner.getByText(/1 structured redaction declaration observed/)).toBeVisible();
  await expect(disclosurePlanner.getByRole('button', { name: 'Export review packet' })).toBeDisabled();
  await disclosurePlanner.getByLabel('Request purpose').selectOption('cybersecurity-investigation');
  await disclosurePlanner.getByLabel('Analyst justification').fill('The selected contact is necessary to review a documented domain impersonation incident.');
  await disclosurePlanner.getByLabel('Registrant email').check();
  await disclosurePlanner.getByLabel(/Available public registration evidence/).check();
  await disclosurePlanner.getByLabel(/Every requested field is necessary/).check();
  await disclosurePlanner.getByLabel(/Privacy and rights impacts/).check();
  await disclosurePlanner.getByLabel(/Current service instructions/).check();
  await disclosurePlanner.getByLabel(/current nonpublic gTLD service scope/).check();
  await disclosurePlanner.getByLabel(/Current registrar participation/).check();
  await disclosurePlanner.getByLabel(/Requester identity, authority/).check();
  await expect(disclosurePlanner.getByText('review cautions')).toBeVisible();
  await expect(disclosurePlanner.getByRole('button', { name: 'Export review packet' })).toBeEnabled();
  const disclosureDownload = page.waitForEvent('download');
  await disclosurePlanner.getByRole('button', { name: 'Export review packet' }).click();
  const disclosureFile = await disclosureDownload;
  const packet = JSON.parse(await readFile(await disclosureFile.path(), 'utf8'));
  expect(packet.generatedAt).toBe(generatedAt);
  expect(packet.observedEvidence.observedAt).toBe('2026-07-13T03:04:05.000Z');
  await expect(disclosurePlanner.getByRole('link', { name: 'Review current service information' })).toHaveAttribute('href', 'https://www.icann.org/rdrs-en/');

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('registrar standing keeps accreditation and official compliance evidence separate', async ({ page }) => {
  const lookupOrigin = new URL(page.url()).origin;
  const thirdPartyRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== lookupOrigin && !['data:', 'blob:'].includes(url.protocol)) {
      thirdPartyRequests.push(request.url());
    }
  });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'standing.example',
      type: 'domain',
      inputHostname: 'standing.example',
      registrableDomain: 'standing.example',
      isSubdomain: false,
      availability: { state: 'registered', confidence: 'high', domain: 'standing.example' },
      registrarStanding: {
        schema: 'whoisleuth.registrar-standing',
        version: 1,
        ianaId: '999',
        accreditation: {
          state: 'accredited',
          sourceUrl: 'https://www.iana.org/assignments/registrar-ids/registrar-ids-1.csv',
          observedAt: '2026-09-03T06:51:00.000Z',
          sourceHealth: 'current',
        },
        compliance: {
          state: 'matching_actions',
          sourceUrl: 'https://www.icann.org/compliance/notices',
          reviewedAt: '2026-09-03T06:51:00.000Z',
          catalogueYear: 2026,
          sourceHealth: 'current',
          actions: [{
            noticeId: 'notice-999',
            type: 'termination',
            issuedOn: '2026-08-27',
            sourceUrl: 'https://www.icann.org/uploads/compliance_notice/attachment/999/notice.pdf',
            indexOutcome: null,
          }],
          truncated: false,
        },
        assessment: {
          state: 'notice_present',
          label: 'Official termination notice found',
          detail: 'The reviewed IANA catalogue records the registrar as accredited while the current-year ICANN index contains a termination notice. Review the notice dates, scope and current outcome.',
        },
        limitations: [
          'Registrar standing describes the provider, not whether this domain is malicious.',
          'The notice catalogue is not a complete historical enforcement record.',
        ],
        nextActions: [
          'Open the official notice and verify its dates, scope, and current outcome before acting.',
          'Recheck the registrar IANA ID and domain transfer status during follow-up.',
        ],
      },
      rdap: {
        upstreamStatus: 200,
        rdapServer: 'https://rdap.example/domain/standing.example',
        parsed: {
          domain: 'STANDING.EXAMPLE',
          registrar: { name: 'Example Registrar' },
          registrarIanaId: '999',
          entitiesByRole: {},
        },
      },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        version: 7,
        rdap: { status: 'success' },
        whois: { status: 'partial' },
        availability: { status: 'complete' },
      },
    }),
  }));

  await page.locator('#query').fill('standing.example');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);

  const standing = page.locator('section.registrar-standing');
  await expect(standing).toBeVisible();
  await expect(standing.getByRole('heading', { name: 'Registrar standing' })).toBeVisible();
  await expect(standing.getByText('Official termination notice found', { exact: true })).toBeVisible();
  await expect(standing.getByText('accredited', { exact: true })).toBeVisible();
  await expect(standing.getByText('matching actions', { exact: true })).toBeVisible();
  await expect(standing.getByText('IANA ID 999 · source current', { exact: true })).toBeVisible();
  await expect(standing.getByText('1 matching 2026 action · source current', { exact: true })).toBeVisible();
  const ianaLink = standing.getByRole('link', { name: /Open IANA registrar catalogue/u });
  const indexLink = standing.getByRole('link', { name: /Open ICANN notice index/u });
  const noticeLink = standing.getByRole('link', { name: /Open notice/u });
  await expect(ianaLink).toHaveAttribute('href', 'https://www.iana.org/assignments/registrar-ids/registrar-ids-1.csv');
  await expect(indexLink).toHaveAttribute('href', 'https://www.icann.org/compliance/notices');
  await expect(noticeLink).toHaveAttribute('href', 'https://www.icann.org/uploads/compliance_notice/attachment/999/notice.pdf');
  for (const link of [ianaLink, indexLink, noticeLink]) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }

  const reviewSteps = standing.locator('details.standing-follow-up');
  await reviewSteps.locator(':scope > summary').focus();
  await reviewSteps.locator(':scope > summary').press('Enter');
  await expect(reviewSteps).toHaveAttribute('open', '');
  await expect(reviewSteps.getByText(/Recheck the registrar IANA ID/u)).toBeVisible();
  const sourceLimits = standing.locator('details.standing-scope');
  await sourceLimits.locator(':scope > summary').click();
  await expect(sourceLimits.getByText(/not whether this domain is malicious/u)).toBeVisible();

  expect(thirdPartyRequests).toEqual([]);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
});

test('deep Lookup presents registrar and observed network RDAP as separate sources', async ({ page }) => {
  test.slow();
  const lookupOrigin = new URL(page.url()).origin;
  const thirdPartyRequests: string[] = [];
  page.on('request', (request) => {
    const requestUrl = new URL(request.url());
    if (requestUrl.origin !== lookupOrigin && !['data:', 'blob:'].includes(requestUrl.protocol)) {
      thirdPartyRequests.push(request.url());
    }
  });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'registrar-source.example', type: 'domain', registrableDomain: 'registrar-source.example',
      availability: { state: 'registered', confidence: 'high', domain: 'registrar-source.example' },
      networkContext: {
        contextVersion: 1, version: 1, status: 'success', observedAt: '2026-07-14T01:02:04.000Z',
        scanMode: 'deep', source: 'ip_rdap', durationMs: 22, complete: true, truncated: false,
        limitations: ['The selected address may represent shared edge infrastructure.'],
        diagnostics: { requestCount: 1, addressSource: 'tls_connection', httpStatus: 200, cidrCount: 1 },
        detail: 'The selected public endpoint address was mapped to its separately attributed IP RDAP registration.',
        endpoint: { address: '93.184.216.34', family: 4, selectedFrom: 'tls_connection' },
        rdap: {
          endpoint: 'https://network.example/rdap/ip/93.184.216.34/with-a-deliberately-long-provenance-segment-for-wrapping',
          transportSecurity: 'https', httpStatus: 200, fetchedAt: '2026-07-14T01:02:04.000Z',
          attempts: [],
        },
        network: {
          handle: 'NET-EXAMPLE', name: 'Example edge network', holder: 'Example network holder',
          cidrs: ['93.184.216.0/24'], startAddress: '93.184.216.0', endAddress: '93.184.216.255',
          country: 'AU', networkType: 'ALLOCATED', databaseUpdatedAt: '2026-07-13T00:00:00.000Z',
        },
        abuseRouting: [{
          kind: 'network_hosting', channel: 'email', contact: 'abuse@network.example',
          source: 'IP RDAP abuse entity',
          rdapEndpoint: 'https://network.example/rdap/ip/93.184.216.34/',
          observedAt: '2026-07-14T01:02:04.000Z',
          selectedAddress: '93.184.216.34', selectedFrom: 'tls_connection',
          complete: true, truncated: false,
          limitations: [
            'The route is published for the registered network of one observed endpoint address.',
            'Network registration does not prove hosting responsibility.',
          ],
        }],
      },
      rdap: {
        upstreamStatus: 200,
        rdapServer: 'https://registry.example/domain/registrar-source.example',
        fetchedAt: '2026-07-14T01:02:03.000Z',
        parsed: {
          domain: 'REGISTRAR-SOURCE.EXAMPLE', handle: 'registry-object-handle',
          registrar: { name: 'Example Registrar' }, registrarIanaId: '999',
          lifecycle: { createdDate: '2025-01-01T00:00:00Z', expiryDate: '2030-01-01T00:00:00Z' },
          dnssec: 'signed', statuses: ['clientTransferProhibited'],
          nameservers: ['NS2.REGISTRAR-SOURCE.EXAMPLE.', 'ns1.registrar-source.example'], entitiesByRole: {},
        },
        registrarRdap: {
          status: 'success', detail: null,
          endpoint: 'https://registrar.example/very/long/path/domain/registrar-source.example',
          transportSecurity: 'https', upstreamStatus: 200, fetchedAt: '2026-07-14T01:02:03.000Z',
          parsed: {
            objectClassName: 'domain', domain: 'registrar-source.example', handle: 'registrar-object-handle',
            registrar: { name: 'EXAMPLE REGISTRAR' }, registrarIanaId: '999',
            lifecycle: { createdDate: '2025-01-01', expiryDate: '2031-01-01' },
            dnssec: 'secure', statuses: ['transfer prohibited'],
            nameservers: ['NS1.REGISTRAR-SOURCE.EXAMPLE.', 'ns2.registrar-source.example'],
            entitiesByRole: {
              abuse: [{ name: 'Registrar abuse desk', organizations: [], emails: ['abuse@registrar.example'], phones: [], addresses: [], publicIds: [], links: [] }],
            },
          },
        },
      },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        version: 7,
        rdap: { status: 'success', registrar: { status: 'success' } },
        whois: { status: 'partial' }, availability: { status: 'complete' },
      },
    }),
  }));

  await page.locator('#query').fill('registrar-source.example');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('.local-nav a[href="#web-evidence"]')).toBeVisible();
  await expandLookupFamilies(page);

  const registrationSummary = page.locator('.family-summary').filter({ has: page.getByRole('button', { name: 'Collapse details: All registration source pairs evidence', exact: true }) });
  await expect(registrationSummary).toHaveCount(1);
  await expect(registrationSummary).toContainText('7 equivalent');
  await expect(registrationSummary).toContainText('1 conflict');

  const evidenceQuality = page.locator('#evidence-quality');
  await evidenceQuality.locator(':scope > details').first().locator(':scope > summary').click();
  for (const [id, timestamp] of [
    ['rdap', '2026-07-14T01:02:03.000Z'],
    ['registrar-rdap', '2026-07-14T01:02:03.000Z'],
    ['network-context', '2026-07-14T01:02:04.000Z'],
  ] as const) {
    const row = evidenceQuality.locator(`[data-evidence-id="${id}"]`);
    await expect(row).toHaveCount(1);
    const expectedTime = timestamp === '2026-07-14T01:02:04.000Z' ? /14 Jul(?:y)? 2026, 01:02:04 UTC/u : /14 Jul(?:y)? 2026, 01:02:03 UTC/u;
    await expect(row.locator('.observed')).toContainText(expectedTime);
  }
  for (const id of ['whois', 'http', 'tls']) {
    const row = evidenceQuality.locator(`[data-evidence-id="${id}"]`);
    await expect(row).toHaveCount(1);
    await expect(row.locator('.observed')).toContainText('Observation time unavailable');
    await expect(row.locator('.observed')).toContainText('Freshness unknown');
  }

  const agreementMatrix = page.locator('.agreement-matrix');
  await expect(agreementMatrix.locator('title').filter({
    hasText: 'Registry object ID, Registry RDAP ↔ WHOIS, Registry RDAP: source state value',
  })).toHaveCount(1);
  await expect(agreementMatrix.locator('title').filter({
    hasText: 'Registry object ID, Registry RDAP ↔ WHOIS, WHOIS: source state incomplete',
  })).toHaveCount(1);
  await expect(agreementMatrix.locator('title').filter({
    hasText: 'Registry object ID, Registry RDAP ↔ Registrar RDAP',
  })).toHaveCount(0);
  const exactAgreement = agreementMatrix.getByRole('table', { name: 'Exact pairwise registration publication comparisons' });
  await expect(exactAgreement.getByRole('row', { name: /Registry object ID Registry RDAP ↔ WHOIS/u })).toContainText('Source state value');
  await expect(exactAgreement.getByRole('row', { name: /Registry object ID Registry RDAP ↔ WHOIS/u })).toContainText('Source state incomplete');
  await expect(agreementMatrix.locator('title').filter({ hasText: 'Expires, Registry RDAP ↔ WHOIS' })).toHaveCount(2);
  await expect(agreementMatrix.locator('title').filter({ hasText: 'Expires, Registry RDAP ↔ Registrar RDAP' })).toHaveCount(2);
  const whoisExpiryLane = exactAgreement.getByRole('row', { name: /Expires Registry RDAP ↔ WHOIS/u });
  const registrarExpiryLane = exactAgreement.getByRole('row', { name: /Expires Registry RDAP ↔ Registrar RDAP/u });
  await expect(whoisExpiryLane).toContainText('2030-01-01T00:00:00Z');
  await expect(whoisExpiryLane).toContainText('Not observed (partial source)');
  await expect(whoisExpiryLane.getByText('value', { exact: true })).toHaveCount(1);
  await expect(whoisExpiryLane.getByText('incomplete', { exact: true })).toHaveCount(1);
  await expect(registrarExpiryLane).toContainText('2030-01-01T00:00:00Z');
  await expect(registrarExpiryLane).toContainText('2031-01-01');
  await expect(registrarExpiryLane.getByText('value', { exact: true })).toHaveCount(2);
  await expect(registrarExpiryLane.getByText('conflict', { exact: true })).toHaveCount(1);
  const observedPlotMarker = agreementMatrix.locator('.agreement-node.state-observed rect').first();
  await expect(observedPlotMarker).toBeVisible();
  const observedLegendMarker = agreementMatrix.locator('.matrix-legend .state-observed span');
  await expect(observedLegendMarker).toBeVisible();

  await page.getByRole('tab', { name: /^Relationships/ }).click();
  const analystPivots = page.locator('details.analyst-pivots');
  await expect(analystPivots).not.toHaveAttribute('open', '');
  await expect(analystPivots.getByText('External evidence pivots', { exact: true })).toBeVisible();
  await expect(analystPivots.getByText('Compare registration data', { exact: true })).toBeHidden();
  const pivotsSummary = analystPivots.locator(':scope > summary');
  await expectCentredStatusMarks(pivotsSummary);
  await pivotsSummary.click();
  await expect(analystPivots.getByText(/does not contact these destinations/i)).toBeVisible();
  await expect(analystPivots.getByRole('link', { name: /Open ICANN Lookup/u })).toHaveAttribute(
    'href',
    'https://lookup.icann.org/en/lookup?name=registrar-source.example',
  );
  await expect(analystPivots.getByRole('link', { name: /Open IANA Root Zone Database/u })).toHaveAttribute(
    'href',
    'https://www.iana.org/domains/root/db/example.html',
  );
  await expect(analystPivots.getByRole('link', { name: /Open RIPEstat/u })).toHaveAttribute(
    'href',
    'https://stat.ripe.net/app/launchpad/93.184.216.0%2F24',
  );
  const pivotLinks = await analystPivots.getByRole('link').all();
  expect(pivotLinks).toHaveLength(6);
  for (const link of pivotLinks) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  expect(thirdPartyRequests).toEqual([]);

  const section = page.locator('details.registrar-rdap');
  await expect(section).not.toHaveAttribute('open', '');
  const summary = section.locator(':scope > summary');
  await expect(summary.getByRole('heading', { name: 'Registrar RDAP' })).toBeVisible();
  await expect(summary.locator('.evidence-summary-detail')).toHaveText('Separately attributed sponsoring-registrar publication');
  await expect(summary.locator('.evidence-status')).toHaveText('success');
  await summary.focus();
  await summary.press('Enter');
  await expect(section).toHaveAttribute('open', '');
  await expect(section.getByText(/Published by the sponsoring registrar's RDAP service, not the registry/)).toBeVisible();
  const comparison = section.locator('.publication-comparison');
  await expect(comparison.getByText(/1 conflicts · 0 source-only · 0 redacted · 0 unavailable\/incomplete · 7 equivalent/)).toBeVisible();
  await expect(comparison.getByRole('note')).toContainText(/confirm the renewal deadline with the registrar/i);
  await expect(comparison.getByRole('row', { name: /Expires/ })).toContainText('2030-01-01T00:00:00Z');
  await expect(comparison.getByRole('row', { name: /Expires/ })).toContainText('2031-01-01');
  await expect(comparison.getByRole('row', { name: /Expires/ })).toContainText('Conflict');
  await expect(comparison.getByRole('row', { name: /Statuses/ })).toContainText('Equivalent');
  await expect(comparison.getByText('Registry object ID', { exact: true })).toHaveCount(0);
  await expect(section.getByText('REGISTRAR-SOURCE.EXAMPLE', { exact: true })).toBeVisible();
  await section.getByText('Published contacts · 1 role').click();
  await expect(section.getByText('Email: abuse@registrar.example')).toBeVisible();

  const web = page.locator('#web-evidence');
  const network = web.locator('.network-context');
  await expect(network).toHaveCount(1);
  await expect(page.locator('#registry .network-context')).toHaveCount(0);
  await expect(web.locator('.family-summary .description')).not.toContainText('Observed network context');
  await page.getByRole('tablist', { name: 'Relationship and history view' })
    .getByRole('tab', { name: /^Evidence/ }).click();
  const networkSource = page.getByRole('list', { name: 'Evidence item status' }).locator('a[href="#evidence-network"]');
  await expect(networkSource).toHaveCount(1);
  await page.getByRole('group', { name: 'Reading layout' }).getByRole('button', { name: 'One section', exact: true }).click();
  await expect(page.locator('#evidence-network')).toBeHidden();
  await page.locator('.local-nav a[href="#relationships-history"]').click();
  await page.getByRole('tablist', { name: 'Relationship and history view' })
    .getByRole('tab', { name: /^Evidence/ }).click();
  await networkSource.focus();
  await networkSource.press('Enter');
  await expect(page).toHaveURL(/#evidence-network$/);
  await expect(page.locator('#evidence-network')).toBeInViewport();
  await page.locator('.local-nav a[href="#overview"]').click();
  await expect(page.locator('#evidence-network')).toBeHidden();
  await page.evaluate(() => { window.location.hash = '#evidence-network-context'; });
  await expect(page).toHaveURL(/#evidence-network$/);
  await expect(page.locator('#evidence-network')).toBeInViewport();
  await expect(network).not.toHaveAttribute('open', '');
  await expect(network.getByRole('heading', { name: 'Observed network context' })).toBeVisible();
  await expect(network.getByText('93.184.216.34', { exact: true })).toBeHidden();
  await network.locator(':scope > summary').click();
  await expect(network.getByText('93.184.216.34', { exact: true })).toBeVisible();
  await expect(network.getByText('TLS connection', { exact: true })).toBeVisible();
  await expect(network.getByText('Example network holder', { exact: true })).toBeVisible();
  await expect(network.getByText('93.184.216.0/24', { exact: true })).toBeVisible();
  await expect(network.getByText(/Shared services and location-dependent DNS mean the address may not be the origin/i)).toBeVisible();
  await network.getByText('IP RDAP source', { exact: true }).click();
  await expect(network.getByText(/deliberately-long-provenance-segment-for-wrapping/)).toBeVisible();
  await expandLookupFamilies(page);
  const responseRoutes = page.locator('.response');
  await expect(responseRoutes.locator('.response-actions').getByText('Observed endpoint network-registration contact', { exact: true })).toBeVisible();
  await expect(responseRoutes.getByText('abuse@network.example', { exact: true })).toBeVisible();
  const networkRoute = responseRoutes.locator('.response-actions article').filter({ hasText: 'abuse@network.example' });
  await networkRoute.locator('.route-notes > summary').click();
  await expect(responseRoutes.getByText(/does not prove hosting responsibility/i)).toBeVisible();
  // Routes can be recorded only once a Case exists, so no record action is offered yet.
  await expect(responseRoutes.getByRole('button', { name: 'Copy destination' }).first()).toBeVisible();
  await expect(responseRoutes.getByRole('button', { name: 'Record in case' })).toHaveCount(0);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByRole('button', { name: 'Export evidence JSON' }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const exported = JSON.parse(await readFile(downloadPath!, 'utf8'));
  expect(exported.schemaVersion).toBe(LOOKUP_EVIDENCE_SCHEMA_VERSION);
  expect(exported.application).toEqual({
    name: 'WHOISleuth',
    version: packageVersion,
    projectUrl: 'https://github.com/slicedearth/whoisleuth',
  });
  expect(exported.analysis.registrarPublicationComparison.counts.conflict).toBe(1);
  expect(exported.analysis.registrarPublicationComparison.counts.equivalent).toBe(6);
  expect(exported.sources.network.endpoint.address).toBe('93.184.216.34');
  expect(exported.sources.network.network.holder).toBe('Example network holder');
  expect(JSON.stringify(exported)).not.toContain('registrar-object-handle');
  expect(JSON.stringify(exported)).not.toContain('abuse@registrar.example');
  expect(JSON.stringify(exported)).not.toContain('abuse@network.example');
  expect(JSON.stringify(exported)).not.toContain('stat.ripe.net');

  const reportDownloadPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByRole('button', { name: 'Download report' }).click();
  const reportDownload = await reportDownloadPromise;
  expect(reportDownload.suggestedFilename()).toMatch(
    /^whoisleuth-lookup-report-registrar-source\.example-.+\.md$/,
  );
  const reportPath = await reportDownload.path();
  expect(reportPath).not.toBeNull();
  const report = await readFile(reportPath!, 'utf8');
  expect(report).toContain('# Lookup evidence report');
  expect(report).toContain('### Registrar RDAP');
  expect(report).not.toContain('abuse@network.example');
  expect(report).toContain('## Registry / registrar RDAP comparison');
  expect(report).toContain('Example network holder');
  expect(report).toContain('Risk score:');
  expect(report).toContain('## Canonical Decision Facts');
  expect(report).toContain('whoisleuth\\.lookup\\-readable\\-report v3');
  expect(report).toMatch(/\*\*Fact counts:\*\* \d+ of \d+ included; \d+ omitted\./u);
  expect(report).toContain(`Generated with WHOISleuth ${packageVersion}`);

  const briefDownloadPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByRole('button', { name: 'Download brief' }).click();
  const briefDownload = await briefDownloadPromise;
  const briefPath = await briefDownload.path();
  expect(briefPath).not.toBeNull();
  const brief = await readFile(briefPath!, 'utf8');
  expect(brief).toContain('## Canonical Decision Facts');
  expect(brief).toMatch(/Displaying \d+ of \d+ canonical Decision Facts; \d+ omitted/u);
  expect(brief).toContain('**Fact ID:**');

  const reportWithoutFooterPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByLabel('Include generator footer').uncheck();
  await page.getByRole('button', { name: 'Download report' }).click();
  const reportWithoutFooter = await reportWithoutFooterPromise;
  const reportWithoutFooterPath = await reportWithoutFooter.path();
  expect(reportWithoutFooterPath).not.toBeNull();
  const reportWithoutFooterText = await readFile(reportWithoutFooterPath!, 'utf8');
  expect(reportWithoutFooterText).toContain(`**Generator:** WHOISleuth ${packageVersion.replaceAll('.', '\\.')}`);
  expect(reportWithoutFooterText).not.toContain('Generated with WHOISleuth');
  expect(reportWithoutFooterText).toContain('## Canonical Decision Facts');
  expect(report).toContain('heuristic review priority');
  expect(report).not.toContain('registrar-object-handle');
  expect(report).not.toContain('abuse@registrar.example');
  expect(report).not.toContain('stat.ripe.net');

  await page.setViewportSize({ width: 360, height: 780 });
  const equivalentBadge = agreementMatrix.locator(".lane-cards li[data-comparison-state='equivalent'] .lane-status").first();
  const registrarEquivalentBadge = comparison.locator('.chip.good').first();
  await expect(equivalentBadge).toBeVisible();
  await expect(registrarEquivalentBadge).toBeVisible();
  expect(await equivalentBadge.evaluate((element) => getComputedStyle(element).color)).toBe(
    await registrarEquivalentBadge.evaluate((element) => getComputedStyle(element).color),
  );
  await expectNoHorizontalOverflow(page);

  await openLookupOptions(page);
  await page.getByRole('button', { name: 'Analyst question', exact: true }).click();
  await page.getByLabel('Analyst question').selectOption('acquisition');
  await page.getByRole('button', { name: 'Create case' }).click();
  const checkpoint = page.locator('.checkpoint');
  await expect(checkpoint.getByRole('heading', { name: 'Retain selected normalised facts' })).toBeVisible();
  await checkpoint.getByRole('checkbox', { name: /Registrar/u }).check();
  await checkpoint.getByRole('checkbox', { name: /Registration statuses/u }).check();
  await checkpoint.getByRole('button', { name: 'Save 2 checkpoint facts' }).click();
  await expect(page.locator('.case-status')).toContainText('Saved 2 analyst-selected checkpoint facts');
  await checkpoint.getByText(/Compare with latest saved checkpoint/u).click();
  await expect(checkpoint).toContainText('equal');
  await checkpoint.getByRole('checkbox', { name: /Plan an acquisition transition/u }).check();
  await checkpoint.getByRole('checkbox', { name: /Registrar/u }).check();
  await checkpoint.getByRole('checkbox', { name: /Registration statuses/u }).check();
  await checkpoint.getByLabel('Transition expectation for Registration statuses').selectOption('change');
  await checkpoint.getByRole('button', { name: 'Save 2 checkpoint facts' }).click();
  await expect(page.locator('.case-status')).toContainText('with a reviewed transition plan');
  await expect(checkpoint.getByRole('heading', { name: 'Reviewed transition plan' })).toBeVisible();
  const transition = checkpoint.getByRole('region', { name: 'Reviewed transition plan' });
  await expect(transition.locator('article[data-state="indeterminate"]')).toHaveCount(2);
  await expect(transition.locator('article')).toHaveCount(2);
  await expect(transition.getByText('A transition requires a source observation strictly later than the pinned observation.')).toHaveCount(2);
  await expectNoHorizontalOverflow(page);
});

test('field checkpoints retain the supplying publication and reject an unknown observation time', async ({ page }, testInfo) => {
  const observedAt = '2026-09-01T01:02:03.000Z';
  let dated = true;
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      ...lookupDomainIdentity('checkpoint-source.invalid'),
      availability: { state: 'registered', confidence: 'high', domain: 'checkpoint-source.invalid' },
      rdap: { upstreamStatus: 200, fetchedAt: observedAt, parsed: { domain: 'checkpoint-source.invalid', statuses: ['active'] } },
      whois: { parsed: { domainName: 'checkpoint-source.invalid', registrar: 'Fallback Registrar' }, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial', complete: false, queriedAt: dated ? observedAt : null }, availability: { status: 'complete' } },
    }),
  }));
  await page.goto('/lookup?task=acquisition');
  await page.locator('#query').fill('checkpoint-source.invalid');
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  await page.locator('.case-card').getByRole('button', { name: 'Create case' }).click();
  const checkpoint = page.locator('.checkpoint');
  const registrar = checkpoint.getByRole('checkbox', { name: /^Registrar /u });
  await expect(registrar).toBeEnabled();
  await expect(registrar).toHaveAccessibleName(/WHOIS · partial · partial/u);
  await registrar.check();
  await checkpoint.getByRole('button', { name: 'Save 1 checkpoint fact', exact: true }).click();
  await expect(page.locator('.case-status')).toContainText('Saved 1 analyst-selected checkpoint fact');
  await expect(checkpoint.locator('summary', { hasText: 'Compare with latest saved checkpoint' })).toHaveText('Compare with latest saved checkpoint 1 fact');
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(stored.records[0]!.value.evidencePins).toEqual([expect.objectContaining({
    field: 'registration.registrar', source: 'WHOIS', observedAt, completeness: 'partial', value: 'Fallback Registrar',
  })]);

  dated = false;
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  await expect(registrar).toBeDisabled();
  await expect(registrar).toHaveAccessibleName(/Observation time unavailable/u);
  await expect(checkpoint.getByRole('checkbox', { name: /^Registration statuses /u })).toBeEnabled();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
    await page.setViewportSize({ width: 320, height: 700 });
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) { await checkpoint.screenshot({ path: testInfo.outputPath(`checkpoint-${theme}.png`) }); }
  }
});

for (const { reason, width, theme, fetchedAt } of [
  { reason: 'rejected timestamp', width: 320, theme: 'dark', fetchedAt: null },
  { reason: 'truncated notices', width: 1280, theme: 'light', fetchedAt: '2026-07-14T01:02:03.000Z' },
] as const) {
  test(`partial registrar RDAP keeps its comparison and published contacts: ${reason}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await useTheme(page, theme);
    const domain = 'partial-registrar.example';
    const registrar = { status: 'partial', fetchedAt, timeStatus: fetchedAt ? 'accepted' : 'rejected' };
    await page.route('**/api/lookup?*', route => route.fulfill({ json: {
      query: domain, type: 'domain', registrableDomain: domain, generatedAt: '2026-07-14T01:02:04.000Z',
      availability: { state: 'registered', confidence: 'high', domain },
      rdap: {
        upstreamStatus: 200, parsed: { domain, entitiesByRole: {} },
        registrarRdap: {
          status: registrar.status, fetchedAt, upstreamStatus: 200, endpoint: 'https://registrar.example/',
          parsed: {
            domain, objectClassName: 'domain', noticesTruncated: fetchedAt !== null,
            entitiesByRole: { abuse: [{ name: 'Registrar abuse desk', emails: ['abuse@registrar.example'] }] },
          },
        },
      },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        version: 7, rdap: { status: 'success', registrar },
        whois: { status: 'partial' }, availability: { status: 'complete' },
      },
    } }));
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup' }).click();
    await expandLookupFamilies(page);
    const section = page.locator('details.registrar-rdap');
    const summary = section.locator(':scope > summary');
    await expect(summary.locator('.evidence-status')).toHaveText('partial');
    await summary.press('Enter');
    await expect(section.locator('.publication-comparison table')).toBeVisible();
    const provenance = section.locator('.registrar-provenance');
    await expect(provenance).toContainText('HTTP 200');
    if (fetchedAt) await expect(provenance).toContainText('Fetched');
    else await expect(provenance).not.toContainText('Fetched');
    await section.getByText('Published contacts · 1 role').click();
    await expect(section.getByText('Email: abuse@registrar.example')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}

test('registrar RDAP unsupported and error states remain neutral source rows', async ({ page }) => {
  for (const state of [
    { status: 'unsupported', detail: 'The registry did not publish a registrar RDAP link for this domain.' },
    { status: 'error', detail: 'The registrar RDAP request failed.' },
  ]) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route('**/api/lookup?*', async (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: `${state.status}.example`, type: 'domain', registrableDomain: `${state.status}.example`,
        availability: { state: 'registered', confidence: 'high', domain: `${state.status}.example` },
        rdap: {
          upstreamStatus: 200, parsed: { domain: `${state.status}.example`, entitiesByRole: {} },
          registrarRdap: { ...state, endpoint: null, upstreamStatus: null, fetchedAt: null },
        },
        whois: { parsed: {}, chain: [] },
        diagnostics: { version: 4, rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
      }),
    }));
    await page.locator('#query').fill(`${state.status}.example`);
    await page.getByRole('button', { name: 'Run lookup' }).click();
    await expandLookupFamilies(page);
    await expect(page.getByRole('heading', { name: `${state.status}.example`, exact: true })).toBeVisible();
    const section = page.locator('details.registrar-rdap');
    const summary = section.locator(':scope > summary');
    await expect(summary).toBeVisible();
    await summary.focus();
    await summary.press('Enter');
    await expect(section).toHaveAttribute('open', '');
    await expect(section.getByText(state.detail, { exact: true })).toBeVisible();
    const agreementMatrix = page.locator('.agreement-matrix');
    const unavailablePlotMarker = agreementMatrix.locator('.agreement-node.state-unavailable circle').first();
    await expect(unavailablePlotMarker).toBeVisible();
    expect(await unavailablePlotMarker.evaluate((element) => getComputedStyle(element).strokeDasharray)).not.toBe('none');
    const unavailableLegendMarker = agreementMatrix.locator('.matrix-legend .state-unavailable span');
    await expect(unavailableLegendMarker).toBeVisible();
    expect(await unavailableLegendMarker.evaluate((element) => getComputedStyle(element).borderStyle)).toBe('dotted');
    if (state.status === 'unsupported') {
      const sourceDiagnostics = page.getByRole('group', { name: 'Source diagnostics' });
      const unsupportedStatus = sourceDiagnostics.locator('article').filter({ hasText: 'registrar RDAP' }).locator(':scope > strong');
      const registrationValue = page.locator('.summaries article').filter({ hasText: 'Registration' }).first().locator(':scope > strong');
      await expect(unsupportedStatus).toHaveText('unsupported');
      expect(await unsupportedStatus.evaluate((element) => getComputedStyle(element).color)).toBe(
        await registrationValue.evaluate((element) => getComputedStyle(element).color),
      );
    }
    await page.setViewportSize({ width: 360, height: 780 });
    const unavailableBadge = agreementMatrix.locator(".lane-cards li[data-comparison-state*='unavailable'] .lane-status").first();
    await expect(unavailableBadge).toBeVisible();
    expect(await unavailableBadge.evaluate((element) => getComputedStyle(element).borderStyle)).toBe('dotted');
    expect(await unavailableLegendMarker.evaluate((element) => getComputedStyle(element).borderStyle)).toBe('dotted');
    const notCollectedLegendMarker = agreementMatrix.locator('.matrix-legend .state-not_collected span');
    await expect(notCollectedLegendMarker).toBeVisible();
    expect(await notCollectedLegendMarker.evaluate((element) => getComputedStyle(element).borderStyle)).toBe('dotted');
    await page.unroute('**/api/lookup?*');
  }
});

test('registry access constraints remain neutral, explicit, and mobile-safe', async ({ page }, testInfo) => {
  test.slow();
  await page.route('**/api/lookup?*', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q') || '';
    const suffix = query === 'mismatch.dev'
      ? 'gt'
      : query.endsWith('.unknown')
      ? 'unknown'
      : query.endsWith('.vn')
      ? 'vn'
      : query.endsWith('.ch')
        ? 'ch'
        : query.endsWith('.gt')
          ? 'gt'
          : query.endsWith('.dev') ? 'dev' : 'es';
    const isEs = suffix === 'es';
    const isCh = suffix === 'ch';
    const isDev = suffix === 'dev';
    const failed = query === 'transport.dev';
    const whoisState = failed ? 'error' : isEs || isCh ? 'skipped' : 'unsupported';
    const newlyPublished = query === 'new-service.gt';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query, type: 'domain', registrableDomain: query,
        availability: { state: newlyPublished ? 'registered' : 'unknown', confidence: newlyPublished ? 'high' : 'low', domain: query, detail: newlyPublished ? 'The discovered registry returned this domain.' : 'Registry sources were inconclusive.' },
        rdap: failed ? { error: 'Fixture RDAP discovery failed.' } : isDev || newlyPublished
          ? { parsed: { domain: query } }
          : { status: 'unsupported', detail: 'No RDAP service is listed for this target in the IANA bootstrap.' },
        whois: failed ? { error: 'Fixture WHOIS transport failed.', chain: [] } : {
          status: whoisState, chain: [], detail: whoisState === 'skipped'
            ? 'WHOIS collection requires registry permission; no socket was opened.'
            : 'IANA publishes no domain WHOIS service for this suffix; no socket was opened.',
        },
        diagnostics: {
          version: 5,
          registryAccess: {
            suffix, coverageState: 'access_documented',
            whoisAccessProfile: isEs
              ? 'source-ip-authorization-required'
              : isCh ? 'registry-policy-restricted' : 'no-iana-service',
            rdapAccessProfile: isDev ? 'iana-bootstrap' : 'no-iana-service', authority: 'context_only',
            ...(isEs
              ? { officialLookupUrl: 'https://www.dominios.es/es' }
              : isCh
                ? { officialLookupUrl: 'https://www.nic.ch/whois/' }
                : suffix === 'vn'
                  ? { officialLookupUrl: 'https://whois.vnnic.vn/' }
                  : suffix === 'gt'
                    ? { officialLookupUrl: 'https://unrelated.invalid/not-the-registry' }
                    : {}),
            limitation: isEs
              ? 'The registry WHOIS service requires advance source-IP authorisation. A failed or unavailable query is not evidence that the domain is unregistered.'
              : isCh
                ? 'The registry may restrict ordinary port-43 clients and direct them to its official lookup. Its non-standard-port Domain Check is not integrated, and IANA publishes no RDAP service. Missing registry data is not evidence that the domain is unregistered.'
                : isDev
                  ? 'IANA publishes an RDAP bootstrap service but no domain WHOIS referral for this suffix. Missing WHOIS data is contextual only and is not evidence that the domain is unregistered.'
                  : 'IANA publishes no domain WHOIS or RDAP service for this suffix. The official browser lookup is not integrated, and missing registry data is not evidence that the domain is unregistered.',
          },
          rdap: { status: failed ? 'error' : isDev || newlyPublished ? 'success' : 'unsupported' }, whois: { status: whoisState }, availability: { status: 'complete' },
        },
      }),
    });
  });

  await page.locator('#query').fill('example.es');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const notice = page.getByRole('region', { name: '.ES collection constraints' });
  await expect(notice.getByText('Restricted access')).toBeVisible();
  await expect(notice.getByText('Source-IP authorisation required')).toBeVisible();
  await expect(notice.getByText(/does not decide registration, availability, safety, or maliciousness/i)).toBeVisible();
  const rdapSource = page.locator('.sources > details').filter({ has: page.locator('summary').filter({ hasText: /^RDAP structured data$/u }) });
  const whoisSource = page.locator('.sources > details').filter({ has: page.locator('summary').filter({ hasText: /^WHOIS structured data$/u }) });
  const openSource = async (source: typeof rdapSource) => {
    await expect(source).toHaveCount(1);
    if (!(await source.evaluate(element => (element as HTMLDetailsElement).open))) await source.locator(':scope > summary').click();
  };
  await openSource(whoisSource);
  await expect(whoisSource).toContainText('requires registry permission; no socket was opened');
  await expect(whoisSource.locator('.source-error')).toHaveCount(0);

  await page.locator('#query').fill('example.ch');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const chNotice = page.getByRole('region', { name: '.CH collection constraints' });
  await expect(chNotice.getByText('Restricted access')).toBeVisible();
  await expect(chNotice.getByText('Registry policy restricted')).toBeVisible();
  await expect(chNotice.getByText('No service in retained catalogue')).toBeVisible();

  await page.locator('#query').fill('example.vn');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const vnNotice = page.getByRole('region', { name: '.VN collection constraints' });
  await expect(vnNotice.getByText('Catalogue profile', { exact: true })).toBeVisible();
  await expect(vnNotice.getByText('No service published by IANA', { exact: true })).toBeVisible();
  await expect(vnNotice.getByText('No service in retained catalogue')).toBeVisible();
  await expect(vnNotice.getByText(/official browser lookup is not integrated/i)).toBeVisible();
  await expect(vnNotice.getByRole('link', { name: /Open official .VN registry lookup/ })).toHaveAttribute('href', 'https://whois.vnnic.vn/');

  await page.locator('#query').fill('example.gt');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const gtNotice = page.getByRole('region', { name: '.GT collection constraints' });
  const gtLookup = gtNotice.getByRole('link', { name: /Open official .GT registry lookup/ });
  await expect(gtLookup).toHaveAttribute('href', 'https://www.gt/sitio/');
  await expect(gtLookup).toHaveAttribute('target', '_blank');
  await expect(gtLookup).toHaveAttribute('rel', /\bnoreferrer\b/);
  await expect(gtNotice.getByText(/domain is not added to this link/i)).toBeVisible();
  await openSource(rdapSource); await openSource(whoisSource);
  await expect(rdapSource).toContainText('No RDAP service is listed');
  await expect(whoisSource).toContainText('IANA publishes no domain WHOIS service');
  await expect(page.locator('.sources .source-error')).toHaveCount(0);

  await page.locator('#query').fill('example.dev');
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/u }).click();
  await page.locator('#console-navigation').getByRole('link', { name: /^Lookup/u }).click();
  await expandLookupFamilies(page);
  await expect(page.getByRole('region', { name: '.GT collection constraints' })
    .getByRole('link', { name: /Open official .GT registry lookup/ })).toHaveAttribute('href', 'https://www.gt/sitio/');

  await page.locator('#query').fill('mismatch.dev');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  await expect(page.getByRole('region', { name: '.GT collection constraints' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open official .* registry lookup/ })).toHaveCount(0);

  await page.locator('#query').fill('example.unknown');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const unknownNotice = page.getByRole('region', { name: '.UNKNOWN collection constraints' });
  await expect(unknownNotice.getByRole('link', { name: /official .* registry lookup/i })).toHaveCount(0);

  await page.locator('#query').fill('example.dev');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const devNotice = page.getByRole('region', { name: '.DEV collection constraints' });
  await expect(devNotice.getByText('IANA bootstrap discovery')).toBeVisible();
  await expect(devNotice.getByText(/Current RDAP discovery may differ from this retained profile/u)).toBeVisible();
  await expect(devNotice).toHaveClass(/expected/);
  await openSource(whoisSource);
  await expect(whoisSource).toContainText('no socket was opened');
  await expect(whoisSource.locator('dl')).toHaveCount(0);
  await expect(page.locator('.sources .source-error')).toHaveCount(0);
  const whoisDiagnostic = page.getByRole('group', { name: 'Source diagnostics' }).locator('article').filter({ hasText: /^whois\b/iu });
  await expect(whoisDiagnostic.locator(':scope > strong')).toHaveText('unsupported');
  await whoisDiagnostic.getByText('Inspect source route').click();
  await expect(whoisDiagnostic).toContainText('not a failed lookup or a domain-absence finding');
  await expect(page.locator('details.comparison > summary')).toContainText('not comparable');
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    if (width === 320) {
      const badges = page.locator('.agreement-matrix .lane-cards li[data-comparison-state="whois_unavailable"] .lane-status');
      await expect(badges).not.toHaveCount(0);
      for (const badge of await badges.all()) {
        await expect(badge).toBeVisible();
        await expect(badge).toHaveText('WHOIS not supported');
      }
    }
    await whoisSource.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
    await expect(whoisSource.locator('.callout')).toBeVisible();
    if (captureVisualEvidenceEnabled()) await whoisSource.screenshot({ path: testInfo.outputPath(`unsupported-whois-${width}-${theme}.png`) });
  }

  await page.locator('#query').fill('transport.dev');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  await openSource(rdapSource); await openSource(whoisSource);
  await expect(rdapSource.locator('.source-error')).toHaveText('Fixture RDAP discovery failed.');
  await expect(whoisSource.locator('.source-error')).toHaveText('Fixture WHOIS transport failed.');

  await page.locator('#query').fill('new-service.gt');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const currentNotice = page.getByRole('region', { name: '.GT collection constraints' });
  await expect(currentNotice.getByText('No service in retained catalogue')).toBeVisible();
  await expect(currentNotice.getByText(/Current RDAP discovery may differ/u)).toBeVisible();
  await expect(page.getByRole('group', { name: 'Source diagnostics' }).locator('article')
    .filter({ hasText: /^rdap\b/iu }).locator(':scope > strong')).toHaveText('success');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await currentNotice.screenshot({ path: testInfo.outputPath(`registry-profile-${width}-${theme}.png`) }); }
    }
  }
});

test('optional external intelligence searches are explicit, attributed, and mobile-safe', async ({ page }) => {
  await page.route('**/api/capabilities', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      version: 1,
      runtime: 'express',
      authoritative: true,
      features: [
        { id: 'lookup', status: 'supported', execution: 'hosted', scanModes: ['fast', 'deep'] },
        { id: 'urlscan_search', status: 'supported', execution: 'hosted', scanModes: ['deep'] },
        { id: 'urlhaus_host', status: 'supported', execution: 'hosted', scanModes: ['deep'] },
        { id: 'threatfox_domain_ioc', status: 'supported', execution: 'hosted', scanModes: ['deep'] },
      ],
      controls: null,
      limitations: [],
    }),
  }));
  await page.reload();
  await page.route('**/api/lookup?*', async (route) => {
    const requested = new URL(route.request().url());
    expect(requested.searchParams.get('intelligence')).toBe('1');
    expect(requested.searchParams.get('malware')).toBe('1');
    expect(requested.searchParams.get('ioc')).toBe('1');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'archive-review.example', type: 'domain', registrableDomain: 'archive-review.example',
        availability: { state: 'registered', confidence: 'high', domain: 'archive-review.example' },
        rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
        threatIntelligence: {
          version: 1,
          providers: [{
            schema: THREAT_INTELLIGENCE_SCHEMA,
            version: THREAT_INTELLIGENCE_CONTRACT_VERSION,
            provider: { id: 'urlscan_search', label: 'Fixture archived verdicts' },
            target: { type: 'domain', value: 'archive-review.example', exposure: 'registrable_domain' },
            state: 'success', detail: 'Found one archived malicious-verdict match.',
            findings: [{
              id: '11111111-1111-4111-8111-111111111111', category: 'phishing',
              severity: 'high', confidence: 'medium',
              providerVerdict: 'malicious verdict match', detail: 'Archived scan page title: Fixture sign-in',
              lastObservedAt: '2026-07-14T01:02:03.000Z',
              referenceUrl: 'https://urlscan.io/result/11111111-1111-4111-8111-111111111111/',
            }],
            observation: {
              observedAt: '2026-07-15T01:02:03.000Z',
              limitations: ['No matching provider record is not evidence that the target is safe.'],
            },
          }, {
            schema: THREAT_INTELLIGENCE_SCHEMA,
            version: THREAT_INTELLIGENCE_CONTRACT_VERSION,
            provider: { id: 'urlhaus_host', label: 'Fixture malware-host records' },
            target: { type: 'domain', value: 'archive-review.example', exposure: 'registrable_domain' },
            state: 'partial', detail: 'Found one bounded malware-distribution record before the provider result limit.',
            findings: [{
              id: '123456', category: 'malware',
              severity: 'medium', confidence: 'high',
              providerVerdict: 'malware distribution · online',
              detail: 'The provider labels an archived malware-distribution URL on this host as online.',
              lastObservedAt: '2026-07-13T01:02:03.000Z',
              referenceUrl: 'https://urlhaus.abuse.ch/url/123456/',
            }],
            observation: {
              observedAt: '2026-07-15T01:02:03.000Z',
              limitations: ['A listed host may have been compromised or cleaned.'],
            },
          }, {
            schema: THREAT_INTELLIGENCE_SCHEMA,
            version: THREAT_INTELLIGENCE_CONTRACT_VERSION,
            provider: { id: 'threatfox_domain_ioc', label: 'Fixture malware-IOC records' },
            target: { type: 'domain', value: 'archive-review.example', exposure: 'registrable_domain' },
            state: 'skipped', detail: 'The optional source was not queried for this fixture.',
            findings: [],
            observation: {
              observedAt: '2026-07-15T01:02:03.000Z',
              limitations: ['The provider retains malware-associated indicators for a limited period.'],
            },
          }],
        },
      }),
    });
  });

  const option = page.getByRole('checkbox', { name: /Search archived URLscan verdicts/ });
  const malwareOption = page.getByRole('checkbox', { name: /Search malware-distribution records/ });
  const iocOption = page.getByRole('checkbox', { name: /Search malware infrastructure records/ });
  await page.getByRole('radio', { name: /Deep/u }).check();
  await openLookupOptionalSources(page);
  await expect(option).toBeVisible();
  await expect(malwareOption).toBeVisible();
  await expect(iocOption).toBeVisible();
  await expect(page.getByText(/Nothing is submitted for scanning or reporting/i)).toBeVisible();
  await expect(page.getByText(/no URL or sample is provided/i)).toBeVisible();
  await expect(page.getByText(/no IOC or sample is provided/i)).toBeVisible();
  await expect(option).toBeDisabled();
  await page.locator('#query').fill('archive-review.example');
  await expect(option).toBeEnabled();
  await option.check();
  await malwareOption.check();
  await iocOption.check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);

  const section = page.locator('.threat-intelligence');
  await expect(section.getByRole('heading', { name: 'Archived provider verdicts' })).toBeVisible();
  await expect(section.getByText('URLscan archived verdicts', { exact: true })).toBeVisible();
  await expect(section.getByText('URLhaus malware-host records', { exact: true })).toBeVisible();
  await expect(section.getByText('ThreatFox malware IOCs', { exact: true })).toBeVisible();
  await expect(section.locator('article').filter({ hasText: 'URLscan archived verdicts' }).locator('.chip')).toHaveClass(/\bgood\b/);
  await expect(section.locator('article').filter({ hasText: 'URLhaus malware-host records' }).locator('.chip')).toHaveClass(/\bwarn\b/);
  await expect(section.locator('article').filter({ hasText: 'ThreatFox malware IOCs' }).locator('.chip')).toHaveClass(/\bunavailable\b/);
  await expect(section.getByText(/Risk changes only when at least two publisher families agree/u)).toBeVisible();
  await expect(section.getByText(new RegExp(`2 distinct publisher families contributed \\+18 under model v${RISK_MODEL_VERSION}`, 'i'))).toBeVisible();
  await expect(section.getByText(/may share the same underlying report/u)).toBeVisible();
  const riskExplanation = page.locator('.risk-band details.score-detail > summary');
  await riskExplanation.focus();
  await expect(riskExplanation).toBeFocused();
  await riskExplanation.press('Enter');
  await expect(page.locator('.risk-band .exact-score')).toContainText('24/100');
  await expect(page.locator('.factor-chart .factor-label').getByText('Corroborated recent external phishing/malware records')).toBeVisible();
  const exactRiskFactors = page.locator('.risk-band .factor-list');
  await expect(exactRiskFactors).toBeVisible();
  await expect(section.getByText('phishing', { exact: true })).toBeVisible();
  await expect(section.getByText('malware', { exact: true })).toHaveCount(1);
  await expect(section.getByText(/Severity: high · Confidence: medium/u)).toBeVisible();
  await expect(section.getByText(/Severity: medium · Confidence: high/u)).toBeVisible();
  const attributedRecords = section.getByRole('link', { name: 'View attributed provider record' });
  await expect(attributedRecords).toHaveCount(2);
  for (const link of await attributedRecords.all()) {
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }

  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.locator('.risk-band .factor-chart')).toHaveCount(1);
  await expect(page.locator('.risk-band .factor-chart')).toBeHidden();
  await expect(exactRiskFactors).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('locally omitted provider findings remain visibly partial with accessible qualification', async ({ page }, testInfo) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({
      query: 'example.test', type: 'domain', registrableDomain: 'example.test',
      availability: { state: 'registered', domain: 'example.test' },
      rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      threatIntelligence: {
        version: 1, providers: [{
          schema: THREAT_INTELLIGENCE_SCHEMA, version: THREAT_INTELLIGENCE_CONTRACT_VERSION,
          provider: { id: 'urlscan_search' },
          target: { type: 'domain', value: 'example.test', exposure: 'registrable_domain' },
          state: 'success', findings: [{
            id: 'reversed-time', category: 'phishing',
            firstObservedAt: '2026-07-02T00:00:00.000Z',
            lastObservedAt: '2026-07-01T00:00:00.000Z',
          }],
          observation: {
            observedAt: '2026-07-03T00:00:00.000Z', complete: true, truncated: false,
            limitations: Array.from({ length: 12 }, (_, index) => `Supplied source limitation ${index}.`),
          },
        }],
      },
    }),
  }));
  await page.locator('#query').fill('example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const article = page.locator('.threat-intelligence article');
  await expect(article).toHaveCount(1);
  await expect(article.getByText('URLscan archived verdicts', { exact: true })).toBeVisible();
  await expect(article.locator('.chip')).toHaveText('partial');
  await expect(article.getByRole('link', { name: 'View attributed provider record' })).toHaveCount(0);
  const summary = article.locator('details > summary');
  await summary.focus();
  await summary.press('Enter');
  await expect(summary).toBeFocused();
  const qualification = article.getByText('1 invalid or over-limit provider finding was omitted from this view.', { exact: true });
  await expect(qualification).toBeVisible();
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      await qualification.scrollIntoViewIfNeeded();
      await expect(qualification).toBeInViewport();
      await expectNoHorizontalOverflow(page);
      if ([320, 1280].includes(viewport.width)) {
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`provider-omission-${viewport.width}-${theme}.png`) }); }
      }
    }
  }
});

for (const unsupported of ['provider', 'envelope'] as const) {
  test(`unsupported ${unsupported} evidence remains visible without usable providers`, async ({ page }, testInfo) => {
    let requests = 0;
    await page.route('**/api/lookup?*', route => {
      requests += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        query: 'example.test', type: 'domain', registrableDomain: 'example.test',
        availability: { state: 'registered', domain: 'example.test' },
        rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
        threatIntelligence: { version: unsupported === 'envelope' ? 999 : 1, providers: [{
          schema: THREAT_INTELLIGENCE_SCHEMA, version: unsupported === 'provider' ? 999 : THREAT_INTELLIGENCE_CONTRACT_VERSION,
          provider: { id: 'urlscan_search', label: 'Untrusted private label' },
          target: { type: 'domain', value: 'example.test', exposure: 'registrable_domain' },
          state: 'success', findings: [{ category: 'phishing', detail: 'Untrusted private finding' }],
        }] },
      }) });
    });
    await page.locator('#query').fill('example.test');
    await page.getByRole('button', { name: 'Run lookup' }).click();
    const advanced = page.locator('#advanced-evidence');
    await expect(advanced).toContainText('0 external provider results');
    await expect(advanced).toContainText('1 provider record withheld');
    await page.locator('.local-nav a[href="#advanced-evidence"]').click();
    const notice = page.getByRole('region', { name: 'Withheld external-intelligence records' });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('Some provider results are missing');
    await expect(notice).toContainText(unsupported === 'provider' ? 'Unsupported provider format' : 'unsupported version');
    await expect(notice).not.toContainText('Untrusted private');
    await expect(page.locator('.threat-intelligence article')).toHaveCount(0);
    expect(requests).toBe(1);
    for (const width of [320, 1280]) for (const theme of ['dark', 'light'] as const) {
      await page.setViewportSize({ width, height: 800 });
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await page.locator('.threat-intelligence').screenshot({ path: testInfo.outputPath(`withheld-${unsupported}-${width}-${theme}.png`) });
    }
  });
}

test('a Lookup case stores the registrar name rather than stringifying its entity', async ({ page }) => {
  const observedAt = '2026-08-01T00:00:00.000Z';
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'example.com', type: 'domain', registrableDomain: 'example.com',
      availability: {
        state: 'registered', confidence: 'high', domain: 'example.com', deepScanComplete: true,
        registrar: { handle: 'REG-1', name: 'Example Registrar LLC', org: 'Example Registrar Group' },
      },
      rdap: { fetchedAt: observedAt, parsed: { registrar: { name: 'RDAP Fallback Registrar' } } },
      whois: { parsed: { registrar: 'WHOIS Fallback Registrar' }, chain: [] },
      diagnostics: {
        rdap: { status: 'success' }, whois: { status: 'success' }, availability: { status: 'complete' },
      },
    }),
  }));

  await page.locator('#query').fill('example.com');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  await page.getByRole('button', { name: 'Create case' }).click();

  const snapshot = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]?.value?.evidenceHistory?.[0];
  expect(snapshot).toMatchObject({ registrar: 'Example Registrar LLC', capturedAt: observedAt });
});

test('only deliberate Case creation and refresh retain the exact submitted hostname', async ({ page }) => {
  const observedAt = new Map([
    ['login.scope.test', '2026-08-01T00:00:00.000Z'],
    ['account.scope.test', '2026-08-02T00:00:00.000Z'],
    ['transient.scope.test', '2026-08-03T00:00:00.000Z'],
  ]);
  await page.route('**/api/lookup?*', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const identity = lookupDomainIdentity(query);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...identity,
        availability: {
          applicable: true,
          state: 'registered',
          confidence: 'high',
          domain: identity.registrableDomain,
          deepScanComplete: true,
        },
        rdap: { fetchedAt: observedAt.get(query), parsed: { domain: identity.registrableDomain } },
        whois: { parsed: {}, chain: [] },
        diagnostics: {
          rdap: { status: 'success' },
          whois: { status: 'complete' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  const runLookup = async (hostname: string) => {
    await page.locator('#query').fill(hostname);
    await page.getByRole('button', { name: 'Run lookup' }).click();
    await expect(page.getByRole('heading', { name: hostname, exact: true })).toBeVisible();
    const roles = page.getByLabel('Host roles', { exact: true });
    await expect(roles).toBeVisible();
    await expect(roles).toHaveText(`Registration: scope.test. Submitted hostname: ${hostname}.`);
    await expandLookupFamilies(page);
  };
  const retainedCase = async (minimumRevision = 1) => {
    const collection = await readBrowserLocalCollection(page, 'cases', {
      minimumRecords: 1,
      minimumRevision,
    });
    const record = collection.records[0]?.value as {
      domain?: unknown;
      evidenceHistory?: Array<{ inputHostname?: unknown; capturedAt?: unknown }>;
    } | undefined;
    expect(collection.records).toHaveLength(1);
    expect(record?.domain).toBe('scope.test');
    return { collection, record };
  };

  await runLookup('login.scope.test');
  await page.getByRole('button', { name: 'Create case' }).click();
  const created = await retainedCase();
  expect(created.record?.evidenceHistory?.map(({ inputHostname, capturedAt }) => [inputHostname, capturedAt])).toEqual([
    ['login.scope.test', observedAt.get('login.scope.test')],
  ]);

  await runLookup('account.scope.test');
  const refresh = page.getByRole('button', {
    name: /^Refresh case evidence/u,
  });
  await expect(refresh).toBeVisible();
  const beforeRefresh = await retainedCase(created.collection.manifest.revision);
  expect(beforeRefresh.collection.manifest.revision).toBe(created.collection.manifest.revision);
  expect(beforeRefresh.record?.evidenceHistory).toHaveLength(1);

  await refresh.click();
  const refreshed = await retainedCase(beforeRefresh.collection.manifest.revision + 1);
  expect(refreshed.record?.evidenceHistory?.map(({ inputHostname, capturedAt }) => [inputHostname, capturedAt]).sort()).toEqual([
    ['account.scope.test', observedAt.get('account.scope.test')],
    ['login.scope.test', observedAt.get('login.scope.test')],
  ]);

  await runLookup('transient.scope.test');
  await expect(refresh).toBeVisible();
  const afterTransientLookup = await retainedCase(refreshed.collection.manifest.revision);
  expect(afterTransientLookup.collection.manifest.revision).toBe(refreshed.collection.manifest.revision);
  expect(afterTransientLookup.record?.evidenceHistory?.map((snapshot) => snapshot.inputHostname).sort()).toEqual([
    'account.scope.test',
    'login.scope.test',
  ]);
});

/** A Lookup whose only contact comes from the registrar's own answer, which names `answeredDomain`. */
function registrarContactLookup(domain: string, answeredDomain = domain) {
  const fetchedAt = '2026-07-14T01:02:03.000Z';
  const registrarFetchedAt = '2026-07-14T01:02:04.000Z';
  const rdapParsed = parseRdap('domain', { objectClassName: 'domain', ldhName: domain });
  const registrarRdapParsed = parseRdap('domain', {
    objectClassName: 'domain', ldhName: answeredDomain,
    entities: [{ objectClassName: 'entity', roles: ['abuse'], vcardArray: ['vcard', [
      ['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Registrar abuse desk'], ['email', {}, 'text', 'abuse@example.test'],
    ]] }],
  });
  return {
    query: domain, type: 'domain', registrableDomain: domain,
    availability: { state: 'registered', confidence: 'high', domain, deepScanComplete: true },
    rdap: {
      upstreamStatus: 200, fetchedAt, parsed: rdapParsed,
      registrarRdap: {
        status: 'success', upstreamStatus: 200, fetchedAt: registrarFetchedAt, parsed: registrarRdapParsed,
        endpoint: `https://registrar.example.test/domain/${answeredDomain}`,
      },
    },
    whois: { parsed: {}, chain: [] },
    diagnostics: {
      rdap: { status: 'success', registrar: { status: 'success' } },
      whois: { status: 'success' }, availability: { status: 'complete' },
    },
    registryInsights: buildRegistryInsights({
      rdapParsed, rdapStatus: 'success', rdapFetchedAt: fetchedAt,
      registrarRdapParsed, registrarRdapStatus: 'success', registrarRdapFetchedAt: registrarFetchedAt,
    }),
  };
}

test('published response routes can be recorded in a local case with their provenance', async ({ page }) => {
  const fixture = registrarContactLookup('response-route.invalid');
  await page.route('**/api/lookup?*', route => route.fulfill({ json: fixture }));

  await page.locator('#query').fill('response-route.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const response = page.locator('section.response');
  await expect(response.getByRole('heading', { name: 'Published routes and reviewed drafts' })).toBeVisible();
  await expect(response).toContainText('abuse@example.test');
  await page.getByRole('button', { name: 'Create case' }).click();
  const recordRoute = response.getByRole('button', { name: 'Record in case' });
  await expect(recordRoute).toBeEnabled();
  await recordRoute.click();
  await expect(page.locator('.case-status')).toHaveText(/^Recorded\b/iu);

  const stored = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]?.value;
  expect(stored?.actions).toEqual([
    expect.objectContaining({
      type: 'registrar_report',
      recipient: 'abuse@example.test',
      contactSource: 'Registrar RDAP abuse entity',
      routeObservedAt: fixture.rdap.registrarRdap.fetchedAt,
      state: 'drafting',
    }),
  ]);

  const reviewPacket = response.getByRole('link', { name: 'Review response packet' });
  const expectedCaseId = encodeURIComponent(String(stored?.id));
  await expect(reviewPacket).toHaveAttribute(
    'href',
    `/cases?case=${expectedCaseId}&section=response#case-response-${expectedCaseId}`,
  );
  await reviewPacket.click();
  await expect(page).toHaveURL(new RegExp(`/cases\\?case=${expectedCaseId}&section=response#case-response-${expectedCaseId}$`));
  const responseWorkspace = page.locator(`#case-response-${expectedCaseId}`);
  await expect(responseWorkspace).toBeVisible();
  await expect(responseWorkspace).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Case sections' }).getByRole('link', { name: 'Response', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(responseWorkspace.getByRole('region', { name: 'Case response actions', exact: true })).toBeVisible();
});

test('a registrar contact published for another domain stays visible but offers no route to record', async ({ page }) => {
  const fixture = registrarContactLookup('response-route.invalid', 'another-route.invalid');
  expect(fixture.registryInsights.abuseRouting.map(route => route.contact)).toEqual(['abuse@example.test']);
  await page.route('**/api/lookup?*', route => route.fulfill({ json: fixture }));

  await page.locator('#query').fill('response-route.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const publication = page.locator('details.registrar-rdap');
  await publication.locator(':scope > summary').press('Enter');
  await publication.getByText('Published contacts · 1 role').click();
  await expect(publication.getByText('Email: abuse@example.test')).toBeVisible();
  await expect(page.getByText('0 published routes', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Create case' }).click();
  await expect(page.getByText('Case saved', { exact: true })).toBeVisible();
  await expect(page.locator('section.response')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Record in case' })).toHaveCount(0);
  const stored = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]?.value;
  expect(stored?.domain).toBe('response-route.invalid');
  expect(stored?.actions).toEqual([]);
});

test('catalogue reporting guidance is not presented as recorded before a Case records the route', async ({ page }, testInfo) => {
  const domain = 'guidance-route.invalid';
  const entry = REGISTRAR_REPORTING_ROUTE_CATALOGUE.find((item) => item.reportingNotes.length > 0);
  expect(entry, 'a catalogue entry with reporting notes').toBeDefined();
  const now = new Date(`${entry!.reviewedAt}T12:00:00.000Z`);
  const ianaId = String(entry!.ianaIds[0]);
  await page.clock.setFixedTime(now);
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: domain,
      type: 'domain',
      registrableDomain: domain,
      availability: { state: 'registered', confidence: 'high', domain },
      registrarStanding: buildRegistrarStanding({ registrarIanaId: ianaId, now }),
      rdap: { fetchedAt: now.toISOString(), parsed: { domain, registrarIanaId: ianaId } },
      whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'success' }, availability: { status: 'complete' } },
    }),
  }));

  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const guidance = page.locator('section.response details.route-guidance');
  await expect(guidance).toHaveCount(1);
  const guidanceSummary = guidance.locator(':scope > summary');
  const scope = guidance.locator('..').getByText('Source scope and limits', { exact: true });
  const incident = page.getByText('Create a separate incident', { exact: true });
  const title = page.getByLabel('Incident title', { exact: true });
  const typography = (summary: typeof guidanceSummary) => summary.evaluate(element => {
    const { fontFamily, fontSize, fontWeight, color } = getComputedStyle(element);
    return { fontFamily, fontSize, fontWeight, color };
  });
  await expect(title).toHaveCount(1);
  await expect(title).toBeHidden();
  for (const [width, theme] of [[320, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    expect((await boundingBox(incident)).height).toBeGreaterThanOrEqual(44);
    await expect(scope).toBeVisible();
    expect(await typography(guidanceSummary)).toEqual(await typography(scope));
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) {
      await incident.locator('..').screenshot({ path: testInfo.outputPath(`incident-disclosure-${theme}-${width}.png`) });
      await guidance.locator('..').screenshot({ path: testInfo.outputPath(`route-disclosures-${theme}-${width}.png`) });
    }
  }
  await incident.press('Enter');
  await expect(title).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create incident with this evidence', exact: true })).toBeDisabled();
  await incident.press('Enter');
  await expect(title).toBeHidden();
  await guidanceSummary.press('Enter');
  await expect(guidance.getByRole('link', { name: new URL(entry!.officialSourceUrl).host })).toHaveAttribute('href', entry!.officialSourceUrl);
  await expect(guidance).not.toContainText(/recorded/iu);
});

test('a server clock rollback keeps untimed evidence and explains it in the result and download', async ({ page }) => {
  const domain = 'example.test';
  const generatedAt = '2026-07-11T01:02:03.000Z';
  const observedAt = '2026-07-11T01:02:03.001Z';
  await page.route('**/api/lookup?*', route => route.fulfill({ json: {
    generatedAt, query: domain, type: 'domain', registrableDomain: domain,
    rdap: { parsed: { domain }, fetchedAt: generatedAt }, whois: { skipped: true },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    availability: {
      domain, state: 'registered', confidence: 'high', source: 'rdap',
      dns: { source: 'dns', status: 'success', observedAt, records: { ns: ['ns.example.test'] } },
    },
  } }));
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  const summary = page.locator('summary').filter({ hasText: 'Observation time limits (1)' });
  await summary.focus();
  await page.keyboard.press('Enter');
  const panel = summary.locator('..');
  await expect(panel.getByText(/DNS: observation time withheld/u)).toBeVisible();
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 720 });
    await useTheme(page, theme);
    await summary.focus();
    await expect(summary).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  await page.locator('.export-menu > summary').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export evidence JSON' }).click();
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(file.diagnostics.clockIssues).toEqual({ dns: { timeStatus: 'rejected' } });
  expect(file.analysis.availability.dns.records.ns).toEqual(['ns.example.test']);
  expect(file.analysis.availability.dns.observedAt).toBeFalsy();
  expect(file.sources.rdap.fetchedAt).toBe(generatedAt);
});

test('a slow browser keeps registry dates when the later WHOIS referral fails', async ({ page }) => {
  const domain = 'example.test';
  const dates = { createdDateIso: '2020-01-02T00:00:00.000Z', expiryDateIso: '2030-01-02T00:00:00.000Z' };
  const hops = { authoritativeHop: 'whois.registry.example', failedHop: 'whois.registrar.example', conflictingHop: null };
  const discoveryAt = '2020-01-01T23:59:59.000Z';
  const registryAt = '2020-01-02T00:00:01.000Z';
  await page.clock.setFixedTime('2020-01-02T00:00:00.000Z');
  const chain = [
    { server: 'whois.iana.org', queriedAt: discoveryAt },
    { server: hops.authoritativeHop, queriedAt: registryAt },
    { server: hops.failedHop, queriedAt: '2020-01-02T00:00:02.000Z', error: 'timeout' },
  ];
  await page.route('**/api/lookup?*', route => route.fulfill({ json: {
    query: domain, type: 'domain', registrableDomain: domain,
    availability: {
      domain, state: 'registered', confidence: 'high', source: 'whois', ...dates,
      dns: { source: 'dns', status: 'partial', observedAt: registryAt, records: { ns: ['ns.example.test'] } },
    },
    rdap: { status: 'unsupported' },
    whois: { chain, parsed: { domainName: domain, registrationStatus: 'registered', chainStatus: 'partial', ...hops, ...dates } },
    diagnostics: {
      rdap: { status: 'unsupported' }, availability: { status: 'complete' },
      whois: { status: 'partial', queriedAt: discoveryAt, ...hops },
    },
  } }));
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('[data-fact-id="registration.created"]')).toContainText('WHOIS · partial');
  await page.locator('.export-menu > summary').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  const file = await download;
  const report = await readFile(await file.path(), 'utf8');
  expect(report.replaceAll('\\', '')).toContain('**Queried:** ' + registryAt);
  expect(report).toContain('later than the export clock; not used for chronology');
  expect(report).toContain('DNS: observation time withheld');
  await page.locator('.export-menu > summary').click();
  const jsonDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export evidence JSON' }).click();
  const jsonFile = await jsonDownload;
  const evidence = JSON.parse(await readFile(await jsonFile.path(), 'utf8'));
  expect(evidence.generatedAt).toBe('2020-01-02T00:00:00.000Z');
  expect(evidence.sources.whois.queriedAt).toBeNull();
  expect(evidence.analysis.availability.dns.observedAt).toBeNull();
  expect(evidence.diagnostics.clockIssues.dns).toEqual({ timeStatus: 'after_export', reportedAt: registryAt });
  expect(evidence.diagnostics.whois).toMatchObject({
    status: 'partial', queriedAt: null, timeStatus: 'after_export', reportedAt: registryAt,
  });
  await expandLookupFamilies(page);
  for (const label of ['Registration', 'Created', 'Expires']) {
    const fact = page.locator('.summaries article').filter({ has: page.getByText(label, { exact: true }) });
    await fact.getByText('Inspect evidence').click();
    await expect(fact.locator('dt').filter({ hasText: /^Observed$/u }).locator('+ dd')).toHaveText('02 Jan 2020, 00:00:01 UTC');
  }
  await page.getByRole('tab', { name: /^Timeline/ }).click();
  const lifecycle = page.getByRole('region', { name: 'Observed lifecycle' });
  const list = lifecycle.locator('ol[aria-label="Lookup lifecycle events"]');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      const events = width === 320 ? list : lifecycle.locator('svg.data-chart');
      await expect(events).toBeVisible();
      await expect(events).toContainText('Domain created');
      await expect(events).toContainText('Domain expires');
      await expectNoHorizontalOverflow(page);
    }
  }
  await expect(list.locator('li.event-registry time')).toHaveText(['2 Jan 2020', '2 Jan 2030']);
});

test('bounded WHOIS lifecycle and role-based contacts render in Lookup', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'example.com', type: 'domain', registrableDomain: 'example.com',
      availability: { state: 'registered', confidence: 'high', domain: 'example.com' },
      rdap: { upstreamStatus: 404, parsed: {} },
      whois: {
        parsed: {
          domainName: 'EXAMPLE.COM', registryDomainId: 'DOMAIN-1', registrar: 'Example Registrar',
          lifecycle: {
            createdDate: '2020-01-02T03:04:05Z',
            expiryDate: '2030-01-02T03:04:05Z',
            updatedDate: '2026-07-12T01:02:03Z',
          },
          statuses: ['clientTransferProhibited'], nameservers: ['NS1.EXAMPLE.COM'],
          chainStatus: 'complete', fieldsTruncated: ['registrantAddress'],
          contactsByRole: {
            registrant: [{
              handle: 'REG-1', name: 'Example Person', organizations: ['Example Org'],
              emails: ['person@example.com'], phones: ['+61 3 0000 0000'],
              addresses: ['Suite 1, 2 Example Road, Melbourne VIC 3000, AU'],
              publicIds: [{ type: 'Registry contact ID', identifier: 'REG-1' }], links: [],
            }],
            abuse: [{
              handle: null, name: null, organizations: ['Example Registrar'],
              emails: ['abuse@example.com'], phones: [], addresses: [], publicIds: [], links: [],
            }],
          },
        },
        chain: [],
      },
      diagnostics: { rdap: { status: 'not_found' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
    }),
  }));

  await page.locator('#query').fill('example.com');
  const runLookup = page.getByRole('button', { name: 'Run lookup' });
  await runLookup.click();
  await expect(runLookup).toBeEnabled();
  await expandLookupFamilies(page);
  const whoisSection = page.locator('.sources > details').nth(1);
  await expect(whoisSection).not.toHaveAttribute('open', '');
  await expect(whoisSection.getByText('Published contacts · 2 roles · capped')).toBeHidden();
  await whoisSection.locator(':scope > summary').click();
  await expect(whoisSection.getByText('Published contacts · 2 roles · capped')).toBeVisible();
  await whoisSection.getByText('Published contacts · 2 roles · capped').click();
  await expect(whoisSection.getByText('Example Person', { exact: true })).toBeVisible();
  await expect(whoisSection.getByText('Email: person@example.com')).toBeVisible();
  await expect(whoisSection.getByText('Address: Suite 1, 2 Example Road, Melbourne VIC 3000, AU')).toBeVisible();
  await expect(whoisSection.getByText('IDs: Registry contact ID: REG-1')).toBeVisible();
  await expect(whoisSection.getByText(/Some WHOIS fields exceeded local display limits: registrantAddress/)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('IDN review shows Unicode and ASCII together with cautious profile similarity evidence', async ({ page }, testInfo) => {
  await page.evaluate((profileVersion) => {
    const profile = {
      id: 'idn-profile', name: 'Example Brand', officialDomains: ['sample.example'], productNames: [], tlds: ['example'],
      approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
      trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '',
      createdAt: '2026-07-13T00:00:00.000Z', updatedAt: '2026-07-13T00:00:00.000Z',
    };
    localStorage.setItem('whois-rdap-brand-profiles-v1', JSON.stringify({ version: profileVersion, profiles: [profile] }));
    localStorage.setItem('whois-rdap-active-brand-profile-v1', profile.id);
  }, BRAND_PROFILE_SCHEMA_VERSION);
  await migrateLegacyBrowserData(page, {});
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    requests.push(domain);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      query: domain, type: 'domain', registrableDomain: domain,
      availability: { state: 'registered', confidence: 'high', domain },
      rdap: { upstreamStatus: 404, parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'not_found' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
    }) });
  });
  const copies: string[] = [];
  let rejectCopy = false;
  await page.exposeFunction('recordIdnCopy', (value: string) => {
    if (rejectCopy) throw new Error('Private clipboard transport detail');
    copies.push(value);
  });
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: (value: string) => (window as unknown as { recordIdnCopy(value: string): Promise<void> }).recordIdnCopy(value),
  } }));

  await page.locator('#query').fill('xn--smple-4ve.example');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const card = page.locator('.idn-card');
  await expect(card.getByRole('heading', { name: 'IDN and confusable review' })).toBeVisible();
  await expect(card.getByText(CONFUSABLE_MAPPING_VERSION, { exact: true })).toBeVisible();
  await expect(card.getByText('sаmple.example', { exact: true })).toBeVisible();
  await expect(card.getByText('xn--smple-4ve.example', { exact: true })).toBeVisible();
  await expect(card.getByText('Cyrillic, Latin', { exact: true })).toBeVisible();
  await expect(card.getByText('Mixed writing scripts', { exact: true })).toBeVisible();
  await expect(card.getByText('Confusable with an official domain', { exact: true })).toBeVisible();
  await expect(card.getByText('similarity indicators and do not establish maliciousness')).toBeVisible();
  await expect(card.getByText('sample.example', { exact: true })).toBeVisible();
  await expect(card).toContainText('not a DNS name or canonical domain identity');
  for (const [label, description, value] of [
    ['Copy Unicode', 'Copy exact Unicode display', 'sаmple.example'],
    ['Copy ASCII', 'Copy exact DNS-safe ASCII', 'xn--smple-4ve.example'],
    ['Copy skeleton', 'Copy exact visual skeleton', 'sample.example'],
  ] as const) {
    const button = card.getByRole('button', { name: new RegExp(`^(?:${label}|Copied) — ${description}$`, 'u') });
    await expect(button).toHaveAccessibleName(`${label} — ${description}`);
    await button.focus(); await button.press('Enter');
    await expect.poll(() => copies.at(-1)).toBe(value);
    await expect(button).toHaveAccessibleName(`Copied — ${description}`);
    await expect(button).toBeFocused();
  }
  expect(copies).toEqual(['sаmple.example', 'xn--smple-4ve.example', 'sample.example']);
  await expect(page.locator('#query')).toHaveValue('xn--smple-4ve.example');
  const source = card.locator('details');
  await source.locator('summary').focus(); await source.locator('summary').press('Enter');
  await expect(source).toHaveAttribute('open', '');
  await expect(source.getByRole('link')).toHaveAttribute('href', CONFUSABLE_MAPPING_SOURCE.url);
  await expect(source).toContainText(CONFUSABLE_MAPPING_SOURCE.sha256);
  await expect(source).toContainText(`Unicode ${CONFUSABLE_MAPPING_SOURCE.unicodeVersion}`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.idn-card').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    const copy = card.getByRole('button', { name: 'Copied — Copy exact Unicode display', exact: true });
    await copy.focus(); await expect(copy).toBeInViewport();
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`idn-identity-${width}-${theme}.png`) });
  }
  rejectCopy = true;
  await card.getByRole('button', { name: 'Copied — Copy exact DNS-safe ASCII', exact: true }).click();
  await expect(card.locator('.copy-fallback')).toHaveText('xn--smple-4ve.example');
  await expect(card).not.toContainText('Private clipboard transport detail');
  expect(requests).toEqual(['xn--smple-4ve.example']);
  await page.locator('#query').fill('example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('button', { name: 'Run lookup' })).toBeEnabled();
  await expandLookupFamilies(page);
  await expect(card).toHaveCount(0);
  expect(requests).toEqual(['xn--smple-4ve.example', 'example.test']);
});
