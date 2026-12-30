import AxeBuilder from '@axe-core/playwright';
import { expect, test, isLookupEndpointUrl } from './fixtures';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';
import { postClosureFixture } from '../test/post-closure-fixture.mts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { buildCaseExport } from '../packages/cases/case-storage-model.mts';
import { openSeededTimelineCase, openCaseResponseWorkspace, openResponseEditor } from './case-test-fixtures';
import { openCaseClassification, openCaseSection } from './console-navigation';
import { caseWorkspaceActionStatus } from './case-response-fixtures';
import { expectNoHorizontalOverflow, failNextBrowserLocalManifestWrite, failNextBrowserLocalCollectionReadAfterWrite, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';

const before = '2026-09-01T10:00:00.000Z', after = '2026-09-02T10:00:00.000Z';
function fixture() {
  let record = createCase({ domain: 'object-response.example', incidentTarget: 'https://object-response.example/one' }, before);
  record = updateCase([record], record.id, { incidentTarget: 'https://object-response.example/two' }, before).record;
  const objects = record.workflowMetadata!.incidentTargets.map(target => ({ kind: 'page' as const, identifier: target.url, incidentTargetId: target.id }));
  record = updateCase([record], record.id, { action: { type: 'network_hosting_report', recipient: 'Example response desk', contactSource: 'Reviewed fixture route', responseObjects: objects } }, before).record;
  for (const nextState of ['ready_for_review', 'reviewed', 'authorised', 'submitted', 'acknowledged']) record = updateCase([record], record.id, {
    actionUpdate: { id: record.actions[0]!.id, transition: { nextState, sourceClass: nextState === 'acknowledged' ? 'provider' : 'analyst', provenance: 'Fixture manual event' } },
  }, before).record;
  return { record, objects };
}

test('the Review inbox opens the exact evidence window for a return without a due date', async ({ page }) => {
  const { closed, returnAt, responseObject, review: saveReview } = postClosureFixture();
  const unavailableAt = '2026-09-03T11:00:00.000Z';
  const failed = saveReview(closed, unavailableAt, 'unavailable', { completeness: 'partial' });
  const returned = saveReview(failed, returnAt, 'still_observed');
  await page.clock.setFixedTime(returnAt);
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [returned] } }, { destination: '/monitor?view=inbox&queue=all' });
  const inbox = page.getByRole('region', { name: 'Review inbox', exact: true });
  await inbox.getByRole('button', { name: `Inspect review: Possible return for ${returned.domain}` }).click();
  await expect(inbox).toContainText('1 intervening check');
  const review = inbox.getByRole('link', { name: 'Open Case', exact: true });
  await review.press('Enter');
  const row = page.getByRole('list', { name: 'Exact objects previously not reproduced' }).locator(':scope > li')
    .filter({ hasText: responseObject.identifier });
  await expect(row).toBeVisible();
  const earlier = row.getByRole('region', { name: 'Earlier recheck evidence' });
  const later = row.getByRole('region', { name: 'Later recheck evidence' });
  await earlier.getByText('Linked evidence (1)', { exact: true }).click();
  await later.getByText('Linked evidence (1)', { exact: true }).click();
  await expect(earlier).toContainText('Supplied not reproduced observation');
  await expect(later).toContainText('Supplied still observed observation');
  await expect(later.locator('time').first()).toHaveAttribute('datetime', returnAt);
  const checks = row.locator('details').filter({ has: page.getByText('Checks between observations (1)', { exact: true }) });
  await checks.locator('summary').click();
  await expect(checks.locator('time')).toHaveAttribute('datetime', unavailableAt);
  await expect(checks).toContainText(/unavailable · partial/u);
  await page.getByText('Compare this recheck with its baseline', { exact: true }).click();
  const baseline = page.getByRole('region', { name: 'Baseline evidence', exact: true });
  await baseline.getByText('Linked evidence (1)', { exact: true }).click();
  await expect(baseline).toContainText('Original condition observed');
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  const saved = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value;
  expect(saved.closures).toEqual(returned.closures);
  expect(saved.status).toBe(returned.status);
});

test('a post-closure cue stays scoped and an advertisement library date is not an observation', async ({ page }) => {
  const { returned, returnAt, responseObject } = postClosureFixture();
  await page.clock.setFixedTime(returnAt);
  await openSeededTimelineCase(page, returned.domain, [returned], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick');
  await openCaseSection(page, 'Response');
  const status = page.getByRole('list', { name: 'Exact objects previously not reproduced' });
  await expect(status).toContainText('Possible return — review');
  await expect(status).toContainText(responseObject.identifier);
  const initial = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value;
  expect(initial.closures).toEqual(returned.closures);
  await openCaseSection(page, 'Evidence');
  const observation = page.getByRole('region', { name: 'Case observations' });
  const disclosure = observation.getByText('Record an advertisement library entry', { exact: true });
  if (!(await disclosure.isVisible())) await observation.getByText('Pin an observed fact', { exact: true }).click();
  await disclosure.click();
  const form = observation.getByRole('form', { name: 'Pin advertisement library details' });
  const advertisement = { ...responseObject, kind: 'advertisement' as const };
  await form.getByLabel('Exact advertisement link').selectOption(JSON.stringify(advertisement));
  await form.getByLabel('Library name').fill('Example transparency record');
  await form.getByLabel('Creative ID').fill('EXAMPLE-CREATIVE-5');
  await form.getByLabel('Last shown by the platform').fill('2026-08-31');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(form).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  }
  await form.getByRole('button', { name: 'Pin library details' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Pinned platform-reported advertisement details.');
  const saved = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value;
  expect(saved.evidencePins.find(pin => pin.value.includes('EXAMPLE-CREATIVE-5'))).toMatchObject({
    responseObject: advertisement, observedAt: null, completeness: 'unknown',
  });
  expect(saved.closures).toEqual(initial.closures);
  expect(saved.status).toBe(initial.status);
});

test('exact affected subset survives failed writes and committed refresh failure without duplicating the shared receipt', async ({ page }) => {
  const { record, objects } = fixture();
  await page.clock.setFixedTime(after);
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick'); await openResponseEditor(page, 'action');
  const form = page.getByRole('form', { name: 'Record response event', exact: true });
  const subset = form.getByRole('listbox', { name: 'Objects affected by the provider result', exact: true });
  await expect(subset).toBeVisible();
  await form.getByRole('combobox', { name: 'Provider outcome', exact: true }).selectOption('partially_remediated');
  await expect(form.getByRole('button', { name: 'Record final provider outcome', exact: true })).toBeDisabled();
  await subset.selectOption(objects.map(object => JSON.stringify(object)));
  await expect(form.getByRole('button', { name: 'Record final provider outcome', exact: true })).toBeEnabled();
  await subset.selectOption([]);
  await form.getByRole('combobox', { name: 'Provider outcome', exact: true }).selectOption('provider_reports_resolved');
  const submit = form.getByRole('button', { name: 'Record final provider outcome', exact: true });
  await expect(submit).toBeDisabled();
  await subset.selectOption(JSON.stringify(objects[0]));
  await form.getByRole('combobox', { name: 'Reported object outcome', exact: true }).selectOption('removed');
  await form.getByLabel('Reference', { exact: true }).fill('EXAMPLE-SHARED-RECEIPT');
  const initial = await readBrowserLocalCollection(page, 'cases');
  await failNextBrowserLocalManifestWrite(page, 'cases'); await submit.click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('out of storage space');
  await expect(subset).toHaveValues([JSON.stringify(objects[0])]);
  expect((await readBrowserLocalCollection(page, 'cases')).manifest.revision).toBe(initial.manifest.revision);
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await submit.focus(); await page.keyboard.press('Enter');
  await expect(caseWorkspaceActionStatus(page)).toContainText('The change was saved, but cases could not be reread');
  await expect(form).toContainText('This action is terminal');
  const saved = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value;
  expect(saved.actions).toHaveLength(1);
  expect(saved.actions[0]!.history.filter(event => event.reference === 'EXAMPLE-SHARED-RECEIPT')).toEqual([expect.objectContaining({ responseObjects: [objects[0]], objectOutcome: 'removed', sourceClass: 'provider' })]);
  expect(saved.actions[0]!.responseObjects).toEqual(objects); expect(saved.observedEffects.reviews).toEqual([]);
  expect(saved.status).not.toBe('closed');
});

test('closure selector follows exact-object provider history rather than the action-wide latest status', async ({ page }) => {
  const fixtureValue = fixture(); let record = fixtureValue.record;
  const objects = fixtureValue.objects;
  for (const [index, providerOutcome, occurredAt] of [
    [0, 'provider_reports_resolved', '2026-09-02T10:00:00.000Z'],
    [1, 'partially_remediated', '2026-09-03T10:00:00.000Z'],
  ] as const) record = updateCase([record], record.id, { actionUpdate: { id: record.actions[0]!.id, transition: {
    nextState: 'acknowledged', sourceClass: 'provider', provenance: 'Reviewed exact-object receipt',
    providerOutcome, responseObjects: [objects[index]], occurredAt,
  } } }, occurredAt).record;
  await page.clock.setFixedTime('2026-09-04T10:00:00.000Z');
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'advanced'); await openCaseSection(page, 'Response');
  const outcome = page.getByRole('region', { name: 'Case independent review and closure', exact: true });
  await outcome.locator(':scope > details > summary').click();
  const closure = outcome.locator('form.closure-form');
  await closure.getByRole('combobox', { name: 'Closure reason', exact: true }).selectOption('provider_reported_resolution_not_independently_checked');
  const action = closure.getByRole('combobox', { name: 'Provider action', exact: true });
  await closure.getByRole('combobox', { name: 'Closure scope', exact: true }).selectOption(JSON.stringify(objects[1]));
  await expect(action.locator('option')).toHaveCount(1);
  await closure.getByRole('combobox', { name: 'Closure scope', exact: true }).selectOption(JSON.stringify(objects[0]));
  await expect(action.locator('option')).toHaveCount(2);
  await action.selectOption(record.actions[0]!.id);
  await closure.getByRole('textbox', { name: 'Closure summary', exact: true }).fill('Provider reported this exact page resolved.');
  await closure.getByRole('button', { name: 'Record object closure', exact: true }).click();
  await expect.poll(async () => (await readBrowserLocalCollection(page, 'cases')).records[0]!.value.closures.records.length).toBe(1);
  const saved = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value;
  expect(saved.closures.records[0]!.responseObject).toEqual(objects[0]);
  expect(saved.status).toBe(record.status);
  expect(saved.workflowMetadata!.incidentTargets[1]!.state).toBe('open');
});

for (const keepAuthored of [false, true]) test(`imported competing legal terminal receipts withhold new closure${keepAuthored ? ' and preserve an authored closure' : ''} in the real selector and storage`,async({page})=>{
  const {record,objects}=fixture();
  const branch=(resolved:boolean,id:string)=>{
    const value=updateCase([record],record.id,{actionUpdate:{id:record.actions[0]!.id,transition:{nextState:'terminal',sourceClass:'provider',provenance:'Independent exact-object receipt',providerOutcome:resolved?'provider_reports_resolved':'partially_remediated',objectOutcome:resolved?'removed':'restored',responseObjects:[objects[0]!],occurredAt:after}}},after).record;
    value.actions[0]!.history.at(-1)!.id=id; return value;
  };
  let resolved=branch(true,keepAuthored?'receipt-z':'receipt-a');
  const conflicting=branch(false,keepAuthored?'receipt-a':'receipt-z');
  if (keepAuthored) resolved = updateCase([resolved], resolved.id, { closure: { reason: 'provider_reported_resolution_not_independently_checked', summary: 'Earlier deliberate closure from the provider receipt.', actionId: resolved.actions[0]!.id, responseObject: objects[0] } }, after).record;
  const authored = structuredClone(resolved.closures.records);
  await page.clock.setFixedTime('2026-09-04T10:00:00.000Z');
  await openSeededTimelineCase(page,record.domain,[resolved],CASE_SCHEMA_VERSION);
  await page.getByRole('link',{name:'All Cases',exact:true}).click();
  await page.locator('.file-tools > summary').click();
  await page.getByRole('region',{name:'Case workspace controls'}).getByLabel('Import Cases JSON',{exact:true}).setInputFiles({name:'conflicting-case.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(buildCaseExport([conflicting],'2026-09-03T00:00:00.000Z')))});
  await page.getByRole('region', { name: 'Case import preview' }).getByRole('button', { name: 'Merge reviewed Cases' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Imported 0 new and 1 merged cases');
  await page.locator('.case-head',{hasText:record.domain}).click();
  await openCaseResponseWorkspace(page,'','advanced'); await openCaseSection(page,'Response');
  const outcome=page.getByRole('region',{name:'Case independent review and closure',exact:true});
  await outcome.locator(':scope > details > summary').click();
  const closure=outcome.locator('form.closure-form');
  await closure.getByRole('combobox',{name:'Closure reason',exact:true}).selectOption('provider_reported_resolution_not_independently_checked');
  await closure.getByRole('combobox',{name:'Closure scope',exact:true}).selectOption(JSON.stringify(objects[0]));
  const action=closure.getByRole('combobox',{name:'Provider action',exact:true});
  await expect(action.locator('option')).toHaveCount(1);
  await closure.getByRole('textbox',{name:'Closure summary',exact:true}).fill('This conflicted receipt cannot support a closure.');
  const beforeSave=await readBrowserLocalCollection(page,'cases');
  await closure.getByRole('button',{name:'Record object closure',exact:true}).click();
  await expect(action).toBeFocused();
  expect(await action.evaluate(element=>(element as HTMLSelectElement).validity.valueMissing)).toBe(true);
  const afterSave=await readBrowserLocalCollection(page,'cases');
  expect(afterSave.manifest.revision).toBe(beforeSave.manifest.revision);
  const saved=afterSave.records[0]!.value;
  expect(saved.actions[0]!.history.filter(event=>event.nextState==='terminal')).toHaveLength(2);
  expect(saved.actions[0]!.history.filter(event=>event.nextState==='terminal'&&!event.applied)).toHaveLength(1);
  expect(saved.closures.records).toEqual(authored); expect(saved.status).toBe(record.status);
  if (keepAuthored) {
    const history = outcome.getByRole('list', { name: 'Deliberate case closures', exact: true });
    await expect(history).toContainText(authored[0]!.summary);
    await expect(history).toContainText('As of the latest retained receipt');
    await expect(history).toContainText('This historical analyst decision is preserved');
    for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
      await useTheme(page, theme); await page.setViewportSize({ width, height: 900 });
      await history.scrollIntoViewIfNeeded(); await expect(history).toBeVisible(); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await history.screenshot({ path: test.info().outputPath(`closure-history-${theme}-${width}.png`) });
    }
    await page.reload(); await openCaseResponseWorkspace(page, '', 'quick'); await openCaseSection(page, 'Response');
    await expect(page.getByRole('list', { name: 'Deliberate case closures', exact: true })).toContainText(authored[0]!.summary);
    expect((await readBrowserLocalCollection(page, 'cases')).records[0]!.value.closures.records).toEqual(authored);
  }
});

test('object authoring and qualified coverage remain available with native keyboard controls and bounded layout', async ({ page }) => {
  const { record, objects } = fixture();
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  const workspace = await openCaseResponseWorkspace(page, '', 'advanced'); await openCaseSection(page, 'Response');
  const actions = workspace.getByRole('region', { name: 'Case response actions', exact: true });
  const disclosure = actions.locator(':scope > details');
  if (!await disclosure.evaluate(element => (element as HTMLDetailsElement).open)) await disclosure.locator(':scope > summary').click();
  const binding = actions.getByRole('listbox', { name: 'Objects concerned by this action', exact: true });
  await expect(binding).toBeVisible(); await binding.selectOption(objects.map(object => JSON.stringify(object))); await binding.focus();
  await expect(binding).toBeFocused();
  await openCaseClassification(page);
  const coverage = page.locator('details.coverage').first();
  await expect(coverage).toBeAttached(); await coverage.locator(':scope > summary').click();
  await expect(coverage.getByRole('table')).toContainText(objects[0]!.identifier);
  await expect(coverage.getByRole('table')).toContainText(objects[1]!.identifier);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 }); await openCaseSection(page, 'Response'); await binding.scrollIntoViewIfNeeded();
      await expect(binding).toBeVisible(); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: test.info().outputPath(`object-authoring-${theme}-${width}.png`) });
      await openCaseClassification(page); await coverage.scrollIntoViewIfNeeded();
      await expect(coverage.getByRole('table')).toBeVisible(); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: test.info().outputPath(`object-coverage-${theme}-${width}.png`) });
    }
  }
});

test('exact-object coverage separates recipients, packet preparation and delivery without changing saved work', async ({ page }) => {
  const fixture = correctionFixture(), first = await fixture.deliver(), second = await fixture.deliver();
  fixture.change({ action: fixture.correctionInput(first.event.id) });
  const correction = fixture.record.actions.find(action => action.correction)!;
  fixture.change({ action: { type: 'internal_review', recipient: 'Second review desk', contactSource: 'Another reviewed route', responseObjects: [fixture.objects[1]!] } });
  for (let index = 0; index < 9; index++) fixture.change({ incidentTarget: `https://delivery.example.test/extra-${index}` });
  let requests = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { requests++; return route.abort(); });
  await page.clock.setFixedTime(fixture.time());
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  const beforeView = await readBrowserLocalCollection(page, 'cases');
  await openCaseClassification(page);
  const coverage = page.locator('details.coverage').first();
  await coverage.locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  const inspect = async (identifier: string) => {
    const row = coverage.getByRole('row').filter({ has: page.getByText(identifier, { exact: true }) });
    const control = row.getByRole('button', { name: 'Inspect response history', exact: true });
    const detailsId = await control.getAttribute('aria-controls');
    expect(detailsId).toBeTruthy();
    await control.focus(); await page.keyboard.press('Enter');
    const detail = coverage.locator(`[id="${detailsId}"]`);
    await expect(detail).toHaveJSProperty('open', true);
    await expect(detail.locator(':scope > summary')).toBeFocused();
    return detail;
  };
  const one = await inspect(fixture.objects[0]!.identifier);
  const two = await inspect(fixture.objects[1]!.identifier);
  for (const row of [one, two]) {
    const actions = row.getByRole('list', { name: 'Action and recipient records' });
    await expect(actions).toBeVisible();
    await expect(actions.locator(':scope > li')).toHaveCount(2);
  }
  const original = one.getByRole('listitem', { name: `Example review desk · action ${fixture.originalId}`, exact: true });
  await original.getByText('Current recipient route', { exact: true }).click();
  await original.getByText('Review and authorisation events · 2', { exact: true }).click();
  await original.getByText('Recorded deliveries · 2', { exact: true }).click();
  const noticeLinks = original.getByRole('link', { name: 'Review a notice for this delivery', exact: true });
  await expect(noticeLinks).toHaveCount(2);
  for (const delivery of [first, second]) {
    const packetDigest = page.locator('code').filter({ hasText: delivery.receipt.packetDigestSha256 });
    const row = original.getByRole('listitem').filter({ has: packetDigest });
    await expect(row.locator('code')).toBeVisible();
    const href = await row.getByRole('link', { name: 'Review a notice for this delivery', exact: true }).getAttribute('href');
    expect(href).toBeTruthy();
    const url = new URL(href!, page.url());
    expect(url.pathname).toBe('/cases');
    expect(url.searchParams.get('case')).toBe(fixture.record.id);
    expect(url.hash.endsWith(`:${fixture.originalId}:${delivery.event.id}`)).toBe(true);
  }
  await expect(original).toContainText('Packet prepared:');
  await expect(original).toContainText('Analyst-recorded delivery:');
  const linked = one.getByRole('listitem', { name: `Example review desk · action ${correction.id}`, exact: true });
  await linked.getByText('Linked correction', { exact: true }).click();
  await expect(linked).toContainText(first.event.id);
  await expect(linked.locator('code')).toHaveText(first.receipt.packetDigestSha256);
  await expect(linked).toContainText('No exact-object delivery event retained');
  await expect(two).toContainText('Second review desk');
  await expect(one).not.toContainText('Second review desk');
  await expect(two.getByText('Linked correction', { exact: true })).toHaveCount(0);
  await expect(coverage.getByText(/Independent object reviews/u)).toHaveCount(0);
  for (const theme of ['light', 'dark'] as const) for (const viewport of [{ width: 320, height: 700 }, { width: 1280, height: 720 }]) {
    await useTheme(page, theme); await page.setViewportSize(viewport);
    const scroll = coverage.getByRole('region', { name: 'Incident link coverage table', exact: true });
    const trigger = coverage.locator(':scope > summary');
    await trigger.focus();
    await scroll.focus();
    if (viewport.width === 320) { await scroll.press('ArrowRight'); await expect.poll(() => scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0); }
    await expect.poll(() => trigger.evaluate(node => {
      const navigation = node.closest('[data-case-detail]')?.querySelector('.case-sections');
      return !!navigation && node.getBoundingClientRect().top >= navigation.getBoundingClientRect().bottom;
    })).toBe(true);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('details.coverage').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    await original.scrollIntoViewIfNeeded();
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: test.info().outputPath(`object-response-context-${theme}-${viewport.width}.png`) });
  }
  await coverage.getByRole('button', { name: 'Next links', exact: true }).click();
  const last = await inspect('https://delivery.example.test/extra-8');
  await expect(last).toContainText('No action or recipient context retained for this exact object');
  await expect(last.getByText(/Example review desk/u)).toHaveCount(0);
  await coverage.getByRole('button', { name: 'Previous links', exact: true }).click();
  await inspect(fixture.objects[0]!.identifier);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(beforeView);
  expect(requests).toBe(0);
});
