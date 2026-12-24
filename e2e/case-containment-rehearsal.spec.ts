import AxeBuilder from '@axe-core/playwright';
import type { Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expect, test, isLookupEndpointUrl } from './fixtures';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { caseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { openCaseSection } from './console-navigation';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';

const REVIEW_AT = '2026-03-01T04:00:00.000Z';
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 2, 1, hour, minute)).toISOString();
const REPORTED = 'https://shared.example/login/verify';
const save = (record: CaseRecord, patch: Parameters<typeof updateCase>[2], time: string) => updateCase([record], record.id, patch, time).record;

/** A shared host: the reported page and a legitimate support page share one hostname. */
function sharedHostCase() {
  let record = createCase({ domain: 'shared.example', incidentTarget: REPORTED }, at(0));
  const page = { kind: 'page' as const, identifier: REPORTED, incidentTargetId: record.workflowMetadata!.incidentTargets[0]!.id };
  record = save(record, { action: { type: 'defensive_control', recipient: 'Internal network operations', contactSource: 'Reviewed internal route', responseObjects: [page] } }, at(0));
  record = save(record, { evidencePin: { label: 'Reported page observed', value: 'Reported page observed', source: 'Selected page observation', field: 'reviewed_page',
    sourceState: 'reviewed', observedAt: at(0), completeness: 'complete', observationHostname: 'shared.example', responseObject: page } }, at(0));
  record = save(record, { assertion: { kind: 'next_step', statement: 'Is the reported page still served?',
    recheck: { targetHostname: 'shared.example', conditions: 'Same unauthenticated page view', baselinePinId: record.evidencePins[0]!.id, responseObject: page } } }, at(0));
  for (const nextState of ['ready_for_review', 'reviewed', 'authorised', 'submitted'])
    record = save(record, { actionUpdate: { id: record.actions[0]!.id, transition: { nextState, sourceClass: 'analyst', provenance: 'Fixture manual event', occurredAt: at(1) } } }, at(1));
  // After the proposal is reviewed: an acknowledgement and a partial observation only.
  record = save(record, { actionUpdate: { id: record.actions[0]!.id, transition: { nextState: 'acknowledged', sourceClass: 'provider', provenance: 'Operator ticket reply',
    providerOutcome: 'accepted_for_review', responseObjects: [page], occurredAt: at(5) } } }, at(5));
  record = save(record, { evidencePin: { label: 'Partial later view', value: 'Partial later view', source: 'Selected page observation', field: 'reviewed_page', sourceState: 'reviewed',
    observedAt: at(5, 30), completeness: 'partial', observationHostname: 'shared.example', responseObject: page } }, at(5, 30));
  record = save(record, { observedEffectReview: { state: 'unavailable', observedAt: at(5, 30), evidencePinId: record.evidencePins.at(-1)!.id, completeness: 'partial',
    sourceClass: 'analyst', source: 'Analyst compared supplied captures', responseObject: page, recheck: caseRecheckAnswerContext(record.assertions[0]!, 'comparable') } }, at(5, 30));
  return record;
}

const zeek = [
  { ts: Date.parse('2026-03-01T02:00:00Z') / 1000, query: 'shared.example', qtype: 1, rcode: 0, answers: ['192.0.2.10'], 'id.orig_h': '198.51.100.7', uid: 'Cprivate', _system_name: 'sensor-east' },
  { ts: Date.parse('2026-03-01T02:05:00Z') / 1000, query: 'shared.example', qtype: 28, rcode: 0, answers: [] },
  { ts: Date.parse('2026-03-01T02:06:00Z') / 1000, query: 'unrelated.example', qtype: 1, rcode: 0 },
].map(row => JSON.stringify(row)).join('\n');

/** Save one more reviewed host-rule proposal through the panel, as an analyst would. */
async function saveHostProposal(page: import('@playwright/test').Page) {
  const rehearsal = page.locator('details.rehearsal');
  if (!(await rehearsal.getAttribute('open') !== null)) await rehearsal.locator(':scope > summary').click();
  const object = rehearsal.getByRole('checkbox', { name: /page/u });
  if (!(await object.isChecked())) await object.check();
  await rehearsal.getByRole('combobox', { name: /^Layer/u }).selectOption('dns_resolver');
  await rehearsal.getByLabel('Literal rule value').fill('shared.example');
  await rehearsal.getByRole('button', { name: 'Rehearse proposed control' }).click();
  const result = rehearsal.getByRole('region', { name: 'Containment rehearsal result' });
  await result.getByRole('checkbox', { name: /reviewed this proposed rule/u }).check();
  await result.getByRole('button', { name: 'Save reviewed proposal in Case' }).click();
  await expect(rehearsal.getByRole('status', { name: 'Containment rehearsal status' })).toContainText('Reviewed proposal saved');
}

async function axe(page: import('@playwright/test').Page, selector: string) {
  return (await new AxeBuilder({ page }).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations;
}

test('a shared-host rehearsal separates collateral from a narrower rule, keeps DNS rows unverified for paths and reviews outcomes without closing the Case', async ({ page }) => {
  const record = sharedHostCase();
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  // Hold one proposal body read until the test releases it; other reads are untouched.
  await page.addInitScript(() => {
    const original = Blob.prototype.arrayBuffer;
    const state = globalThis as unknown as { holdNextProposalRead?: boolean; releaseProposalRead?: () => void };
    Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
      if (!state.holdNextProposalRead) return original.call(this);
      state.holdNextProposalRead = false;
      return new Promise<void>(resolve => { state.releaseProposalRead = resolve; }).then(() => original.call(this));
    };
  });
  await page.clock.setFixedTime(REVIEW_AT);
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'advanced'); await openCaseSection(page, 'Response');
  const rehearsal = page.locator('details.rehearsal');
  const disclosure = rehearsal.locator(':scope > summary');
  const label = rehearsal.getByLabel('Label', { exact: true });
  await expect(disclosure).toBeVisible();
  await expect(label).toHaveCount(0);
  await disclosure.press('Enter');
  await rehearsal.getByRole('checkbox', { name: /page/u }).check();
  await label.fill('Customer support page');
  await disclosure.press('Enter');
  await expect(label).toBeHidden();
  await disclosure.press('Enter');
  await expect(label).toHaveValue('Customer support page');
  await rehearsal.getByLabel('Exact URL or hostname').fill('https://shared.example/support/help?session=private-session#private-step');
  await rehearsal.getByRole('button', { name: 'Add protected reference' }).click();
  await rehearsal.getByLabel('Literal rule value').fill('shared.example');
  await rehearsal.getByRole('button', { name: 'Rehearse proposed control' }).click();
  const result = rehearsal.getByRole('region', { name: 'Containment rehearsal result' });
  await expect(result.getByRole('heading', { level: 5 })).toBeFocused();
  await expect(result.getByRole('heading', { level: 5 })).toHaveText(/protected reference/u);
  await expect(result.getByRole('region', { name: 'Protected references matched' })).toContainText('Customer support page');

  await result.getByRole('button', { name: 'Use this rule as the comparison baseline' }).press('Enter');

  // A narrower, compatible URL rule; the previous result is withdrawn when inputs change.
  await rehearsal.getByLabel('Layer').selectOption('http_url');
  await expect(result).toHaveCount(0);
  await rehearsal.getByLabel('Scope').selectOption('path_prefix');
  await rehearsal.getByLabel('Literal rule value').fill('https://shared.example/login');
  await rehearsal.getByRole('checkbox', { name: /declares that this layer can read HTTPS paths/u }).check();
  await rehearsal.getByRole('button', { name: 'Rehearse proposed control' }).click();
  await expect(result.getByRole('heading', { level: 5 })).toHaveText(/Distinguishes the selected inputs only/u);
  await expect(result.getByRole('region', { name: 'Protected references matched' })).not.toContainText('Customer support page');

  const change = result.getByRole('region', { name: 'Change from baseline' });
  const released = change.locator('details').filter({ hasText: /Legitimate reference no longer matched · 1/u });
  await released.locator('summary').press('Enter');
  await expect(released.getByText(/^Baseline:/u)).toBeVisible();
  await expect(released.getByText(/^Proposed:/u)).toBeVisible();
  await expect(change).not.toContainText('private-session');

  // A DNS-only excerpt, selected explicitly, cannot verify URL-path impact.
  const replay = rehearsal.locator('details.exposure');
  await replay.locator(':scope > summary').click();
  await replay.getByLabel('From (ISO time with offset, required)').fill('2026-03-01T00:00:00Z');
  await replay.getByLabel('Through (ISO time with offset, required)').fill('2026-03-01T03:00:00Z');
  await replay.getByLabel('Zeek DNS JSONL excerpt').setInputFiles({ name: 'dns.log', mimeType: 'text/plain', buffer: Buffer.from(zeek) });
  await replay.getByRole('button', { name: 'Replay cohort rows' }).click();
  const sightings = replay.getByRole('region', { name: 'Cohort replay result' });
  await expect(sightings).toContainText('2 DNS question rows');
  await expect(sightings).not.toContainText(/198\.51|192\.0\.2|Cprivate/u);
  await replay.getByRole('button', { name: 'Use these minimised rows in the rehearsal' }).click();
  await rehearsal.getByRole('button', { name: 'Rehearse proposed control' }).click();
  await result.getByText('Intended matches, unmatched references and DNS rows').click();
  await expect(result).toContainText('DNS rows cannot verify URL-path impact');

  const reviewed = result.getByRole('checkbox', { name: /reviewed this proposed rule/u });
  const downloadButton = result.getByRole('button', { name: 'Download rehearsal' });
  const navigation = page.getByRole('navigation', { name: 'Case sections' });
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    // Changing theme leaves focus in the shell at an arbitrary scroll offset.
    // Return through the review control and check the entire keyboard target.
    await reviewed.press('Tab');
    await expect(downloadButton).toBeFocused();
    await expect(downloadButton).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => {
      const [button, bar] = await Promise.all([downloadButton.boundingBox(), navigation.boundingBox()]);
      return button && bar && button.y >= bar.y + bar.height;
    }).toBe(true);
    expect(await axe(page, 'details.rehearsal')).toEqual([]);
  }
  // On narrow screens the actionable groups stack before the details.
  const groups = result.locator('.actionable');
  await page.setViewportSize({ width: 390, height: 900 });
  const [first, details] = await Promise.all([groups.boundingBox(), result.locator('details').boundingBox()]);
  expect(first!.y).toBeLessThan(details!.y);

  // The downloaded and retained copy holds only admitted parts: no query, fragment or exact path by default.
  await expect(rehearsal.getByRole('button', { name: 'Clear comparison baseline' })).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
  const downloaded = readFileSync(await download.path(), 'utf8');
  expect(downloaded).not.toMatch(/private-|login\/verify|support\/help/u);
  expect(JSON.parse(downloaded).inputs.find((item: { label: string | null }) => item.label === 'Customer support page')).toMatchObject({ host: 'shared.example', path: null, queryPresent: true });
  await reviewed.check();
  await result.getByRole('button', { name: 'Save reviewed proposal in Case' }).click();
  await expect(rehearsal.getByRole('status', { name: 'Containment rehearsal status' })).toContainText('Reviewed proposal saved');
  const saved = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value as CaseRecord;
  expect(saved.attachments?.map(item => item.fileName)).toEqual(['containment-rehearsal.json']);
  expect(saved.status).toBe(record.status);
  expect(saved.actions).toEqual(record.actions);

  const outcome = page.locator('details.outcome');
  await outcome.locator(':scope > summary').click();
  await outcome.getByRole('button', { name: 'Read retained proposals' }).click();
  await outcome.getByRole('radio').first().check();
  const review: Locator = outcome.getByRole('region', { name: 'Containment outcome review' });
  await page.clock.setFixedTime(at(5));
  await outcome.getByRole('button', { name: 'Compare outcome evidence' }).click();
  await expect(review.getByLabel('Observed', { exact: true })).toContainText('No observation of this exact object by the review time.');
  await expect(review).not.toContainText(at(5, 30));
  await expect(review).not.toContainText('Partial or unavailable observation');

  await page.clock.setFixedTime(at(6));
  await outcome.getByRole('button', { name: 'Compare outcome evidence' }).click();
  await expect(review.getByRole('heading', { level: 5 })).toBeFocused();
  // The seeded delivery and acknowledgement do not cite this proposal, so they stay context; the partial view is unassessed.
  await expect(review).toContainText('Context, not linked: 2');
  await expect(review).toContainText('Partial or unavailable observation');
  await expect(review).toContainText('Only stale, partial or unqualified evidence');
  await expect(review).toContainText('(unchanged)');
  expect(await axe(page, 'details.outcome')).toEqual([]);
  await expectNoHorizontalOverflow(page);
  // Saving another proposal changes the retained set: the loaded list and the comparison are withdrawn.
  await rehearsal.getByRole('button', { name: 'Rehearse proposed control' }).click();
  await result.getByRole('checkbox', { name: /reviewed this proposed rule/u }).check();
  await result.getByRole('button', { name: 'Save reviewed proposal in Case' }).click();
  await expect(rehearsal.getByRole('status', { name: 'Containment rehearsal status' })).toContainText('Reviewed proposal saved');
  await expect(review).toHaveCount(0);
  await expect(outcome.getByRole('radio')).toHaveCount(0);
  await expect(outcome.getByRole('status', { name: 'Containment outcome status' })).toContainText('retained proposals changed');

  // A change to the retained set during the first body read supersedes it; the panel allows a fresh read.
  await page.evaluate(() => { (globalThis as unknown as { holdNextProposalRead: boolean }).holdNextProposalRead = true; });
  await outcome.getByRole('button', { name: 'Read retained proposals' }).click();
  await expect(outcome.getByRole('button', { name: /Reading retained proposals/u })).toBeDisabled();
  await saveHostProposal(page);
  await page.evaluate(() => (globalThis as unknown as { releaseProposalRead: () => void }).releaseProposalRead());
  await expect(outcome.getByRole('button', { name: 'Read retained proposals' })).toBeEnabled();
  await expect(outcome.getByRole('radio')).toHaveCount(0);
  await outcome.getByRole('button', { name: 'Read retained proposals' }).click();
  await outcome.getByRole('radio').first().check();
  await outcome.getByRole('button', { name: 'Compare outcome evidence' }).click();
  await expect(review).toBeVisible();

  // Another tab changes the Case before this review is saved: the write itself refuses the stale review.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await openCaseResponseWorkspace(other, '', 'advanced'); await openCaseSection(other, 'Response');
  await saveHostProposal(other);
  const beforeStale = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value as CaseRecord;
  await review.getByRole('button', { name: 'Save outcome review in Case' }).click();
  await expect(page.getByText(/changed after this review was prepared/u).first()).toBeVisible();
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value).toEqual(beforeStale);
  await other.close();

  const after = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value as CaseRecord;
  expect(after.status).toBe(record.status);
  expect(after.closures).toEqual(record.closures);
  expect(collections).toBe(0);
});
