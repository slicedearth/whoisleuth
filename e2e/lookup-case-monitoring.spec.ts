import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { Page } from '@playwright/test';
import { openCaseClassification, openCaseMetadata, openCaseSection } from './console-navigation';

import { expect, test } from './fixtures';
import {
  convertWorkspace,
  currentBrowserLocalDocument,
  expandLookupFamilies,
  expectNoHorizontalOverflow,
  holdNextBrowserLocalCommitAcknowledgement,
  lookupDomainIdentity,
  migrateLegacyBrowserData,
  readBrowserLocalCollection,
  useTheme,
} from './helpers';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { caseRecord, snapshot } from './case-test-fixtures';

const LOOKUP_TARGET = 'login.response-loop.invalid';
const CASE_DOMAIN = 'response-loop.invalid';
const WATCHLIST_NAME = `Monitor · ${LOOKUP_TARGET}`;
const FIRST_OBSERVATION = '2026-07-14T00:00:00.000Z';
const SECOND_OBSERVATION = '2026-07-15T00:00:00.000Z';

function responseLoopFixture(sequence: number) {
  const base = sectionedLookupFixture(CASE_DOMAIN);
  const identity = lookupDomainIdentity(LOOKUP_TARGET);
  return {
    ...base,
    ...identity,
    observedAt: sequence === 1 ? FIRST_OBSERVATION : SECOND_OBSERVATION,
    availability: {
      ...base.availability,
      domain: CASE_DOMAIN,
      observationHostname: LOOKUP_TARGET,
      deepScanComplete: true,
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'unknown', combined: 'partial' },
      pageTitle: sequence === 1 ? 'Fixture sign-in review' : 'Fixture account review',
      nameservers: sequence === 1
        ? ['ns1.response-loop.invalid', 'ns2.response-loop.invalid']
        : ['ns1.response-loop.invalid', 'ns3.response-loop.invalid'],
    },
    rdap: {
      ...base.rdap,
      parsed: { ...base.rdap.parsed, domain: CASE_DOMAIN },
    },
  };
}

async function runDeepLookup(page: Page): Promise<void> {
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.locator('#query').fill(LOOKUP_TARGET);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expect(page.getByRole('heading', { name: LOOKUP_TARGET, exact: true })).toBeVisible();
  await expect(page.locator('.result-head')).toContainText(`Registration: ${CASE_DOMAIN}. DNS, TLS and web observation target: ${LOOKUP_TARGET}.`);
  await expandLookupFamilies(page);
}

test('a recheck across hostnames retains reported registration values without offering an observed-effect verdict', async ({ page }) => {
  const record = caseRecord({ domain: CASE_DOMAIN, evidenceHistory: [snapshot({
    inputHostname: `other.${CASE_DOMAIN}`, registrar: 'Earlier Registrar', pageTitle: 'Earlier page',
  })] });
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: 13, cases: [record] } }, { destination: '/lookup' });
  await convertWorkspace(page);
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(responseLoopFixture(2)),
  }));
  await runDeepLookup(page);
  const caseCard = page.locator('.case-card');
  await expect(caseCard.getByRole('button', { name: 'Recheck and refresh Case' })).toBeEnabled();
  await caseCard.getByRole('button', { name: 'Recheck and refresh Case' }).click();
  const comparison = caseCard.locator('.recheck-comparison');
  await expect(comparison).toBeVisible();
  await expect(comparison).toContainText('different or unknown hostnames');
  await expect(comparison).toContainText('Reported values only');
  await expect(comparison).toContainText('Earlier Registrar');
  await expect(comparison).toContainText('Fixture Registrar LLC');
  await expect(comparison).not.toContainText('Earlier page');
  await expect(comparison.getByRole('button', { name: 'Record reviewed recheck outcome' })).toHaveCount(0);
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(stored.records[0]!.value.evidenceHistory.map((item) => item.inputHostname)).toEqual([`other.${CASE_DOMAIN}`, LOOKUP_TARGET]);
  await expectNoHorizontalOverflow(page);
});

test('Lookup recheck owns an explicit outcome draft and retains a saved question without granting another collection', async ({ page }, testInfo) => {
  const question = 'Does the selected page still show the reported form?', conditions = 'Same selected page and unauthenticated session.';
  const record = { ...caseRecord({ domain: CASE_DOMAIN, assertions: [{ id: 'lookup-question', kind: 'next_step', statement: question, state: 'open',
    createdAt: '2026-08-01T10:00:00.000Z', updatedAt: '2026-08-01T10:00:00.000Z',
    recheck: { targetHostname: LOOKUP_TARGET, baselinePinId: null, conditions } }] }),
    evidenceHistory: [{ ...snapshot({ inputHostname: LOOKUP_TARGET, pageTitle: 'Earlier page' }), observationHostname: LOOKUP_TARGET }] };
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: 16, cases: [record] } }, { destination: '/lookup' });
  await convertWorkspace(page);
  let requests = 0;
  let releaseRecheck!: () => void;
  const recheckHeld = new Promise<void>(resolve => { releaseRecheck = resolve; });
  let recheckStarted!: () => void;
  const recheckEntered = new Promise<void>(resolve => { recheckStarted = resolve; });
  await page.route('**/api/lookup?*', async route => {
    requests += 1;
    if (requests === 2) { recheckStarted(); await recheckHeld; }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(responseLoopFixture(requests)) });
  });
  await runDeepLookup(page);
  const card = page.locator('.case-card'), recollect = card.getByRole('button', { name: 'Recheck and refresh Case' });
  await expect(recollect).toBeEnabled(); await recollect.click();
  await recheckEntered;
  // A real analyst gesture cancels automatic reveal, not the requested save.
  await page.mouse.wheel(0, 200);
  await page.keyboard.press('Tab');
  releaseRecheck();
  await expect(page.getByRole('button', { name: 'Run lookup', exact: true })).toBeEnabled();
  await expect.poll(async () => (await readBrowserLocalCollection(page, 'cases')).records[0]!.value.evidenceHistory.length).toBe(2);
  // Reveal was cancelled, so reopen the section deliberately after confirming
  // persistence. A missing comparison cannot be hidden by automatic scrolling.
  await page.locator('.local-nav a[href="#case-response"]').click();
  const comparison = card.locator('.recheck-comparison'), form = comparison.getByRole('form', { name: 'Record Lookup recheck' });
  await expect(form).toBeVisible();
  const save = form.getByRole('button', { name: 'Record reviewed recheck outcome' });
  await expect(save).toBeDisabled();
  await expect(form.getByRole('combobox', { name: 'Completeness', exact: true })).toHaveValue('unknown');
  await form.getByRole('combobox', { name: 'Saved question', exact: true }).selectOption('lookup-question');
  await expect(form.locator('p strong')).toHaveText(question);
  await form.getByRole('combobox', { name: 'Observed outcome', exact: true }).selectOption('unavailable');
  await form.getByLabel('Follow up at (UTC)', { exact: true }).fill('2026-10-01T12:34:56.123');
  await form.getByRole('textbox', { name: 'Limitations one per line', exact: true }).fill('The comparison does not establish whether the form remains available.');
  page.once('dialog', dialog => dialog.dismiss()); await recollect.click();
  expect(requests).toBe(2); await expect(form.getByRole('combobox', { name: 'Observed outcome', exact: true })).toHaveValue('unavailable');
  await save.focus(); await page.keyboard.press('Enter');
  await expect(card.getByRole('status')).toContainText('Recorded the analyst-reviewed recheck outcome');
  await expect(save).toBeFocused();
  const saved = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value;
  expect(saved.observedEffects.reviews).toEqual([expect.objectContaining({ state: 'unavailable', followUpAt: '2026-10-01T12:34:56.123Z', completeness: 'unknown',
    recheck: { questionId: 'lookup-question', question, targetHostname: LOOKUP_TARGET, baselinePinId: null, conditions, conditionsMatch: 'unknown' } })]);
  expect(requests).toBe(2);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 2560]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 }); await form.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page); await expect(save).toBeVisible();
      const clipped = await form.locator('input, select, textarea, button').evaluateAll(controls => controls.flatMap(control => {
        const box = control.getBoundingClientRect(), container = control.closest('form')!.getBoundingClientRect();
        return box.width > 0 && box.left >= container.left && box.right <= container.right ? []
          : [{ control: control.tagName, left: box.left, right: box.right, containerLeft: container.left, containerRight: container.right }];
      }));
      expect(clipped, `Recheck controls stay within their card at ${width}px in ${theme}`).toEqual([]);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`lookup-recheck-${theme}-${width}.png`) }); }
    }
  }
});

for (const draft of ['note', 'rationale', 'objective', 'separate incident title', 'nothing'] as const) {
  test(`rechecking a Case asks before it discards an unsaved form: ${draft}`, async ({ page }) => {
    const domain = 'recheck-draft.invalid', id = 'recheck-draft-case';
    let requests = 0, failing = false;
    await page.route('**/api/lookup?*', route => {
      requests += 1;
      // An answer about another domain is refused, so that recheck fails.
      return route.fulfill({ json: { ...sectionedLookupFixture(failing ? 'other-answer.invalid' : domain), observedAt: `2026-08-0${requests}T00:00:00.000Z` } });
    });
    await migrateLegacyBrowserData(page, {
      'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [{ ...caseRecord({ id, domain }),
        workflowMetadata: { types: [], incidentTargets: [], investigationContext: { id: 'context', objective: 'Saved objective',
          incidentUrl: `https://${domain}/saved?part=sample`, urlRetention: 'exact', updatedAt: '2026-08-01T00:00:00.000Z' } } }] }),
    }, { destination: `/lookup?task=incident&q=${domain}&case=${id}` });
    const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expect(page.locator('.result-head')).toContainText(domain);
    await expandLookupFamilies(page);
    const card = page.locator('.case-card'), recheck = card.getByRole('button', { name: 'Recheck and refresh Case', exact: true });
    // A saved URL is not presented as the target of this Lookup, and only the objective can change.
    const context = card.locator('.incident-context-tool');
    await expect(context).toContainText('Saved in this Case');
    await expect(context).not.toContainText('Current URL');
    await expect(context.getByRole('checkbox')).toHaveCount(0);
    const field = {
      note: card.getByLabel('Add note', { exact: true }), rationale: card.getByLabel('Rationale', { exact: true }),
      objective: card.getByLabel('Investigation objective', { exact: true }),
      'separate incident title': card.getByLabel('Incident title', { exact: true }), nothing: null,
    }[draft];
    let asked = 0, accept = false;
    page.on('dialog', dialog => { asked += 1; return accept ? dialog.accept() : dialog.dismiss(); });
    if (field) {
      if (draft === 'separate incident title') await card.getByText('Create a separate incident', { exact: true }).click();
      await field.fill('Unsaved draft');
      await recheck.click();
      await expect.poll(() => asked).toBe(1);
      await expect(field).toHaveValue('Unsaved draft');
      expect(requests).toBe(1);
      expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).manifest.revision).toBe(before.manifest.revision);
      // Accepting allows the request, and a failed one still changes no Case.
      accept = true;
      failing = true;
      await recheck.click();
      await expect.poll(() => requests).toBe(2);
      expect(asked).toBe(2);
      await expect(page.getByRole('button', { name: 'Run lookup', exact: true })).toBeEnabled();
      expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before.records);
      return;
    }
    await recheck.click();
    const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: before.manifest.revision + 1 });
    expect([requests, asked]).toEqual([2, 0]);
    expect(saved.records[0]!.value.evidenceHistory).toHaveLength(1);
    // The recheck keeps the saved URL, and an objective can still be corrected without entering it again.
    await expandLookupFamilies(page);
    await context.getByLabel('Investigation objective', { exact: true }).fill('Corrected objective');
    await context.getByRole('button', { name: 'Save Incident context', exact: true }).click();
    const corrected = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: saved.manifest.revision + 1 });
    expect(corrected.records[0]!.value.workflowMetadata?.investigationContext).toMatchObject({
      objective: 'Corrected objective', incidentUrl: `https://${domain}/saved?part=sample`, urlRetention: 'exact' });
  });
}

test('collecting a selected Incident URL is stated, and each URL needs its own choice to be kept', async ({ page }) => {
  const host = 'portal.incident.invalid', domain = 'incident.invalid';
  const posted: string[] = [];
  await page.route('**/api/lookup?*', async route => {
    const base = sectionedLookupFixture(domain), url: string = route.request().postDataJSON().url;
    posted.push(url);
    const requestUrl = url.split('?')[0]!;
    await route.fulfill({ json: { ...base, ...lookupDomainIdentity(host), rdap: { ...base.rdap, parsed: { ...base.rdap.parsed, domain } },
      availability: { ...base.availability, domain, observationHostname: host, deepScanComplete: true, webObservationMode: 'selected_url',
        http: { ...base.availability.http, requestUrl, finalUrl: requestUrl, redirectCount: 0, redirects: [],
          attempts: [{ url: requestUrl, queryOmitted: true, outcome: 'response', httpStatus: 200, error: null }] } } } });
  });
  await page.goto('/lookup?task=incident&depth=deep');
  const card = page.locator('.case-card'), context = card.locator('.incident-context-tool');
  const keep = context.getByRole('checkbox', { name: /Retain the exact URL/u });
  const save = context.getByRole('button', { name: 'Save Incident context', exact: true });
  let revision = 0;
  const savedContext = async () => {
    const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: revision + 1 });
    revision = saved.manifest.revision;
    return saved.records[0]!.value.workflowMetadata?.investigationContext;
  };
  for (const [index, path] of ['one', 'two'].entries()) {
    const url = `https://${host}/${path}?part=sample`;
    if (index) await page.getByRole('button', { name: 'Edit target', exact: true }).click();
    await page.locator('#query').fill(url);
    await page.getByRole('checkbox', { name: /Collect the selected URL/u }).check();
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expect(page.locator('.result-head')).toContainText('Web evidence concerns the selected URL');
    expect(posted.at(-1)).toBe(url);
    await expandLookupFamilies(page);
    if (!index) { await card.getByRole('button', { name: 'Create case', exact: true }).click(); await savedContext(); }
    await expect(context).toContainText(url);
    await expect(context).not.toContainText('Lookup sent only');
    await expect(keep).not.toBeChecked();
    if (!index) await keep.check();
    await context.getByLabel('Investigation objective', { exact: true }).fill(`Objective ${path}`);
    await save.click();
    expect(await savedContext()).toMatchObject(index
      ? { objective: 'Objective two', incidentUrl: `https://${host}`, urlRetention: 'origin_only' }
      : { objective: 'Objective one', incidentUrl: url, urlRetention: 'exact' });
  }
});

test('an Incident URL sends only its hostname and retains exact Case context only by choice', {
  tag: ['@analyst-journey', '@journey-reviewed-response-decision'],
}, async ({ page }, testInfo) => {
  const incidentUrl = 'https://login.incident.invalid/sign-in?reference=fixture,secondary;third#review';
  const lookupTarget = 'login.incident.invalid';
  const caseDomain = 'incident.invalid';
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const requestUrl = new URL(route.request().url());
    requests.push(requestUrl.searchParams.get('q') ?? '');
    const base = sectionedLookupFixture(caseDomain);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...base,
        ...lookupDomainIdentity(lookupTarget),
        availability: { ...base.availability, domain: caseDomain, observationHostname: lookupTarget, deepScanComplete: true },
        rdap: { ...base.rdap, parsed: { ...base.rdap.parsed, domain: caseDomain } },
      }),
    });
  });

  await page.goto('/lookup?task=incident&depth=deep');
  await page.locator('#query').fill(incidentUrl);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expect(page.getByRole('heading', { name: lookupTarget, exact: true })).toBeVisible();
  await expect(page.locator('.result-head')).toContainText(`Registration: ${caseDomain}. DNS, TLS and web observation target: ${lookupTarget}.`);
  expect(requests).toEqual([lookupTarget]);
  await expect(page.locator('#query')).toHaveValue(incidentUrl);
  await expandLookupFamilies(page);

  const caseCard = page.locator('.case-card');
  await caseCard.getByRole('button', { name: 'Create case' }).click();
  const incidentContext = caseCard.locator('.incident-context-tool');
  await expect(incidentContext).toContainText(`Lookup sent only ${lookupTarget}`);
  await expect(incidentContext).toContainText('query and a fragment');
  const created = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await incidentContext.getByLabel('Investigation objective').fill('Review the observed page and preserve only the evidence needed for response preparation.');
  await incidentContext.getByRole('button', { name: 'Save Incident context' }).click();

  const originOnly = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: created.manifest.revision + 1,
  });
  expect(JSON.stringify(originOnly.records[0]?.value)).not.toContain('reference=fixture');
  expect(originOnly.records[0]?.value?.workflowMetadata?.investigationContext).toEqual(
    expect.objectContaining({ incidentUrl: 'https://login.incident.invalid', urlRetention: 'origin_only' }),
  );

  await incidentContext.getByRole('checkbox', { name: /Retain the exact URL/ }).check();
  await incidentContext.getByRole('button', { name: 'Save Incident context' }).click();
  const exact = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: originOnly.manifest.revision + 1,
  });
  expect(exact.records[0]?.value?.workflowMetadata?.investigationContext).toEqual(
    expect.objectContaining({ incidentUrl, urlRetention: 'exact' }),
  );
  const brief = page.getByRole('region', { name: 'Exact-object response brief' });
  await expect(brief).toContainText('not an open object');
  await expect(brief).not.toContainText('reference=fixture');
  await brief.getByRole('link', { name: 'Review Classification and incident links in Cases' }).click();
  await openCaseClassification(page);
  const links = page.getByRole('region', { name: 'Incident links', exact: true });
  await links.getByRole('textbox', { name: /^Exact HTTP\(S\) URL/u }).fill(incidentUrl);
  await links.getByRole('button', { name: 'Add incident link', exact: true }).click();
  await expect(links.getByRole('link', { name: new RegExp(lookupTarget.replaceAll('.', '\\.')) })).toBeVisible();
  await page.getByRole('link', { name: 'Return to Lookup', exact: true }).click();
  await expect(brief).toContainText('exact link is retained');
  await expect(brief).toContainText('0 recorded actions');
  await brief.getByRole('link', { name: 'Review objects and recipient in Cases' }).click();
  await expect(page).toHaveURL(/section=response/u);
  await openCaseSection(page, 'Evidence');
  const capture = page.locator('.capture-workspace');
  await capture.locator(':scope > summary').click();
  await expect(capture).toContainText(`./node_modules/.bin/whoisleuth-capture '${incidentUrl}'`);
  const shell = capture.getByRole('combobox', { name: 'Shell' });
  const manifest = capture.locator('.manifest-path code');
  const originalPath = await manifest.innerText();
  // Native menus handle End differently across platforms. Use type-ahead.
  await shell.press('p');
  await expect(shell).toHaveValue('powershell');
  await expect(shell).toBeFocused();
  await expect(capture).toContainText(`whoisleuth-capture.mjs '${incidentUrl}' --output-dir "$HOME/`);
  await expect(manifest).toHaveText(originalPath);
  await expect(capture.getByRole('link', { name: 'optional capture companion' })).toHaveAttribute('href', '/cli#capture-companion');
  for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 700]]) {
    await page.setViewportSize({ width: width!, height: height! });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expect(capture.getByRole('button', { name: 'Copy Rendered-capture command', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (width === 320 && theme === 'light' || width === 1280 && theme === 'dark') {
        if (captureVisualEvidenceEnabled()) { await capture.screenshot({ path: testInfo.outputPath(`capture-handoff-${theme}-${width}.png`) }); }
      }
    }
  }
  await capture.getByRole('link', { name: 'optional capture companion' }).click();
  await expect(page.getByRole('heading', { name: 'Optional rendered capture', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Capture installation, output and limits' })).toHaveAttribute('href', /\/packages\/web-capture\/README\.md$/u);
  expect(requests).toEqual([lookupTarget]);
  await expectNoHorizontalOverflow(page);
});

test('partial Lookup evidence can be classified, monitored, rechecked, and reviewed on mobile', {
  tag: ['@analyst-journey', '@journey-response-monitoring-recheck'],
}, async ({ page }) => {
  let lookupRequests = 0;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/lookup?*', async (route) => {
    const requestUrl = new URL(route.request().url());
    expect(requestUrl.searchParams.get('q')).toBe(LOOKUP_TARGET);
    expect(requestUrl.searchParams.get('fast')).toBeNull();
    lookupRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(responseLoopFixture(lookupRequests)),
    });
  });

  await page.goto('/lookup');
  await runDeepLookup(page);
  await expect(page.locator('.dns-card .dns-warning')).toContainText('DNS check incomplete:');

  const caseCard = page.locator('.case-card');
  await caseCard.getByRole('button', { name: 'Create case' }).click();
  await caseCard.locator('#lookup-case-disposition').selectOption('suspicious');
  await caseCard.locator('#lookup-case-review-reason').selectOption('insufficient_evidence');
  await caseCard.locator('#lookup-case-conclusion-rationale').fill('The collected sources remain incomplete and require monitored follow-up.');
  const conclusionEvidence = caseCard.locator('.conclusion-evidence');
  await conclusionEvidence.locator(':scope > summary').click();
  const conclusionFacts = conclusionEvidence.locator('.conclusion-facts input[type="checkbox"]');
  await expect(conclusionFacts.first()).toBeVisible();
  await conclusionFacts.first().check();
  await caseCard.getByRole('button', { name: 'Record evidence-linked conclusion' }).click();
  await expect(caseCard).toContainText('Recorded an evidence-linked analyst conclusion');

  const classifiedCases = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(classifiedCases.records[0]?.value).toEqual(expect.objectContaining({
    domain: CASE_DOMAIN,
    disposition: 'suspicious',
    reviewReasonCode: 'insufficient_evidence',
    decisions: [expect.objectContaining({ evidencePinIds: [expect.any(String)] })],
  }));

  await caseCard.getByRole('link', { name: 'Open Case' }).click();
  await expect(page).toHaveURL(/\/cases\?case=/u);
  const monitorCase = page.locator('article.case-detail');
  await expect(monitorCase).toContainText(CASE_DOMAIN);
  await openCaseMetadata(page);
  const status = monitorCase.getByRole('combobox', { name: /^Status/u });
  const acknowledgement = await holdNextBrowserLocalCommitAcknowledgement(page, 'cases');
  try {
    await status.selectOption('monitoring');
    await acknowledgement.wait();
    await expect(status).toHaveValue('monitoring');
    await page.goBack();
    await expect(page.getByRole('heading', { name: LOOKUP_TARGET, exact: true })).toBeVisible();
    await expect(monitorCase).toHaveCount(0);
  } finally {
    await acknowledgement.release();
  }
  await expandLookupFamilies(page);
  await expect(page.locator('.monitoring-warning')).toContainText(
    `This Case is marked Monitoring, but no readable watchlist currently contains ${LOOKUP_TARGET}.`,
  );

  await expect(caseCard.getByLabel('Saved watchlist name')).toHaveValue(WATCHLIST_NAME);
  await caseCard.getByRole('button', { name: 'Save current observation' }).click();
  await expect(caseCard).toContainText(`Created the watchlist “${WATCHLIST_NAME}”`);

  const firstWatchlist = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  expect(firstWatchlist.records).toHaveLength(1);
  expect(firstWatchlist.records[0]?.id).toBe(WATCHLIST_NAME);
  expect(firstWatchlist.records[0]?.value?.results).toEqual([
    expect.objectContaining({
      domain: LOOKUP_TARGET,
      scanDepth: 'deep',
      pageTitle: 'Fixture sign-in review',
    }),
  ]);
  expect(firstWatchlist.records[0]?.value?.history).toHaveLength(1);
  expect(firstWatchlist.records[0]?.value?.history?.[0]?.checkedAt).toBe(FIRST_OBSERVATION);
  await expectNoHorizontalOverflow(page);

  await caseCard.getByRole('button', { name: 'Recheck and refresh Case' }).click();
  await expect.poll(() => lookupRequests).toBe(2);
  await expect(page.getByRole('heading', { name: LOOKUP_TARGET, exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#case-response$/u);
  await expect(page.locator('.case-card')).toContainText(`Saved this Lookup observation to the Case for ${CASE_DOMAIN}.`);

  const refreshedCases = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: classifiedCases.manifest.revision + 1,
  });
  const evidenceHistory = refreshedCases.records[0]?.value?.evidenceHistory;
  expect(evidenceHistory).toHaveLength(2);
  expect(evidenceHistory?.map((snapshot) => snapshot.inputHostname)).toEqual([
    LOOKUP_TARGET,
    LOOKUP_TARGET,
  ]);
  expect(evidenceHistory?.at(-1)?.pageTitle).toBe('Fixture account review');

  const unchangedWatchlist = await readBrowserLocalCollection(page, 'watchlists', {
    minimumRecords: 1,
    minimumRevision: firstWatchlist.manifest.revision,
  });
  expect(unchangedWatchlist.manifest.revision).toBe(firstWatchlist.manifest.revision);
  expect(unchangedWatchlist.records[0]?.value?.history).toHaveLength(1);
  expect(unchangedWatchlist.records[0]?.value?.results?.[0]?.pageTitle).toBe('Fixture sign-in review');

  const refreshedCaseCard = page.locator('.case-card');
  await refreshedCaseCard.getByRole('button', { name: 'Save current observation' }).click();
  await expect(refreshedCaseCard).toContainText(`Updated “${WATCHLIST_NAME}” and retained`);
  const changedWatchlist = await readBrowserLocalCollection(page, 'watchlists', {
    minimumRecords: 1,
    minimumRevision: firstWatchlist.manifest.revision + 1,
  });
  expect(changedWatchlist.records[0]?.value?.results?.[0]?.pageTitle).toBe('Fixture account review');
  expect(changedWatchlist.records[0]?.value?.history).toHaveLength(2);
  expect(changedWatchlist.records[0]?.value?.history?.at(-1)?.checkedAt).toBe(SECOND_OBSERVATION);
  expect(changedWatchlist.records[0]?.value?.history?.at(-1)?.changes).toEqual(
    expect.arrayContaining([expect.objectContaining({ domain: LOOKUP_TARGET, field: 'pageTitle' })]),
  );

  const olderTab = await page.context().newPage();
  try {
    await olderTab.route('**/api/lookup?*', route => route.fulfill({ json: responseLoopFixture(1) }));
    await olderTab.goto('/lookup');
    await runDeepLookup(olderTab);
    const olderCaseCard = olderTab.locator('.case-card');
    await olderCaseCard.getByRole('button', { name: 'Save current observation' }).click();
    await expect(olderCaseCard).toContainText('already contains a newer check');
    const preserved = await readBrowserLocalCollection(olderTab, 'watchlists', { minimumRecords: 1 });
    expect(preserved.manifest.revision).toBe(changedWatchlist.manifest.revision);
    expect(preserved.records[0]?.value).toEqual(changedWatchlist.records[0]?.value);
  } finally {
    await olderTab.close();
  }

  await expectNoHorizontalOverflow(page);
  await refreshedCaseCard.getByRole('link', { name: WATCHLIST_NAME }).click();
  await expect(page).toHaveURL(`/monitor?view=watchlists&watchlist=${encodeURIComponent(WATCHLIST_NAME)}`);
  await expect(page.getByRole('heading', { name: WATCHLIST_NAME, exact: true })).toBeVisible();
  await expect(page.locator('#watchlist-history')).toBeFocused();
  await expectNoHorizontalOverflow(page);
});
