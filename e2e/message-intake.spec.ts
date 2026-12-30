import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { createHash } from 'node:crypto';
import { test, expect, isLookupEndpointUrl } from './fixtures';
import { openSeededTimelineCase, caseRecord } from './case-test-fixtures';
import { openCaseSection } from './console-navigation';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/cases/case-record-contracts.mts';
import AxeBuilder from '@axe-core/playwright';
import { selectedDkimExample } from '../fixtures/dkim-verification-example.mts';

test('one Lookup section opens inert SVG, message intake and replay without collecting', async ({ page }) => {
  await page.goto('/lookup');
  const material = page.getByRole('region', { name: 'Review supplied material', exact: true });
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href) || url.hostname.endsWith('.example.test'), route => {
    requests.push(route.request().url()); return route.abort();
  });
  await expect(page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true })).toBeVisible();
  const svg = material.locator('details').filter({ has: page.getByText('Review an SVG without rendering it', { exact: true }) });
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'SVG', exact: true }).press('Enter');
  await svg.getByLabel('Select SVG', { exact: true }).setInputFiles({ name: 'fixture.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://resource.example.test/pixel"/><a href="https://destination.example.test/secret?token=private"><text>displayed.example.test</text></a></svg>',
  ) });
  await svg.getByRole('button', { name: 'Review SVG locally', exact: true }).click();
  await expect(svg.getByRole('status')).toContainText('1 literal HTTP(S) links admitted');
  await expect(svg).toContainText('different hostname');
  await expect(svg).not.toContainText('/secret');
  await expect(svg.locator('img, object, iframe, embed')).toHaveCount(0);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await svg.getByRole('button', { name: 'Use destination.example.test in Lookup', exact: true }).click();
  await expect(page.locator('#query')).toHaveValue('destination.example.test');
  await expect(page.locator('#query')).toBeFocused();
  await expect(svg).toBeHidden();
  await expect(svg.getByRole('status')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('message intake checks one exact destination or selected file without collecting or changing Cases', async ({ page }, testInfo) => {
  const bytes = Buffer.from('From: sender@identity.example\r\nContent-Type: text/plain\r\n\r\nhttps://child.example.test/token https://other.example.test/');
  const digestSha256 = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const records = [caseRecord({ id: 'exact-destination-case', domain: 'child.example.test' }), caseRecord({ id: 'parent-case', domain: 'example.test' }),
    { ...caseRecord({ id: 'saved-file-case', domain: 'file-review.example.test' }), attachments: [{ id: 'earlier-message', fileName: 'last-review.eml',
      mediaType: 'application/octet-stream', byteLength: bytes.length, digestSha256, source: 'Selected fixture', observedAt: null, retainedAt: '2026-06-01T00:00:00.000Z' }] }];
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: records }) }, { clearStorage: true, destination: '/lookup' });
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 3 });
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'message.eml', mimeType: 'message/rfc822', buffer: bytes });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const summary = intake.getByText('Check earlier sightings in saved Cases', { exact: true });
  await summary.press('Enter');
  const panel = intake.getByRole('region', { name: 'Local sightings check', exact: true });
  const value = panel.getByLabel('Value to check');
  await expect(value.locator('option')).toHaveCount(4);
  const check = panel.getByRole('button', { name: 'Check saved Cases' });
  await expect(check).toBeDisabled();
  await value.selectOption({ label: 'Destination · child.example.test' });
  await check.press('Enter');
  const hostMatches = panel.getByRole('region', { name: 'Earlier sightings of child.example.test', exact: true });
  await expect(hostMatches.getByRole('link')).toHaveCount(1);
  await expect(hostMatches.getByRole('link')).toHaveAttribute('href', /case=exact-destination-case/u);
  await expect(hostMatches).toContainText('observation time not recorded');
  await value.selectOption({ label: 'Destination · other.example.test' });
  await expect(hostMatches).toHaveCount(0);
  await check.click();
  await expect(panel.getByRole('status')).toContainText('No exact match');
  await value.selectOption({ label: 'Identical selected file' });
  await check.click();
  const fileMatches = panel.getByRole('region', { name: 'Matching file references in saved Cases' });
  await expect(fileMatches.getByRole('link')).toHaveAttribute('href', /case=saved-file-case/u);
  await expect(fileMatches).toContainText('retained file');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) { await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath(`local-sightings-${width}-${theme}.png`) }); }
  }
  await summary.press('Enter'); await expect(panel).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(collections).toBe(0);
});

test('compare forwarded email files and review a representative without any lookup', async ({ page }) => {
  let requests = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByText('Compare forwarded email files', { exact: true }).click();
  const batch = intake.getByRole('region', { name: 'Forwarded email comparison' });
  const original = 'From: sender@message.example\r\nContent-Type: text/plain\r\n\r\nhttps://supplied.example/private';
  await batch.getByLabel('Select EML files').setInputFiles(['first', 'second'].map(name => ({
    name: `${name}.eml`, mimeType: 'message/rfc822',
    buffer: Buffer.from(`Subject: ${name}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=report\r\n\r\n--report\r\nContent-Type: message/rfc822\r\n\r\n${original}\r\n--report--\r\n`),
  })));
  await batch.getByRole('button', { name: 'Compare selected emails' }).click();
  await batch.getByText('Where did the supplier’s instructions change?').press('Enter');
  await expect(batch.getByText(/attached message 2 · Undated/u)).toHaveCount(2);
  await expect(batch.getByText(/No change established between directly linked copies/u)).toBeVisible();
  await expect(batch).not.toContainText('sender@message.example');
  await batch.getByText('Same message bytes in 2 selected files').click();
  await expect(batch.getByText('second.eml · attached email, part 2')).toBeVisible();
  await batch.getByRole('button', { name: 'Review first.eml' }).click();
  await expect(intake.getByRole('button', { name: 'Use supplied.example in Lookup', exact: true })).toBeVisible();
  expect(requests).toBe(0);
  for (const theme of ['dark', 'light'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
    }
  }
  await batch.getByRole('button', { name: 'Clear selected emails' }).click();
  await expect(batch.getByText('Same message bytes in 2 selected files')).toHaveCount(0);

  await intake.getByLabel('Input type').selectOption('identity');
  await intake.getByText('What access remains after a password reset?').press('Enter');
  await intake.getByRole('button', { name: 'Try a fictional example' }).click();
  await expect(intake.getByText(/Directory-wide in later inventory: 1/u)).toBeVisible();
  await expect(intake.getByText(/directory event · requested/u)).toBeVisible();
  await intake.getByRole('button', { name: 'Clear review' }).click();
  await expect(intake.getByText(/directory event · requested/u)).toHaveCount(0);
  expect(requests).toBe(0);
});

test('DKIM verification is separate from reported authentication and the intake download', async ({ page }) => {
  let lookups = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { lookups++; return route.abort(); });
  const fixture = selectedDkimExample();
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'message.eml', mimeType: 'message/rfc822', buffer: fixture.message });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await intake.getByText('Verify an original DKIM signature', { exact: true }).press('Enter');
  await intake.getByLabel('Selected DKIM public key', { exact: true }).setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: Buffer.from(fixture.key) });
  await intake.getByRole('button', { name: 'Verify selected signature', exact: true }).click();
  const proof = intake.locator('details.dkim-review');
  await expect(proof).toContainText('Matches supplied key and body digest');
  await proof.getByText('Covered original header fields', { exact: true }).press('Enter');
  await expect(proof).toContainText('subject · header 5');
  await expect(proof).not.toContainText(/local@|confidential/u);
  for (const [width, theme] of [[360, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString('utf8')).not.toMatch(/signedHeaders|publicKeySpkiBase64|matches_supplied_key|confidential/u);
  expect(lookups).toBe(0);
});

test('the ARC structure preview groups instances by part and keeps reported claims separate from structure', async ({ page }) => {
  let lookups = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { lookups++; return route.abort(); });
  const headers = [
    'ARC-Seal: i=1; a=rsa-sha256; cv=none; d=sealer.example; s=sel; b=PRIVATESEAL',
    'ARC-Message-Signature: i=1; a=rsa-sha256; d=sealer.example; s=sel; h=from; bh=x; b=PRIVATESIG',
    'ARC-Authentication-Results: i=1; relay.example; spf=pass smtp.mailfrom=user@sender.example',
    'ARC-Seal: i=2; a=rsa-sha256; cv=pass; d=sealer.example; s=sel; b=PRIVATESEAL2',
  ];
  const message = Buffer.from([...headers, 'From: sender@sender.example', 'Content-Type: text/plain', '', 'Hello', ''].join('\r\n'));
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'message.eml', mimeType: 'message/rfc822', buffer: message });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await intake.getByText('Preview ARC header structure', { exact: true }).press('Enter');
  const preview = intake.locator('details.arc-structure');
  await preview.getByRole('button', { name: 'Preview ARC structure', exact: true }).press('Enter');
  const part = preview.getByRole('region', { name: 'ARC structure in message part 1' });
  await expect(part.getByRole('listitem').filter({ hasText: 'Instance 1' })).toContainText('One of each ARC header');
  await expect(part.getByRole('listitem').filter({ hasText: 'Instance 2' })).toContainText('Incomplete set');
  // Reported values sit behind their own disclosure and are labelled as not verified.
  await part.getByText('What these headers report (not verified)', { exact: true }).press('Enter');
  await expect(part).toContainText('seal reports cv=none');
  await expect(part).toContainText('spf=pass');
  await expect(preview).not.toContainText(/PRIVATE|sealer\.example|sender\.example|relay\.example/u);
  for (const [width, theme] of [[320, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await part.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
  }
  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString('utf8')).not.toMatch(/reportedChainValidation|missingInstances|PRIVATESEAL/u);
  expect(lookups).toBe(0);
});

test('the ARC preview keeps a malformed duplicate counted and marks omitted or capped results as partial', async ({ page }, testInfo) => {
  let lookups = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { lookups++; return route.abort(); });
  const set = (i: number, results: string) => [
    `ARC-Seal: i=${i}; a=rsa-sha256; cv=${i === 1 ? 'none' : 'pass'}; d=sealer.example; s=sel; b=PRIVATESEAL${i}`,
    `ARC-Message-Signature: i=${i}; a=rsa-sha256; d=sealer.example; s=sel; h=from; bh=x; b=PRIVATESIG${i}`,
    `ARC-Authentication-Results: i=${i}; relay.example; ${results}`,
  ];
  const headers = [
    ...set(1, 'spf=pass smtp.mailfrom=user@sender.example'),
    'ARC-Authentication-Results: i=1; relay.example; dmarc=fail (unclosed comment',
    ...set(2, 'spf=pass; dmarc=bestguesspass; dkim/2=pass'),
    ...set(3, [...Array.from({ length: 16 }, () => 'spf=pass'), 'dmarc=fail'].join('; ')),
    'ARC-Authentication-Results: i=4 (unclosed; relay.example; spf=pass',
  ];
  const message = Buffer.from([...headers, 'From: sender@sender.example', 'Content-Type: text/plain', '', 'Hello', ''].join('\r\n'));
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByLabel('Select a file', { exact: true }).setInputFiles({ name: 'message.eml', mimeType: 'message/rfc822', buffer: message });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await intake.getByText('Preview ARC header structure', { exact: true }).press('Enter');
  const preview = intake.locator('details.arc-structure');
  await preview.getByRole('button', { name: 'Preview ARC structure', exact: true }).press('Enter');
  // An ungrouped header leaves the structure review partial.
  await expect(preview.getByRole('status')).toContainText('review was partial');
  const part = preview.getByRole('region', { name: 'ARC structure in message part 1' });
  await expect(part.getByRole('listitem').filter({ hasText: 'Instance 1 ·' })).toContainText('Duplicate headers');
  await expect(part.getByRole('listitem').filter({ hasText: 'Instance 1 ·' })).toContainText('Authentication results 2');
  await expect(part).toContainText('ARC-Authentication-Results · Tags could not be read');
  await part.getByText('What these headers report (not verified)', { exact: true }).press('Enter');
  const reported = part.locator('details li');
  // Neither of instance 1's result headers is shown; partial and capped results say so.
  await expect(reported.filter({ hasText: 'Instance 1:' })).toHaveText('Instance 1: seal reports cv=none');
  await expect(reported.filter({ hasText: 'Instance 2:' })).toHaveText('Instance 2: seal reports cv=pass · results spf=pass · partial: some reported results are not shown');
  await expect(reported.filter({ hasText: 'Instance 3:' })).toContainText('partial: some reported results are not shown');
  await expect(preview).not.toContainText(/dmarc=fail|bestguesspass|dkim=pass|PRIVATE|sealer\.example|sender\.example|relay\.example/u);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await part.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    expect(await part.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
    if (captureVisualEvidenceEnabled()) await part.screenshot({ path: testInfo.outputPath(`arc-partial-${theme}-${width}.png`) });
  }
  expect(lookups).toBe(0);
});

test('authorisation requests expose response and prompt intent without opening a destination', async ({ page }) => {
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  const link = 'https://identity.example/authorize?client_id=client-1&scope=openid&response_type=none&prompt=none&redirect_uri=https%3A%2F%2Freturn.example%2Fprivate%3Ftoken%3Dprivate-value';
  await page.goto('/link-inspector');
  await page.getByLabel('Link to inspect', { exact: true }).fill(link);
  await page.getByRole('button', { name: 'Review links', exact: true }).click();
  await page.getByText('Sign-in settings in the link', { exact: true }).click();
  const facts = page.locator('.authorisation-facts').first();
  await expect(facts.locator('div', { has: page.getByText('Requested response type', { exact: true }) })).toContainText('none');
  await expect(facts.locator('div', { has: page.getByText('Requested prompt', { exact: true }) })).toContainText('none');
  await expect(facts).toContainText('https://return.example');
  await expect(facts).not.toContainText('private-value');
  const displayedFacts = await facts.textContent();
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Text to review').fill(link);
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.locator('.authorisation-facts').first()).toHaveText(displayedFacts!);
  await expect(intake.locator('.authorisation-facts').first()).toContainText('No interactive sign-in prompt is requested.');
  expect(collections).toBe(0);
});

test('authentication headers retain separate receiver choices, nested provenance and private-safe exports', async ({ page }, testInfo) => {
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByLabel('Select a file').setInputFiles({ name: 'receiver-review.eml', mimeType: 'message/rfc822', buffer: Buffer.from(
    'Authentication-Results: receiver.example; dmarc=pass header.from=sender.example\r\nAuthentication-Results: receiver.example; spf=fail smtp.mailfrom=private@other.example\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: message/rfc822\r\n\r\nAuthentication-Results: receiver.example; spf=pass\r\nFrom: private@nested.example\r\n\r\nBody\r\n--x--') });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await intake.getByText('Review reported authentication sources', { exact: true }).click();
  const review = intake.getByRole('region', { name: 'Authentication by header' });
  const first = review.getByRole('checkbox', { name: 'I recognise part 1, header 1 as a receiver-added header', exact: true });
  const second = review.getByRole('checkbox', { name: 'I recognise part 1, header 2 as a receiver-added header', exact: true });
  const nested = review.getByRole('checkbox', { name: 'I recognise part 2, header 1 as a receiver-added header', exact: true });
  await expect(first).not.toBeChecked(); await expect(second).not.toBeChecked(); await expect(nested).not.toBeChecked();
  await first.focus(); await page.keyboard.press('Space'); await expect(first).toBeChecked();
  await expect(second).not.toBeChecked(); await expect(nested).not.toBeChecked();
  await expect(review).toContainText('SPF/1: fail');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 768 });
      await expectNoHorizontalOverflow(page);
      expect((await new AxeBuilder({ page }).include('.authentication-review').analyze()).violations).toEqual([]);
      if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await review.screenshot({ path: testInfo.outputPath(`authentication-${width}-${theme}.png`) }); }
    }
  }
  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8'), report = JSON.parse(text);
  expect(report.authenticationReview.headers.map((header: { receiverTrust: string }) => header.receiverTrust)).toEqual(['analyst_selected', 'not_established', 'not_established']);
  expect(report.messageParts[1].parentPart).toBe(1); expect(text).not.toContain('private@');
  expect(collections).toBe(0);
  await intake.getByRole('button', { name: 'Remove file', exact: true }).click();
  await expect(review).toHaveCount(0);
});

test('local message review exposes destination mismatch and fills Lookup without collecting', async ({ page }, testInfo) => {
  let lookups = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { lookups++; return route.abort(); });
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('email');
  await intake.getByLabel('Select a file').setInputFiles({ name: 'selected.eml', mimeType: 'message/rfc822', buffer: Buffer.from('From: private@brand.example\r\nContent-Type: text/html\r\n\r\n<a href="https://destination.test/private?token=private-value">https://brand.example</a><a href="https://wrapper.example/?next=https%3A%2F%2Fembedded.example%2Fprivate">https://displayed.example</a><a href="https://user:secret@excluded.example/">Excluded credentialed link</a>') });
  await expect(intake.locator('.file-selection')).toContainText('selected.eml');
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.getByRole('heading', { name: 'Extracted destinations' })).toBeFocused();
  await expect(intake.getByText('different from the link destination', { exact: false }).first()).toBeVisible();
  const encoded = intake.getByLabel('Supplied link and encoded destination');
  await expect(encoded).toContainText(/Displayed hostname.*displayed\.example.*Supplied link origin.*wrapper\.example.*Encoded destination · not visited.*embedded\.example/u);
  await expect(intake).toContainText('Partial analysis');
  await expect(intake).toContainText('Links containing credentials were not reviewed (1).');
  await expect(intake.getByRole('button', { name: 'Use excluded.example in Lookup', exact: true })).toHaveCount(0);
  await intake.getByRole('button', { name: 'Use destination.test in Lookup', exact: true }).click();
  await expect(page.locator('#query')).toHaveValue('destination.test');
  await expect(page.locator('#query')).toBeFocused();
  expect(lookups).toBe(0);
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const output = Buffer.concat(chunks).toString('utf8');
  expect(output).toContain('destination.test');
  expect(output).not.toContain('private-value');
  expect(output).not.toContain('private@');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(intake.getByRole('button', { name: 'Use destination.test in Lookup', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (width === 390 || width === 1280) if (captureVisualEvidenceEnabled()) { await intake.screenshot({ path: testInfo.outputPath(`intake-${width}-${theme}.png`) }); }
    }
  }
  expect(lookups).toBe(0);
  await intake.getByRole('button', { name: 'Remove file', exact: true }).click();
  await expect(intake.getByRole('heading', { name: 'Extracted destinations' })).toHaveCount(0);
  await expect(intake.getByLabel('Select a file')).toBeFocused();
  await intake.locator('.local-file').evaluate(element => {
    const files = new DataTransfer();
    files.items.add(new File(['Content-Type: text/plain\r\n\r\nhttps://replacement.test'], 'dropped.eml', { type: 'message/rfc822' }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }));
  });
  await expect(intake.locator('.file-selection')).toContainText('dropped.eml');
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.getByRole('button', { name: 'Use replacement.test in Lookup', exact: true })).toBeVisible();
  expect(lookups).toBe(0);
});

test('Case intake retains a minimised review by default and records reported identity actions separately', async ({ page }) => {
  await openSeededTimelineCase(page, 'incident.example', [caseRecord({ domain: 'incident.example' })], CASE_SCHEMA_VERSION);
  await page.getByText('Review a message, link or selected file', { exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Text to review').fill('https://destination.test/private?token=private-value');
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.getByRole('heading', { name: 'Extracted destinations' })).toBeVisible();
  await expect(intake.getByLabel(/Also retain the private original/u)).not.toBeChecked();
  await intake.getByRole('button', { name: 'Save review in Case' }).click();
  await expect(intake.getByRole('status')).toHaveText('Saved the review in this Case.');
  const snapshot = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: 2 });
  expect(JSON.stringify(snapshot.records)).toContain('Analyst-selected message review');
  expect(JSON.stringify(snapshot.records)).not.toContain('private-value');
  expect(snapshot.records[0]!.value.sightings).toEqual([]);
  expect(snapshot.records[0]!.value.evidencePins[0]).toMatchObject({ label: 'Local review summary', observedAt: null, completeness: 'inconclusive' });
  await openCaseSection(page, 'Response');
  await page.getByText('Account and device recovery', { exact: true }).click();
  await page.getByLabel('Granted application consent', { exact: true }).check();
  await expect(page.getByText('Review application grants and tokens', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Record reported actions in Case' }).click();
  await expect(page.getByText('Reported actions recorded. Recovery actions and follow-ups are recorded below.', { exact: true })).toBeVisible();
  const updated = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: 3 });
  expect(JSON.stringify(updated.records)).toContain('Reported identity actions: Granted application consent');
  expect(JSON.stringify(updated.records)).toContain('not independently verified account telemetry');
});
