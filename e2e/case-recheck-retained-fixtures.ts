import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { buildLookupEvidence } from '../frontend/src/lib/analysis/evidence-export.ts';
import { buildLookupReplayCheckpointFacts, checkpointPinInputs } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { parseLookupEvidenceReplay } from '../lib/lookup-evidence-replay.mts';
import { caseRecord, openCaseResponseWorkspace } from './case-test-fixtures';
import { openRetainedFiles } from './case-attachment-fixtures';
import { openCaseSection } from './console-navigation';
import { expectNoHorizontalOverflow, requiredValue, useTheme } from './helpers';

export const RETAINED_RECHECK_DOMAIN = 'example.test';
const BASELINE_AT = '2026-08-01T00:00:00.000Z';
export const RETAINED_LATER_AT = '2026-08-10T00:00:00.000Z';
const QUESTION = 'Have the published nameservers changed?';
const saved = JSON.parse(readFileSync(path.resolve(__dirname, '../test/fixtures/cli-lookup-v1.json'), 'utf8'));

/** Real Lookup evidence exports from the existing writer, at chosen measured source times. */
export function retainedEvidenceFile(name: string, fetchedAt: string, nameservers: readonly string[]) {
  const lookup = structuredClone(saved);
  lookup.generatedAt = fetchedAt;
  lookup.diagnostics.rdap.fetchedAt = fetchedAt;
  lookup.rdap.parsed.nameservers = [...nameservers];
  return { name, mimeType: 'application/json', buffer: Buffer.from(`${JSON.stringify(buildLookupEvidence(lookup, { generatedAt: fetchedAt, idnAnalysis: null }))}\n`) };
}

/** A Case with a structured Registration baseline pin and one open recheck question about it. */
export async function retainedRecheckCase() {
  const baseline = retainedEvidenceFile('baseline.json', BASELINE_AT, ['ns1.example.test']);
  const replay = await parseLookupEvidenceReplay(baseline.buffer, { includePublishedNameservers: true });
  const [input] = checkpointPinInputs(buildLookupReplayCheckpointFacts(replay), ['registration.nameservers']);
  return caseRecord({
    id: 'retained-recheck-case', domain: RETAINED_RECHECK_DOMAIN,
    evidencePins: [{ ...input!, id: 'baseline-pin', createdAt: BASELINE_AT }],
    assertions: [{ id: 'nameserver-question', kind: 'next_step', statement: QUESTION, state: 'open', createdAt: BASELINE_AT, updatedAt: BASELINE_AT,
      recheck: { targetHostname: RETAINED_RECHECK_DOMAIN, baselinePinId: 'baseline-pin', conditions: 'The same registry source and registrable domain.' } },
    { id: 'second-question', kind: 'next_step', statement: 'Is the nameserver set still published?', state: 'open', createdAt: BASELINE_AT, updatedAt: BASELINE_AT,
      recheck: { targetHostname: RETAINED_RECHECK_DOMAIN, baselinePinId: 'baseline-pin', conditions: 'The same registry source after a separate report.' } }],
  } as Parameters<typeof caseRecord>[0]);
}

async function openReview(page: Page) {
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const section = workspace.getByRole('region', { name: 'Case independent review and closure' });
  const disclosure = section.locator(':scope > details');
  if (!await disclosure.evaluate((element) => (element as HTMLDetailsElement).open)) await disclosure.locator(':scope > summary').click();
  return section.getByRole('form', { name: 'Record a recheck', exact: true });
}

/**
 * Attach two originals with the ordinary Case files control, then answer the saved question from the later one.
 * Returns the saved observed-effect review count observed before the explicit save.
 */
export async function retainedRecheckJourney(page: Page, testInfo: TestInfo, label: string, readReviews: () => Promise<number>, readPins: () => Promise<number>,
  /** Replace the stored baseline observation outside the form, keeping the question and originals unchanged. */
  changeBaseline?: (change: 'alter' | 'restore') => Promise<void>) {
  const files = await openRetainedFiles(page);
  await files.getByLabel('Choose original files', { exact: true }).setInputFiles([
    retainedEvidenceFile('earlier-evidence.json', '2026-07-20T00:00:00.000Z', ['ns0.example.test']),
    retainedEvidenceFile('later-evidence.json', RETAINED_LATER_AT, ['ns2.example.test']),
  ]);
  await files.getByLabel('Source', { exact: true }).fill('Saved Lookup evidence');
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('button', { name: 'Download original later-evidence.json', exact: true })).toBeVisible();

  const form = await openReview(page);
  await form.getByRole('combobox', { name: 'Saved question', exact: true }).selectOption('nameserver-question');
  const opener = form.getByRole('button', { name: 'Use retained evidence', exact: true });
  const panel = form.getByRole('region', { name: 'Retained evidence for this question', exact: true });
  const original = panel.getByRole('combobox', { name: 'Original to read', exact: true });
  const read = panel.getByRole('button', { name: 'Read observation', exact: true });

  // Cancel returns to the opener without reading anything.
  await opener.focus(); await opener.press('Enter');
  await expect(panel.getByRole('heading', { name: 'Retained evidence for this question' })).toBeFocused();
  await panel.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(opener).toBeFocused();

  // An earlier observation is shown with its reason and cannot prefill.
  await opener.press('Enter');
  const choose = async (fileName: string) => original.selectOption(requiredValue(await original.locator('option', { hasText: fileName }).getAttribute('value'), `Original option ${fileName}`));
  await choose('earlier-evidence.json');
  await read.press('Enter');
  const result = panel.locator('.retained-result');
  await expect(result.getByRole('heading', { name: 'Cannot answer this question' })).toBeFocused();
  await expect(result).toContainText('A later source observation is needed');
  await expect(result.getByRole('button', { name: 'Use in recheck', exact: true })).toHaveCount(0);

  // The later observation shows exact scope, field, source, measured time and limits before prefilling.
  await choose('later-evidence.json');
  await expect(result).toHaveCount(0);
  await read.press('Enter');
  await expect(result.getByRole('heading', { name: 'Can prefill this recheck' })).toBeFocused();
  for (const [term, value] of [['Registrable scope', RETAINED_RECHECK_DOMAIN], ['Field', 'Nameservers'], ['Source', 'Registry RDAP'], ['Completeness', 'complete'], ['Value', 'ns2.example.test']]) {
    await expect(result.locator('dl > div').filter({ has: page.getByText(term!, { exact: true }) }).locator('dd')).toHaveText(value!);
  }
  await expect(result.locator('dl > div').filter({ has: page.getByText('Measured observation time', { exact: true }) })).toContainText('2026');
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`retained-recheck-${label}-${theme}-${width}.png`) });
  }
  expect((await new AxeBuilder({ page }).include('.retained-recheck').analyze()).violations).toEqual([]);
  if (changeBaseline) {
    // An unrelated save refreshes the record while the form stays mounted with the same question and original.
    const laterValue = await original.inputValue();
    // The title form is in the Summary section; sections stay mounted while hidden, so the recheck form is kept.
    const refreshWithTitle = async (title: string) => {
      await openCaseSection(page, 'Summary');
      const editor = page.locator('.title-editor');
      if (await editor.getAttribute('open') === null) await editor.locator(':scope > summary').click();
      await editor.getByRole('textbox', { name: 'Incident title', exact: true }).fill(title);
      await editor.getByRole('button', { name: 'Save title', exact: true }).click();
      await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('Updated the incident title.');
      await openCaseSection(page, 'Response');
    };
    await changeBaseline('alter');
    await refreshWithTitle('Baseline replaced outside the form');
    // Once the refreshed baseline is shown, the reading judged against the earlier one is discarded and cannot prefill.
    await expect(panel).toContainText('Baseline: Nameservers · Registry WHOIS');
    await expect(result).toHaveCount(0);
    await expect(form.getByRole('combobox', { name: 'Saved question', exact: true })).toHaveValue('nameserver-question');
    await expect(original).toHaveValue(laterValue);
    await expect(form.getByLabel('Observation time', { exact: true })).toHaveValue('');
    expect(await readReviews()).toBe(0);
    // Restore the baseline, refresh the same way and read again before the unchanged path continues.
    await changeBaseline('restore');
    await refreshWithTitle('Baseline restored outside the form');
    await expect(panel).toContainText('Baseline: Nameservers · Registry RDAP');
    await read.press('Enter');
    await expect(result.getByRole('heading', { name: 'Can prefill this recheck' })).toBeFocused();
  }
  await result.getByRole('button', { name: 'Use in recheck', exact: true }).press('Enter');
  await expect(panel).toHaveCount(0);
  const time = form.getByLabel('Observation time', { exact: true });
  await expect(time).toBeFocused();
  // The browser shortens an exact minute to its canonical form; it is the same measured instant.
  await expect(time).toHaveValue(/^2026-08-10T00:00(?::00(?:\.000)?)?$/u);
  await expect(form.getByLabel('Separately attributed source', { exact: true })).toHaveValue('Registry RDAP');
  await expect(form.getByRole('combobox', { name: 'Completeness', exact: true })).toHaveValue('complete');
  await expect(form.getByRole('textbox', { name: /^Limitations/u })).toHaveValue(/^From retained original later-evidence\.json \(SHA-256 [a-f0-9]{12}…\)/u);
  await expect(form.getByRole('status').filter({ hasText: 'The Case is unchanged until you record the recheck.' })).toBeVisible();
  expect(await readReviews()).toBe(0);
  expect(await readPins()).toBe(1);

  // Switching to another question without leaving the form withdraws the prepared observation.
  const question = form.getByRole('combobox', { name: 'Saved question', exact: true });
  await question.selectOption('second-question');
  const withdrawn = form.getByRole('status').filter({ hasText: 'no longer matches the selected question, its baseline or the original it came from' });
  await expect(withdrawn).toContainText('The Case is unchanged.');
  await expect(time).toHaveValue('');
  await expect(form.getByLabel('Separately attributed source', { exact: true })).not.toHaveValue('Registry RDAP');
  await expect(form.getByRole('textbox', { name: /^Limitations/u })).toHaveValue('');
  await question.selectOption('nameserver-question');
  await expect(time).toHaveValue('');
  expect(await readReviews()).toBe(0);

  // A fresh preparation for the selected question resets the comparison and observed-effect choices.
  await opener.press('Enter');
  await choose('later-evidence.json');
  await read.press('Enter');
  await expect(result.getByRole('heading', { name: 'Can prefill this recheck' })).toBeFocused();
  await result.getByRole('button', { name: 'Use in recheck', exact: true }).press('Enter');
  await expect(time).toBeFocused();
  await expect(form.getByRole('combobox', { name: 'Comparison conditions', exact: true })).toHaveValue('unknown');
  await expect(form.getByRole('combobox', { name: 'Observed effect', exact: true })).toHaveValue('not_checked');

  // Removing a different original is an unchanged control: the prepared observation stays usable.
  const removeOriginal = async (fileName: string) => {
    // Let the form's own recovery-draft write settle first; it carries the Case revision, so a removal racing it
    // would be refused and retried by design rather than exercising the prepared observation.
    await expect(form.locator('.draft-recovery')).not.toHaveAttribute('data-recovery-status', 'pending');
    const retained = await openRetainedFiles(page);
    await retained.getByRole('button', { name: `Remove ${fileName}`, exact: true }).click();
    await retained.getByRole('button', { name: 'Confirm removal', exact: true }).click();
    await expect(retained.getByRole('button', { name: `Remove ${fileName}`, exact: true })).toHaveCount(0);
    return openReview(page);
  };
  await removeOriginal('earlier-evidence.json');
  await expect(time).toHaveValue(/^2026-08-10T00:00/u);
  await expect(form.getByLabel('Separately attributed source', { exact: true })).toHaveValue('Registry RDAP');
  await expect(withdrawn).toHaveCount(0);

  // The explicit save records the prefilled, source-attributed observation; no pin is added.
  await form.getByRole('combobox', { name: 'Comparison conditions', exact: true }).selectOption('comparable');
  await form.getByRole('combobox', { name: 'Observed effect', exact: true }).selectOption('not_reproduced');
  await form.getByRole('button', { name: 'Record independent review', exact: true }).click();
  await expect.poll(readReviews).toBe(1);
  expect(await readPins()).toBe(1);

  // Removing the original a prepared observation came from withdraws its unedited values; nothing more is saved.
  await expect(opener).toBeEnabled();
  await opener.press('Enter');
  await expect(panel).toBeVisible();
  await choose('later-evidence.json');
  await read.press('Enter');
  await result.getByRole('button', { name: 'Use in recheck', exact: true }).press('Enter');
  await expect(time).toHaveValue(/^2026-08-10T00:00/u);
  await expect(form.getByRole('textbox', { name: /^Limitations/u })).toHaveValue(/^From retained original later-evidence\.json/u);
  await removeOriginal('later-evidence.json');
  await expect(withdrawn).toContainText('The Case is unchanged.');
  // Unedited prefilled values return to what the form held before this preparation; the provenance line goes.
  await expect(form.getByRole('textbox', { name: /^Limitations/u })).toHaveValue('');
  await expect(form.getByRole('combobox', { name: 'Observed effect', exact: true })).toHaveValue('not_checked');
  expect(await readReviews()).toBe(1);
}
