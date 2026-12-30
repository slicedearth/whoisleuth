import assert from 'node:assert/strict';
import test from 'node:test';

import { compareFormDestinations, compareWithSelectedReference } from '../packages/comparison/page-reference-comparison.mts';
import { normalizePageBaseline } from '../packages/workspace/page-baseline.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';

test('form destinations compare by retained class and refuse to compare an unknown side', () => {
  const evidence = (hasExternalFormAction: boolean | null, quality: 'complete' | 'partial' | 'unknown' = 'complete') =>
    ({ hasExternalFormAction, webCollectionQuality: capturedWebCollectionQuality(quality, 'unknown') });
  assert.equal(compareFormDestinations(evidence(false), evidence(true)).status, 'different');
  assert.equal(compareFormDestinations(evidence(true), evidence(true)).status, 'same');
  assert.equal(compareFormDestinations(evidence(null), evidence(true)).status, 'unavailable');
  assert.equal(compareFormDestinations(evidence(false, 'partial'), evidence(true)).status, 'unavailable');
  assert.equal(compareFormDestinations(evidence(true), evidence(false, 'unknown')).status, 'unavailable');
  assert.equal(compareFormDestinations({ hasExternalFormAction: false }, evidence(true)).status, 'unavailable');
  assert.equal(compareFormDestinations({}, {}).status, 'unavailable');
});

test('a selected reference without a complete page observation is reported, not compared as different', () => {
  const result = compareWithSelectedReference({
    reference: { domain: 'reference.example', availability: { state: 'registered' } },
    observed: { domain: 'observed.example', availability: { state: 'registered' } },
  });
  assert.equal(result.state, 'not_comparable');
  assert.match(result.state === 'not_comparable' ? result.reason : '', /selected Lookup does not contain/u);
  assert.equal(normalizePageBaseline(null), null);
});

const ISO = '2026-12-01T00:00:00.000Z';
async function availability(html: string, domain: string) {
  const { extractHtmlSignals } = await import('../lib/html-signals.mts');
  const origin = `https://${domain}`;
  return { ...(await extractHtmlSignals(html, domain, { baseUrl: origin, documentOrigin: origin, observedAt: ISO, includePageIdentity: true })), domain };
}
const status = (result: ReturnType<typeof compareWithSelectedReference>, id: string) =>
  result.state === 'compared' ? result.comparison.components.find(item => item.id === id)?.status : 'not_compared';
const template = (body: string, action = '/session') => `<link rel="stylesheet" href="https://assets.template.example/kit.css"><main><header><h1>Sign in</h1></header>${body}<form method="post" action="${action}"><input name="user"><input type="password" name="pass"><button>Continue</button></form></main>`;

test('synthetic scenarios keep text, form destination and visual clues separate and inspectable', async () => {
  const compare = async (referenceHtml: string, observedHtml: string) => compareWithSelectedReference({
    reference: { domain: 'reference.example', availability: await availability(referenceHtml, 'reference.example') },
    observed: { domain: 'observed.example', availability: await availability(observedHtml, 'observed.example') },
  });
  // White-label template shared by unrelated tenants: structure matches, visible text does not.
  const whiteLabel = await compare(template('<p>Welcome to Example Garden Club members area.</p>'), template('<p>Welcome to Example Bakery staff portal.</p>'));
  assert.equal(status(whiteLabel, 'dom_structure'), 'same');
  assert.notEqual(status(whiteLabel, 'visible_text'), 'same');
  assert.ok(whiteLabel.state === 'compared' && whiteLabel.limitations.some(item => /white-label/u.test(item)));
  // Brand text without a logo: text agrees, and no favicon is a non-observation, never a safety signal.
  const brandText = await compare(template('<p>Example Brand account services.</p>'), template('<p>Example Brand account services.</p>'));
  assert.equal(status(brandText, 'visible_text'), 'same');
  assert.equal(status(brandText, 'favicon'), 'not_observed');
  assert.ok(brandText.state === 'compared' && brandText.limitations.some(item => /not evidence of safety/u.test(item)));
  // Matching design with a differing destination: the form submits elsewhere on the observed page.
  const destination = await compare(template('<p>Example Brand account services.</p>'), template('<p>Example Brand account services.</p>', 'https://collector.example.net/submit'));
  assert.equal(status(destination, 'visible_text'), 'same');
  assert.equal(status(destination, 'form_structure'), 'different');
  assert.equal(destination.state === 'compared' ? destination.destinations.status : null, 'different');
  // A meaningful non-match.
  const unrelated = await compare(template('<p>Example Brand account services.</p>'), '<article><h2>Riverside field notes</h2><p>Broad beans and seed storage.</p></article>');
  assert.equal(status(unrelated, 'visible_text'), 'different');
  // Incomplete or asymmetric capture: the side without a page observation is named, not scored.
  const asymmetric = compareWithSelectedReference({
    reference: { domain: 'reference.example', availability: await availability(template(''), 'reference.example') },
    observed: { domain: 'observed.example', availability: { state: 'registered', domain: 'observed.example' } },
  });
  assert.equal(asymmetric.state, 'not_comparable');
});

test('an exported Lookup evidence file is read through the validated replay projection, and a raw response stays separate', async () => {
  const { buildLookupEvidence } = await import('../lib/evidence-export.mts');
  const { parseLookupEvidenceReplay } = await import('../lib/lookup-evidence-replay.mts');
  const page = '<link rel="stylesheet" href="https://assets.template.example/kit.css"><main><h1>Sign in</h1><p>Example Brand account services.</p><form method="post" action="/session"><input name="user"></form></main>';
  const lookup = async (domain: string, quality?: Record<string, unknown>) => ({
    query: domain, type: 'domain', registrableDomain: domain, fetchedAt: ISO, rdap: { parsed: {} }, whois: { parsed: {} },
    diagnostics: { rdap: { status: 'skipped' }, whois: { status: 'skipped' } },
    availability: { ...(await availability(page, domain)), state: 'registered', domain, observationHostname: domain, ...(quality ? { webCollectionQuality: quality } : {}) },
  });
  const reference = await lookup('reference.example');
  const exported = JSON.stringify(buildLookupEvidence(reference, { generatedAt: ISO }));
  const replay = await parseLookupEvidenceReplay(exported, { includePageComparison: true });
  assert.equal(replay.pageComparisonMaterial?.hostname, 'reference.example');
  assert.ok(replay.pageComparisonMaterial?.baseline);
  const viaExport = compareWithSelectedReference({ reference: replay.pageComparisonMaterial!, observed: { domain: 'observed.example', availability: (await lookup('observed.example')).availability } });
  const viaRaw = compareWithSelectedReference({ reference: { domain: 'reference.example', availability: reference.availability }, observed: { domain: 'observed.example', availability: (await lookup('observed.example')).availability } });
  assert.equal(viaExport.state, 'compared');
  assert.deepEqual(viaExport.state === 'compared' && viaExport.comparison.components.map(item => [item.id, item.status]),
    viaRaw.state === 'compared' && viaRaw.comparison.components.map(item => [item.id, item.status]));
  // Not requested, not projected; and an incomplete page collection never establishes that no form leaves the site.
  assert.equal((await parseLookupEvidenceReplay(exported)).pageComparisonMaterial, undefined);
  const partial = JSON.stringify(buildLookupEvidence(await lookup('partial.example', capturedWebCollectionQuality('partial', 'unknown')), { generatedAt: ISO }));
  assert.equal((await parseLookupEvidenceReplay(partial, { includePageComparison: true })).pageComparisonMaterial?.hasExternalFormAction, null);
  const withDomain = (domain: string | null) => {
    const document = JSON.parse(exported);
    document.analysis.availability.domain = domain;
    return parseLookupEvidenceReplay(JSON.stringify(document), { includePageComparison: true });
  };
  assert.deepEqual((await withDomain('reference.example')).pageComparisonMaterial, replay.pageComparisonMaterial);
  // A current export that contradicts its registration is refused before any page is compared.
  await assert.rejects(withDomain('unrelated.example'), /collection contract/u);
  // An unrecorded domain is admitted with the same page, but does not establish whose page it is.
  const unscoped = await withDomain(null);
  assert.equal(unscoped.sources.find(source => source.id === 'page-identity')?.state, 'success');
  assert.deepEqual(unscoped.pageComparisonMaterial, { hostname: null, baseline: null, hasExternalFormAction: null });
});
