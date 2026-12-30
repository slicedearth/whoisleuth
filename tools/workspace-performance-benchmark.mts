#!/usr/bin/env node

import { closeSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import type { Page } from '@playwright/test';

import { CASE_SCHEMA_VERSION, MAX_CASE_IMPORT_BYTES } from '../packages/contracts/case-portability.mts';
import { buildWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { encryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { lookupGraphCapacityFixture } from '../test/lookup-graph-capacity-fixture.mts';
import { caseStoreAtCapacity } from '../test/workspace-backup-capacity-fixture.mts';
import {
  benchmarkBuild, closeBenchmarkSession, createEncryptedBenchmarkWorkspace, createMonitorBenchmarkReport,
  measure, measureLink, openBenchmarkBrowser, parseMonitorBenchmarkArguments, PASSPHRASE, type MonitorBenchmarkSession,
} from './monitor-performance-benchmark.mts';
import {
  checkWorkspaceVisit, DEFAULT_VISIT_MS, MAX_VISIT_SECONDS, MAX_VISITS, workspaceSummary, type WorkspaceVisit,
} from './workspace-performance-measurements.mts';

const WIDTH = 1440;
const BACKUP_PHRASE = 'local synthetic archive only';
const EDIT = 'sample-review';
const FIRST = 'capacity-case-0', SECOND = 'capacity-case-1';
const usage = `Usage: node tools/workspace-performance-benchmark.mts --browser chromium|firefox|webkit
  [--samples 1-${MAX_VISITS}] [--visit-seconds 1-${MAX_VISIT_SECONDS}] [--port 1024-65535] [--output FILE]
Uses the current build and a fresh encrypted profile per visit. FILE must be new and outside the repository.`;

export function workspaceOptions(args: readonly string[]) {
  const options = [...args];
  const index = options.findIndex((name, i) => i % 2 === 0 && name === '--visit-seconds');
  const seconds = index < 0 ? DEFAULT_VISIT_MS / 1_000 : Number(options.splice(index, 2)[1]);
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > MAX_VISIT_SECONDS) throw new TypeError(usage);
  const names = options.filter((_, i) => i % 2 === 0);
  if (names.some(name => !['--browser', '--samples', '--port', '--output'].includes(name))) throw new TypeError(usage);
  try {
    const { browser, samples, port, output, height } = parseMonitorBenchmarkArguments(
      names.includes('--samples') ? options : [...options, '--samples', '3']);
    if (samples > MAX_VISITS) throw new TypeError(usage);
    return { browser, samples, port, output, height, visitLimitMs: seconds * 1_000 };
  } catch {
    throw new TypeError(usage);
  }
}

/** Leave one note's worth of space so the measured edit can commit without pruning a full store. */
export async function workspaceFixture() {
  const { cases } = caseStoreAtCapacity();
  const first = cases.find(record => record.id === FIRST)!, second = cases.find(record => record.id === SECOND)!;
  first.notes.pop();
  first.updatedAt = '2026-09-11T00:00:00.000Z';
  second.updatedAt = '2026-09-10T00:00:00.000Z';
  const archive = await buildWorkspaceArchive({ cases }, { generatedAt: first.updatedAt });
  const encrypted = await encryptWorkspaceArchive(archive, BACKUP_PHRASE);
  return {
    expected: archive.sections.cases.cases, lookup: lookupGraphCapacityFixture(),
    backup: { name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(encrypted)) },
  };
}

type Fixture = Awaited<ReturnType<typeof workspaceFixture>>;

/** Compare by identity: saving can change the sort order, but only the edited tags and time may differ. */
export function checkWorkspaceReadback(expected: Fixture['expected'], text: string, edited: boolean) {
  const result = JSON.parse(text);
  const remaining = new Map(expected.map(record => [record.id, record]));
  if (result?.version !== CASE_SCHEMA_VERSION || !Array.isArray(result.cases) || result.cases.length !== expected.length
    || !remaining.has(SECOND) || remaining.size !== expected.length) throw new Error('Unexpected Case export.');
  for (const record of result.cases) {
    const original = remaining.get(record?.id);
    if (!original) throw new Error('Unexpected or repeated Case.');
    remaining.delete(record.id);
    const changed = edited && original.id === SECOND;
    if (changed && (typeof record.updatedAt !== 'string' || !Number.isFinite(Date.parse(record.updatedAt)) || record.updatedAt === original.updatedAt)) {
      throw new Error('The saved Case timestamp did not change.');
    }
    const wanted = changed ? { ...original, tags: [EDIT], updatedAt: record.updatedAt } : original;
    if (!isDeepStrictEqual(record, wanted)) throw new Error('The exported Cases did not match the expected records.');
  }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const passphrase = (page: Page) => page.getByLabel('Workspace passphrase', { exact: true });
const caseHeading = (id: string) => `.case-detail:has(#tags-${id}) h1#case-name-${id}`;

async function readBack(page: Page, fixture: Fixture, edited: boolean, stage: (label: string) => void) {
  const checking = edited ? 'Verify saved Case edit' : 'Verify imported Cases';
  stage(`${checking}: reopen locked workspace`);
  const start = performance.now();
  await page.goto('/cases');
  await page.getByRole('heading', { name: 'Unlock Benchmark', exact: true }).waitFor();
  await passphrase(page).waitFor();
  if (!await passphrase(page).isEditable() || await page.locator('#main-content').count()) throw new Error('Expected a locked workspace.');
  const open = performance.now() - start;
  stage(`${checking}: unlock workspace`);
  await passphrase(page).fill(PASSPHRASE);
  const [, unlock] = await measure(page, 'Unlock workspace', {
    acknowledged: { selector: '.workspace-unlock button', text: 'Unlocking' },
    result: { selector: `#case-head-${FIRST}.case-head` },
  }, () => button(page, 'Unlock workspace').click());
  stage(`${checking}: check Case count`);
  const count = fixture.expected.length;
  await page.getByText(`${count} of ${count} cases shown`, { exact: true }).waitFor();
  if (edited) {
    stage(`${checking}: check edited tag`);
    await page.locator(`#case-head-${SECOND} ~ .tag-row`).getByText(EDIT, { exact: true }).waitFor();
  }
  stage(`${checking}: request export`);
  const tools = page.locator('.case-toolbar .file-tools');
  if (await tools.getAttribute('open') === null) await tools.locator('summary').click();
  const [exported] = await Promise.all([page.waitForEvent('download'), button(page, 'Export Cases JSON').click()]);
  stage(`${checking}: read download`);
  const file = await exported.path();
  if (!file || statSync(file).size > MAX_CASE_IMPORT_BYTES) throw new Error('Missing or oversized export.');
  stage(`${checking}: compare saved records`);
  checkWorkspaceReadback(fixture.expected, readFileSync(file, 'utf8'), edited);
  return { open, unlock };
}

async function visit(page: Page, fixture: Fixture, stage: (label: string) => void): Promise<WorkspaceVisit> {
  stage('Prepare encrypted workspace');
  await createEncryptedBenchmarkWorkspace(page);
  await passphrase(page).fill(PASSPHRASE);
  await button(page, 'Unlock workspace').click();
  await page.getByRole('button', { name: /Import existing work/u }).click();
  const panel = page.locator('.workspace-archive');
  const file = panel.getByLabel('Review backup file', { exact: true });
  await file.waitFor({ state: 'attached' });

  // Wall totals also include the driver, the probe's settling waits and full readback. Draw times never do.
  stage('Review encrypted backup');
  const importStart = performance.now();
  await file.setInputFiles(fixture.backup);
  await panel.getByLabel('Backup passphrase', { exact: true }).fill(BACKUP_PHRASE);
  const count = fixture.expected.length;
  const [, preview] = await measure(page, 'Review backup', {
    result: { selector: '.workspace-archive .preview li small', text: `${count} in archive · ${count} new` },
  }, () => button(page, 'Unlock and review').click());
  stage('Add selected data');
  const [, merge] = await measure(page, 'Add selected data', {
    result: { selector: '[role="status"]', text: 'Added backup data from' },
  }, () => button(page, 'Add selected data').click());
  const { open, unlock } = await readBack(page, fixture, false, stage);
  const importVerified = performance.now() - importStart;

  stage('Open first Case');
  const [, firstCase] = await measureLink(page, 'Open first Case',
    { result: { selector: caseHeading(FIRST), text: 'case-0.example' } }, page.locator(`#case-head-${FIRST}`));
  stage('Switch Case');
  const rail = page.getByRole('navigation', { name: 'Switch Case', exact: true });
  const [, switchCase] = await measureLink(page, 'Switch Case',
    { result: { selector: caseHeading(SECOND), text: 'case-1.example' } },
    rail.getByRole('link', { name: /case-1\.example/u }));
  await rail.locator('a[aria-current="page"]').filter({ hasText: 'case-1.example' }).waitFor();
  if (new URL(page.url()).searchParams.get('case') !== SECOND) throw new Error('The selected Case did not change.');

  stage('Save Case edit');
  const metadata = page.locator('details.metadata-editor');
  if (await metadata.getAttribute('open') === null) await metadata.locator(':scope > summary').click();
  await metadata.locator(`#tags-${SECOND}`).fill(EDIT);
  const saveStart = performance.now();
  const [, save] = await measure(page, 'Save tags', {
    result: { selector: '[aria-label="Case workspace action status"]', text: 'Updated tags for case-1.example.' },
  }, () => button(page, 'Save tags').click());
  await readBack(page, fixture, true, stage);
  const saveVerified = performance.now() - saveStart;

  stage('Render populated Lookup');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Lookup', exact: true }).click();
  await page.locator('#query').fill(fixture.lookup.query);
  const [, lookup] = await measure(page, 'Run fixture Lookup', {
    result: { selector: '.key-facts:has([data-fact-id="tls.issuer"]) [data-fact-id="registration.registrar"] .fact bdi', text: 'Example Registrar' },
  }, () => button(page, 'Run lookup').click());
  await page.locator('[data-fact-id="dns.addresses"] .fact bdi').filter({ hasText: '192.0.2.1, 192.0.2.2' }).waitFor();
  await page.locator('[data-fact-id="tls.issuer"] .fact bdi').filter({ hasText: 'Example Issuer' }).waitFor();
  await button(page, 'Run lookup').waitFor();
  return { preview, merge, open, unlock, importVerified, firstCase, switchCase, save, saveVerified, lookup };
}

async function guardedVisit(page: Page, port: number, fixture: Fixture, stage: (label: string) => void) {
  let requests = 0, blocked = 0;
  page.setDefaultTimeout(30_000);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === `http://127.0.0.1:${port}`) {
      if (url.pathname !== '/api/lookup') return route.continue();
      if (url.searchParams.get('q') === fixture.lookup.query && ++requests === 1) return route.fulfill({ json: fixture.lookup });
    }
    blocked++;
    await route.abort();
  });
  const result = await visit(page, fixture, stage);
  await page.context().close();
  if (requests !== 1 || blocked) throw new Error('Expected exactly one fixture Lookup and no blocked requests.');
  return result;
}

export function formatWorkspaceSummary(summary: ReturnType<typeof workspaceSummary>) {
  const { complete, completed, requested, stopped, pageErrors, rows, interactionMs } = summary;
  const show = (ms: number | null) => ms === null ? '-' : ms.toFixed(1);
  return [
    `${complete ? 'Complete' : 'INCOMPLETE'}: ${completed}/${requested} fresh profiles; ${pageErrors} page errors.`,
    ...(stopped ? [`Stopped at: ${stopped}.`] : []),
    `Visit limit: ${summary.visitLimitMs / 1_000} s. Times in ms. Over = visits over budget. Miss = results over ${interactionMs} ms or off screen. Local observations only.`,
    'Operation                       Budget    p50    p95    Max   Over   Miss   Off screen',
    ...rows.map(row => [row.label.padEnd(31), ...[row.budgetMs, show(row.p50), show(row.p95), show(row.max),
      row.overBudget, row.interactionMisses, row.offScreen].map(value => String(value ?? '-').padStart(6))].join(' ')),
  ].join('\n');
}

type TakeVisit = (stage: (label: string) => void) => Promise<WorkspaceVisit>;

/** A failed visit contributes no timings: only an independently read back collection admits a sample. */
export async function takeWorkspaceVisits(samples: number, session: MonitorBenchmarkSession, signal: AbortSignal,
  prepare: () => Promise<TakeVisit>, visitLimitMs = DEFAULT_VISIT_MS) {
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > MAX_VISITS
    || !Number.isSafeInteger(visitLimitMs) || visitLimitMs < 1_000 || visitLimitMs > MAX_VISIT_SECONDS * 1_000) throw new TypeError(usage);
  const visits: WorkspaceVisit[] = [];
  let stopped: string | null = null, place = 'Preparation';
  try {
    signal.throwIfAborted();
    const take = await prepare();
    signal.throwIfAborted();
    const cancellation = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
    });
    for (let index = 0; index < samples; index++) {
      place = 'Open fresh profile';
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          stopped = `Visit timed out: ${place}`;
          reject(new Error('Visit timeout'));
        }, visitLimitMs);
      });
      try {
        const work = take(label => { place = label; });
        const result = await Promise.race([work, cancellation, timeout]);
        signal.throwIfAborted();
        if (session.pageErrors) break;
        checkWorkspaceVisit(result, visitLimitMs);
        visits.push(result);
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    // Neither a browser exception nor the text of an exported record belongs in a report.
    stopped ??= signal.aborted ? 'Cancelled' : place;
  } finally {
    await closeBenchmarkSession(session);
  }
  return { visits, summary: workspaceSummary(samples, visits, session.pageErrors, stopped, visitLimitMs) };
}

async function run(options: ReturnType<typeof workspaceOptions>, signal: AbortSignal) {
  const build = await benchmarkBuild(options.port);
  const output = options.output ? createMonitorBenchmarkReport(options.output) : null;
  const session: MonitorBenchmarkSession = { pageErrors: 0, version: undefined, closers: [] };
  const started = new Date().toISOString();
  let cases = 0, archiveBytes = 0, lookupBytes = 0;
  const { summary, visits } = await takeWorkspaceVisits(options.samples, session, signal, async () => {
    const fixture = await workspaceFixture();
    cases = fixture.expected.length;
    archiveBytes = fixture.backup.buffer.byteLength;
    lookupBytes = Buffer.byteLength(JSON.stringify(fixture.lookup));
    signal.throwIfAborted();
    const newPage = await openBenchmarkBrowser(options, session, WIDTH);
    return async stage => guardedVisit(await newPage(), options.port, fixture, stage);
  }, options.visitLimitMs);
  const report = {
    method: 1, started, build, browser: options.browser, version: session.version, node: process.version,
    computer: `${os.cpus()[0]?.model ?? 'unknown'}, ${os.platform()} ${os.release()}`,
    width: WIDTH, height: options.height, cases, archiveBytes, lookupBytes, ...summary, visits,
  };
  process.stdout.write(`${report.browser} ${report.version ?? '-'}, build ${build}\n${formatWorkspaceSummary(summary)}\n`);
  if (output !== null) {
    try { writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`); }
    finally { closeSync(output); }
  }
  return summary.stopped ? 2 : summary.complete ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cancelled = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => cancelled.abort());
  try {
    process.exitCode = await run(workspaceOptions(process.argv.slice(2)), cancelled.signal);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'The workspace measurement failed.'}\n`);
    process.exitCode = 2;
  }
  setTimeout(() => process.exit(), 10_000).unref();
}
