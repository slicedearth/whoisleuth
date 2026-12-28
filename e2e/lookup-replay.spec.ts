import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildLookupEvidence,
} from '../frontend/src/lib/analysis/evidence-export';
import { ctInclusionFixture, staticCtProofFixture, timestampTokenFixture } from '../fixtures/cryptographic-proofs.mts';
import { boundingBox, currentBrowserLocalDocument, expectNoHorizontalOverflow, failNextBrowserLocalCollectionRead, holdBrowserLocalTransaction, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { caseRecord } from './case-test-fixtures';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { deferred } from '../test/deferred.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { dnsChangeGaps, NEW_NS, OLD_NS, RECHECK_AT } from '../test/dns-change-verification-fixture.mts';
import { productionChunkPath } from './production-build';

test('selected proof files are reviewed locally with separate cryptographic results and no collection', async ({ page }, testInfo) => {
  let requests = 0;
  await page.route('**/api/lookup**', route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  const summary = page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true });
  await expect(summary).toBeVisible();
  const proof = replay.locator('details.proof-review');
  await expect(proof).toHaveCount(0);
  await summary.press('Enter');
  await proof.locator(':scope > summary').click();
  const ct = await ctInclusionFixture();
  for (const [label, value] of [
    ['Leaf input', ct.leafInputBase64], ['Inclusion proof JSON', JSON.stringify({ leaf_index: ct.leafIndex, audit_path: ct.auditPath })],
    ['Signed tree head JSON', JSON.stringify(ct.signedTreeHead)], ['Selected log public key', ct.logKeySpkiBase64], ['Independently selected log ID', ct.logIdBase64],
  ]) await proof.getByLabel(new RegExp(`^${label}`, 'u')).setInputFiles({ name: 'selected.txt', mimeType: 'text/plain', buffer: Buffer.from(value!) });
  await proof.getByRole('button', { name: 'Review selected proof', exact: true }).click();
  await expect(proof.getByRole('heading', { name: 'Supported proof checks passed', exact: true })).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await proof.screenshot({ path: testInfo.outputPath(`proof-${width}-${theme}.png`) });
    }
  }
  await expect(proof).toContainText('Tree signature');
  await proof.getByRole('combobox', { name: 'Proof family', exact: true }).selectOption('timestamp');
  await expect(proof.getByRole('heading')).toHaveCount(0);
  const timestamp = await timestampTokenFixture();
  for (const [label, bytes] of [
    ['Original artefact', Buffer.from(timestamp.artifactBase64, 'base64')], ['CMS timestamp token DER', Buffer.from(timestamp.tokenDerBase64, 'base64')],
    ['Selected trusted CA anchors PEM', Buffer.from(timestamp.trustAnchorsPem)], ['Revocation lists DER', Buffer.from(timestamp.crlsDerBase64[0]!, 'base64')],
  ] as const) await proof.getByLabel(new RegExp(`^${label}`, 'u')).setInputFiles({ name: 'selected.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await proof.getByLabel('Expected policy OID', { exact: true }).fill(timestamp.expectedPolicyOid);
  await proof.getByLabel('Expected nonce hex (optional)', { exact: true }).fill(timestamp.expectedNonceHex);
  await proof.getByRole('button', { name: 'Review selected proof', exact: true }).click();
  await expect(proof.getByRole('heading', { name: 'Supported proof checks passed', exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await proof.getByRole('button', { name: 'Download proof review', exact: true }).click();
  const chunks: Buffer[] = []; for await (const chunk of (await (await download).createReadStream())!) chunks.push(Buffer.from(chunk));
  const report = Buffer.concat(chunks).toString('utf8');
  expect(JSON.parse(report).networkRequestsMade).toBe(false);
  expect(report).not.toContain(timestamp.artifactBase64); expect(report).not.toContain('BEGIN CERTIFICATE');
  await proof.getByRole('button', { name: 'Clear proof files', exact: true }).click();
  await expect(proof.getByRole('heading')).toHaveCount(0);
  expect(requests).toBe(0);
});

test('a Static CT checkpoint and hash tiles are reviewed in the console with the CLI verifier and no collection', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/lookup**', route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  const proof = replay.locator('details.proof-review');
  await proof.locator(':scope > summary').click();
  await proof.getByRole('combobox', { name: 'Proof family', exact: true }).selectOption('static_ct');
  const { selection, auditPath, tiles } = await staticCtProofFixture({ size: 259, index: 258, precertificate: true });
  for (const [label, value] of [
    ['Merkle tree leaf', selection.leafInputBase64], ['Signed checkpoint note', selection.checkpoint],
    ['Selected log public key', selection.logKeySpkiBase64], ['Independently selected log ID', selection.logIdBase64],
  ] as const) await proof.getByLabel(new RegExp(`^${label}`, 'u')).setInputFiles({ name: 'selected.txt', mimeType: 'text/plain', buffer: Buffer.from(value) });
  await proof.getByLabel('Log submission origin you selected').fill(selection.expectedOrigin);
  await proof.getByLabel('Leaf index').fill(String(selection.leafIndex));
  const review = proof.getByRole('button', { name: 'Review selected proof', exact: true });
  await expect(review).toBeDisabled();
  await proof.getByLabel(/^Hash tiles named level-index/u).setInputFiles(tiles.map(tile => ({ name: `${tile.level}-${tile.index}`, mimeType: 'application/octet-stream', buffer: Buffer.from(tile.hashes) })));
  // A path and tiles together are refused before review.
  await proof.getByLabel(/^Inclusion path JSON/u).setInputFiles({ name: 'path.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ audit_path: auditPath })) });
  await expect(review).toBeDisabled();
  await proof.getByLabel(/^Inclusion path JSON/u).setInputFiles([]);
  await review.click();
  await expect(proof.getByRole('heading', { name: 'Supported proof checks passed', exact: true })).toBeVisible();
  await proof.getByText('Trust scope and file digests', { exact: true }).click();
  await expect(proof).toContainText('signature does not cover');
  await expect(proof).toContainText('not certificate trust');
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
  }
  expect(requests).toBe(0);
});

async function selectReplayFile(replay: Locator, slot: 'primary' | 'comparison', name: string, buffer: Buffer) {
  const input = slot === 'primary'
    ? replay.getByLabel('Choose evidence JSON', { exact: true })
    : replay.getByRole('region', { name: 'Compare another capture', exact: true })
        .getByLabel('Choose second evidence JSON', { exact: true });
  // The first capture can render before the saved Case refresh releases the picker.
  await expect(input).toBeEnabled();
  await input.setInputFiles({ name, mimeType: 'application/json', buffer });
  return input;
}

function replayEvidence(target = 'legacy.example.test', registrar = 'Example Registrar'): Record<string, unknown> {
  return buildLookupEvidence({
    query: target,
    registrableDomain: target,
    type: 'domain',
    diagnostics: {
      rdap: { status: 'success', complete: true, fetchedAt: '2026-08-06T00:00:00.000Z' },
      whois: { status: 'unsupported' },
      availability: { status: 'complete' },
    },
    rdap: {
      parsed: {
        domain: target,
        registrar: { name: registrar },
        nameservers: [`ns1.${target}`],
      },
    },
    availability: {
      state: 'registered',
      confidence: 'high',
      dns: { status: 'success', records: {} },
      http: {
        status: 'success', complete: true, finalUrl: `https://${target}/`,
        response: {
          deliveryMetadata: {
            version: 1, status: 'success', complete: true, truncated: false,
            limitations: ['Selected-response headers are point-in-time declarations and do not prove intermediary caching, compression effectiveness, or page performance.'],
            contentEncoding: { status: 'observed', codings: ['br', 'gzip'], encoded: true, unknownCodingCount: 0 },
            cachePolicy: {
              status: 'observed', noStore: false, noCache: false, mustRevalidate: false,
              public: true, private: false, immutable: true,
              maxAgeSeconds: 3600, sMaxAgeSeconds: 120, ageSeconds: 45, unknownDirectiveCount: 0,
              maxAgePresent: true, sMaxAgePresent: true, agePresent: true,
              etag: { present: true, valid: true }, lastModified: { present: true, valid: true }, expires: { present: false, valid: null },
            },
          },
        },
      },
      tls: { status: 'unavailable' },
      pageIdentity: {
        status: 'success',
        publicationMetadata: {
          version: 1, status: 'success', complete: true, truncated: false,
          limitations: ['Counts and declarations describe only the captured static homepage HTML; they are not a full accessibility, indexing, or performance audit.'],
          robots: { status: 'observed', complete: true, truncated: false, directives: ['follow', 'index'], recognizedDirectiveCount: 2, unknownDirectiveCount: 0, conflicting: false },
          twitterCard: {
            status: 'observed', complete: true, truncated: false, cardType: 'summary_large_image', declarationCount: 3,
            titlePresent: true, descriptionPresent: false, imagePresent: true, imageAltPresent: false,
            sitePresent: false, creatorPresent: false, playerPresent: false, appPresent: false,
          },
          headings: { complete: true, truncated: false, total: 2, h1: 1, h2: 1, h3: 0, h4: 0, h5: 0, h6: 0 },
          images: { totalComplete: true, classificationComplete: true, truncated: false, total: 2, altMissing: 1, altEmpty: 0, altNonEmpty: 1, altUnclassified: 0 },
          renderBlockingCandidates: { complete: true, truncated: false, script: 1, stylesheet: 1, total: 2, scope: 'explicit-head-static-v1' },
        },
      },
    },
  }, {
    generatedAt: '2026-08-06T00:00:00.000Z',
    applicationVersion: '1.34.1',
  });
}

test('previews only the supplied Zeek rows for the exact saved Lookup host and selected time', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/lookup**', route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).click();
  const host = 'observed.example.test';
  const chooseReplay = replay.getByLabel('Choose evidence JSON');
  await chooseReplay.setInputFiles({ name: 'lookup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replayEvidence(host))) });
  const zeek = replay.locator('details.zeek-preview');
  await zeek.locator(':scope > summary').press('Enter');
  await zeek.getByText('Limit sensor event times (optional)', { exact: true }).click();
  await zeek.getByLabel('From (ISO time with offset)').fill('2026-01-01T00:00:00Z');
  await zeek.getByLabel('Through (ISO time with offset)').fill('2026-01-02T00:00:00Z');
  const row = { query: host, ts: Date.parse('2026-01-01T12:00:00Z') / 1000, qtype: 1 };
  const bytes = Buffer.from([
    { ...row, rcode: 3, uid: 'hidden-uid', 'id.orig_h': '192.0.2.31' },
    { ...row, rcode: 0, answers: [] },
    { ...row },
    { ...row, query: 'sibling.example.test', rcode: 0, answers: ['hidden-answer.example.test'] },
    { ...row, ts: row.ts - 86400, rcode: 0 },
  ].map(value => JSON.stringify(value)).join('\n'));
  await zeek.getByLabel('Zeek DNS JSONL excerpt').setInputFiles({ name: 'dns.log', mimeType: 'text/plain', buffer: bytes });
  await zeek.getByRole('button', { name: 'Preview sensor rows' }).click();
  await expect(zeek.getByRole('status')).toContainText('3 displayed · 5 file rows · 2 outside scope');
  const sensor = zeek.getByRole('region', { name: 'Supplied Zeek sensor rows' });
  await expect(zeek.getByRole('region', { name: 'Saved Lookup DNS' })).toBeVisible();
  await expect(sensor.getByRole('listitem')).toHaveCount(3);
  await expect(sensor).toContainText('NXDOMAIN');
  await expect(sensor).toContainText('Empty recorded answer list');
  await expect(sensor).toContainText('Response code not recorded');
  await expect(zeek).not.toContainText(/hidden-|192\.0\.2\.31|sibling\.example/u);
  for (const [theme, width] of [['dark', 320], ['light', 1280]] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
  }
  await chooseReplay.setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replayEvidence('different.example.test'))) });
  await zeek.locator(':scope > summary').click();
  await expect(zeek).toContainText('different.example.test');
  await expect(zeek.getByRole('button', { name: 'Preview sensor rows' })).toBeDisabled();
  await expect(sensor).toHaveCount(0);
  expect(requests).toBe(0);
});

test('offline replay uses isolated graph identifiers and has no live evidence links', async ({ page }) => {
  let lookupRequests = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(page.url() || 'http://127.0.0.1').origin && url.pathname === '/api/lookup') {
      lookupRequests += 1;
    }
  });
  await page.goto('/lookup');
  const requestBaseline = lookupRequests;
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).click();
  await selectReplayFile(replay, 'primary', 'lookup.json',
    readFileSync(resolve(process.cwd(), 'test/fixtures/cli-lookup-v1.json')));
  await expect(replay.getByRole('alert')).toContainText('whoisleuth export');
  await expect(replay.locator('.lookup-evidence-reading')).toHaveCount(0);
  await selectReplayFile(replay, 'primary', 'lookup-evidence-current.json',
    Buffer.from(JSON.stringify(replayEvidence())));

  await expect(replay.getByText(/Loaded lookup-evidence-current\.json locally/u)).toBeVisible();
  await expect(replay.getByText('Retained normalised facts', { exact: true })).toBeVisible();
  await expect(replay.locator('.lookup-evidence-reading header .chip')).toHaveClass(/factual/u);
  await expect(replay.locator('.lookup-evidence-reading header .chip')).toHaveText('Registered');
  await expect(replay.locator('.source-grid article', { hasText: 'Registry RDAP' }).locator('.chip')).toHaveClass(/good/u);
  await expect(replay.locator('.source-grid article', { hasText: 'Submitted query' }).locator('.chip')).toHaveClass(/factual/u);
  const unsupported = replay.locator('.source-grid article', { hasText: 'WHOIS' }).locator('.chip');
  await expect(unsupported).toHaveClass(/unavailable/u);
  await expect(unsupported).toHaveCSS('border-style', 'dotted');
  await expect(replay.locator('.contradictions[data-tone="danger"]')).toHaveCount(0);
  await expect(replay.getByRole('region', { name: 'Historical review brief' })
    .getByText('Unknown or incomplete', { exact: true })).toBeVisible();
  await expect(replay.locator('#replay-asset-graph-title')).toBeVisible();
  await expect(replay.locator('#asset-graph-title')).toHaveCount(0);
  await expect(replay.locator('a[href^="#evidence-"]')).toHaveCount(0);
  const retainedMetadata = replay.getByRole('region', { name: 'Retained homepage metadata' });
  await expect(retainedMetadata).toBeVisible();
  const publication = retainedMetadata.locator('details').filter({ hasText: 'Publication metadata' });
  await publication.locator('summary').click();
  await expect(publication.getByText('follow, index', { exact: true })).toBeVisible();
  const delivery = retainedMetadata.locator('details').filter({ hasText: 'Delivery and cache metadata' });
  await delivery.locator('summary').click();
  await expect(delivery.getByText('3600 seconds', { exact: true })).toBeVisible();
  await expect(retainedMetadata).not.toContainText('private-header-value');
  expect(lookupRequests).toBe(requestBaseline);

  await selectReplayFile(replay, 'primary', 'lookup-evidence-v26.json',
    readFileSync(resolve(process.cwd(), 'test/fixtures/lookup-evidence-v26.json')));
  await expect(replay.getByText(/Loaded lookup-evidence-v26\.json locally/u)).toBeVisible();
  await expect(replay.getByRole('region', { name: 'Retained homepage metadata' })).toHaveCount(0);
  expect(lookupRequests).toBe(requestBaseline);

  await selectReplayFile(replay, 'primary', 'lookup-evidence-v27.json',
    readFileSync(resolve(process.cwd(), 'test/fixtures/lookup-evidence-v27.json')));
  await expect(replay.getByText(/Loaded lookup-evidence-v27\.json locally/u)).toBeVisible();
  const registrarFact = replay.locator('.lookup-evidence-reading dl > div', {
    has: page.locator('dt', { hasText: /^Registrar$/u }),
  });
  await expect(registrarFact).toHaveCount(1);
  await expect(registrarFact.locator('dd')).toContainText('Example Registrar');
  await expect(replay.getByText(/registrar accreditation/iu)).toHaveCount(0);
  expect(lookupRequests).toBe(requestBaseline);

  const comparisonEvidence = structuredClone(replayEvidence('example.test'));
  (comparisonEvidence.application as Record<string, unknown>).version = '1.35.0';
  await selectReplayFile(replay, 'comparison', 'lookup-evidence-comparison.json', Buffer.from(JSON.stringify(comparisonEvidence)));
  await expect(replay.getByText(/Compared lookup-evidence-comparison\.json locally/u)).toBeVisible();
  // Each side is labelled with its file, export time and digest, in the order chosen.
  const sides = replay.getByRole('definition').filter({ hasText: 'sha256:' });
  await expect(sides).toHaveCount(2);
  await expect(sides.nth(1)).toContainText('lookup-evidence-comparison.json');
  await expect(sides.first()).toContainText(/^.+\.json\s*Exported .+ · sha256:[a-f0-9]{12}$/u);
  const interpretationDifferences = replay.locator('[data-comparison-kind="interpretation_difference"]');
  await expect(interpretationDifferences).toHaveCount(3);
  // Difference classes use the same labels as CLI evidence diff.
  await expect(interpretationDifferences.first().locator('span')).toHaveText('interpretation difference');
  await expect(interpretationDifferences.filter({ hasText: 'Homepage publication metadata' })).toBeVisible();
  await expect(interpretationDifferences.filter({ hasText: 'HTTP delivery metadata' })).toBeVisible();
  await expect(interpretationDifferences.first()).toHaveCSS('border-style', 'solid');
  await expect(replay.locator('.comparison-status.status-success')).toHaveAttribute('role', 'status');
  expect(lookupRequests).toBe(requestBaseline);
  await expect(page).toHaveURL(/\/lookup$/u);
});

test('offline replay checks selected bytes and labels both copies independently', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/lookup**', route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  const text = JSON.stringify(replayEvidence('example.test'));
  const marked = Buffer.concat([Buffer.from(`\uFEFF${text}`), Buffer.alloc(4 * 1024 * 1024, 0x20)]), plain = Buffer.from(text);
  const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  await replay.getByLabel(/^Expected SHA-256/u).fill(digest(marked));
  await replay.getByLabel('Choose evidence JSON', { exact: true }).setInputFiles({
    name: 'marked.json', mimeType: 'application/json', buffer: marked,
  });
  await expect(replay.getByRole('status').filter({ hasText: 'verified its checksum' })).toBeVisible();
  await selectReplayFile(replay, 'comparison', 'plain.json', plain);
  const sides = replay.getByRole('definition').filter({ hasText: 'sha256:' });
  await expect(sides).toHaveCount(2);
  await expect(sides.filter({ hasText: 'marked.json' })).toContainText(`sha256:${digest(marked).slice(0, 12)}`);
  await expect(sides.filter({ hasText: 'plain.json' })).toContainText(`sha256:${digest(plain).slice(0, 12)}`);
  expect(requests).toBe(0);
});

test('a replay Case handoff separates the requested host from the inspected page origin', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/lookup**', route => { requests++; return route.abort(); });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  const target = 'alias.example';
  const origin = 'https://portfolio.example';
  for (const capturedBodyBytes of [0, 180]) {
    const evidence = buildLookupEvidence({
      type: 'domain', query: target, registrableDomain: target,
      availability: {
        domain: target, observationHostname: target, state: 'registered', confidence: 'high',
        http: { source: 'http', status: 'success', finalUrl: `${origin}/page`, response: { bodyInspected: true, capturedBodyBytes } },
      },
    }, { generatedAt: '2026-08-06T00:00:00.000Z' });
    await replay.getByLabel('Choose evidence JSON', { exact: true }).setInputFiles({
      name: `replay-${capturedBodyBytes}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(evidence)),
    });
    await expect(replay.getByRole('status').filter({ hasText: `Loaded replay-${capturedBodyBytes}.json locally` })).toBeVisible();
    const handoff = replay.getByRole('region', { name: 'Continue this historical review in a Case' });
    await expect(handoff).toContainText(/DNS, TLS and web request target: alias\.example/u);
    if (capturedBodyBytes) await expect(handoff).toContainText(`Inspected page origin: ${origin}`);
    else await expect(handoff).not.toContainText(origin);
    await expectNoHorizontalOverflow(page);
  }
  const handoff = replay.getByRole('region', { name: 'Continue this historical review in a Case' });
  await handoff.getByRole('button', { name: 'Create Case', exact: true }).click();
  await expect(handoff.getByRole('status')).toContainText('No dated snapshot was added');
  await expect(handoff.getByRole('link', { name: /Open Case in Respond/u })).toBeVisible();
  await expect(handoff.getByRole('button', { name: 'Add replay evidence to Case' })).toHaveCount(0);
  expect(requests).toBe(0);
});

for (const read of ['slow', 'failed']) {
  test(`replay evidence is not saved before the saved Cases are known: ${read} read`, async ({ page }) => {
    const domain = 'retained-replay.example', id = 'retained-replay-case';
    await migrateLegacyBrowserData(page, {
      'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [caseRecord({ id, domain })] }),
    }, { destination: '/lookup' });
    const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    const replay = page.locator('details.replay');
    await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
    const evidence = buildLookupEvidence({
      type: 'domain', query: domain, registrableDomain: domain,
      diagnostics: {
        rdap: { status: 'success', complete: true, fetchedAt: '2026-08-06T00:00:00.000Z' },
        whois: { status: 'unsupported' }, availability: { status: 'complete' },
      },
      rdap: { parsed: { domain, registrar: { name: 'Example registrar' } } },
      availability: { domain, observationHostname: domain, state: 'registered', confidence: 'high' },
    }, { generatedAt: '2026-08-06T01:00:00.000Z' });
    const handoff = replay.getByRole('region', { name: 'Continue this historical review in a Case' });
    let release = async () => {};
    if (read === 'slow') release = await holdBrowserLocalTransaction(page);
    else await failNextBrowserLocalCollectionRead(page, 'cases');
    try {
      await replay.getByLabel('Choose evidence JSON', { exact: true }).setInputFiles({
        name: 'retained.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(evidence)),
      });
      await expect(handoff).toContainText(read === 'slow' ? 'Reading saved Cases' : 'Saved Case context is unavailable');
      await expect(handoff.getByRole('button', { name: 'Create Case', exact: true })).toHaveCount(0);
    } finally {
      await release();
    }
    if (read === 'failed') await handoff.getByRole('button', { name: 'Retry Case read', exact: true }).click();
    await handoff.getByRole('button', { name: 'Add replay evidence to Case', exact: true }).click();
    await expect(handoff.getByRole('status')).toContainText('Added the historical replay evidence');
    const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: before.manifest.revision + 1 });
    expect(saved.records.map(record => [record.value.id, record.value.evidenceHistory.length])).toEqual([[id, 1]]);
  });
}

test('backwards keyboard focus keeps the replay picker below the fixed header', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  const input = replay.getByLabel('Choose evidence JSON', { exact: true });
  const picker = input.locator('..');
  const checksum = replay.getByRole('textbox', { name: /^Expected SHA-256/u });
  const header = page.getByRole('banner');
  const tabModifier = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';

  for (const scale of [100, 200]) {
    await page.evaluate(percent => { document.documentElement.style.fontSize = `${percent}%`; }, scale);
    await checksum.focus();
    await picker.evaluate(element => { window.scrollBy(0, element.getBoundingClientRect().top - 8); });
    await page.keyboard.press(`${tabModifier}Shift+Tab`);
    await expect(input).toBeFocused();
    await expect.poll(async () => {
      const [control, banner] = await Promise.all([boundingBox(picker), boundingBox(header)]);
      return control.y - (banner.y + banner.height);
    }).toBeGreaterThanOrEqual(0);
    await expect(picker).toBeInViewport({ ratio: 1 });
  }
});

test('a replay comparison fits its disclosure at 320px with enlarged text', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/lookup');
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  await replay.getByLabel('Choose evidence JSON', { exact: true }).setInputFiles({
    name: 'first.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replayEvidence('example.test', 'Registrar A'))),
  });
  const comparison = replay.getByRole('region', { name: 'Compare another capture', exact: true });
  const name = 'secondcapturewithalongretainedfilename.json';
  const second = await selectReplayFile(replay, 'comparison', name,
    Buffer.from(JSON.stringify(replayEvidence('example.test', 'Registrar B'))));
  await expect(comparison.getByRole('definition').filter({ hasText: name })).toBeVisible();
  const picker = second.locator('..');

  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await page.evaluate(() => document.fonts.ready);
    await second.focus();
    await expect(second).toBeFocused();
    const [outer, card, control] = await Promise.all([boundingBox(replay), boundingBox(comparison), boundingBox(picker)]);
    expect(outer.x + outer.width).toBeLessThanOrEqual(320);
    expect(card.x + card.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(control.x + control.width).toBeLessThanOrEqual(card.x + card.width);
    const labelRight = await picker.getByText('Choose second evidence JSON', { exact: true }).evaluate(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return range.getBoundingClientRect().right;
    });
    expect(labelRight).toBeLessThan(control.x + control.width);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) {
      await comparison.evaluate(element => { window.scrollBy(0, element.getBoundingClientRect().top - 80); });
      await page.screenshot({ path: testInfo.outputPath(`replay-comparison-${theme}-320-text-150.png`) });
    }
  }
});

test('replacing a replay capture clears the completed comparison', async ({ page }) => {
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  const primary = replay.getByLabel('Choose evidence JSON', { exact: true });
  await primary.setInputFiles({
    name: 'primary.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replayEvidence('primary.example.test', 'Registrar A'))),
  });
  const comparison = replay.getByRole('region', { name: 'Compare another capture', exact: true });
  await selectReplayFile(replay, 'comparison', 'comparison.json',
    Buffer.from(JSON.stringify(replayEvidence('primary.example.test', 'Registrar B'))));
  await expect(comparison.getByRole('status')).toContainText('comparison.json');
  await expect(comparison.getByRole('definition').filter({ hasText: 'comparison.json' })).toBeVisible();

  await primary.setInputFiles({
    name: 'replacement.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replayEvidence('replacement.example.test', 'Registrar C'))),
  });
  await expect(replay.getByRole('heading', { name: 'replacement.example.test' })).toBeVisible();
  await expect(comparison.getByRole('status')).toBeEmpty();
  await expect(comparison.getByRole('definition')).toHaveCount(0);
});

test('a delayed replay comparison cannot rebind to a replacement primary capture', async ({ page }, testInfo) => {
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).focus();
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  if (captureVisualEvidenceEnabled()) {
    for (const theme of ['dark', 'light'] as const) {
      await useTheme(page, theme);
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expectNoHorizontalOverflow(page);
        await replay.screenshot({ path: testInfo.outputPath(`replay-${theme}-${width}.png`) });
      }
    }
  }
  const primaryInput = replay.getByLabel('Choose evidence JSON', { exact: true });
  await primaryInput.setInputFiles({
    name: 'primary-a.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(replayEvidence('primary-a.example.test', 'Registrar A'))),
  });
  await expect(replay.getByRole('heading', { name: 'primary-a.example.test' })).toBeVisible();

  await page.evaluate(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'lookup-evidence-replay') return;
        this.addEventListener('message', (event) => {
          if (event.data?.kind !== 'compare') return;
          event.stopImmediatePropagation();
          window.Worker = NativeWorker;
          Reflect.set(window, '__deliverReplayComparison', () => {
            if (!this.onmessage) throw new Error('The replay worker has no reply handler.');
            this.onmessage(event);
          });
        }, { once: true });
      }
    };
  });
  const comparison = replay.getByRole('region', { name: 'Compare another capture', exact: true });
  await selectReplayFile(replay, 'comparison', 'comparison-b.json',
    Buffer.from(JSON.stringify(replayEvidence('primary-a.example.test', 'Registrar B'))));
  await expect(replay.getByText('Reading second evidence…', { exact: true })).toBeVisible();
  await expect(comparison.locator('input[type="file"]')).toHaveValue('');
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, '__deliverReplayComparison'))).toBe('function');
  await primaryInput.evaluate((control: HTMLInputElement, contents) => {
    const deliver = Reflect.get(window, '__deliverReplayComparison');
    if (typeof deliver !== 'function') throw new Error('No comparison reply was held.');
    const replacement = new DataTransfer();
    replacement.items.add(new File([contents], 'primary-c.json', { type: 'application/json' }));
    // Resolve the real worker reply, then select the new file in the same task.
    // Cancellation alone cannot stop a continuation already queued to run.
    deliver();
    control.files = replacement.files;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }, JSON.stringify(replayEvidence('primary-c.example.test', 'Registrar C')));
  await expect(replay.getByRole('heading', { name: 'primary-c.example.test' })).toBeVisible();
  await expect(comparison.getByRole('status')).toBeEmpty();
  await expect(comparison.getByRole('definition')).toHaveCount(0);
});

test('offline replay reports when local file processing cannot start', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name === 'lookup-evidence-replay') throw new DOMException('Worker blocked in this test.');
        super(url, options);
      }
    };
  });
  let requests = 0;
  await page.route('**/api/lookup**', route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).press('Enter');
  const input = replay.getByLabel('Choose evidence JSON', { exact: true });
  await input.setInputFiles({
    name: 'evidence.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replayEvidence())),
  });
  await expect(replay.getByRole('alert')).toContainText(/local evidence replay worker is unavailable/iu);
  await expect(input).toBeEnabled();
  await expect(replay.locator('.lookup-evidence-reading')).toHaveCount(0);
  expect(requests).toBe(0);
});

test('replay waits for the live check and returns to its retained result without another request', async ({ page }) => {
  const domain = 'focus-replay.invalid';
  const request = deferred<void>();
  let collections = 0;
  const answer = deferred<void>();
  await page.route('**/api/lookup?*', async route => {
    collections++;
    request.resolve();
    await answer.promise;
    await route.fulfill({ json: sectionedLookupFixture(domain) });
  });
  try {
    await page.goto('/lookup');
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup' }).click();
    await request.promise;
    const switcher = page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true });
    await expect(switcher).toBeDisabled();
    answer.resolve();
    const result = page.locator('#result');
    await expect(result).toBeVisible();
    await switcher.press('Enter');
    const file = page.locator('details.replay input[type="file"]').first();
    await file.focus();
    await expect(file).toBeFocused();
    await expect(result).toBeHidden();
    await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Lookup', exact: true }).press('Enter');
    await expect(file).toBeHidden();
    await expect(result).toBeVisible();
    await expect(result).toContainText(domain);
    expect(collections).toBe(1);
  } finally {
    answer.resolve();
  }
});

test('offline replay announces malformed files as errors and incomplete success as partial', async ({ page }) => {
  await page.goto('/lookup');
  const replay = page.locator('details.replay');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Replay evidence', exact: true }).click();

  const incomplete = replayEvidence();
  (incomplete.diagnostics as Record<string, Record<string, unknown>>).rdap!.status = 'partial';
  (incomplete.sources as Record<string, Record<string, unknown>>).rdap!.status = 'partial';
  await selectReplayFile(replay, 'primary', 'lookup-evidence-incomplete.json', Buffer.from(JSON.stringify(incomplete)));
  await expect(replay.locator('.source-grid article', { hasText: 'Registry RDAP' }).locator('.chip')).toHaveClass(/warn/u);

  await selectReplayFile(replay, 'primary', 'not-json.json', Buffer.from('{not json'));
  const alert = replay.locator('.replay-status.status-error');
  await expect(alert).toHaveAttribute('role', 'alert');
  await expect(alert).toContainText('not valid JSON');
});

test('the DNS recheck picker compares a private saved Deep Lookup by sample identity and keeps a portable file honest', async ({ page }, testInfo) => {
  const domain = 'cutover.example', earlierAt = '2026-08-20T12:00:00.000Z';
  const fixture = sectionedLookupFixture(domain);
  const { later, plan: rehearsal, unsampled, unreachableAddress } = dnsChangeGaps(domain);
  const planned = [NEW_NS, unsampled];
  Object.assign(fixture.rdap.parsed, later.rdap.parsed);
  Object.assign(fixture.diagnostics.rdap, later.diagnostics.rdap);
  Object.assign(fixture.availability.dns, later.dns, {
    records: { ...fixture.availability.dns.records, ...later.dns.records },
    diagnostics: { ...fixture.availability.dns.diagnostics, ...later.dns.diagnostics },
  });
  // Files from the real writers: a private saved Deep Lookup keeps direct samples, a portable export omits them.
  // Each also retains an MX answer that the earlier recheck never compares, so it must not leave the worker.
  const mxName = 'mx-earlier-only.example';
  const earlierResult = (attempts: readonly unknown[], authorities: readonly unknown[] = [{ nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts }]) => ({
    diagnostics: { ...later.diagnostics, rdap: { ...later.diagnostics.rdap, fetchedAt: earlierAt } },
    rdap: { parsed: { ...later.rdap.parsed, nameservers: [OLD_NS] } },
    availability: { domain, observationHostname: domain, applicable: true, state: 'registered', confidence: 'high',
      dns: { ...later.dns, observedAt: earlierAt, records: { ns: planned, mx: [{ priority: 10, exchange: mxName }] }, hasMx: true, mxHosts: [mxName],
        diagnostics: { ...later.dns.diagnostics, mx: { status: 'success', detail: 'records', truncated: false, discarded: 0 } },
        delegation: { ...later.dns.delegation, observedAt: earlierAt, authorities } } },
  });
  const file = (name: string, text: string) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  const deep = (name: string, attempts: readonly unknown[], authorities?: readonly unknown[]) => file(name, serializeCliLookupDocument(buildCliLookupDocument(domain, classifyQuery(domain), earlierResult(attempts, authorities), earlierAt, 'deep')));
  // The earlier sample positions are reversed: pairing follows the nameserver and address, not the position.
  const saved = deep('saved-deep.json', [
    { address: unreachableAddress, state: 'success', nameservers: planned },
    { address: '192.0.2.8', state: 'unreachable', nameservers: [] },
  ]);
  const portable = file('portable.json', JSON.stringify(buildLookupEvidence({ query: domain, type: 'domain', inputHostname: domain, registrableDomain: domain,
    ...earlierResult([]) } as unknown as Parameters<typeof buildLookupEvidence>[0], { generatedAt: RECHECK_AT })));
  // Record exactly what the replay worker posts back to the page.
  await page.addInitScript(() => {
    const NativeWorker = window.Worker, posted: string[] = [];
    Object.defineProperty(window, '__replayWorkerMessages', { value: posted });
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name === 'lookup-evidence-replay') this.addEventListener('message', event => posted.push(JSON.stringify(event.data)));
      }
    };
  });
  const postedMessages = () => page.evaluate(() => (window as unknown as { __replayWorkerMessages: string[] }).__replayWorkerMessages);
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.locator('.local-nav a[href="#web-evidence"]').click();
  await expect(page.locator('#dns-title')).toBeVisible();
  await page.getByText('Verify a planned DNS change', { exact: true }).click();
  const review = page.getByRole('region', { name: 'DNS change verification' });
  await review.getByLabel('Choose a saved DNS change rehearsal').setInputFiles(file('plan.json', JSON.stringify(rehearsal)));
  const since = review.getByRole('region', { name: 'Changes since an earlier recheck' });
  const picker = since.getByLabel('Choose an earlier saved Lookup');
  const status = since.getByRole('status');
  const resolved = since.getByRole('list', { name: 'Resolved blockers' });
  const changed = since.getByRole('list', { name: 'Changed blockers' });
  const notCompared = since.getByText('Direct nameserver samples are not compared', { exact: false });

  // Hold the local worker so cancellation and replacement are observed before any result can arrive.
  let release = () => {}, held = 0;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${productionChunkPath('src/lib/workers/lookup-evidence-replay.worker.ts')}`, async route => { held++; await wait; await route.fallback().catch(() => {}); });
  try {
    await picker.setInputFiles(saved);
    await expect(status).toHaveText('Reading the earlier saved Lookup locally…');
    await expect.poll(() => held).toBe(1);
    const cancel = since.getByRole('button', { name: 'Cancel reading', exact: true });
    await cancel.focus(); await page.keyboard.press('Enter');
    await expect(status).toHaveText('Reading cancelled. Nothing was kept.');
    await expect(picker).toBeFocused();
    await expect(cancel).toHaveCount(0);
    // A second selection replaces the first while both are still held; only the replacement may produce a result.
    await picker.setInputFiles(portable);
    await expect.poll(() => held).toBe(2);
    await picker.setInputFiles(saved);
    await expect.poll(() => held).toBe(3);
    release();
  } finally { release(); }
  await expect(status).toHaveText('Earlier recheck compared.');
  await expect(notCompared).toHaveCount(0);
  // The worker posted only the compared NS and DS fields; the earlier MX answer stayed behind.
  const posted = await postedMessages();
  expect(posted).toHaveLength(1);
  expect(posted[0]).not.toContain(mxName);
  expect(Object.keys(JSON.parse(posted[0]!).result.observation).sort()).toEqual(['authorities', 'domain', 'exportedAt', 'recursiveNs', 'registryDs', 'registryNs']);
  const resolvedSample = resolved.getByRole('listitem').filter({ hasText: 'Direct nameserver' });
  await expect(resolvedSample).toHaveCount(1);
  await expect(resolvedSample).toContainText('192.0.2.8');
  await expect(resolvedSample).toContainText('Earlier: Not verified (sampled address unreachable)');
  await expect(resolvedSample.locator('time')).toHaveText([RECHECK_AT, earlierAt]);
  // The current failure at the other address stays a blocker even though that sample matched earlier.
  const changedSample = changed.getByRole('listitem').filter({ hasText: 'Direct nameserver' });
  await expect(changedSample).toContainText(unreachableAddress);
  await expect(changedSample).toContainText('Now: Sampled address unreachable');
  await expect(changedSample).toContainText('Earlier: Matches plan');
  await expect(since.getByRole('definition').first()).toContainText('Not passed');
  for (const [width, theme] of [[320, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await useTheme(page, theme);
    await since.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    expect(await since.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
    if (captureVisualEvidenceEnabled()) await since.screenshot({ path: testInfo.outputPath(`dns-recheck-saved-deep-${theme}-${width}.png`) });
  }

  // The portable file still reports that it retained no direct samples, and no sample row is paired.
  await picker.setInputFiles(portable);
  await expect(status).toHaveText('Earlier recheck compared.');
  await expect(notCompared).toContainText('at least one observation has no usable direct sample');
  await expect(since.getByRole('listitem').filter({ hasText: 'Direct nameserver' })).toHaveCount(0);
  expect((await postedMessages()).some(message => message.includes(mxName))).toBe(false);

  // A saved file that lists one nameserver twice keeps rows but no usable sample; that is not a repeated address.
  await picker.setInputFiles(deep('listed-twice.json', [], [
    { nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts: [{ address: '192.0.2.8', state: 'unreachable', nameservers: [] }] },
    { nameserver: NEW_NS, state: 'partial', nameservers: planned, attempts: [{ address: '192.0.2.8', state: 'success', nameservers: planned }] },
  ]));
  await expect(status).toHaveText('Earlier recheck compared.');
  await expect(notCompared).toContainText('at least one observation has no usable direct sample');
  await expect(since.getByText('appear more than once in a file', { exact: false })).toHaveCount(0);
  await expect(since.getByRole('listitem').filter({ hasText: 'Direct nameserver' })).toHaveCount(0);

  // A nameserver and address sampled twice has no single identity, so neither sample is paired.
  await picker.setInputFiles(deep('repeated.json', [
    { address: '192.0.2.8', state: 'success', nameservers: planned },
    { address: '192.0.2.8', state: 'unreachable', nameservers: [] },
  ]));
  await expect(status).toHaveText('Earlier recheck compared.');
  await expect(since).toContainText('One direct sample is not compared because the same nameserver and address appear more than once in a file.');
  await expect(since.getByRole('listitem').filter({ hasText: '192.0.2.8' })).toHaveCount(0);

  // A private file with an unsupported version is rejected as a saved Lookup and clears the previous comparison.
  const future = JSON.parse(serializeCliLookupDocument(buildCliLookupDocument(domain, classifyQuery(domain), earlierResult([]), earlierAt, 'deep')));
  await picker.setInputFiles(file('future.json', JSON.stringify({ ...future, version: 99 })));
  await expect(status).toHaveText('Selected Lookup file must use whoisleuth.cli.lookup version 1 or 2 or 3.');
  await expect(since.getByRole('button', { name: 'Clear earlier recheck' })).toHaveCount(0);
  await expect(resolved).toHaveCount(0);
  expect(requests).toBe(1);
});
