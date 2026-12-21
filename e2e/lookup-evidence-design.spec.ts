import { expect, test } from './fixtures';
import { openLookupOverviewReviews, openLookupOptions, boundingBox, expectCentredStatusMarks, expectNoHorizontalOverflow, expectOptionTextFits } from './helpers';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { createHash } from 'node:crypto';
import { canonicalArtifactJsonV2 } from '../packages/evidence/artifact-integrity.mts';
import { ACQUISITION_MANUAL_CHECKS, type AcquisitionDecisionPacket } from '../packages/investigation/acquisition-decision-packet.mts';
import { REGISTRY_AUTHORITY_EDITIONS } from '../packages/investigation/registry-authority-edition.mts';
import { dnsChangeGaps, dnsChangeMxRecheck, dnsChangePlan, INTENDED_MX, NEW_NS, OLD_NS, RECHECK_AT } from '../test/dns-change-verification-fixture.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';

// Data-heavy Lookup evidence presentation and accessibility coverage.

function analystQuestion(page: import('@playwright/test').Page) {
  return page.getByRole('region', { name: 'Question and depth guidance' })
    .getByLabel('Analyst question');
}

test('verifies a selected DNS change plan against the scoped Lookup without new requests', async ({ page }) => {
  const domain = 'cutover.example';
  const fixture = sectionedLookupFixture(domain);
  const { later, plan: rehearsal, unsampled, unreachableAddress } = dnsChangeGaps(domain);
  Object.assign(fixture.rdap.parsed, later.rdap.parsed);
  Object.assign(fixture.diagnostics.rdap, later.diagnostics.rdap);
  Object.assign(fixture.availability.dns, later.dns, {
    records: { ...fixture.availability.dns.records, ...later.dns.records },
    diagnostics: { ...fixture.availability.dns.diagnostics, ...later.dns.diagnostics },
  });
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.getByRole('button', { name: 'Expand details: Web and DNS evidence' }).click();
  await page.locator('details[aria-labelledby="dns-title"] > summary').click();
  await page.getByText('Verify a planned DNS change', { exact: true }).click();
  const review = page.getByRole('region', { name: 'DNS change verification' });
  const plan = { name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rehearsal)) };
  await review.getByLabel('Choose a saved DNS change rehearsal').setInputFiles(plan);
  const rechecks = review.getByRole('region', { name: 'What still needs checking' });
  const items = rechecks.getByRole('listitem');
  await expect(items).toHaveCount(3);
  await expect(items.filter({ hasText: unsampled })).toContainText('No direct sample retained');
  await expect(items.filter({ hasText: unreachableAddress })).toContainText('Sampled address unreachable');
  await expect(items.filter({ hasText: OLD_NS })).toContainText('Observed answer differs from the plan');
  await expect(rechecks.getByText('Direct parent referral')).toHaveCount(0);
  const comparison = review.getByRole('list', { name: 'DNS change comparison' });
  const registry = comparison.getByRole('listitem').filter({ hasText: 'Registry RDAP publication · NS' });
  await expect(registry).toContainText('Matches plan');
  await expect(registry).toContainText(NEW_NS);
  const recursive = comparison.getByRole('listitem').filter({ hasText: 'Recursive resolver · NS' });
  await expect(recursive).toContainText('Differs from plan');
  await expect(recursive).toContainText(OLD_NS);
  await expect(comparison.getByRole('listitem').filter({ hasText: 'Direct parent referral' })).toContainText('Not verified');
  const summary = review.getByRole('region', { name: 'Verification summary' });
  await expect(summary).toContainText(domain);
  expect((await boundingBox(summary)).y).toBeLessThan((await boundingBox(rechecks)).y);
  expect((await boundingBox(rechecks)).y).toBeLessThan((await boundingBox(comparison)).y);
  const show = rechecks.getByRole('button', { name: 'Show row Recursive resolver · NS' });
  await show.focus();
  await page.keyboard.press('Enter');
  await expect(recursive).toHaveAttribute('aria-current', 'true');
  await expect(recursive.getByText('Recursive resolver · NS', { exact: false }).first()).toBeFocused();
  const evidence = recursive.getByText('Supporting evidence: Recursive resolver · NS');
  await page.keyboard.press('Tab');
  await expect(evidence).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(recursive.getByRole('group')).toHaveAttribute('open', '');
  await expect(recursive).toContainText('Required for strict result');
  await page.keyboard.press('Enter');
  await expect(evidence).toBeFocused();
  await expect(recursive).toHaveAttribute('aria-current', 'true');
  await recursive.getByRole('button', { name: 'Back to what still needs checking' }).click();
  await expect(show).toBeFocused();
  for (const [width, theme] of [[320, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    await expectNoHorizontalOverflow(page);
    expect(await review.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
  }
  await review.getByRole('button', { name: 'Clear comparison' }).click();
  await expect(rechecks).toHaveCount(0);
  await expect(comparison).toHaveCount(0);
  await expect(review.getByLabel('Choose a saved DNS change rehearsal')).toBeFocused();
  expect(requests).toBe(1);
});

test('shows what changed since an earlier saved recheck without letting an earlier match rescue a later blocker', async ({ page }, testInfo) => {
  const domain = 'cutover.example';
  const fixture = sectionedLookupFixture(domain);
  const { later, plan: rehearsal, unsampled } = dnsChangeGaps(domain);
  Object.assign(fixture.rdap.parsed, later.rdap.parsed);
  Object.assign(fixture.diagnostics.rdap, later.diagnostics.rdap);
  Object.assign(fixture.availability.dns, later.dns, {
    records: { ...fixture.availability.dns.records, ...later.dns.records },
    diagnostics: { ...fixture.availability.dns.diagnostics, ...later.dns.diagnostics },
  });
  // A saved Lookup: registry NS still old, recursive NS already on the planned set, observed at the given time.
  const saved = (observedAt: string, recursiveNs: readonly string[] = [NEW_NS, unsampled]) => buildLookupEvidence({ query: domain, type: 'domain', inputHostname: domain, registrableDomain: domain,
    diagnostics: { ...later.diagnostics, rdap: { ...later.diagnostics.rdap, fetchedAt: observedAt } },
    rdap: { parsed: { ...later.rdap.parsed, nameservers: [OLD_NS] } },
    availability: { domain, observationHostname: domain, dns: { ...later.dns, observedAt, records: { ns: [...recursiveNs] } }, applicable: true, state: 'registered', confidence: 'high' },
  } as unknown as Parameters<typeof buildLookupEvidence>[0], { generatedAt: RECHECK_AT });
  const earlier = saved('2026-08-20T12:00:00.000Z');
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.getByRole('button', { name: 'Expand details: Web and DNS evidence' }).click();
  await page.locator('details[aria-labelledby="dns-title"] > summary').click();
  await page.getByText('Verify a planned DNS change', { exact: true }).click();
  const review = page.getByRole('region', { name: 'DNS change verification' });
  await review.getByLabel('Choose a saved DNS change rehearsal').setInputFiles({ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rehearsal)) });
  const since = review.getByRole('region', { name: 'Changes since an earlier recheck' });
  await since.getByLabel('Choose an earlier saved Lookup').setInputFiles({ name: 'earlier.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(earlier)) });
  await expect(since.getByRole('status')).toHaveText('Earlier recheck compared.');
  const blockers = since.getByRole('list', { name: 'Changed blockers' });
  const blocker = blockers.getByRole('listitem').filter({ hasText: 'Recursive resolver · NS' });
  await expect(blocker).toContainText('Observed answer differs from the plan');
  await expect(blocker).toContainText('Earlier: Matches plan');
  await expect(since.getByRole('list', { name: 'Resolved blockers' }).getByRole('listitem').filter({ hasText: 'Registry RDAP publication · NS' })).toContainText('Earlier: Differs from plan');
  await expect(since).toContainText('Direct nameserver samples are not compared');
  // Each strict result is shown separately; neither recheck passes.
  await expect(since.getByRole('definition').first()).toContainText('Not passed');

  const show = blocker.getByRole('button', { name: 'Show row Recursive resolver · NS · changed blocker' });
  await show.focus(); await page.keyboard.press('Enter');
  const comparison = review.getByRole('list', { name: 'DNS change comparison' });
  const recursive = comparison.getByRole('listitem').filter({ hasText: 'Recursive resolver · NS' });
  await expect(recursive).toHaveAttribute('aria-current', 'true');
  await expect(recursive.getByText('Recursive resolver · NS', { exact: false }).first()).toBeFocused();
  await recursive.getByRole('button', { name: 'Back to changes since the earlier recheck' }).press('Enter');
  await expect(show).toBeFocused();
  for (const [width, theme] of [[320, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    await since.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    expect(await since.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
    expect((await new AxeBuilder({ page }).include('.since').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await since.screenshot({ path: testInfo.outputPath(`dns-recheck-changes-${theme}-${width}.png`) });
  }
  await since.getByRole('button', { name: 'Clear earlier recheck' }).click();
  await expect(blockers).toHaveCount(0);
  await expect(since.getByLabel('Choose an earlier saved Lookup')).toBeFocused();
  // A saved file whose evidence is no older than this Lookup cannot show progress: the differences are unordered context.
  await since.getByLabel('Choose an earlier saved Lookup').setInputFiles({ name: 'same-time.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved(RECHECK_AT))) });
  await expect(since.getByRole('status')).toHaveText('Earlier recheck compared.');
  await expect(since.getByRole('list', { name: 'Resolved blockers' })).toHaveCount(0);
  await expect(since.getByRole('list', { name: 'Changed blockers' })).toHaveCount(0);
  await expect(since.getByRole('list', { name: 'Differences without an established order' }).getByRole('listitem')).toHaveCount(2);
  // A blocker whose complete answer changed is reported as changed evidence, with both answers, not as progress.
  await since.getByLabel('Choose an earlier saved Lookup').setInputFiles({ name: 'other-answer.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved('2026-08-20T12:00:00.000Z', ['ns-other.example']))) });
  const evidence = since.getByRole('list', { name: 'Blocker evidence changed' }).getByRole('listitem').filter({ hasText: 'Recursive resolver · NS' });
  await expect(evidence).toContainText('Earlier answered: ns-other.example');
  await expect(evidence).toContainText(`Now answered: ${OLD_NS}`);
  await expect(since.getByRole('list', { name: 'Resolved blockers' }).getByRole('listitem').filter({ hasText: 'Recursive resolver' })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 844 });
  await evidence.scrollIntoViewIfNeeded();
  await expectNoHorizontalOverflow(page);
  if (captureVisualEvidenceEnabled()) await since.screenshot({ path: testInfo.outputPath('dns-recheck-evidence-320.png') });
  expect(requests).toBe(1);
});

test('compares a selected intended MX set separately from a matching delegation', async ({ page }, testInfo) => {
  const domain = 'cutover.example';
  const fixture = sectionedLookupFixture(domain);
  const later = dnsChangeMxRecheck(domain, [{ priority: 10, exchange: 'mx-intended.example' }, { priority: 30, exchange: 'mx-before.example' }]);
  later.dns.records.ns = [NEW_NS];
  Object.assign(fixture.rdap.parsed, later.rdap.parsed);
  Object.assign(fixture.diagnostics.rdap, later.diagnostics.rdap);
  Object.assign(fixture.availability.dns, later.dns, {
    records: { ...fixture.availability.dns.records, ...later.dns.records },
    diagnostics: { ...fixture.availability.dns.diagnostics, ...later.dns.diagnostics },
  });
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.getByRole('button', { name: 'Expand details: Web and DNS evidence' }).click();
  await page.locator('details[aria-labelledby="dns-title"] > summary').click();
  await page.getByText('Verify a planned DNS change', { exact: true }).click();
  const review = page.getByRole('region', { name: 'DNS change verification' });
  const plan = { name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dnsChangePlan(domain, { proposedMx: INTENDED_MX }))) };
  await review.getByLabel('Choose a saved DNS change rehearsal').setInputFiles(plan);
  await expect(review.getByRole('region', { name: 'Verification summary' })).toContainText('The required supplied observations match.');
  const mx = review.getByRole('region', { name: /Intended MX/u });
  await expect(mx).toHaveCount(0);
  await expect(review.getByRole('region', { name: 'What still needs checking' })).toHaveCount(0);

  await review.getByLabel(`Also compare the intended MX set for ${domain}`).check();
  await expect(mx).toContainText('Differs from intended MX');
  const previous = dnsChangeMxRecheck(domain);
  previous.dns.observedAt = '2026-08-20T12:00:00.000Z';
  const prior = buildLookupEvidence({ query: domain, type: 'domain', inputHostname: domain, registrableDomain: domain,
    diagnostics: previous.diagnostics, rdap: previous.rdap,
    availability: { domain, observationHostname: domain, dns: previous.dns, applicable: true, state: 'registered', confidence: 'high' },
  } as unknown as Parameters<typeof buildLookupEvidence>[0], { generatedAt: RECHECK_AT });
  await review.getByLabel('Choose an earlier saved Lookup').setInputFiles({
    name: 'earlier.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(prior)),
  });
  await expect(mx).toContainText('MX answer changed');
  await expect(mx).toContainText('Earlier MX · Matches intended MX');
  const [intendedValues, observedValues] = [mx.locator('dl.pair').first().locator('dd').nth(0), mx.locator('dl.pair').first().locator('dd').nth(1)];
  await expect(intendedValues.getByRole('listitem')).toHaveText(['10 mx-intended.example', '20 mx-backup.example']);
  await expect(observedValues.getByRole('listitem')).toHaveText(['10 mx-intended.example', '30 mx-before.example']);
  const pairs = mx.getByRole('list', { name: 'MX exchanges compared' }).getByRole('listitem');
  await expect(pairs).toHaveCount(3);
  await expect(pairs.filter({ hasText: 'mx-backup.example' })).toContainText('Not observed');
  await expect(pairs.filter({ hasText: 'mx-before.example' })).toContainText('Not intended');
  const summary = review.getByRole('region', { name: 'Verification summary' });
  await expect(summary).toContainText('Recursive resolver · MX');
  const rechecks = review.getByRole('region', { name: 'What still needs checking' });
  await expect(rechecks.getByRole('listitem')).toHaveCount(1);
  const comparison = review.getByRole('list', { name: 'DNS change comparison' });
  for (const [first, second] of [[summary, rechecks], [rechecks, mx], [mx, comparison]] as const) {
    expect((await boundingBox(first)).y).toBeLessThan((await boundingBox(second)).y);
  }

  const show = rechecks.getByRole('button', { name: 'Show intended MX comparison' });
  await show.focus();
  await page.keyboard.press('Enter');
  await expect(mx.getByRole('heading', { name: /Intended MX/u })).toBeFocused();
  await expect(mx).toHaveAttribute('aria-current', 'true');
  const evidence = mx.getByText('Supporting evidence: intended MX');
  await evidence.focus();
  await page.keyboard.press('Enter');
  await expect(mx).toContainText('does not prove that mail is delivered');
  await page.keyboard.press('Enter');
  await expect(evidence).toBeFocused();
  await expect(mx).toHaveAttribute('aria-current', 'true');
  await mx.getByRole('button', { name: 'Back to what still needs checking' }).press('Enter');
  await expect(show).toBeFocused();

  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    await expectNoHorizontalOverflow(page);
    expect(await review.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
    const intended = mx.locator('dl.pair').first().locator('dd').nth(0);
    const observed = mx.locator('dl.pair').first().locator('dd').nth(1);
    expect(Math.abs((await boundingBox(intended)).y - (await boundingBox(observed)).y)).toBeLessThanOrEqual(1);
    const registry = comparison.getByRole('listitem').filter({ hasText: 'Registry RDAP publication · NS' });
    const planned = registry.locator('dd').nth(1), seen = registry.locator('dd').nth(2);
    expect(Math.abs((await boundingBox(planned)).y - (await boundingBox(seen)).y)).toBeLessThanOrEqual(1);
    if (captureVisualEvidenceEnabled()) await review.screenshot({ path: testInfo.outputPath(`dns-change-mx-${theme}-${width}.png`) });
  }
  await review.getByLabel(`Also compare the intended MX set for ${domain}`).uncheck();
  await expect(mx).toHaveCount(0);
  expect(requests).toBe(1);
});

test('the service review retains all admitted nameserver and mail dependencies plus the HTTP host', async ({ page }, testInfo) => {
  const fixture = sectionedLookupFixture('dependencies.example');
  Object.assign(fixture.availability.dns, {
    status: 'success', complete: true,
    diagnostics: { cname: { status: 'not_found' }, https: { status: 'not_found' }, ns: { status: 'success' }, mx: { status: 'success' } },
    records: {
      ...fixture.availability.dns.records,
      ns: Array.from({ length: 12 }, (_, index) => `ns-${index}.provider.example`),
      mx: Array.from({ length: 12 }, (_, index) => ({ priority: index, exchange: `mx-${index}.provider.example` })),
    },
  });
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill('dependencies.example');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.getByRole('button', { name: 'Expand details: Web and DNS evidence' }).click();
  const review = page.locator('details.dependency-review');
  await review.locator(':scope > summary').click();
  await expect(review.locator('.dependency-grid > article')).toHaveCount(25);
  await expect(review).toContainText('25 dependency observations retained');
  await expect(review.locator('.dependency-grid').getByText('mx-11.provider.example', { exact: true })).toBeVisible();
  await expect(review.locator('.dependency-grid > article').filter({ hasText: 'HTTP' })).toContainText('www.dependencies.example');
  expect(requests).toBe(1);
  for (const width of [320, 1280]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await review.screenshot({ path: testInfo.outputPath(`dependencies-${width}-${theme}.png`) });
  }
});

test('a data-heavy Lookup result groups evidence into navigable sections', {
  tag: [
    '@analyst-journey',
    '@journey-first-domain-assessment',
    '@journey-acquisition-uncertainty-review',
  ],
}, async ({ page }, testInfo) => {
  test.slow();
  const reviewedAt = new Date('2026-08-21T12:00:00.000Z');
  await page.clock.setFixedTime(reviewedAt);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const sectionedResult = {
    ...sectionedLookupFixture('sectioned-result.invalid'),
    observedAt: reviewedAt.toISOString(),
  };
  Object.assign(sectionedResult.rdap, { fetchedAt: '2026-08-21T11:00:00.000Z' });
  Object.assign(sectionedResult.whois.parsed, {
    domainName: 'different.invalid',
  });
  Object.assign(sectionedResult.availability.dns, {
    limitations: ['The DNS collection is incomplete for this bounded comparison.'],
  });
  const lookupRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/lookup') lookupRequests.push(request.url());
  });
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(sectionedResult),
  }));
  await page.goto('/lookup');
  await page.locator('#query').fill('sectioned-result.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();

  const controls = page.getByRole('region', { name: 'Evidence families' });
  const visibility = controls.getByRole('group', { name: 'Evidence family visibility' });
  await expect(visibility.getByRole('button', { name: 'Collapse all' })).toBeDisabled();
  await visibility.getByRole('button', { name: 'Expand all' }).click();
  await expect(visibility.getByRole('button', { name: 'Expand all' })).toBeDisabled();

  const localNav = page.getByRole('navigation', { name: 'Result sections', includeHidden: true });
  await expect(localNav).toBeVisible();
  await expect(localNav.getByRole('link', { name: 'Overview' })).toBeVisible();
  await expect(localNav.getByRole('link', { name: 'Web & DNS' })).toBeVisible();
  await expect(localNav.getByRole('link', { name: 'Registration' })).toBeVisible();
  await expect(localNav.getByRole('link', { name: 'Relationships & history' })).toBeVisible();
  await expect(localNav.getByRole('link', { name: 'Source quality' })).toBeVisible();
  await expect(localNav.getByRole('link', { name: 'Advanced' })).toBeVisible();
  const activeNavigation = localNav.locator('a.active');
  await expect(activeNavigation).toHaveAttribute('aria-current', 'location');

  await expect(page.getByRole('heading', { name: 'Overview', level: 3 })).toBeVisible();
  // Key facts retain each value's source and state, using the same projection
  // as the CLI terminal view.
  const keyFacts = page.getByRole('region', { name: 'Key facts' });
  await expect(keyFacts.locator('[data-fact-id="registration.registrar"] dd')).toContainText('Fixture Registrar LLC');
  await expect(keyFacts.locator('[data-fact-id="registration.registrar"] dd')).toContainText('Registry RDAP · success');
  await expect(keyFacts.locator('[data-fact-id="dns.addresses"] dd')).toContainText('192.0.2.10');
  await expect(keyFacts.locator('[data-fact-id="dns.addresses"] dd')).toContainText('DNS · partial');
  await expect(keyFacts.locator('[data-fact-id="tls.issuer"] dd')).toContainText('Not collected');
  await expect(keyFacts.locator('[data-fact-id="http.response_status"] small')).toHaveText(/^HTTP · success · Checked 13 (?:Jul|July) 2026(?:,| at) 00:00:00 UTC$/u);
  await expect(keyFacts.locator('[data-fact-id="registration.created"] small time')).toHaveAttribute('datetime', '2026-08-21T11:00:00.000Z');
  await expect(keyFacts.getByRole('link', { name: 'Registration sources' })).toHaveAttribute('href', '#registry');
  const authoritySummary = page.getByText('Registration authority and observed object', { exact: true });
  await authoritySummary.click();
  const registryEdition = page.getByRole('region', { name: 'Review a selected registry edition' });
  await expect(authoritySummary.locator('..')).toContainText('Fixture Registrar LLC');
  await expect(authoritySummary.locator('..')).toContainText('Registry RDAP · success');
  await expect(authoritySummary.locator('..')).toContainText('No shared-suffix or alias clue; tenancy is unknown');
  await registryEdition.getByLabel('Choose source edition').setInputFiles({
    name: 'selected-edition.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      meta: { source: REGISTRY_AUTHORITY_EDITIONS.root.declaredSource, specversion: 1, generated: '2026-08-21T00:00:00Z' },
      domains: [{ name: 'invalid', type: 'generic', manager: { organization: 'Fixture Registry', email: 'private@example.test' } }],
    })),
  });
  await expect(registryEdition).toContainText('Fixture Registry');
  await expect(registryEdition).not.toContainText('private@example.test');
  await expect(registryEdition).toContainText('sha256:');
  await registryEdition.getByText('Compare a second edition', { exact: true }).click();
  const worker = page.waitForEvent('worker', candidate => candidate.url().includes('registry-authority-edition'));
  const nextEdition = Buffer.from(JSON.stringify({
    meta: { source: REGISTRY_AUTHORITY_EDITIONS.root.declaredSource, specversion: 1, generated: '2026-08-22T00:00:00Z' },
    domains: [{ name: 'invalid', type: 'generic', manager: { organization: 'Other Fixture Registry' } },
      ...Array.from({ length: 1_600 }, (_, index) => ({ name: `fixture${index}`, extra: 'x'.repeat(2_000) }))],
  }));
  expect(nextEdition.byteLength).toBeGreaterThan(3_000_000);
  await registryEdition.getByLabel('Choose comparison edition').setInputFiles({
    name: 'second-edition.json', mimeType: 'application/json', buffer: nextEdition,
  });
  await worker;
  const comparedEditions = registryEdition.getByRole('region', { name: 'Registry edition comparison' });
  await expect(comparedEditions.getByRole('listitem').filter({ hasText: 'Delegation manager' })).toContainText('Retained values differ');
  await expect(comparedEditions).toContainText('2026-08-21T00:00:00.000Z');
  await expect(comparedEditions).toContainText('2026-08-22T00:00:00.000Z');
  await expect(comparedEditions.getByText(/sha256:/u)).toHaveCount(2);
  await expect(comparedEditions).toContainText('Other Fixture Registry');
  const authorityViewport = page.viewportSize();
  const authorityTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const [width, theme] of [[320, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    await expectNoHorizontalOverflow(page);
    expect(await registryEdition.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
  }
  if (authorityViewport) await page.setViewportSize(authorityViewport);
  await page.evaluate(value => { if (value === undefined) delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = value; }, authorityTheme);
  await authoritySummary.click();
  await authoritySummary.click();
  await expect(registryEdition).not.toContainText('Fixture Registry');
  await expect(comparedEditions).toHaveCount(0);
  await authoritySummary.click();
  await expect(page.getByRole('heading', { name: 'Web and DNS evidence' })).toBeVisible();
  // Saved website snapshots compare against the collected evidence, so they follow it.
  expect(await page.locator('#web-evidence').evaluate((section) => {
    const http = section.querySelector('#evidence-http'), snapshots = [...section.querySelectorAll('h4, h3')]
      .find((heading) => heading.textContent?.trim() === 'Website profile snapshots');
    return Boolean(http && snapshots && http.compareDocumentPosition(snapshots) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  await expect(page.getByRole('heading', { name: /Registration$/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Validated lookup response' })).toBeVisible();
  await expect(page.getByLabel('Source diagnostics')).toContainText('rdap');

  // The D3-backed visual is paired with a complete, keyboard-operable source
  // rail. It does not replace the detailed source sections.
  const topology = page.getByRole('region', { name: 'Where this result came from' });
  await expect(topology).toBeVisible();
  await expect(topology.getByRole('img', { name: 'Where this result came from visual overview' })).toBeVisible();
  const visualKey = topology.getByRole('group', { name: 'Evidence topology visual key' });
  await expect(visualKey).toContainText('Registry');
  await expect(visualKey).toContainText('Network');
  await expect(visualKey).toContainText('Web');
  await expect(visualKey).toContainText('Derived');
  await expect(visualKey).toContainText('Analyst');
  await expect(visualKey).toContainText('Colour, shape, and icon identify each evidence family');
  await expect(visualKey).toContainText('Dot and label show evidence state');
  for (const [family, sectionTitleId] of [
    ['registry', 'registry-title'],
    ['network', 'relationships-history-title'],
    ['web', 'web-evidence-title'],
    ['derived', 'source-quality-title'],
    ['analyst', 'case-response-title'],
  ] as const) {
    const keyColour = await visualKey.locator(`.key-item.family-${family} i`).evaluate((key) => getComputedStyle(key).borderColor);
    const sectionColour = await page.locator(`#${sectionTitleId}`).evaluate((heading) => getComputedStyle(heading).color);
    expect(keyColour).toBe(sectionColour);
  }
  const topologyCopies = topology.locator('foreignObject.node-copy');
  await expect(topologyCopies.first()).toBeVisible();
  expect(await topologyCopies.evaluateAll((copies) => copies.every((copy) => {
    const text = copy.firstElementChild;
    const copyRect = copy.getBoundingClientRect();
    const nodeRect = copy.closest('g')?.querySelector(':scope > .node-surface')?.getBoundingClientRect();
    const styles = text ? getComputedStyle(text) : null;
    const wrapped = copy.classList.contains('wrapped');
    return Boolean(
      text
      && nodeRect
      && copyRect.left >= nodeRect.left - 0.5
      && copyRect.right <= nodeRect.right + 0.5
      && copyRect.top >= nodeRect.top - 0.5
      && copyRect.bottom <= nodeRect.bottom + 0.5
      && styles?.overflow === 'hidden'
      && (wrapped
        ? styles.textOverflow === 'clip'
          && styles.whiteSpace === 'normal'
          && text.scrollWidth <= text.clientWidth
          && text.scrollHeight <= text.clientHeight
        : styles.textOverflow === 'ellipsis'
          && styles.whiteSpace === 'nowrap')
    );
  }))).toBe(true);
  const sourceRail = topology.getByRole('list', { name: 'Evidence item status' });
  const mappedEvidenceCount = await sourceRail.getByRole('listitem').count();
  const derivedCount = await sourceRail.locator('.family-derived').count();
  const directCount = mappedEvidenceCount - derivedCount;
  await expect(topology.locator('.topology-summary strong')).toHaveText(String(mappedEvidenceCount));
  await expect(page.locator('#relationships-history .metric').filter({ hasText: 'mapped direct sources' })).toHaveText(`${directCount} mapped direct sources`);
  await expect(page.locator('#relationships-history .metric').filter({ hasText: 'mapped derived analyses' })).toHaveText(`${derivedCount} mapped derived analyses`);
  await expect(page.getByRole('tab', { name: /^Evidence/ }).locator('span')).toHaveText(String(mappedEvidenceCount));
  await expect(sourceRail.locator('.source-icon')).toHaveCount(await sourceRail.locator('li').count());
  await expect(page.locator('[id="dns-title"]')).toHaveCount(1);
  await expect(page.locator('[id="reverse-dns-title"]')).toHaveCount(1);
  const desktopSourceIcons = topology.locator('.node-source-icon .source-icon');
  await expect(desktopSourceIcons).toHaveCount(await sourceRail.locator('li').count());
  await expect(desktopSourceIcons.first()).toBeVisible();
  const topologyPalette = await topology.evaluate((region) => {
    const styleValue = (selector: string, property: 'fill' | 'stroke') => {
      const element = region.querySelector<SVGElement>(selector);
      return element ? getComputedStyle(element)[property] : '';
    };
    return {
      sourceFamilies: [...region.querySelectorAll<SVGGElement>('.source-node')]
        .map((node) => ({
          family: [...node.classList].find((name) => name.startsWith('family-')) ?? '',
          stroke: getComputedStyle(node.querySelector<SVGElement>('.node-surface')!).stroke,
          icon: getComputedStyle(node.querySelector<SVGElement>('.source-icon')!).color,
        })),
      keyColours: [...region.querySelectorAll<HTMLElement>('.key-item')]
        .map((element) => getComputedStyle(element.querySelector<HTMLElement>('i')!).borderColor),
      successFill: styleValue('.source-node.state-success .status-dot', 'fill'),
      successLabel: getComputedStyle(region.querySelector<HTMLElement>('.state-success .source-state')!).color,
      successEdge: styleValue('.topology-edges path.success', 'stroke'),
      partialFill: styleValue('.source-node.state-partial .status-dot', 'fill'),
    };
  });
  const familyColours = new Map<string, { stroke: string; icon: string }>();
  for (const source of topologyPalette.sourceFamilies) {
    const existing = familyColours.get(source.family);
    if (existing) expect(source).toEqual({ family: source.family, ...existing });
    else familyColours.set(source.family, { stroke: source.stroke, icon: source.icon });
  }
  expect(new Set([...familyColours.values()].map((value) => value.icon)).size).toBe(familyColours.size);
  expect(new Set(topologyPalette.keyColours).size).toBe(topologyPalette.keyColours.length);
  expect(topologyPalette.successFill).not.toBe(topologyPalette.partialFill);
  expect(topologyPalette.successFill).toBe(topologyPalette.successLabel);
  expect(topologyPalette.successEdge).not.toBe(topologyPalette.partialFill);
  expect(await desktopSourceIcons.evaluateAll((icons) => icons.every((icon) => {
    const iconRect = icon.getBoundingClientRect();
    const node = icon.closest('.source-node');
    const discRect = node?.querySelector('.glyph-disc')?.getBoundingClientRect();
    const card = node?.querySelector('.node-surface')?.getBoundingClientRect();
    return Boolean(
      discRect && card
      && Math.abs(discRect.top + discRect.height / 2 - card.top - card.height / 2) <= 1
      && iconRect.width > 0
      && iconRect.width <= 32
      && iconRect.height > 0
      && iconRect.height <= 32
      && iconRect.left >= discRect.left - 2
      && iconRect.right <= discRect.right + 2
      && iconRect.top >= discRect.top - 2
      && iconRect.bottom <= discRect.bottom + 2
    );
  }))).toBe(true);
  await expect(sourceRail.getByRole('link', { name: /Registry RDAP.*success/i })).toHaveAttribute('href', '#evidence-registry');
  await expect(sourceRail.getByRole('link', { name: /WHOIS.*success/i })).toHaveAttribute('href', '#evidence-registry');
  const dnsSource = sourceRail.getByRole('link', { name: /DNS.*partial/i });
  await expect(dnsSource).toHaveAttribute('href', '#evidence-dns');
  await dnsSource.focus();
  await expect(dnsSource.locator('xpath=..')).toHaveClass(/active/);
  await expect(topology.locator('.source-node.family-network.active')).toHaveCount(1);
  await expect(topology.locator('.topology-edges path.active')).toHaveCount(1);

  const visualTabs = page.getByRole('tablist', { name: 'Relationship and history view' });
  const sourcesTab = visualTabs.getByRole('tab', { name: /^Evidence/ });
  await sourcesTab.focus();
  await sourcesTab.press('ArrowRight');
  await expect(visualTabs.getByRole('tab', { name: /^Relationships/ })).toBeFocused();
  await expect(visualTabs.getByRole('tab', { name: /^Relationships/ })).toHaveAttribute('aria-selected', 'true');
  await visualTabs.getByRole('tab', { name: /^Relationships/ }).press('Home');
  await expect(sourcesTab).toBeFocused();
  await expect(sourcesTab).toHaveAttribute('aria-selected', 'true');

  const linkedVisualNode = topology.locator('.source-nodes > g.linked').first();
  const hashBeforeDrag = await page.evaluate(() => window.location.hash);
  await linkedVisualNode.dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20, button: 0 });
  await linkedVisualNode.dispatchEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 20, button: 0 });
  await linkedVisualNode.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 20, button: 0 });
  expect(await page.evaluate(() => window.location.hash)).toBe(hashBeforeDrag);

  await page.getByRole('button', { name: 'Collapse details: Web and DNS evidence' }).click();
  await expect(page.locator('#evidence-dns')).toHaveCount(0);
  await dnsSource.press('Enter');
  await expect(page).toHaveURL(/#evidence-dns$/);
  await expect(page.locator('#evidence-dns')).toBeInViewport();

  await page.getByRole('button', { name: 'Collapse details: Web and DNS evidence' }).click();
  await expect(page.locator('#evidence-dns')).toHaveCount(0);
  await page.evaluate(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname);
    window.location.hash = '#evidence-dns';
  });
  await expect(page).toHaveURL(/#evidence-dns$/);
  await expect(page.locator('#evidence-dns')).toBeInViewport();

  const registrySource = sourceRail.getByRole('link', { name: /Registry RDAP.*success/i });
  await expect(registrySource).toHaveAttribute('href', '#evidence-registry');
  await page.getByRole('button', { name: 'Collapse details: Registration evidence' }).click();
  await expect(page.locator('#evidence-registry')).toHaveCount(0);
  await registrySource.press('Enter');
  await expect(page).toHaveURL(/#evidence-registry$/);
  await expect(page.locator('#evidence-registry')).toBeInViewport();

  await page.getByRole('tab', { name: /^Timeline/ }).click();
  const lifecycle = page.getByRole('region', { name: 'Observed lifecycle' });
  await expect(lifecycle).toBeVisible();
  await expect(lifecycle.getByRole('img', { name: 'Chronological lookup lifecycle overview' })).toBeVisible();
  const lifecycleEventList = lifecycle.locator('ol[aria-label="Lookup lifecycle events"]');
  await expect(lifecycleEventList).toContainText('Domain created');
  await expect(lifecycle.locator('.visual-fallback')).toHaveCSS('clip-path', 'inset(50%)');
  const lifecycleTokens = await lifecycle.locator('g.event').evaluateAll((events) => (
    events.map((event) => ({
      kind: event.getAttribute('data-kind'),
      colour: getComputedStyle(event).getPropertyValue('--event-color').trim(),
    }))
  ));
  const colourByKind = new Map<string | null, string>();
  for (const event of lifecycleTokens) {
    expect(event.colour).not.toBe('');
    expect(colourByKind.get(event.kind) ?? event.colour).toBe(event.colour);
    colourByKind.set(event.kind, event.colour);
  }
  expect([...colourByKind.keys()].sort()).toEqual(['observation', 'registry']);
  expect(new Set(colourByKind.values()).size).toBe(colourByKind.size);
  await expect(lifecycle.locator('.event-shape')).toHaveCount(lifecycleTokens.length);
  await expect(lifecycle.locator('.registry-shape')).toHaveCount(3);
  await expect(lifecycle.locator('.observation-shape')).toHaveCount(1);
  await expect(lifecycle.locator('.visual-legend .shape-circle')).toHaveCount(1);
  await expect(lifecycle.locator('.visual-legend .shape-diamond')).toHaveCount(1);
  await expect(lifecycle.locator('.visual-legend .shape-square')).toHaveCount(1);

  const activationContext = page.getByRole('region', { name: 'Observed service relationship' });
  await expect(activationContext).toBeVisible();
  await expect(activationContext).toContainText('Web response observed');
  await expect(activationContext).toContainText('Mail state inconclusive');
  await expect(activationContext).toContainText('Cross-layer timing inconclusive');

  const atAGlance = page.locator('.at-a-glance');
  const overviewReviews = atAGlance.getByText('Observations and next reviews', { exact: true }).locator('..');
  const openQuestions = atAGlance.getByText(/^Questions needing evidence \([1-9]\d*\)$/u);
  await expect(openQuestions).toBeVisible();
  await expect(overviewReviews).toHaveJSProperty('open', false);
  const questions = openQuestions.locator('..').locator(':scope > ul > li');
  const totalQuestions = Number((await openQuestions.textContent())?.match(/\((\d+)\)/u)?.[1]);
  await expect(questions).toHaveCount(totalQuestions);
  await expect(questions.first()).toBeHidden();
  await openQuestions.press('Enter');
  await expect(questions.first().getByRole('link').first()).toBeVisible();
  await expect(overviewReviews).toHaveJSProperty('open', false);
  await openQuestions.press('Enter');
  await openLookupOverviewReviews(page);
  const nextReviewQueue = atAGlance.locator('.next-actions');
  await expect(nextReviewQueue).toHaveCount(1);
  const nextReviewCounts = await nextReviewQueue.evaluate((queue) => ({
    total: Number(queue.getAttribute('data-total')),
    displayed: Number(queue.getAttribute('data-displayed-count')),
    omitted: Number(queue.getAttribute('data-omitted-count')),
    rendered: queue.querySelectorAll('.next-action').length,
  }));
  expect(nextReviewCounts.total).toBe(nextReviewCounts.displayed + nextReviewCounts.omitted);
  expect(nextReviewCounts.displayed).toBe(nextReviewCounts.rendered);
  expect(nextReviewCounts.displayed).toBeLessThanOrEqual(3);
  const factBackedReviews = nextReviewQueue.locator('.next-action[data-basis="decision_fact"]');
  expect(await factBackedReviews.count()).toBeGreaterThan(0);
  for (const action of await factBackedReviews.all()) {
    const contributingFactIds = (await action.getAttribute('data-contributing-fact-ids'))
      ?.split(',').filter(Boolean) ?? [];
    expect(contributingFactIds.length).toBeGreaterThan(0);
    expect(contributingFactIds.every((id) => /^lookup-(?:decision|evidence):[a-z0-9._:-]+$/u.test(id))).toBe(true);
    await expect(action).not.toContainText(/Decision Fact|lookup-(?:decision|evidence):/u);
    const sourceDetail = action.locator('..').locator('details.action-evidence');
    await expect(sourceDetail).toHaveCount(1);
    await expect(sourceDetail.locator('.action-facts')).toHaveCount(contributingFactIds.length);
    await expect(sourceDetail.locator('.action-facts').first()).toBeHidden();
    const sourceToggle = sourceDetail.locator('summary');
    await sourceToggle.focus();
    await sourceToggle.press('Enter');
    for (const id of contributingFactIds) {
      const reference = sourceDetail.locator('.action-facts code').filter({ hasText: id });
      await expect(reference).toBeVisible();
    }
    await expect(sourceDetail.locator('.metric-item-link').first()).toBeVisible();
    await sourceToggle.press('Space');
    await expect(sourceDetail.locator('.action-facts').first()).toBeHidden();
    await expect(sourceToggle).toBeFocused();
  }
  expect(await nextReviewQueue.locator('.next-action').evaluateAll((actions) => actions.every((action) => (
    /^#[a-z0-9](?:[a-z0-9._:-]{0,159})$/u.test(action.getAttribute('href') ?? '')
  )))).toBe(true);

  const taskQuestion = analystQuestion(page);
  await taskQuestion.selectOption('acquisition');
  const acquisitionAction = nextReviewQueue.locator('[data-action-id="review-acquisition-dependencies"]');
  await expect(acquisitionAction).toHaveCount(1);
  await expect(acquisitionAction).toHaveAttribute('data-basis', 'task_context');
  await expect(acquisitionAction).toHaveAttribute('data-contributing-fact-ids', '');
  await expect(acquisitionAction.locator('..').locator('.contextual-note')).toContainText('Task context; not an observed finding.');
  const furtherReviews = atAGlance.locator('.further-reviews');
  await expect(furtherReviews).toHaveCount(1);
  const primaryCount = Number(await nextReviewQueue.getAttribute('data-displayed-count'));
  const allCount = Number(await nextReviewQueue.getAttribute('data-total'));
  expect(allCount).toBeGreaterThan(primaryCount);
  const moreToggle = furtherReviews.locator(':scope > summary');
  await moreToggle.focus();
  await moreToggle.press('Enter');
  await expect(furtherReviews.locator('.next-action')).toHaveCount(allCount - primaryCount);
  const allReviewIds = await atAGlance.locator('.next-action').evaluateAll((actions) => actions.map((action) => action.getAttribute('data-action-id')));
  expect(allReviewIds).toHaveLength(allCount);
  expect(new Set(allReviewIds).size).toBe(allCount);
  await moreToggle.press('Space');
  await expect(furtherReviews.locator('.next-action')).toHaveCount(0);
  await expect(moreToggle).toBeFocused();
  expect(lookupRequests).toHaveLength(1);

  await taskQuestion.selectOption('brand');
  expect(lookupRequests).toHaveLength(1);
  const detailedAssessment = page.locator('details.detailed-assessment');
  // The assessment disclosure uses the same toggle icon as the evidence families.
  const assessmentToggle = detailedAssessment.locator(':scope > summary .assessment-toggle');
  await expect(assessmentToggle).toHaveText('Open assessment');
  await expect(assessmentToggle.locator('.toggle-icon')).not.toHaveClass(/expanded/u);
  await detailedAssessment.locator(':scope > summary').click();
  await expect(detailedAssessment).toHaveAttribute('open', '');
  await expect(assessmentToggle.locator('.toggle-icon')).toHaveClass(/expanded/u);
  const impactPlan = detailedAssessment.locator('details.impact-plan');
  await expect(impactPlan).toHaveCount(1);
  const impactStateBefore = await page.evaluate(() => {
    const state = window as typeof window & { __reviewDisclosureWrites?: number };
    state.__reviewDisclosureWrites = 0;
    const count = () => { state.__reviewDisclosureWrites = (state.__reviewDisclosureWrites ?? 0) + 1; };
    const originalPut = IDBObjectStore.prototype.put;
    const originalAdd = IDBObjectStore.prototype.add;
    const originalDelete = IDBObjectStore.prototype.delete;
    const originalClear = IDBObjectStore.prototype.clear;
    const originalSetItem = Storage.prototype.setItem;
    const originalRemoveItem = Storage.prototype.removeItem;
    const originalStorageClear = Storage.prototype.clear;
    IDBObjectStore.prototype.put = function put(value: unknown, key?: IDBValidKey) { count(); return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key); };
    IDBObjectStore.prototype.add = function add(value: unknown, key?: IDBValidKey) { count(); return key === undefined ? originalAdd.call(this, value) : originalAdd.call(this, value, key); };
    IDBObjectStore.prototype.delete = function deleteRecord(query: IDBValidKey | IDBKeyRange) { count(); return originalDelete.call(this, query); };
    IDBObjectStore.prototype.clear = function clear() { count(); return originalClear.call(this); };
    Storage.prototype.setItem = function setItem(key: string, value: string) { count(); return originalSetItem.call(this, key, value); };
    Storage.prototype.removeItem = function removeItem(key: string) { count(); return originalRemoveItem.call(this, key); };
    Storage.prototype.clear = function clear() { count(); return originalStorageClear.call(this); };
    return {
      hash: window.location.hash,
      localStorage: Object.fromEntries(Object.entries(localStorage).sort(([left], [right]) => left.localeCompare(right))),
      sessionStorage: Object.fromEntries(Object.entries(sessionStorage).sort(([left], [right]) => left.localeCompare(right))),
    };
  });
  const impactSummary = impactPlan.locator(':scope > summary');
  const questionReviews = detailedAssessment.getByRole('region', { name: 'Next reviews for your question' });
  const selectedQuestion = questionReviews.getByRole('combobox', { name: 'Question to review' });
  await selectedQuestion.selectOption('brand-resemblance');
  const brandContextReview = questionReviews.locator('[data-requirement-id="reviewed-brand-profile"]');
  await expect(brandContextReview).toBeVisible();
  await expect(brandContextReview.getByRole('link')).toHaveAttribute('href', '#case-response');
  await brandContextReview.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(brandContextReview).toContainText('does not start a network request');
  await selectedQuestion.selectOption('current-web-observation');
  await expect(brandContextReview).toHaveCount(0);
  // This fixture has complete HTTP evidence and no TLS observation.
  const websiteReviews = questionReviews.getByRole('list');
  await expect(websiteReviews).toHaveCount(1);
  await expect(websiteReviews.getByRole('listitem')).toHaveCount(1);
  await expect(websiteReviews.getByRole('link', { name: 'TLS', exact: true }))
    .toHaveAttribute('href', '#evidence-tls');
  await selectedQuestion.selectOption('brand-resemblance');
  await expect(brandContextReview).toBeVisible();
  expect(lookupRequests).toHaveLength(1);
  const originalViewport = page.viewportSize();
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const theme of ['light', 'dark']) for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await questionReviews.screenshot({ path: testInfo.outputPath(`question-reviews-${theme}-${width}.png`) });
  }
  await page.evaluate(value => { if (value) document.documentElement.dataset.theme = value; else delete document.documentElement.dataset.theme; }, originalTheme);
  if (originalViewport) await page.setViewportSize(originalViewport);
  await impactSummary.focus();
  await impactSummary.press('Enter');
  await expect(impactPlan).toHaveAttribute('open', '');
  const impactCounts = await impactPlan.evaluate((plan) => ({
    total: Number(plan.getAttribute('data-total')),
    displayed: Number(plan.getAttribute('data-displayed-count')),
    omitted: Number(plan.getAttribute('data-omitted-count')),
    rendered: plan.querySelectorAll('.impacts > li').length,
  }));
  expect(impactCounts.total).toBe(impactCounts.displayed + impactCounts.omitted);
  expect(impactCounts.displayed).toBe(impactCounts.rendered);
  const factBackedImpacts = impactPlan.locator('.impacts > li[data-basis="decision_fact"]');
  const localImpacts = impactPlan.locator('.impacts > li[data-mode="local_review"]');
  const networkImpacts = impactPlan.locator('.impacts > li[data-mode="network_collection"]');
  expect(await factBackedImpacts.count()).toBeGreaterThan(0);
  expect(await localImpacts.count()).toBeGreaterThan(0);
  expect(await networkImpacts.count()).toBeGreaterThan(0);
  const tlsImpact = impactPlan.locator('[data-fact-id="lookup-evidence:tls"]');
  const pageIdentityImpact = impactPlan.locator('[data-fact-id="lookup-evidence:page-identity"]');
  await expect(tlsImpact).toHaveAttribute('data-evidence-state', 'unknown');
  await expect(tlsImpact).toHaveAttribute('data-freshness', 'unknown');
  await expect(tlsImpact.locator('.fact-id')).toContainText('lookup-evidence:tls');
  await expect(tlsImpact.locator('[data-provenance="direct_observation"]')).toContainText('Direct observation');
  await expect(tlsImpact.locator('[data-freshness="unknown"]')).toHaveAttribute('data-tone', 'caution');
  await expect(pageIdentityImpact).toHaveAttribute('data-evidence-state', 'unknown');
  await expect(pageIdentityImpact).toHaveAttribute('data-freshness', 'unknown');
  const localImpact = localImpacts.first();
  await expect(localImpact).toHaveAttribute('data-basis', 'task_context');
  await expect(localImpact).toHaveAttribute('data-fact-id', '');
  await expect(localImpact.locator('.context-note')).toContainText('No Decision Fact or collected-evidence provenance');
  await expect(localImpact.locator('[data-provenance]')).toHaveCount(0);
  await expect(localImpact.locator('.limitation')).toContainText('No reviewed Brand Profile is active');
  await expect(localImpact).toContainText('does not start a network request');
  expect(await impactPlan.locator('.impacts a').evaluateAll((links) => links.every((link) => (
    /^#[a-z0-9](?:[a-z0-9._:-]{0,159})$/u.test(link.getAttribute('href') ?? '')
  )))).toBe(true);
  expect(await page.evaluate(() => ({
    hash: window.location.hash,
    localStorage: Object.fromEntries(Object.entries(localStorage).sort(([left], [right]) => left.localeCompare(right))),
    sessionStorage: Object.fromEntries(Object.entries(sessionStorage).sort(([left], [right]) => left.localeCompare(right))),
    writes: (window as typeof window & { __reviewDisclosureWrites?: number }).__reviewDisclosureWrites ?? 0,
  }))).toEqual({ ...impactStateBefore, writes: 0 });
  expect(lookupRequests).toHaveLength(1);

  await taskQuestion.selectOption('general');
  expect(lookupRequests).toHaveLength(1);
  await expect(atAGlance.getByRole('heading', { name: 'Checks and disagreements' })).toBeVisible();
  await expect(detailedAssessment.locator('.at-a-glance, .decision-support')).toHaveCount(0);
  const presentationStateBefore = await page.evaluate(() => ({
    hash: window.location.hash,
    localStorage: Object.fromEntries(Object.entries(localStorage).sort(([left], [right]) => left.localeCompare(right))),
    sessionStorage: Object.fromEntries(Object.entries(sessionStorage).sort(([left], [right]) => left.localeCompare(right))),
  }));
  const disagreementTrigger = atAGlance.locator('[data-metric-id="disagreements"]');
  await expect(disagreementTrigger).toHaveAttribute('data-count', '1');
  await disagreementTrigger.click();
  const metricDetail = atAGlance.locator('#lookup-metric-detail');
  await expect(metricDetail).toHaveAttribute('data-selected-metric-id', 'disagreements');
  const disagreement = metricDetail.locator('[data-fact-id="lookup-decision:registry-whois-domain"]');
  await expect(disagreement).toContainText('Domain differs between registration sources');
  await expect(disagreement).toContainText('Registry RDAP');
  await expect(disagreement).toContainText('WHOIS');
  await expect(disagreement).toContainText('Provider reported');

  const unresolvedTrigger = atAGlance.locator('[data-metric-id="unresolved"]');
  await expect(unresolvedTrigger).toHaveAttribute('data-count', '1');
  await unresolvedTrigger.click();
  await expect(metricDetail).toHaveAttribute('data-selected-metric-id', 'unresolved');
  const unresolved = metricDetail.locator('[data-fact-id="lookup-decision:certificate-policy-caa"]');
  await expect(unresolved).toContainText('DNS');
  await expect(unresolved).toContainText('TLS');
  await expect(unresolved).toContainText('Direct observation');
  await expect(unresolved).toContainText('DNS collection is incomplete');

  expect(await atAGlance.locator('.metric-item-link').evaluateAll((links) => links.every((link) => (
    /^#[a-z0-9](?:[a-z0-9._:-]{0,159})$/u.test(link.getAttribute('href') ?? '')
  )))).toBe(true);
  expect(lookupRequests).toHaveLength(1);
  expect(await page.evaluate(() => ({
    hash: window.location.hash,
    localStorage: Object.fromEntries(Object.entries(localStorage).sort(([left], [right]) => left.localeCompare(right))),
    sessionStorage: Object.fromEntries(Object.entries(sessionStorage).sort(([left], [right]) => left.localeCompare(right))),
  }))).toEqual(presentationStateBefore);

  await taskQuestion.selectOption('acquisition');
  await expect(taskQuestion).toHaveValue('acquisition');
  const acquisitionReview = page.locator('details.acquisition');
  await expect(acquisitionReview).toContainText('Acquisition due diligence');
  await expect(acquisitionReview).not.toHaveAttribute('open', '');
  await acquisitionReview.locator(':scope > summary').click();
  await expect(acquisitionReview).toContainText('Registration observed');
  await expect(acquisitionReview).toContainText('Transfer or update constraints observed');
  await expect(acquisitionReview).toContainText(/published escalation route/iu);
  await expect(acquisitionReview).toContainText('does not value a domain');
  const acquisitionContext = acquisitionReview.getByLabel('Acquisition evidence context');
  await expect(acquisitionContext).toContainText('sectioned-result.invalid');
  await expect(acquisitionContext.locator('time')).toHaveAttribute('datetime', reviewedAt.toISOString());
  const acquisitionDecision = acquisitionReview.getByRole('region', { name: 'Analyst decision workspace' });
  await acquisitionDecision.getByLabel('Current decision').selectOption('continue_manual_review');
  await acquisitionDecision.getByLabel('Registry eligibility and current availability checked').check();
  await acquisitionDecision.getByLabel('Rationale or unresolved questions').fill('Continue manual checks with the current evidence limitations.');
  const beforeAcquisitionNavigation = await page.evaluate(() => ({
    hash: window.location.hash,
    localStorage: Object.fromEntries(Object.entries(localStorage)),
    sessionStorage: Object.fromEntries(Object.entries(sessionStorage)),
  }));
  const acquisitionPrompts = acquisitionReview.locator('details.review-prompts');
  await expect(acquisitionPrompts).not.toHaveAttribute('open', '');
  await acquisitionPrompts.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(acquisitionPrompts).toHaveAttribute('open', '');
  const transferPrompt = acquisitionPrompts.getByRole('button', { name: 'Confirm observed transfer constraints Review', exact: true });
  await transferPrompt.focus();
  await page.keyboard.press('Enter');
  await expect(acquisitionReview.getByRole('article', { name: 'Confirm observed transfer constraints', exact: true })).toBeFocused();
  const promptLabels = await acquisitionPrompts.locator('button > span').allTextContents();
  expect(promptLabels.length).toBeGreaterThan(0);
  for (const label of promptLabels) {
    await acquisitionPrompts.getByRole('button').filter({ has: page.getByText(label, { exact: true }) }).click();
    await expect(acquisitionReview.getByRole('article', { name: label, exact: true })).toBeFocused();
  }
  await expect(acquisitionDecision.getByLabel('Current decision')).toHaveValue('continue_manual_review');
  await expect(acquisitionDecision.getByLabel('Registry eligibility and current availability checked')).toBeChecked();
  await expect(acquisitionDecision.getByLabel('Rationale or unresolved questions')).toHaveValue('Continue manual checks with the current evidence limitations.');
  expect(await page.evaluate(() => ({
    hash: window.location.hash,
    localStorage: Object.fromEntries(Object.entries(localStorage)),
    sessionStorage: Object.fromEntries(Object.entries(sessionStorage)),
  }))).toEqual(beforeAcquisitionNavigation);
  expect(lookupRequests).toHaveLength(1);
  const acquisitionViewport = page.viewportSize();
  const acquisitionTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const theme of ['light', 'dark']) for (const width of [320, 390, 1280, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await expectNoHorizontalOverflow(page);
    await acquisitionContext.scrollIntoViewIfNeeded();
    if (captureVisualEvidenceEnabled() && [320, 1280].includes(width)) {
      await page.screenshot({ path: testInfo.outputPath(`acquisition-${theme}-${width}.png`) });
      if (width === 320) {
        await acquisitionDecision.getByLabel('Reopen acquisition review (JSON, up to 15 MiB)').scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`acquisition-form-${theme}-${width}.png`) });
      }
    }
    const acquisitionGeometry = await acquisitionReview.evaluate(element => ({ width: element.clientWidth, contentWidth: element.scrollWidth }));
    expect(acquisitionGeometry.contentWidth, `${theme} acquisition panel at ${width}px`).toBeLessThanOrEqual(acquisitionGeometry.width + 1);
  }
  const acquisitionAccessibility = await new AxeBuilder({ page }).include('details.acquisition')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(acquisitionAccessibility.violations).toEqual([]);
  if (acquisitionViewport) await page.setViewportSize(acquisitionViewport);
  await page.evaluate(theme => {
    if (theme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, acquisitionTheme);
  const acquisitionDownload = page.waitForEvent('download');
  await acquisitionDecision.getByRole('button', { name: 'Download acquisition review' }).click();
  const originalDownload = await acquisitionDownload;
  await expect(originalDownload.suggestedFilename()).toMatch(/^whoisleuth-acquisition-review-.+\.json$/u);
  await expect(acquisitionDecision.getByRole('status')).toContainText('draft acquisition review');
  const originalContent = Buffer.concat(await (await originalDownload.createReadStream()).toArray()).toString('utf8');
  const originalPacket = JSON.parse(originalContent) as AcquisitionDecisionPacket;
  const historical = structuredClone(originalPacket);
  historical.generatedAt = '2020-01-01T00:00:00.000Z'; historical.evidenceObservedAt = '2019-12-01T00:00:00.000Z';
  historical.analystReview = { decision: 'pause', rationale: 'Historical private rationale.', reviewedChecks: [...ACQUISITION_MANUAL_CHECKS], outstandingChecks: [], state: 'reviewed' };
  Reflect.set(historical.evidenceReview.items[0]!, 'detail', 'Historical evidence must not replace current Lookup evidence.');
  const { integrity: oldIntegrity, ...unsignedHistorical } = historical;
  historical.integrity = { ...oldIntegrity, digestSha256: `sha256:${createHash('sha256').update(canonicalArtifactJsonV2(unsignedHistorical)).digest('hex')}` };
  const reopenInput = acquisitionDecision.getByLabel('Reopen acquisition review (JSON, up to 15 MiB)', { exact: true });
  const currentRationale = acquisitionDecision.getByLabel('Rationale or unresolved questions');
  await currentRationale.fill('Fresh edits remain until deliberate acceptance.');
  const tampered = structuredClone(historical); tampered.analystReview.rationale = 'Changed without digest.';
  await reopenInput.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tampered)) });
  await expect(acquisitionDecision.getByRole('status')).toContainText('failed its integrity check');
  await expect(currentRationale).toHaveValue('Fresh edits remain until deliberate acceptance.');
  const selectedPacket = { name: 'historical.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(historical)) };
  await reopenInput.setInputFiles(selectedPacket);
  const historicalPreview = acquisitionDecision.getByRole('region', { name: 'Verified historical acquisition review' });
  await expect(historicalPreview).toContainText('2019-12-01T00:00:00.000Z');
  await expect(currentRationale).toHaveValue('Fresh edits remain until deliberate acceptance.');
  await acquisitionDecision.getByRole('button', { name: 'Cancel reopen', exact: true }).click();
  await expect(currentRationale).toHaveValue('Fresh edits remain until deliberate acceptance.');
  await reopenInput.setInputFiles(selectedPacket);
  await acquisitionDecision.getByRole('button', { name: 'Accept historical manual fields', exact: true }).click();
  await expect(currentRationale).toHaveValue('Historical private rationale.');
  await expect(acquisitionReview.locator('.review-grid').first()).not.toContainText('Historical evidence must not replace current Lookup evidence.');
  await acquisitionDecision.getByRole('button', { name: 'Download acquisition review' }).click();
  await expect(acquisitionDecision.getByRole('status')).toContainText('Reconfirm');
  await acquisitionDecision.getByRole('checkbox', { name: /^I reconfirm this decision/u }).check();
  const renewedDownload = page.waitForEvent('download');
  await acquisitionDecision.getByRole('button', { name: 'Download acquisition review' }).click();
  const renewed = JSON.parse(Buffer.concat(await (await (await renewedDownload).createReadStream()).toArray()).toString('utf8')) as AcquisitionDecisionPacket;
  expect(renewed.evidenceObservedAt).toBe(originalPacket.evidenceObservedAt);
  expect(renewed.evidenceReview).toEqual(originalPacket.evidenceReview);
  expect(renewed.generatedAt).not.toBe(historical.generatedAt);
  expect(renewed.analystReview.state).toBe('reviewed');
  await expect(acquisitionDecision.getByRole('status')).toContainText('does not confirm durable saving');
  expect(lookupRequests).toHaveLength(1);

  const coverage = page.getByRole('region', { name: 'Evidence coverage' });
  await expect(coverage).toBeVisible();
  const coverageSummary = coverage.getByRole('group', { name: 'Evidence coverage summary' });
  const recordsDisclosure = coverage.locator('details.records-disclosure');
  await expect(recordsDisclosure).not.toHaveAttribute('open', '');
  await recordsDisclosure.locator(':scope > summary').click();
  await expect(recordsDisclosure).toHaveAttribute('open', '');
  await expect(coverage).toContainText('Registry RDAP');
  await expect(coverage).toContainText('WHOIS');
  await expect(coverage).toContainText('DNS');
  await expect(coverage).toContainText('A missing or failed source is not evidence that something is absent');
  const sourceQualityTable = coverage.getByRole('table', { name: 'Source quality and freshness' });
  await expect(sourceQualityTable).toHaveAttribute('aria-colcount', '5');
  await expect(sourceQualityTable.getByRole('row').first().getByRole('columnheader')).toHaveCount(5);
  const qualityRows = sourceQualityTable.locator('.quality-record');
  const qualityRowCount = await qualityRows.count();
  expect(qualityRowCount).toBeGreaterThan(0);
  await expect(sourceQualityTable).toHaveAttribute('data-displayed-row-count', String(qualityRowCount));
  await expect(sourceQualityTable).toHaveAttribute('data-canonical-fact-count', String(qualityRowCount));
  const canonicalStateLabels = qualityRows.locator('.state[data-evidence-state]');
  await expect(canonicalStateLabels).toHaveCount(qualityRowCount);
  const completeRows = await sourceQualityTable.locator('.quality-record[data-counts-as-complete="true"]').count();
  const limitedRows = await sourceQualityTable.locator('.quality-record[data-counts-as-limited="true"]').count();
  expect(completeRows).toBeGreaterThan(0);
  expect(limitedRows).toBeGreaterThan(0);
  await expect(coverageSummary.locator('[data-summary="complete"] strong')).toHaveText(String(completeRows));
  await expect(coverageSummary.locator('[data-summary="limited"] strong')).toHaveText(String(limitedRows));

  const rdapQualityRow = sourceQualityTable.locator('.quality-record[data-evidence-id="rdap"]');
  const dnsQualityRow = sourceQualityTable.locator('.quality-record[data-evidence-id="dns"]');
  const httpQualityRow = sourceQualityTable.locator('.quality-record[data-evidence-id="http"]');
  const availabilityQualityRow = sourceQualityTable.locator('.quality-record[data-evidence-id="availability"]');
  for (const row of [rdapQualityRow, dnsQualityRow, httpQualityRow, availabilityQualityRow]) {
    await expect(row).toHaveCount(1);
  }
  await expect(rdapQualityRow.locator('.state[data-evidence-state="observed"]')).toContainText('Observed');
  await expect(dnsQualityRow.locator('.state[data-evidence-state="partial"]')).toContainText('Partial');
  await expect(rdapQualityRow.locator('[data-provenance="provider_reported"]')).toContainText('Provider reported');
  await expect(dnsQualityRow.locator('[data-provenance="direct_observation"]')).toContainText('Direct observation');
  await expect(availabilityQualityRow.locator('[data-provenance="derived"]')).toContainText('Derived');
  const currentFreshness = rdapQualityRow.locator('.observed > .freshness[data-freshness="current"]');
  const staleFreshness = httpQualityRow.locator('.observed > .freshness[data-freshness="stale"]');
  await expect(currentFreshness).toContainText('Current');
  await expect(staleFreshness).toContainText('Stale');
  const freshnessPlacement = await rdapQualityRow.locator('.observed').evaluate((cell) => {
    const observed = cell.querySelector<HTMLElement>(':scope > .observation-time')!;
    const freshness = cell.querySelector<HTMLElement>(':scope > .freshness')!;
    return {
      observedBottom: observed.getBoundingClientRect().bottom,
      freshnessTop: freshness.getBoundingClientRect().top,
    };
  });
  expect(freshnessPlacement.freshnessTop).toBeGreaterThanOrEqual(freshnessPlacement.observedBottom);
  const neutralPresentation = await rdapQualityRow.evaluate((row) => {
    const reference = row.querySelector<HTMLElement>('.source strong')!;
    const state = row.querySelector<HTMLElement>('.state[data-evidence-state="observed"]')!;
    const freshness = row.querySelector<HTMLElement>('.freshness[data-freshness="current"]')!;
    return {
      reference: getComputedStyle(reference).color,
      state: getComputedStyle(state).color,
      stateTone: state.dataset.tone,
      freshness: getComputedStyle(freshness).color,
      freshnessTone: freshness.dataset.tone,
    };
  });
  expect(neutralPresentation).toEqual({
    reference: neutralPresentation.reference,
    state: neutralPresentation.reference,
    stateTone: 'neutral',
    freshness: neutralPresentation.reference,
    freshnessTone: 'neutral',
  });
  await expect(rdapQualityRow.locator('.state .presentation-icon')).toHaveAttribute('aria-hidden', 'true');
  await expect(currentFreshness.locator('.presentation-icon')).toHaveAttribute('aria-hidden', 'true');
  const providerMark = sourceQualityTable.locator('.presentation-icon[data-icon="evidence-reported"]').first();
  const badgeViewport = page.viewportSize();
  for (const theme of ['light', 'dark']) for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await expect(providerMark).toBeVisible();
    await expect(providerMark.locator('path')).toHaveCount(1);
    await expect(providerMark.locator('circle, text')).toHaveCount(0);
    await expectCentredStatusMarks(sourceQualityTable);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) {
      await providerMark.locator('..').screenshot({ path: testInfo.outputPath(`provider-mark-${theme}-${width}.png`) });
    }
  }
  await page.evaluate(value => { if (value) document.documentElement.dataset.theme = value; else delete document.documentElement.dataset.theme; }, originalTheme);
  if (badgeViewport) await page.setViewportSize(badgeViewport);

  const limitationCell = sourceQualityTable.getByRole('cell', { name: 'Limitations for Reverse DNS' });
  await expect(limitationCell).toHaveAttribute('aria-colspan', '5');
  const recordNotes = limitationCell.locator('details');
  await expect(recordNotes).not.toHaveAttribute('open', '');
  await recordNotes.locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  await expect(recordNotes).toHaveAttribute('open', '');
  const reverseDnsLimitations = limitationCell.locator('section[aria-label="Limitations from Reverse DNS"]');
  await expect(reverseDnsLimitations).toHaveCount(1);
  await expect(reverseDnsLimitations).toBeVisible();
  await expect(reverseDnsLimitations).toContainText('Reverse DNS');
  await expect(reverseDnsLimitations).toContainText('PTR context does not prove hosting control.');

  const freshnessDisclosure = coverage.locator('details.freshness-policy');
  await expect(freshnessDisclosure).not.toHaveAttribute('open', '');
  await freshnessDisclosure.locator(':scope > summary').click();
  await expect(freshnessDisclosure).toHaveAttribute('open', '');
  await coverage.getByRole('combobox', { name: 'Policy', exact: true }).selectOption('analyst-custom');
  await coverage.getByLabel('Registration days').fill('10');
  await coverage.getByLabel('Registration days').blur();
  await expect(coverage).toContainText('Freshness policy · analyst-defined');
  await expect(coverage).toContainText('Thresholds decide when this page suggests refreshing a source');

  await page.getByRole('button', { name: 'Collapse details: Source quality evidence' }).click();
  await page.getByRole('button', { name: 'Expand details: Source quality evidence' }).click();
  await recordsDisclosure.locator(':scope > summary').click();
  await freshnessDisclosure.locator(':scope > summary').click();
  await expect(coverage.getByRole('combobox', { name: 'Policy', exact: true })).toHaveValue('analyst-custom');
  await expect(coverage.getByLabel('Registration days')).toHaveValue('10');

  const registrationFact = page.locator('.summaries article').filter({ hasText: 'Registration' }).first();
  const summaryCards = page.locator('.summaries article');
  const summaryPeerHeight = (await summaryCards.nth(1).boundingBox())?.height ?? 0;
  await registrationFact.getByText('Inspect evidence').click();
  expect((await summaryCards.nth(1).boundingBox())?.height ?? 0).toBeCloseTo(summaryPeerHeight, 0);
  await expect(registrationFact).toContainText('Registry RDAP');
  await expect(registrationFact).toContainText('Authority-aware registration evidence');
  await expect(registrationFact).toContainText('does not recalculate or override');

  const rdapDiagnostic = page.locator('.diagnostics article').filter({ hasText: 'rdap' }).first();
  const diagnosticGrid = page.getByRole('group', { name: 'Source diagnostics' });
  const diagnosticArticles = diagnosticGrid.locator('article');
  const diagnosticStates = diagnosticGrid.locator('article > strong');
  expect(await diagnosticArticles.count()).toBeGreaterThan(0);
  expect(await diagnosticStates.count()).toBe(await diagnosticArticles.count());
  expect(await diagnosticStates.evaluateAll((states) => {
    const reference = document.querySelector<HTMLElement>('.summaries article strong');
    if (!reference) return false;
    const referenceColour = getComputedStyle(reference).color;
    return states.every((state) => getComputedStyle(state).color === referenceColour);
  })).toBe(true);
  await rdapDiagnostic.getByText('Inspect source route').click();
  await expect(rdapDiagnostic).toContainText('IANA RDAP bootstrap discovery');
  await expect(rdapDiagnostic).toContainText('Selected endpoint');

  // Detailed registry records stay collapsed. The complete accepted response is
  // available immediately within the explicitly opened Advanced family.
  await expect(page.locator('.sources > details').first()).not.toHaveAttribute('open', '');
  await expect(page.locator('#raw-data pre')).toBeVisible();
  await expect(page.locator('details.raw')).toHaveCount(0);

  // Keyboard operation: activating an anchor link moves to the section.
  const registryLink = localNav.getByRole('link', { name: 'Registration' });
  await registryLink.focus();
  await registryLink.press('Enter');
  await expect(page).toHaveURL(/#registry$/);
  await expect(page.locator('#registry')).toBeInViewport();
  await expect(registryLink).toHaveAttribute('aria-current', 'location');

  // The DNS status stays visible while its detailed warning is disclosed on demand.
  const dnsCard = page.getByLabel('DNS evidence');
  await expect(dnsCard.locator(':scope > summary .evidence-status')).toHaveText('partial');
  await expect(page.getByText(/A resolver failure is not evidence that a record is absent/)).toBeHidden();
  await dnsCard.locator(':scope > summary').click();
  await expect(page.getByText(/A resolver failure is not evidence that a record is absent/)).toBeVisible();

  const httpCard = page.locator('.http-card');
  await httpCard.locator(':scope > summary').click();
  const redirectDisclosure = httpCard.getByText('Redirect chain · 1 hop');
  await redirectDisclosure.click();
  await expect(httpCard.getByRole('img', { name: 'HTTP redirect path with 1 hop' })).toBeVisible();
  const dependencyReview = page.locator('details.dependency-review');
  await dependencyReview.locator(':scope > summary').click();
  await expect(dependencyReview.getByText('within domain', { exact: true }).first()).toBeVisible();

  for (const size of [
    { width: 3840, height: 2160 },
    { width: 2560, height: 1440 },
    { width: 1920, height: 1080 },
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 768, height: 1024 },
    { width: 700, height: 900 },
    { width: 430, height: 932 },
    { width: 393, height: 852 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(size);
    await expectNoHorizontalOverflow(page);
    const decisionGeometry = await atAGlance.evaluate((section) => ({
      clientWidth: section.clientWidth,
      scrollWidth: section.scrollWidth,
      entriesContained: [...section.querySelectorAll<HTMLElement>('.metric-item')].every((entry) => {
        const entryBox = entry.getBoundingClientRect();
        const sectionBox = section.getBoundingClientRect();
        return entryBox.left >= sectionBox.left - 1 && entryBox.right <= sectionBox.right + 1;
      }),
    }));
    expect(decisionGeometry.scrollWidth).toBeLessThanOrEqual(decisionGeometry.clientWidth + 1);
    expect(decisionGeometry.entriesContained).toBe(true);
    const reviewActionGeometry = await atAGlance.evaluate((section) => ({
      clientWidth: section.clientWidth,
      scrollWidth: section.scrollWidth,
      actionsContained: [...section.querySelectorAll<HTMLElement>('.next-action')].every((action) => {
        const actionBox = action.getBoundingClientRect();
        const sectionBox = section.getBoundingClientRect();
        return actionBox.left >= sectionBox.left - 1 && actionBox.right <= sectionBox.right + 1;
      }),
    }));
    expect(reviewActionGeometry.scrollWidth).toBeLessThanOrEqual(reviewActionGeometry.clientWidth + 1);
    expect(reviewActionGeometry.actionsContained).toBe(true);
    const readinessGeometry = await detailedAssessment.locator('.claim-readiness').evaluate((section) => ({
      clientWidth: section.clientWidth,
      scrollWidth: section.scrollWidth,
    }));
    expect(readinessGeometry.scrollWidth).toBeLessThanOrEqual(readinessGeometry.clientWidth + 1);

    const redirectPath = httpCard.locator('.redirect-path');
    if (size.width <= 720) {
      const mobileRedirects = redirectPath.getByRole('list', { name: 'HTTP redirect steps' });
      await expect(mobileRedirects).toBeVisible();
      await expect(mobileRedirects.getByRole('listitem')).toHaveCount(1);
      await expect(mobileRedirects).toContainText('HTTP 301');
      await expect(mobileRedirects).toContainText('https://sectioned-result.invalid/');
      await expect(mobileRedirects).toContainText('https://www.sectioned-result.invalid/home');
      await expect(mobileRedirects).toContainText('Query omitted from retained provenance');
      const desktopRedirects = httpCard.locator('.disclosure > ol');
      await expect(desktopRedirects).toHaveCount(1);
      await expect(desktopRedirects).toBeHidden();
      const redirectWidth = await redirectPath.evaluate((element) => ({
        client: element.clientWidth,
        scroll: element.scrollWidth,
      }));
      expect(redirectWidth.scroll).toBeLessThanOrEqual(redirectWidth.client);
    }

    await page.getByRole('tab', { name: /^Evidence/ }).click();
    const topologyGraphic = topology.getByRole('img', {
      name: 'Where this result came from visual overview',
      includeHidden: true,
    });
    if (size.width > 700) {
      await expect(topologyGraphic).toBeVisible();
      const graphicBox = await boundingBox(topologyGraphic);
      const panelBox = await boundingBox(topology);
      expect(graphicBox.width).toBeGreaterThan(Math.min(520, panelBox.width * 0.72));
      expect(graphicBox.width).toBeLessThanOrEqual(panelBox.width + 1);
      expect(graphicBox.height).toBeGreaterThan(150);
      expect(graphicBox.height).toBeLessThan(560);
      const svg = topologyGraphic.locator(':scope > svg');
      const scale = await svg.evaluate((element: SVGSVGElement) => element.getBoundingClientRect().width / element.viewBox.baseVal.width);
      expect(scale, 'Evidence maps should fit their container without magnifying the diagram').toBeLessThanOrEqual(1);
    } else {
      await expect(topologyGraphic).toHaveCount(1);
      await expect(topologyGraphic).toBeHidden();
      await expect(topology.locator('.mobile-target')).toBeVisible();
    }

    await page.getByRole('tab', { name: /^Relationships/ }).click();
    const relationshipMap = page.locator('.asset-graph .relationship-map');
    await expect(relationshipMap).toHaveCount(1);
    const mapFrame = relationshipMap.locator('.map-frame');
    const mobileMap = relationshipMap.locator('.map-mobile');
    const mapFrameVisible = await mapFrame.isVisible();
    const mobileMapVisible = await mobileMap.isVisible();
    expect(Number(mapFrameVisible) + Number(mobileMapVisible)).toBe(1);
    if (size.width === 1920 || size.width === 1440) expect(mapFrameVisible).toBe(true);
    if (size.width === 320) expect(mobileMapVisible).toBe(true);
    if (mapFrameVisible) {
      const graphBox = await boundingBox(mapFrame);
      const panelBox = await boundingBox(relationshipMap);
      expect(graphBox.width).toBeGreaterThan(Math.min(500, panelBox.width * 0.7));
      expect(graphBox.width).toBeLessThanOrEqual(panelBox.width + 1);
      expect(graphBox.height).toBeGreaterThan(180);
      expect(graphBox.height).toBeLessThan(700);
      const scale = await mapFrame.locator(':scope > svg').evaluate((element: SVGSVGElement) => element.getBoundingClientRect().width / element.viewBox.baseVal.width);
      expect(scale, 'Relationship maps should not magnify their labels on wide displays').toBeLessThanOrEqual(1);
      expect(await mapFrame.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      expect(await mapFrame.evaluate((element) => getComputedStyle(element).touchAction)).toContain('pinch-zoom');
      if (size.width === 1440) {
        await mapFrame.scrollIntoViewIfNeeded();
        const wheelTarget = await boundingBox(mapFrame);
        const before = await page.evaluate(() => ({
          y: window.scrollY,
          maximum: document.documentElement.scrollHeight - window.innerHeight,
        }));
        const wheelDelta = before.y < before.maximum - 320 ? 320 : -320;
        await page.mouse.move(
          wheelTarget.x + wheelTarget.width / 2,
          wheelTarget.y + Math.min(wheelTarget.height / 2, 180),
        );
        await page.mouse.wheel(0, wheelDelta);
        if (wheelDelta > 0) {
          await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before.y);
        } else {
          await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(before.y);
        }
      }
    } else {
      expect(await mobileMap.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }

    await page.getByRole('tab', { name: /^Timeline/ }).click();
    const lifecycleGraphic = lifecycle.getByRole('img', {
      name: 'Chronological lookup lifecycle overview',
      includeHidden: true,
    });
    if (size.width > 620) {
      await expect(lifecycleGraphic).toBeVisible();
      const graphicBox = await boundingBox(lifecycleGraphic);
      const panelBox = await boundingBox(lifecycle);
      expect(graphicBox.width).toBeGreaterThan(Math.min(500, panelBox.width * 0.7));
      expect(graphicBox.width).toBeLessThanOrEqual(panelBox.width + 1);
      expect(graphicBox.height).toBeGreaterThan(130);
      expect(graphicBox.height).toBeLessThan(520);
      const scale = await lifecycleGraphic.locator(':scope > svg').evaluate((element: SVGSVGElement) => element.getBoundingClientRect().width / element.viewBox.baseVal.width);
      expect(scale, 'Timelines should not magnify their labels on wide displays').toBeLessThanOrEqual(1);
    } else {
      await expect(lifecycleGraphic).toHaveCount(1);
      await expect(lifecycleGraphic).toBeHidden();
      await expect(lifecycle.locator('ol[aria-label="Lookup lifecycle events"]')).toBeVisible();
    }
  }

  // The desktop source graph becomes a connected, full-width source map on
  // narrow screens instead of shrinking every label into the wide SVG.
  await page.getByRole('tab', { name: /^Evidence/ }).click();
  const mobileTopologyGraphic = topology.getByRole('img', {
    name: 'Where this result came from visual overview',
    includeHidden: true,
  });
  await expect(mobileTopologyGraphic).toHaveCount(1);
  await expect(mobileTopologyGraphic).toBeHidden();
  await expect(topology.locator('.mobile-target')).toBeVisible();
  await expect(sourceRail.locator('.source-copy small').first()).toBeVisible();
  const mobileSourceIcons = sourceRail.locator('.source-glyph .source-icon');
  await expect(mobileSourceIcons.first()).toBeVisible();
  expect(await sourceRail.locator('li').evaluateAll(items => items.length > 0 && items.every(item => {
    const rect = item.getBoundingClientRect();
    const badge = item.querySelector('.source-glyph')!.getBoundingClientRect();
    const connector = parseFloat(getComputedStyle(item, '::before').top);
    return Math.abs(rect.top + connector - badge.top - badge.height / 2) <= 1;
  }))).toBe(true);
  expect(await mobileSourceIcons.evaluateAll((icons) => icons.every((icon) => {
    const iconRect = icon.getBoundingClientRect();
    const holderRect = icon.closest('.source-glyph')?.getBoundingClientRect();
    return Boolean(
      holderRect
      && iconRect.width > 0
      && iconRect.width <= 20
      && iconRect.height > 0
      && iconRect.height <= 20
      && iconRect.left >= holderRect.left - 0.5
      && iconRect.right <= holderRect.right + 0.5
      && iconRect.top >= holderRect.top - 0.5
      && iconRect.bottom <= holderRect.bottom + 0.5
    );
  }))).toBe(true);
  expect(await sourceRail.locator('li').evaluateAll((items) => items.every((item) => {
    const listRect = item.parentElement?.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    return Boolean(
      listRect
      && itemRect.width >= 180
      && itemRect.height >= 58
      && itemRect.left >= listRect.left - 0.5
      && itemRect.right <= listRect.right + 0.5
    );
  }))).toBe(true);

  // The wide chronological plot becomes a connected vertical timeline on
  // narrow screens rather than requiring a nested horizontal scrollbar.
  await page.getByRole('tab', { name: /^Timeline/ }).click();
  const mobileLifecycleGraphic = lifecycle.getByRole('img', {
    name: 'Chronological lookup lifecycle overview',
    includeHidden: true,
  });
  await expect(mobileLifecycleGraphic).toHaveCount(1);
  await expect(mobileLifecycleGraphic).toBeHidden();
  const mobileTimeline = lifecycle.locator('ol[aria-label="Lookup lifecycle events"]');
  await expect(mobileTimeline).toBeVisible();
  const connectingRows = mobileTimeline.locator('li:not(:last-child)');
  await expect(connectingRows.first()).toBeVisible();
  const offsets = await connectingRows.evaluateAll(rows => rows.map(row => {
    const marker = row.querySelector('.event-marker')!.getBoundingClientRect();
    const line = getComputedStyle(row, '::after');
    return Math.abs(marker.left + marker.width / 2 - (row.getBoundingClientRect().left + parseFloat(line.left) + parseFloat(line.width) / 2));
  }));
  expect(offsets.filter(offset => !Number.isFinite(offset) || offset > 0.6)).toEqual([]);
  expect(await mobileTimeline.locator('li').evaluateAll((items) => items.every((item) => {
    const listRect = item.parentElement?.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    return Boolean(listRect && itemRect.left >= listRect.left - 0.5 && itemRect.right <= listRect.right + 0.5);
  }))).toBe(true);

  // Mobile uses one compact native section picker instead of a horizontally
  // scrolling trace strip. The chosen destination clears the sticky toolbar.
  await expect(localNav).toHaveCount(1);
  await expect(localNav).toBeHidden();
  const sectionPicker = page.getByLabel('Jump to section');
  await expectOptionTextFits(sectionPicker, 'all');
  await sectionPicker.selectOption('#advanced-evidence');
  await expect(page).toHaveURL(/#advanced-evidence$/);
  await expect.poll(async () => page.locator('#advanced-evidence').evaluate((section) => {
    const sectionTop = section.getBoundingClientRect().top;
    const navigation = document.querySelector('.local-nav-shell');
    return navigation ? sectionTop >= navigation.getBoundingClientRect().bottom + 4 : false;
  })).toBe(true);
  await expect(sectionPicker).toHaveValue('#advanced-evidence');

  if (await recordsDisclosure.getAttribute('open') === null) await recordsDisclosure.locator(':scope > summary').click();
  await expect(sourceQualityTable).toBeVisible();
  await expect(sourceQualityTable.getByRole('columnheader')).toHaveCount(5);
  await expect(qualityRows.first().locator('.mobile-column-label')).toHaveText(['Source', 'State', 'Observed', 'Timing', 'Supports']);
  await openLookupOptions(page);
  for (const disclosure of [page.locator('.collection-preflight'), page.locator('.score-detail').first()]) {
    const summary = disclosure.locator(':scope > summary');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveCSS('display', 'list-item');
    const labelInset = () => summary.locator('.disclosure-heading').evaluate((label) => {
      const heading = label.parentElement!;
      const style = getComputedStyle(heading);
      return label.getBoundingClientRect().left - heading.getBoundingClientRect().left
        - parseFloat(style.paddingLeft) - parseFloat(style.borderLeftWidth);
    });
    const originalInset = await labelInset();
    expect(originalInset).toBeGreaterThan(0);
    const wasOpen = await disclosure.getAttribute('open') !== null;
    await summary.focus(); await page.keyboard.press('Enter');
    await expect.poll(() => disclosure.getAttribute('open')).toBe(wasOpen ? null : '');
    expect(Math.abs(await labelInset() - originalInset)).toBeLessThanOrEqual(0.5);
    await page.keyboard.press('Enter');
    await expect.poll(() => disclosure.getAttribute('open')).toBe(wasOpen ? '' : null);
  }

  const downloadPromise = page.waitForEvent('download');
  const exportSummary = page.locator('.export-menu > summary');
  await exportSummary.press('Enter');
  await page.getByRole('button', { name: 'Export evidence JSON' }).press('Enter');
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^whoisleuth-evidence-sectioned-result\.invalid-.+\.json$/);
  await expect(exportSummary).toBeFocused();
});
