/** Optional, offline workload samples. No machine-specific timing gates. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { regionSearchPng } from '../fixtures/region-search-example.mts';
import { analystReviewQueues } from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import { buildWorkspaceReviewInbox } from '../frontend/src/lib/analysis/workspace-review-inbox.ts';
import { reviewQrInput } from '../packages/investigation/qr-intake.mts';
import { emptyAnalystReviewStateStore } from '../packages/monitoring/analyst-review-state.mts';
import { buildWorkspaceArchive, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { populatedReviewProfiles, POPULATED_REVIEW_TIME as now } from './populated-review-inbox-fixture.mts';

const samples = 20;
const digest = (result: unknown) => createHash('sha256').update(JSON.stringify(result)).digest('hex');

async function measure<T>(name: string, run: () => T | Promise<T>, check: (result: T) => void) {
  const reference = await run();
  check(reference);
  const expected = digest(reference);
  const times: number[] = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const result = await run();
    times.push(performance.now() - start);
    assert.equal(digest(result), expected, name);
  }
  times.sort((a, b) => a - b);
  const percentile = (p: number) => Number(times[Math.ceil(times.length * p) - 1]!.toFixed(2));
  console.log(name, { medianMs: percentile(0.5), p95Ms: percentile(0.95), digest: expected });
  return reference;
}

console.log({ node: process.version, platform: process.platform, arch: process.arch, samples });
const input = {
  profiles: populatedReviewProfiles(), cases: [], watchlists: {}, detectionRules: [],
  websiteSnapshots: [], bulkSessions: [], reviewState: emptyAnalystReviewStateStore(),
};
const inbox = await measure('Populated inbox', () => buildWorkspaceReviewInbox(input, now), result => {
  assert.equal(result.items.length, 500);
  assert.ok(result.truncated);
});
const scheduled = inbox.items.map((item, i) => i % 4 ? item : { ...item, dueAt: '2026-08-24T04:00:00.000Z' });
await measure('Inbox queues', () => analystReviewQueues(scheduled, now), result => {
  assert.equal(result.needs_action.length, 375);
  assert.equal(result.waiting.length, 125);
});

const cases = Array.from({ length: 400 }, (_, index) => ({
  id: 'case-' + index, domain: 'record' + index + '.example.test', disposition: 'unreviewed', status: 'reviewing',
  source: 'lookup', notes: [], tags: ['review'], createdAt: now, updatedAt: now,
  evidenceHistory: Array.from({ length: 3 }, (_, day) => ({
    capturedAt: '2026-06-0' + (day + 1) + 'T00:00:00.000Z', scanDepth: 'deep', inputHostname: null,
    availability: 'registered', nameservers: ['ns' + index % 30 + '.example.test', 'ns0.fixture.test'],
    registrar: 'Fixture registrar',
  })),
}));
const options = { generatedAt: now };
const source = JSON.stringify(await buildWorkspaceArchive({ cases }, options));
const local = { cases: cases.slice(0, 200) };
await measure('Preview 400 Cases against 200', () => previewWorkspaceArchive(JSON.parse(source), local, options), preview => {
  const section = preview.sections.find(entry => entry.id === 'cases');
  assert.equal(section?.status, 'ready');
  assert.equal(section.added, 200);
});

const png = regionSearchPng(1280, 720, [{ x: 23, y: 52, edge: 130 }]);
await measure('PNG and QR review', () => reviewQrInput(png, now), result => {
  assert.equal(result.report.links.length, 0);
});
console.log({ processPeakRssKiB: process.resourceUsage().maxRSS });
