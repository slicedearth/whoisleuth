import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { boundingBox, expandLookupFamilies, expectNoHorizontalOverflow, holdBrowserLocalReads, lookupDomainIdentity, openLookupOverviewReviews, openLookupOptionalSources, readBrowserLocalCollection, useTheme } from './helpers';
import { TEST_SITE_PASSWORD } from './constants.ts';
import { readFile } from 'node:fs/promises';
import { holdFixtureResponse } from './held-response';

const ACTIVE_PROFILE_KEY = 'whois-rdap-active-brand-profile-v1';

// Invalid-input cases use dotless values; collectable targets use local
// response fixtures. The independent server guard rejects missing fixtures
// before any collector transport can make a request.

test.beforeEach(async ({ page }) => {
  await page.goto('/lookup');
});

test('a single domain can be entered normally', async ({ page }) => {
  const query = page.locator('#query');
  await query.fill('bad-domain-one');
  await expect(query).toHaveValue('bad-domain-one');
  await expect(page.getByRole('button', { name: 'Run lookup' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Deep/u })).not.toBeChecked();
  await expect(page.locator('.input-help')).toContainText('Lists: commas or new lines.');
  const shortcut = page.locator('.shortcut-hint');
  await expect(shortcut).toBeVisible();
  await expect(shortcut).toContainText('+Enter');
  const submit = page.getByRole('button', { name: 'Run lookup', exact: true });
  await expect(submit).toHaveAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
  await expect(submit).toHaveAccessibleDescription('Depth: Fast');
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(shortcut).toBeHidden();
  await page.getByRole('radio', { name: /Deep/u }).check();
  await expect(submit).toHaveAccessibleDescription('Depth: Deep');
  await query.fill('https://portal.example.test/checkout');
  await page.getByRole('checkbox', { name: /^Collect the selected URL instead of the homepage/u }).check();
  await expect(submit).toHaveAccessibleDescription('Depth: Deep · selected URL');
  await openLookupOptionalSources(page);
  await expect(submit).toHaveAccessibleDescription('Depth: Deep · selected URL');
  await page.getByRole('checkbox', { name: /Retrieve security\.txt contacts/u }).check();
  await expect(submit).toHaveAccessibleDescription('Depth: Deep · selected URL · 1 optional source');
  await expectNoHorizontalOverflow(page);
  await page.getByRole('radio', { name: /Fast/u }).check();
  await expect(submit).toHaveAccessibleDescription('Depth: Fast');
  await query.fill('one.example\ntwo.example');
  await expect(page.getByRole('button', { name: 'Open 2 in Bulk' })).toHaveAccessibleDescription('');
});

test('ordinary URL lookup sends only its full hostname and rejects credentials before collection', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({
        query: 'portal.example.test', type: 'domain', registrableDomain: 'example.test',
        availability: { applicable: true, state: 'registered', confidence: 'medium', domain: 'example.test', deepScanComplete: true },
        rdap: { error: 'Fixture source unavailable' }, whois: { parsed: {}, chain: [] },
        diagnostics: { version: 8, rdap: { status: 'error' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
      }) });
  });
  const query = page.locator('#query');
  const submit = page.getByRole('button', { name: 'Run lookup' });
  await page.getByRole('button', { name: 'Analyst question', exact: true }).click();
  for (const task of ['general', 'incident']) {
    await page.locator('.task-guidance').getByLabel('Analyst question').selectOption(task);
    await query.fill('https://synthetic:private@portal.example.test/private-path?private-query=present');
    await submit.click();
    await expect(page.getByRole('alert')).toContainText('without credentials');
    await expect(submit).toBeEnabled();
    expect(requests).toEqual([]);
  }
  await page.locator('.task-guidance').getByLabel('Analyst question').selectOption('general');
  await query.fill('https://portal.example.test:8443/private-path?private-query=present#private-fragment');
  await submit.click();
  await expect(page.locator('.result-head .chip')).toContainText('Registered');
  await expect(submit).toBeEnabled();
  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]!).searchParams.get('q')).toBe('portal.example.test');
  expect(requests[0]).not.toMatch(/private-path|private-query|private-fragment|synthetic|8443/u);
});

test('task guidance recommends evidence depth without submitting a lookup', async ({ page }) => {
  const lookupRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/lookup') lookupRequests.push(request.url());
  });
  await page.getByRole('button', { name: 'Analyst question', exact: true }).click();
  const guidance = page.locator('.task-guidance');
  const question = guidance.getByLabel('Analyst question');
  await expect(question).toHaveValue('general');
  await expect(guidance).toContainText('Why Fast is recommended');
  await guidance.locator('summary').click();
  await expect(guidance.getByRole('button', { name: 'Use Fast', exact: true })).toBeDisabled();
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();

  await question.selectOption('brand');
  await expect(guidance).toContainText('Why Deep is recommended');
  await expect(guidance).toContainText('Deep is broader, not complete or authoritative for every question');
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
  await guidance.getByRole('button', { name: 'Use Deep', exact: true }).click();
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();

  await question.selectOption('owned');
  await expect(guidance).toContainText('Why Deep is recommended');
  await expect(guidance).toContainText('registration, DNS, TLS, mail, and web observations');
  await expect(guidance).toContainText('does not by itself establish compromise, remediation, or control');
  await expect(guidance.getByRole('button', { name: 'Use Deep', exact: true })).toBeDisabled();
  expect(lookupRequests).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('unanswered Lookup questions link to existing evidence without initiating collection', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async route => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      query: 'questions.invalid', type: 'domain', registrableDomain: 'questions.invalid', observedAt: '2026-10-03T10:00:00.000Z',
      availability: { applicable: true, state: 'registered', confidence: 'high', domain: 'questions.invalid' },
      rdap: { parsed: { domain: 'questions.invalid', registrar: { name: 'Fixture registrar' } } },
      whois: { parsed: {}, chain: [] },
      diagnostics: { version: 8, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.getByRole('button', { name: 'Analyst question', exact: true }).click();
  await page.getByLabel('Analyst question').selectOption('incident');
  await page.locator('#query').fill('questions.invalid');
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await openLookupOverviewReviews(page);
  const questions = page.locator('.open-questions');
  await expect(questions).toBeVisible();
  await questions.locator('summary').click();
  await expect(questions).toContainText('What was the website doing at the observed time?');
  const route = questions.getByRole('link', { name: 'Reviewed case and recipient route', exact: true });
  await expect(route).toHaveAttribute('href', '#case-response');
  const back = page.getByRole('button', { name: 'Back to question', exact: true });
  for (const [width, theme] of [[1280, 'light'], [320, 'dark']] as const) {
    await page.setViewportSize({ width, height: 760 });
    await useTheme(page, theme);
    await route.focus();
    await route.press('Enter');
    await expect(page.locator('#case-response-title')).toBeInViewport();
    await expect(back).toBeFocused();
    await expect(back).toBeInViewport({ ratio: 1 });
    await expect(back).toHaveAccessibleDescription(/Registration: questions\.invalid · Result time: 03 Oct 2026/u);
    await expectNoHorizontalOverflow(page);
    await back.press('Enter');
    await expect(route).toBeFocused();
    await expect(route).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveURL(/#overview$/u);
    await expect(back).toHaveCount(0);
  }
  expect(requests).toHaveLength(1);
  await expectNoHorizontalOverflow(page);
});

test('Check first names one existing unresolved item, links to its exact source and returns focus', async ({ page }) => {
  let fixture: Record<string, unknown> = {};
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async route => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  const overview = page.getByRole('region', { name: 'Checks and disagreements', exact: true });
  const checkFirst = overview.getByRole('region', { name: 'Check first', exact: true });
  const back = page.getByRole('button', { name: 'Back to question', exact: true });
  await page.getByRole('radio', { name: /Deep/u }).check();
  const run = async (query: string) => {
    await page.locator('#query').fill(query);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expect(overview).toBeVisible();
    await page.getByRole('button', { name: 'Review checks and questions' }).click();
  };
  const followAndReturn = async (link: ReturnType<typeof checkFirst.getByRole>, target: string) => {
    await link.focus();
    await link.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${target}$`, 'u'));
    await expect(back).toBeFocused();
    await back.press('Enter');
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
    await expect(back).toHaveCount(0);
  };

  // Did not complete: the availability decision is the first open question's outstanding source.
  fixture = {
    query: 'incomplete.invalid', type: 'domain', registrableDomain: 'incomplete.invalid', observedAt: '2026-10-03T10:00:00.000Z',
    availability: { applicable: true, state: 'inconclusive', domain: 'incomplete.invalid' },
    rdap: { error: 'Fixture source unavailable' }, whois: { parsed: {}, chain: [] },
    diagnostics: { version: 8, rdap: { status: 'error' }, whois: { status: 'error' }, availability: { status: 'error' } },
  };
  await run('incomplete.invalid');
  await expect(checkFirst).toHaveAttribute('data-check-first-kind', 'requirement');
  await expect(checkFirst).toContainText('What does the registration authority establish?');
  const incomplete = checkFirst.getByRole('link', { name: 'Authority-aware availability decision Did not complete', exact: true });
  await expect(incomplete).toHaveAttribute('href', '#registry');
  await expect(incomplete).toHaveAttribute('data-lookup-question-source', '');
  await followAndReturn(incomplete, '#registry');

  // Not recorded: no web observation is present in the response, so its state is genuinely unknown.
  const registered = (query: string) => ({
    query, type: 'domain', registrableDomain: query, observedAt: '2026-10-03T10:00:00.000Z',
    rdap: { parsed: { domain: query, registrar: { name: 'Fixture registrar' } } },
    whois: { parsed: {}, chain: [] },
    diagnostics: { version: 8, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  });
  fixture = { ...registered('unrecorded.invalid'),
    availability: { applicable: true, state: 'registered', confidence: 'high', domain: 'unrecorded.invalid' } };
  await run('unrecorded.invalid');
  await expect(checkFirst).toContainText('What was the website doing at the observed time?');
  const unrecorded = checkFirst.getByRole('link', { name: 'HTTP observation Not recorded', exact: true });
  await expect(unrecorded).toHaveAttribute('href', '#evidence-http');
  await expect(overview.locator('.open-questions')).toContainText('What was the website doing at the observed time?');

  // Not collected: an admitted skipped probe keeps the source's own reason and is not called failed or unrecorded.
  const reason = 'Website probe not run under the fixture deployment policy.';
  fixture = { ...registered('uncollected.invalid'),
    availability: { applicable: true, state: 'registered', confidence: 'high', domain: 'uncollected.invalid',
      http: { status: 'skipped', source: 'http', scanMode: 'fast', complete: false, limitations: [reason] } } };
  // Replacing an anchored result must settle even when the compact subject
  // row would otherwise dock and undock around the Overview scroll margin.
  await expect(page.locator('#result')).not.toHaveClass(/lookup-scroll-aligning/u);
  await expect.poll(() => page.evaluate(async () => {
    const start = window.scrollY;
    for (let frame = 0; frame < 5; frame++) {
      await new Promise(requestAnimationFrame);
      if (Math.abs(window.scrollY - start) > 1) return false;
    }
    return true;
  })).toBe(true);
  await run('uncollected.invalid');
  const uncollected = checkFirst.getByRole('link', { name: 'HTTP observation Not collected', exact: true });
  await expect(uncollected).toHaveAttribute('href', '#evidence-http');
  await expect(checkFirst.locator('.check-first-detail')).toHaveText(reason);
  await expect(overview.locator('.open-questions')).toContainText(/HTTP observation\s*— source evidence · Not collected/u);
  await expect(overview.locator('.open-questions')).toContainText(/TLS observation\s*— source evidence · Not recorded/u);
  await followAndReturn(uncollected, '#evidence-http');
  await overview.locator('.open-questions > summary').click();
  const tls = overview.getByRole('link', { name: 'TLS observation', exact: true });
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await tls.press('Enter');
    const target = page.locator('#evidence-tls');
    await expect(target).toContainText('TLS observation · Not recorded');
    await expect(target).toBeInViewport({ ratio: 1 });
    await expect.poll(() => target.evaluate(element => element.getBoundingClientRect().top
      >= document.querySelector('.result-root .local-nav-shell')!.getBoundingClientRect().bottom)).toBe(true);
    await back.press('Enter');
    await expect(tls).toBeFocused();
    await expect(target).toHaveCount(0);
  }

  // Conflicting: the existing highest-priority disagreement takes precedence and links to its comparison.
  fixture = {
    query: 'conflict.invalid', type: 'domain', registrableDomain: 'conflict.invalid', observedAt: '2026-10-03T10:00:00.000Z',
    rdap: { parsed: { domain: 'CONFLICT.INVALID', nameservers: ['ns1.registry.example.test', 'ns2.registry.example.test'] } },
    whois: { parsed: { domainName: 'CONFLICT.INVALID', nameservers: ['ns1.whois.example.test', 'ns2.whois.example.test'], contactsByRole: {} }, chain: [] },
    availability: { state: 'registered', domain: 'conflict.invalid' },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
  };
  await run('conflict.invalid');
  await expect(checkFirst).toHaveAttribute('data-check-first-kind', 'conflict');
  await expect(checkFirst).toContainText('Name servers');
  const conflict = checkFirst.getByRole('link', { name: 'Compare the sources Conflicting results', exact: true });
  await expect(conflict).toHaveAttribute('href', '#registry');
  await expect(checkFirst.locator('.check-first-detail')).not.toBeEmpty();
  for (const [width, theme] of [[1280, 'light'], [320, 'dark']] as const) {
    await page.setViewportSize({ width, height: 760 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    await followAndReturn(conflict, '#registry');
    await expect(page.locator('details.comparison')).toHaveAttribute('open', '');
  }

  // No open question: nothing is invented.
  fixture = {
    query: '192.0.2.10', type: 'ipv4', observedAt: '2026-10-03T10:00:00.000Z',
    availability: { applicable: false, type: 'ipv4' },
    rdap: { upstreamStatus: 200, parsed: {
      handle: 'NET-FIXTURE', name: 'Fixture Network', startAddress: '192.0.2.0', endAddress: '192.0.2.255',
      cidrs: ['192.0.2.0/24'], country: 'AU', networkType: 'DIRECT ALLOCATION', statuses: ['active'],
      lifecycle: { createdDate: '2001-02-03T04:05:06Z', updatedDate: '2025-06-07T08:09:10Z' },
      events: [{ action: 'registration', date: '2001-02-03T04:05:06Z' }], entitiesByRole: {},
    } },
    whois: { parsed: {}, chain: [] },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'not_applicable' } },
  };
  await run('192.0.2.10');
  await expect(overview.locator('.metric-trigger').first()).toBeVisible();
  await expect(checkFirst).toHaveCount(0);
  await expect(overview.locator('.open-questions')).toHaveCount(0);
  expect(requests).toHaveLength(5);
});

test('acquisition deep-link guidance preserves the route and permits deliberate override', async ({ page }) => {
  await page.goto('/lookup?task=acquisition&depth=fast#query');
  await page.getByRole('button', { name: 'Analyst question', exact: true }).click();
  const guidance = page.locator('.task-guidance');
  await expect(guidance.getByLabel('Analyst question')).toHaveValue('acquisition');
  await guidance.locator('summary').click();
  await expect(guidance).toContainText('Why Deep is recommended');
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
  await guidance.getByRole('button', { name: 'Use Deep', exact: true }).click();
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await expect(page).toHaveURL('/lookup?task=acquisition&depth=fast#query');
});

test('a saved Deep choice remains Deep after client-side route restoration', async ({ page }) => {
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('link', { name: /^Dashboard/u }).click();
  await page.getByRole('link', { name: /^Lookup/u }).click();
  await expect(page).toHaveURL('/lookup');
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Fast/u })).not.toBeChecked();
});

test('an explicit Deep URL restores Deep over the fresh Fast default', async ({ page }) => {
  await page.goto('/lookup?depth=deep');
  await expect(page).toHaveURL('/lookup?depth=deep');
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Fast/u })).not.toBeChecked();
});

test('the query keyboard shortcut uses the validated lookup submission', async ({ page }) => {
  let lookupRequests = 0;
  await page.route('**/api/lookup?*', async (route) => {
    lookupRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'shortcut.example.test',
        type: 'domain',
        registrableDomain: 'example.test',
        availability: {
          applicable: true,
          state: 'registered',
          confidence: 'medium',
          domain: 'example.test',
          deepScanComplete: true,
        },
        rdap: { error: 'Fixture source unavailable' },
        whois: { parsed: {}, chain: [] },
        diagnostics: {
          version: 8,
          rdap: { status: 'error' },
          whois: { status: 'partial' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  const query = page.locator('#query');
  await query.fill('shortcut.example.test');
  await query.press('Control+Enter');
  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();
  expect(lookupRequests).toBe(1);
});

test('fast lookup mode is explicit and sends the fast contract parameter', async ({ page }) => {
  let releaseLookup: (() => void) | undefined;
  const lookupGate = new Promise<void>((resolve) => {
    releaseLookup = resolve;
  });
  await page.route('**/api/lookup?*', async (route) => {
    const url = new URL(route.request().url());
    await lookupGate;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: url.searchParams.get('q'), type: 'domain', registrableDomain: 'example.test',
        availability: { applicable: true, state: 'registered', confidence: 'medium', domain: 'example.test', deepScanComplete: false },
        rdap: { error: 'Fixture source unavailable' }, whois: { skipped: true, detail: 'WHOIS is omitted in fast RDAP-only mode.' },
        diagnostics: { version: 7, rdap: { status: 'error' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }),
    });
  });

  await page.locator('#query').fill('example.test');
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
  await expect(page.locator('#lookup-depth-detail')).toContainText('Registration only, with DNS fallback');

  const requestPromise = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/lookup' && url.searchParams.get('fast') === '1';
  });
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await requestPromise;
  await expect(page.getByText(/Fast lookup is checking authoritative registration evidence/u)).toBeVisible();
  releaseLookup?.();
  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();
});

test('deep lookup reports pending elapsed time and final source settle timing', async ({ page }) => {
  let releaseLookup: (() => void) | undefined;
  const lookupGate = new Promise<void>((resolve) => {
    releaseLookup = resolve;
  });
  await page.route('**/api/lookup?*', async (route) => {
    await lookupGate;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'timing.example.test',
        type: 'domain',
        registrableDomain: 'example.test',
        availability: {
          applicable: true,
          state: 'registered',
          confidence: 'medium',
          domain: 'example.test',
          deepScanComplete: true,
        },
        rdap: { error: 'Fixture source unavailable' },
        whois: { parsed: {}, chain: [] },
        diagnostics: {
          version: 8,
          timing: {
            version: 1,
            totalMs: 2_400,
            sources: [
              { source: 'rdap', outcome: 'rejected', durationMs: 700, completedAfterMs: 700 },
              { source: 'whois', outcome: 'fulfilled', durationMs: 2_000, completedAfterMs: 2_100 },
              { source: 'domain_evidence', outcome: 'fulfilled', durationMs: 2_200, completedAfterMs: 2_300 },
            ],
          },
          rdap: { status: 'error' },
          whois: { status: 'partial' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  await page.locator('#query').fill('timing.example.test');
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();

  const pending = page.locator('.loading-note');
  await expect(pending).toBeVisible();
  await expect(pending.locator('.loading-meta')).toContainText(/elapsed/u);
  await expect(pending).toContainText('Only the final validated response can be retained.');
  await expect(page.getByRole('region', { name: 'Lookup source progress' })).toContainText('Waiting for source updates');
  await expect(page.getByRole('button', { name: 'Cancel lookup' })).toBeVisible();
  const skeleton = page.getByTestId('lookup-result-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
  releaseLookup?.();

  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();
  await expect(skeleton).toHaveCount(0);
  await page.locator('.local-nav a[href="#source-quality"]').click();
  const coverage = page.getByRole('region', { name: 'Evidence coverage' });
  await expect(coverage).toBeVisible();
  await expect(coverage.getByRole('group', { name: 'Evidence coverage summary' })).toContainText('2.4 s total');
  await coverage.getByText(/Review \d+ source and analysis records/u).click();
  await expect(coverage).toContainText('700 ms');
  await expect(coverage).toContainText('Request error');
  await expect(coverage).toContainText('WHOIS');
  await expect(coverage).toContainText('A bounded page request covering redirects, response metadata, and a capped body prefix.');
  await expect(coverage).toContainText('2.0 s');
  const sourceQualityTable = coverage.getByRole('table', { name: 'Source quality and freshness' });
  await expect(sourceQualityTable).toHaveAttribute('aria-colcount', '5');
  await expect(sourceQualityTable.getByRole('row').first().getByRole('columnheader')).toHaveCount(5);
  const diagnostics = coverage.locator('details.timing-detail');
  await expect(diagnostics).not.toHaveAttribute('open', '');
  const recordsSummary = coverage.locator(':scope > details > summary').first();
  const diagnosticsSummary = diagnostics.locator(':scope > summary');
  await expect(diagnostics.locator('.summary-arrow')).toHaveCount(0);
  const [recordsMarker, diagnosticsMarker] = await Promise.all([
    recordsSummary.evaluate((summary) => ({
      display: getComputedStyle(summary).display,
      marker: getComputedStyle(summary, '::marker').content,
    })),
    diagnosticsSummary.evaluate((summary) => ({
      display: getComputedStyle(summary).display,
      marker: getComputedStyle(summary, '::marker').content,
    })),
  ]);
  expect(diagnosticsMarker).toEqual(recordsMarker);
  expect(diagnosticsMarker.display).toBe('list-item');
  await diagnosticsSummary.focus();
  await diagnosticsSummary.press('Enter');
  await expect(diagnostics).toHaveAttribute('open', '');
  await expect(diagnostics.getByRole('heading', { name: 'Collection timing' })).toBeVisible();
  await expect(diagnostics.getByRole('img', { name: 'Overlapping collection timing for 3 source branches' })).toBeVisible();
  const timingSummary = diagnostics.locator('.timing-summary');
  await expect(timingSummary).toContainText('Longest-running branch');
  await expect(timingSummary).toContainText('Domain evidence');
  await expect(timingSummary).toContainText('Request errors');
  await expect(timingSummary).toContainText('1 branch');
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(diagnostics.locator('svg')).toHaveCount(1);
  await expect(diagnostics.locator('svg')).toBeHidden();
  await expect(diagnostics.locator('.mobile-timing')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('browser-local profile failure does not block collected lookup evidence', async ({ page }) => {
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'local-context.example.test',
      type: 'domain',
      registrableDomain: 'example.test',
      availability: {
        applicable: true,
        state: 'registered',
        confidence: 'medium',
        domain: 'example.test',
        deepScanComplete: true,
      },
      rdap: { error: 'Fixture source unavailable' },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        version: 8,
        rdap: { status: 'error' },
        whois: { status: 'partial' },
        availability: { status: 'complete' },
      },
    }),
  }));
  await page.evaluate((activeProfileKey) => {
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function getItem(key: string) {
      if (key === activeProfileKey) {
        throw new DOMException('Active profile storage is unavailable', 'InvalidStateError');
      }
      return originalGetItem.call(this, key);
    };
  }, ACTIVE_PROFILE_KEY);

  await page.locator('#query').fill('local-context.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();

  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('raw RDAP depth is omitted while the projected result remains portable', async ({ page }) => {
  let nested: unknown = 'must-not-export-depth-marker';
  for (let index = 0; index <= 24; index += 1) nested = { value: nested };
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'portable-limit.example.test',
      type: 'domain',
      registrableDomain: 'example.test',
      availability: {
        applicable: true,
        state: 'registered',
        confidence: 'medium',
        domain: 'example.test',
        deepScanComplete: true,
      },
      rdap: { parsed: { domain: 'EXAMPLE.TEST' }, data: nested },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        version: 8,
        rdap: { status: 'success' },
        whois: { status: 'partial' },
        availability: { status: 'complete' },
      },
    }),
  }));

  await page.locator('#query').fill('portable-limit.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();

  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.getByText(/Portable evidence and readable report exports are unavailable/u)).toHaveCount(0);
  const evidenceDownloadPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByRole('button', { name: 'Export evidence JSON' }).click();
  const evidenceDownload = await evidenceDownloadPromise;
  const evidencePath = await evidenceDownload.path();
  expect(evidencePath).not.toBeNull();
  expect(await readFile(evidencePath!, 'utf8')).not.toContain('must-not-export-depth-marker');
  const reportDownloadPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByRole('button', { name: 'Download report' }).click();
  const reportDownload = await reportDownloadPromise;
  const reportPath = await reportDownload.path();
  expect(reportPath).not.toBeNull();
  expect(await readFile(reportPath!, 'utf8')).not.toContain('must-not-export-depth-marker');
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('an over-structured response fails visibly beside the mobile lookup action', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 720 });
  let nested: unknown = 'leaf';
  for (let index = 0; index <= 48; index += 1) nested = { value: nested };
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'response-limit.example.test',
      type: 'domain',
      registrableDomain: 'example.test',
      availability: { applicable: true, state: 'registered' },
      rdap: { nested },
      whois: {},
      diagnostics: { version: 8 },
    }),
  }));

  await page.locator('#query').fill('response-limit.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();

  const alert = page.getByRole('alert');
  await expect(alert).toHaveText('Lookup returned an invalid response.');
  await expect(page.locator('#result')).toHaveCount(0);
  await expect.poll(async () => {
    const box = await alert.boundingBox();
    return Boolean(box && box.y >= 0 && box.y + box.height <= 720);
  }).toBe(true);
  await expectNoHorizontalOverflow(page);
  if (captureVisualEvidenceEnabled()) {
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await page.screenshot({ path: testInfo.outputPath(`mobile-lookup-error-${theme}.png`) });
    }
  }
});

test('an analyst can cancel a pending lookup without retaining a partial result', async ({ page }) => {
  const held = await holdFixtureResponse(page, url => url.pathname === '/api/lookup', {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'cancel.example.test',
        type: 'domain',
        registrableDomain: 'example.test',
        rdap: {},
        whois: {},
        availability: { applicable: true, state: 'unknown' },
        diagnostics: { version: 8 },
      }),
  });

  await page.locator('#query').fill('cancel.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  const request = await held.received;
  const failed = page.waitForEvent('requestfailed', candidate => candidate === request);
  await page.getByRole('button', { name: 'Cancel lookup' }).click();
  await held.release();
  await failed;
  expect(request.failure()).not.toBeNull();

  await expect(page.getByRole('alert')).toHaveText('Lookup cancelled. No partial response was retained.');
  await expect(page.locator('#result')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run lookup' })).toBeEnabled();
});

test('navigation away aborts the browser wait without restoring a late result', async ({ page }) => {
  const held = await holdFixtureResponse(page, url => url.pathname === '/api/lookup', {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'navigation.example.test',
        type: 'domain',
        registrableDomain: 'example.test',
        rdap: {},
        whois: {},
        availability: { applicable: true, state: 'registered' },
        diagnostics: { version: 8 },
      }),
  });

  await page.locator('#query').fill('navigation.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  const request = await held.received;
  const failed = page.waitForEvent('requestfailed', candidate => candidate === request);
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/ }).click();
  await expect(page).toHaveURL('/dashboard');
  await held.release();
  await failed;
  expect(request.failure()).not.toBeNull();
  await page.locator('#console-navigation').getByRole('link', { name: /^Lookup/ }).click();

  await expect(page.locator('#query')).toHaveValue('navigation.example.test');
  await expect(page.locator('#result')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('effective same-route URL changes invalidate held work while task and hash changes do not', async ({ page }) => {
  const holdLookup = (target: string) => {
    const identity = lookupDomainIdentity(target);
    return holdFixtureResponse(page, url => url.pathname === '/api/lookup' && url.searchParams.get('q') === target, {
      json: {
        ...identity,
        availability: { applicable: true, state: 'registered', confidence: 'high', domain: identity.registrableDomain },
        rdap: { parsed: {} },
        whois: { parsed: {}, chain: [] },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
      },
    });
  };
  const current = await holdLookup('task-only.example.test');
  const stale = await holdLookup('stale-route.example.test');
  const navigate = async (href: string) => {
    await page.evaluate((destination) => {
      const link = document.createElement('a');
      link.href = destination;
      link.textContent = 'Same-route fixture link';
      document.body.append(link);
      link.click();
    }, href);
    await expect.poll(() => `${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(href);
  };

  await page.locator('#query').fill('task-only.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await current.received;
  await navigate('/lookup?task=brand');
  await page.evaluate(() => { window.location.hash = 'query'; });
  await expect(page.getByRole('button', { name: 'Cancel lookup' })).toBeVisible();
  await current.release();
  await expect(page.locator('#result')).toBeVisible();

  await navigate('/lookup?q=stale-route.example.test&depth=deep');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  const request = await stale.received;
  const failed = page.waitForEvent('requestfailed', candidate => candidate === request);
  await expect(page.getByRole('button', { name: 'Cancel lookup' })).toBeVisible();
  await navigate('/lookup?q=replacement.example.test&depth=fast');
  await expect(page.locator('#query')).toHaveValue('replacement.example.test');
  await page.goBack();
  await expect(page.locator('#query')).toHaveValue('stale-route.example.test');
  await stale.release();
  await failed;
  expect(request.failure()).not.toBeNull();
  await expect(page.locator('#result')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run lookup' })).toBeEnabled();
});

for (const action of ['edit', 'clear'] as const) {
test(`query ${action} invalidates a response while browser-local case context is still loading`, async ({ page }) => {
  await page.evaluate(() => {
    const state = window as typeof window & {
      __delayNextCaseRead?: boolean;
      __releaseCaseRead?: () => void;
    };
    state.__delayNextCaseRead = false;
    const originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function delayedCaseManifestGet(query: IDBValidKey | IDBKeyRange) {
      const request = originalGet.call(this, query);
      if (this.name !== 'manifests' || query !== 'cases' || !state.__delayNextCaseRead) return request;
      state.__delayNextCaseRead = false;
      let release = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      state.__releaseCaseRead = release;
      let proxy: IDBRequest;
      proxy = new Proxy(request, {
        get(target, property) {
          return Reflect.get(target, property, target);
        },
        set(target, property, value) {
          if (property === 'onsuccess' && typeof value === 'function') {
            target.onsuccess = (event) => { void gate.then(() => value.call(proxy, event)); };
            return true;
          }
          return Reflect.set(target, property, value, target);
        },
      });
      return proxy;
    };
  });
  await page.route('**/api/lookup?*', async (route) => {
    const target = new URL(route.request().url()).searchParams.get('q') || '';
    const identity = lookupDomainIdentity(target);
    await page.evaluate(() => {
      const state = window as typeof window & {
        __delayNextCaseRead?: boolean;
        __releaseCaseRead?: () => void;
      };
      state.__delayNextCaseRead = true;
      delete state.__releaseCaseRead;
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...identity,
        availability: { applicable: true, state: 'registered', confidence: 'high', domain: identity.registrableDomain },
        rdap: { parsed: {} },
        whois: { parsed: {}, chain: [] },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
      }),
    });
  });

  const target = `${action}-during-case-read.example.test`;
  const query = page.locator('#query');
  const response = page.waitForResponse((candidate) => (
    new URL(candidate.url()).pathname === '/api/lookup'
    && new URL(candidate.url()).searchParams.get('q') === target
  ));
  await query.fill(target);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await response;
  await expect.poll(() => page.evaluate(() => (
    typeof (window as typeof window & { __releaseCaseRead?: () => void }).__releaseCaseRead
  ))).toBe('function');

  if (action === 'edit') await query.fill('replacement-after-response.example.test');
  else await page.getByRole('button', { name: 'Clear query' }).click();
  await page.evaluate(() => {
    const state = window as typeof window & { __releaseCaseRead?: () => void };
    state.__releaseCaseRead?.();
    delete state.__releaseCaseRead;
  });

  await expect(page.locator('#result')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel lookup' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: target })).toHaveCount(0);
});
}

test('a completed Case action cannot publish beneath a replacement Lookup', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const target = new URL(route.request().url()).searchParams.get('q') || '';
    const identity = lookupDomainIdentity(target);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...identity,
        availability: { applicable: true, state: 'registered', confidence: 'high', domain: identity.registrableDomain, deepScanComplete: true },
        rdap: { parsed: {} },
        whois: { parsed: {}, chain: [] },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
      }),
    });
  });

  const query = page.locator('#query');
  await query.fill('case-action-a.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('heading', { name: 'case-action-a.test' })).toBeVisible();
  await expandLookupFamilies(page);
  await expect(page.locator('.case-body > button.primary')).toBeEnabled();
  await holdBrowserLocalReads(page, 2_500, '.case-body > button.primary');

  await query.fill('case-action-b.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('heading', { name: 'case-action-b.test' })).toBeVisible({ timeout: 10_000 });
  await expandLookupFamilies(page);
  await expect.poll(async () => (
    await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })
  ).records.map((entry) => String((entry.value as { domain?: unknown }).domain ?? '')), {
    timeout: 10_000,
  }).toContain('case-action-a.test');
  await expect(page.locator('.case-card')).toContainText('No case for case-action-b.test yet.');
  await expect(page.locator('.case-card')).not.toContainText('case-action-a.test');
  await expect(page.getByRole('button', { name: 'Create case' })).toBeEnabled();
});

test.describe('lookup timeout presentation', () => {
  test.use({ allowExpectedLookup504Noise: true });

  test('a bounded server timeout remains an explicit neutral request failure', async ({ page }) => {
    await page.route('**/api/lookup?*', async (route) => route.fulfill({
      status: 504,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'Lookup timed out before a final response was available.',
        errorCode: 'LOOKUP_TIMEOUT',
      }),
    }));

    await page.locator('#query').fill('timeout.example.test');
    await page.getByRole('button', { name: 'Run lookup' }).click();

    await expect(page.getByRole('alert')).toHaveText('Lookup timed out before a final response was available.');
    await expect(page.locator('#result')).toHaveCount(0);
  });
});

test('keeps the current Lookup form and result during console navigation only', async ({ page }) => {
  let requestCount = 0;
  await page.route('**/api/lookup?*', async (route) => {
    requestCount += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'portal.example.test', type: 'domain', registrableDomain: 'example.test',
        availability: { applicable: true, state: 'registered', confidence: 'high', domain: 'example.test', deepScanComplete: true },
        rdap: { error: 'Fixture source unavailable' }, whois: { parsed: {}, chain: [] },
        diagnostics: { version: 7, rdap: { status: 'error' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
      }),
    });
  });

  await page.locator('#query').fill('portal.example.test');
  await page.getByRole('radio', { name: /Deep/u }).check();
  await openLookupOptionalSources(page);
  await page.getByRole('checkbox', { name: /Retrieve security\.txt contacts/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();

  const consoleNavigation = page.locator('#console-navigation');
  await consoleNavigation.getByRole('link', { name: /^Dashboard/ }).click();
  await consoleNavigation.getByRole('link', { name: /^Lookup/ }).click();

  await expect(page.locator('#query')).toHaveValue('portal.example.test');
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await openLookupOptionalSources(page);
  await expect(page.getByRole('checkbox', { name: /Retrieve security\.txt contacts/u })).toBeChecked();
  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();
  expect(requestCount).toBe(1);

  await page.reload();
  await expect(page.locator('#query')).toHaveValue('');
  await expect(page.locator('#result')).toHaveCount(0);
});

test('a malformed public session response does not clear the current Lookup form', async ({ page }) => {
  await page.locator('#query').fill('retained-session-state.example');
  let unavailableChecks = 0;
  const context = page.context();
  const unavailableSession = async (route: import('@playwright/test').Route) => {
    unavailableChecks += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ unexpected: 'session shape' }),
    });
  };
  await context.route('**/api/session', unavailableSession);
  await page.getByRole('button', { name: 'Search console navigation' }).click();
  await page.getByLabel('Search pages and tools').fill('Overview');
  const publicPagePromise = page.waitForEvent('popup');
  await page.getByRole('option', { name: /Overview/u }).click();
  const publicPage = await publicPagePromise;
  await expect(publicPage).toHaveURL('/');
  await expect.poll(() => unavailableChecks).toBeGreaterThan(0);
  await context.unroute('**/api/session', unavailableSession);
  await publicPage.close();

  await expect(page).toHaveURL('/lookup');
  await expect(page.locator('#query')).toHaveValue('retained-session-state.example');
});

test('clears transient Lookup state when signing out through the Console', async ({ page }) => {
  await page.locator('#query').fill('transient-state.example.test');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');

  await page.getByLabel('Password').fill(TEST_SITE_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.locator('#console-navigation').getByRole('link', { name: /^Lookup/ }).click();

  await expect(page.locator('#query')).toHaveValue('');
  await expect(page.locator('#result')).toHaveCount(0);
});

test.describe('failed Console logout', () => {
  test.use({ allowExpectedLogout500Noise: true });

test('preserves transient Lookup state after failed sign-out and clears it after confirmed sign-out', async ({ page }) => {
  const pageErrors: string[] = [];
  let logoutRequests = 0;
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/api/logout', async (route) => {
    logoutRequests += 1;
    if (logoutRequests === 1) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'fixture-only outage' }),
      });
      return;
    }
    await route.fallback();
  });
  await page.locator('#query').fill('failed-signout-state.example.test');
  await page.getByRole('button', { name: 'Sign out' }).click();

  await expect(page).toHaveURL('/lookup');
  await expect(page.getByRole('alert')).toContainText('still signed in');
  await expect(page.locator('#query')).toHaveValue('failed-signout-state.example.test');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  await expect.poll(() => logoutRequests).toBe(1);
  expect(pageErrors).toEqual([]);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');
  await expect.poll(() => logoutRequests).toBe(2);
  await page.getByLabel('Password').fill(TEST_SITE_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.locator('#console-navigation').getByRole('link', { name: /^Lookup/ }).click();
  await expect(page.locator('#query')).toHaveValue('');
  await expect(page.locator('#result')).toHaveCount(0);
});
});

test('does not show a saved Fast result after a same-domain Deep handoff', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const url = new URL(route.request().url());
    const domain = url.searchParams.get('q') || 'same-depth.test';
    const identity = lookupDomainIdentity(domain);
    const compact = url.searchParams.get('compact') === '1';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(compact ? {
        availability: { applicable: true, state: 'registered', confidence: 'high', domain: identity.registrableDomain, deepScanComplete: true },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      } : {
        ...identity,
        availability: { applicable: true, state: 'registered', confidence: 'medium', domain: identity.registrableDomain, deepScanComplete: false },
        rdap: { parsed: {}, data: {} },
        whois: { skipped: true, detail: 'WHOIS is omitted in fast mode.' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }),
    });
  });

  const domain = 'same-depth.test';
  await page.locator('#query').fill(domain);
  await page.getByRole('radio', { name: /Fast/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('.result-head .chip').filter({ hasText: /^Registered\b/u })).toBeVisible();

  await page.locator('#console-navigation').getByRole('link', { name: /^Bulk/ }).click();
  await page.locator('#domains').fill(domain);
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await page.getByRole('button', { name: 'Scan 1 domain' }).click();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: `Open Lookup for ${domain}`, exact: true }).click();

  await expect(page.locator('#query')).toHaveValue(domain);
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await expect(page.locator('#result')).toHaveCount(0);
});

test('a malformed successful response is rejected at the Lookup boundary', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'example.test',
      type: 'domain',
      rdap: {},
      whois: {},
      availability: {},
    }),
  }));

  await page.goto('/lookup');
  await page.locator('#query').fill('example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();

  await expect(page.getByRole('alert')).toHaveText('Lookup returned an invalid response.');
  await expect(page.locator('#result')).toHaveCount(0);
});

for (const publication of [
  { state: 'current', expiresAt: '2027-01-01T00:00:00.000Z' },
  { state: 'expired', expiresAt: '2026-07-22T11:00:00.000Z' },
] as const) {
test(`security.txt ${publication.state} collection retains its route deadline and is mobile safe`, async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-07-22T12:00:00.000Z'));
  await page.route('**/api/lookup?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'portal.example.test', type: 'domain', inputHostname: 'portal.example.test',
        registrableDomain: 'example.test', isSubdomain: true,
        availability: { applicable: true, state: 'registered', confidence: 'high', domain: 'example.test' },
        rdap: { error: 'Fixture source unavailable' }, whois: { parsed: {}, chain: [] },
        diagnostics: { version: 7, rdap: { status: 'error' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
        securityTxt: {
          securityTxtVersion: 1, version: 1, state: 'present', status: 'success',
          observedAt: '2026-07-22T01:00:00.000Z', scanMode: 'deep', source: 'security_txt',
          durationMs: 9, complete: true, truncated: false, limitations: [], diagnostics: {},
          detail: 'A current security disclosure file was published for this hostname.',
          requestedUrl: 'https://portal.example.test/.well-known/security.txt',
          finalUrl: 'https://portal.example.test/.well-known/security.txt', httpStatus: 200,
          redirectCount: 0, contacts: ['mailto:security@example.test'],
          policies: ['https://portal.example.test/security-policy'], encryption: [], canonical: [],
          preferredLanguages: ['en'], expiresAt: publication.expiresAt, signed: false, canonicalMatches: null,
        },
      }),
    });
  });

  const option = page.getByRole('checkbox', { name: /Retrieve security\.txt contacts/u });
  await page.getByRole('radio', { name: /Deep/u }).check();
  await openLookupOptionalSources(page);
  await expect(option).not.toBeChecked();
  await page.locator('#query').fill('192.0.2.1');
  await expect(option).toBeDisabled();
  await page.locator('#query').fill('AS64496');
  await expect(option).toBeDisabled();
  await page.locator('#query').fill('one.example.test, two.example.test');
  await expect(option).toBeDisabled();
  await page.locator('#query').fill('ftp://portal.example.test/path');
  await expect(option).toBeDisabled();
  await page.locator('#query').fill('https://synthetic:private@portal.example.test/path');
  await expect(option).toBeDisabled();
  await page.locator('#query').fill('portal.example.test');
  await expect(option).toBeEnabled();
  await option.check();
  const requestPromise = page.waitForRequest((request) => (
    new URL(request.url()).pathname === '/api/lookup'
    && new URL(request.url()).searchParams.get('security_txt') === '1'
  ));
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await requestPromise;

  await page.locator('.local-nav a[href="#web-evidence"]').click();
  const disclosure = page.locator('details.security-txt');
  await expect(disclosure).not.toHaveAttribute('open', '');
  await disclosure.locator('summary').focus();
  await disclosure.locator('summary').press('Enter');
  await expect(disclosure.getByText('mailto:security@example.test', { exact: true })).toBeVisible();
  await expect(disclosure.getByText(/does not authorise testing/u)).toBeVisible();
  if (publication.state === 'expired') {
    await expect(disclosure.getByText('Recorded expiry has passed', { exact: true })).toBeVisible();
    await expect(disclosure).not.toContainText('0 days to expiry');
  }

  await expandLookupFamilies(page);
  await page.getByRole('button', { name: 'Create case', exact: true }).click();
  const destination = page.locator('.response-actions article', { hasText: 'security@example.test' });
  await expect(destination.locator('time')).toHaveAttribute('datetime', publication.expiresAt);
  await destination.getByRole('button', { name: 'Record in case', exact: true }).click();
  await expect.poll(async () => {
    const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    return stored.records.flatMap((item) => item.value.actions).map((action) => action.routeReviewAfter);
  }).toEqual([publication.expiresAt]);

  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoHorizontalOverflow(page);
  if (captureVisualEvidenceEnabled()) {
    for (const theme of ['dark', 'light'] as const) {
      await useTheme(page, theme);
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expectNoHorizontalOverflow(page);
        await disclosure.evaluate(element => {
          window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 180);
        });
        await page.screenshot({ path: testInfo.outputPath(`security-txt-${publication.state}-${theme}-${width}.png`) });
      }
    }
  }
});
}

test('newlines, commas, and semicolons all parse as multiple domains and hand off to Bulk', async ({ page }) => {
  // Each delimiter gets its own line: the client-side parser picks one
  // dominant delimiter per line, so a line mixing "," and ";" together would
  // only split on one of them. Using `.invalid` (RFC 2606) keeps these
  // syntactically domain-shaped - required for the parser to treat a line as
  // a pasted list rather than a single free-text token - without this test
  // ever reaching /api/lookup: the multi-domain path only hands candidates
  // off to Bulk client-side and never submits a lookup itself.
  const query = page.locator('#query');
  await query.fill(
    [
      'bad-domain-one.invalid',
      'bad-domain-two.invalid,bad-domain-three.invalid',
      'bad-domain-four.invalid;bad-domain-five.invalid',
    ].join('\n')
  );
  await expect(page.getByRole('button', { name: 'Open 5 in Bulk' })).toBeVisible();

  await page.getByRole('button', { name: 'Open 5 in Bulk' }).click();
  await expect(page).toHaveURL(/\/bulk/);
  await expect(page.locator('#domains')).toHaveValue(
    [
      'bad-domain-one.invalid',
      'bad-domain-two.invalid',
      'bad-domain-three.invalid',
      'bad-domain-four.invalid',
      'bad-domain-five.invalid',
    ].join('\n')
  );
});

test('multi-target handoff strips URL details and Bulk blocks ambiguous or unsupported inputs', async ({ page }) => {
  const lookups: string[] = [];
  await page.route('**/api/lookup**', async route => {
    lookups.push(route.request().url());
    await route.abort();
  });
  await page.locator('#query').fill('alpha.example\nhttps://beta.example/path;third.example?ref=x,fourth.example#detail');
  await page.getByRole('button', { name: 'Open 2 in Bulk' }).click();
  const draft = page.locator('#domains');
  await expect(draft).toHaveValue('alpha.example\nbeta.example');
  await expect(page.getByRole('button', { name: 'Scan 2 domains' })).toBeEnabled();
  await expect(page).toHaveURL(/\/bulk\?source=manual&handoff=[0-9a-f]{32}$/u);

  await draft.fill('alpha.example\nhttps://192.0.2.8/private?ref=x,third.example');
  const error = page.locator('.input-limit[role="alert"]');
  await expect(error).toContainText('1 invalid entry');
  await expect(page.getByRole('button', { name: /^Scan /u })).toBeDisabled();
  await draft.fill('label,domain\nhttps://alpha.example/?ref=x,third.example');
  await expect(error).toContainText('Check the list format');
  await expect(page.getByRole('button', { name: /^Scan /u })).toBeDisabled();
  await draft.fill('alpha.example\nhttps://beta.example/path;third.example');
  await expect(page.getByRole('button', { name: 'Scan 2 domains' })).toBeEnabled();
  expect(lookups).toEqual([]);
});

test('Enter inserts a newline in the query field instead of submitting', async ({ page }) => {
  const query = page.locator('#query');
  await query.fill('bad-domain-one');
  await query.press('End');
  await query.press('Enter');
  await query.pressSequentially('bad-domain-two');

  await expect(query).toHaveValue('bad-domain-one\nbad-domain-two');
  // Enter must not have already submitted the multi-domain handoff.
  await expect(page).toHaveURL(/\/lookup$/);
  await expect(page.getByRole('button', { name: 'Open 2 in Bulk' })).toBeVisible();
});

test('the clear action empties the field', async ({ page }) => {
  const query = page.locator('#query');
  await query.fill('bad-domain-one');
  await page.getByRole('button', { name: 'Clear query' }).click();
  await expect(query).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Clear query' })).toHaveCount(0);
});

test('the clear action stays within the input wrapper at desktop and mobile widths, with no overflow', async ({ page }) => {
  const query = page.locator('#query');
  const wrapper = page.locator('.query-field');
  const clearButton = page.getByRole('button', { name: 'Clear query' });

  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await query.fill('bad-domain-one');
    const wrapperBox = await boundingBox(wrapper);
    const clearBox = await boundingBox(clearButton);
    expect(clearBox.x).toBeGreaterThanOrEqual(wrapperBox.x - 1);
    expect(clearBox.y).toBeGreaterThanOrEqual(wrapperBox.y - 1);
    expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(wrapperBox.x + wrapperBox.width + 1);
    expect(clearBox.y + clearBox.height).toBeLessThanOrEqual(wrapperBox.y + wrapperBox.height + 1);
    await expectNoHorizontalOverflow(page);
    await query.fill('');
  }
});
