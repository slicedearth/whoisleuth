import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HarEntry } from '../packages/contracts/har-review.mts';
import { harEntryReportsFailure, harEntryUsesWriteMethod, harHostDomainLabel, harHostPageNote, harHostWriteMethodNote, harRecordedOrigins, MAX_HAR_HOST_GROUPS, summariseHarHosts } from '../packages/investigation/har-host-summary.mts';
import { selectedHarFixture } from '../fixtures/selected-input-examples.mts';
import { runCli } from '../cli/runner.mts';
import { runMessageIntakeOperation } from '../frontend/src/lib/message-intake-worker-model.ts';
import { reviewSelectedInput } from '../packages/investigation/selected-input-review.mts';
import { harHostGroupKey } from '../packages/investigation/har-host-summary.mts';
import { readHarRedirectProjection, MAX_HAR_REDIRECT_DECLARATIONS } from '../packages/investigation/har-redirect-declarations.mts';

const timings = { blocked: null, dns: null, connect: null, ssl: null, send: null, wait: null, receive: null };
function entry(sequence: number, origin: string | null, overrides: Partial<HarEntry> = {}): HarEntry {
  return { sequence, startedAt: null, origin, method: 'GET', status: 200, mimeCategory: 'other', durationMs: null,
    timings, resourceType: 'other', reportedFailure: false, ...overrides };
}

test('groups requests by registrable domain and separates the page domain from other domains', () => {
  const summary = summariseHarHosts([
    entry(3, 'https://cdn.portal.example', { resourceType: 'script' }),
    entry(1, 'https://www.portal.example', { resourceType: 'document', mimeCategory: 'html' }),
    entry(2, 'https://collect.other.example', { method: 'POST', resourceType: 'fetch' }),
    entry(4, 'https://collect.other.example', { status: 503, resourceType: 'fetch' }),
    entry(5, 'https://192.0.2.10', { resourceType: 'image', reportedFailure: true }),
    entry(6, null),
  ]);
  assert.equal(summary.pageOrigin, 'https://www.portal.example');
  assert.equal(summary.pageDomain, 'portal.example');
  assert.equal(summary.pageEvidence, 'document');
  assert.deepEqual(summary.groups.map((group) => [group.label, group.samePageDomain, group.requests, group.writeMethods, group.failures]), [
    ['portal.example', true, 2, 0, 0],
    ['other.example', false, 2, 1, 1],
    // An IP literal has no registrable domain, so it is not compared with the page domain.
    ['192.0.2.10', null, 1, 0, 1],
  ]);
  assert.deepEqual(summary.groups[0]?.origins.map((origin) => origin.origin), ['https://cdn.portal.example', 'https://www.portal.example']);
  assert.deepEqual(summary.groups[1]?.origins[0]?.resourceTypes, ['fetch']);
  assert.equal(summary.otherDomainWriteMethods, 1);
  assert.equal(summary.requestsWithoutOrigin, 1);
  assert.equal(harHostPageNote(summary), 'Page domain portal.example, from the first recorded document request.');
  assert.match(harHostWriteMethodNote(summary) ?? '', /^1 POST, PUT, PATCH or DELETE request went to other registrable domains\. The method alone/u);
});

test('without a document or HTML response the page stays unknown instead of following the first request', () => {
  const summary = summariseHarHosts([
    entry(1, 'https://assets.example.test', { resourceType: 'image', mimeCategory: 'image' }),
    entry(2, 'https://forms.other.test', { method: 'POST', resourceType: 'fetch' }),
  ]);
  assert.deepEqual([summary.pageOrigin, summary.pageDomain, summary.pageEvidence], [null, null, null]);
  assert.ok(summary.groups.every((group) => group.samePageDomain === null));
  assert.equal(summary.otherDomainWriteMethods, 0);
  assert.equal(harHostWriteMethodNote(summary), null);
  assert.match(harHostPageNote(summary), /not compared with a page domain/u);
  // An HTML response recorded as a fetch is not the page, even when it comes first.
  const fetched = summariseHarHosts([
    entry(1, 'https://api.other.test', { resourceType: 'fetch', mimeCategory: 'html', status: 401 }),
    entry(2, 'https://portal.example.test', { method: 'POST', resourceType: 'fetch' }),
  ]);
  assert.deepEqual([fetched.pageDomain, fetched.pageEvidence, fetched.otherDomainWriteMethods], [null, null, 0]);
  // Without a recorded request type, the first HTML response is an explicit inference.
  const html = summariseHarHosts([
    entry(1, 'https://cdn.example.test', { resourceType: 'unknown' }),
    entry(2, 'https://www.example.test', { mimeCategory: 'html', resourceType: 'unknown' }),
  ]);
  assert.deepEqual([html.pageDomain, html.pageEvidence], ['example.test', 'inferred_html_response']);
  assert.equal(harHostPageNote(html), 'Page domain example.test, inferred from the first HTML response whose request type was not recorded.');
});

test('a page on an IP literal keeps its origin without comparing hosts by domain', () => {
  const summary = summariseHarHosts([
    entry(1, 'https://192.0.2.20', { resourceType: 'document', mimeCategory: 'html' }),
    entry(2, 'https://collect.example.test', { method: 'POST', resourceType: 'fetch' }),
  ]);
  assert.deepEqual([summary.pageOrigin, summary.pageDomain, summary.otherDomainWriteMethods], ['https://192.0.2.20', null, 0]);
  assert.equal(harHostPageNote(summary),
    'Page origin https://192.0.2.20, from the first recorded document request, has no registrable domain, so hosts are not compared by domain.');
  assert.deepEqual(summary.groups.map((group) => [group.label, harHostDomainLabel(group)]),
    [['192.0.2.20', 'No registrable domain'], ['example.test', 'Page domain unknown']]);
});

test('an unknown page domain leaves party unclassified, and groups are bounded', () => {
  const unknown = summariseHarHosts([entry(1, null), entry(2, null)]);
  assert.equal(unknown.pageDomain, null);
  assert.deepEqual(unknown.groups, []);
  const many = summariseHarHosts(Array.from({ length: MAX_HAR_HOST_GROUPS + 5 }, (_, index) =>
    entry(index + 1, `https://host-${index}.example`)));
  assert.equal(many.groups.length, MAX_HAR_HOST_GROUPS);
  assert.equal(many.omittedGroups, 5);
  assert.equal(many.groups[0]?.samePageDomain, null, 'no document or HTML response identifies the page');
});

test('CLI intake lists the same hosts without query strings or request content', async () => {
  let output = '', errors = '';
  const code = await runCli(['intake', 'har', 'selected.har'], {
    readBinaryArtifactInput: async () => Buffer.from(selectedHarFixture()), now: () => '2026-09-20T00:05:00.000Z',
    stdout: { write(value: string) { output += value; } }, stderr: { write(value: string) { errors += value; } },
    runUnifiedLookup: async () => { throw new Error('No collection'); },
  });
  assert.equal(code, 0, errors);
  assert.match(output, /^Hosts contacted\n {2}Page domain request\.example, from the first recorded document request\.$/mu);
  assert.match(output, /^ {2}request\.example · page domain · 1 request · 1 write method · 0 failures$/mu);
  assert.match(output, /^ {2}later\.example · other domain · 1 request · 0 write methods · 1 failure$/mu);
  assert.doesNotMatch(output, /private/u);
});

test('an analyst may select a recorded origin as the page only when no document request was recorded', () => {
  const entries = [
    entry(1, 'https://api.other.test', { resourceType: 'fetch', mimeCategory: 'html' }),
    entry(2, 'https://portal.example.test', { method: 'POST', resourceType: 'fetch' }),
  ];
  assert.deepEqual(harRecordedOrigins(entries), ['https://api.other.test', 'https://portal.example.test']);
  const selected = summariseHarHosts(entries, { selectedPageOrigin: 'https://portal.example.test' });
  assert.deepEqual([selected.pageDomain, selected.pageEvidence, selected.otherDomainWriteMethods], ['example.test', 'analyst_selected', 0]);
  assert.equal(harHostPageNote(selected),
    'Page domain example.test, selected by you because the archive does not record a document request.');
  // An origin the archive did not record is ignored, and a recorded document request is never replaced.
  assert.equal(summariseHarHosts(entries, { selectedPageOrigin: 'https://elsewhere.test' }).pageEvidence, null);
  const documented = [entry(1, 'https://www.example.test', { resourceType: 'document' }), ...entries.map((item) => ({ ...item, sequence: item.sequence + 1 }))];
  assert.equal(summariseHarHosts(documented, { selectedPageOrigin: 'https://api.other.test' }).pageEvidence, 'document');
});

test('CLI intake applies a page origin selection to the terminal host summary only', async () => {
  const har = new TextEncoder().encode(JSON.stringify({ log: { version: '1.2', entries: [
    { startedDateTime: '2026-09-20T00:00:00Z', time: 1, request: { method: 'GET', url: 'https://api.other.test/a' }, response: { status: 401, content: { mimeType: 'text/html' } }, timings: {}, _resourceType: 'fetch' },
    { startedDateTime: '2026-09-20T00:00:01Z', time: 1, request: { method: 'POST', url: 'https://portal.example.test/b' }, response: { status: 200, content: { mimeType: 'application/json' } }, timings: {}, _resourceType: 'fetch' },
  ] } }));
  const run = async (args: string[]) => {
    let stdout = '', stderr = '';
    const code = await runCli(['intake', 'har', 'selected.har', ...args], {
      readBinaryArtifactInput: async () => Buffer.from(har), now: () => '2026-09-20T00:05:00.000Z',
      stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } },
      runUnifiedLookup: async () => { throw new Error('No collection'); },
    });
    return { code, stdout, stderr };
  };
  const unselected = await run([]);
  assert.match(unselected.stdout, /No document request identifies the page/u);
  const selected = await run(['--page-origin', 'https://portal.example.test']);
  assert.equal(selected.code, 0, selected.stderr);
  assert.match(selected.stdout, /^ {2}Page domain example\.test, selected by you because the archive does not record a document request\.$/mu);
  for (const [args, message] of [
    [['--page-origin', 'https://elsewhere.test'], /recorded in the archive/u],
    [['--page-origin', 'https://portal.example.test', '--json'], /terminal host summary/u],
  ] as const) {
    const refused = await run([...args]);
    assert.equal(refused.code, 2);
    assert.equal(refused.stdout, '');
    assert.match(refused.stderr, message);
  }
});


const AT = '2026-09-01T00:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(AT) + seconds * 1000).toISOString();
function harEntry(url: string, status: number, seconds: number | null, extra: Record<string, unknown> = {}, response: Record<string, unknown> = {}) {
  return { ...(seconds === null ? {} : { startedDateTime: at(seconds) }), time: 10, request: { method: 'GET', url, headers: [] },
    response: { status, headers: [{ name: 'Location', value: 'https://header-only.example/private-header-path' }], content: { mimeType: 'text/html' }, redirectURL: '', ...response },
    timings: {}, ...extra };
}
const harBytes = (entries: readonly unknown[]) => new TextEncoder().encode(JSON.stringify({ log: { version: '1.2', entries } }));
async function workerRead(entries: readonly unknown[]) {
  const response = await runMessageIntakeOperation({ kind: 'har', file: new Blob([harBytes(entries)]), reviewedAt: AT });
  assert.equal(response.kind, 'review');
  return response as Extract<typeof response, { kind: 'review' }>;
}

test('a declared redirect keeps its source request, status and destination origin, and names one strictly later exact request', async () => {
  const entries = [
    harEntry('https://start.example/sign-in?session=PRIVATE-QUERY', 302, 0, { pageref: 'page_1' }, { redirectURL: '/next/PRIVATE-PATH?token=PRIVATE-TOKEN#frag' }),
    harEntry('https://start.example/asset.js', 200, 1, { pageref: 'page_1' }),
    harEntry('https://start.example/next/PRIVATE-PATH?token=PRIVATE-TOKEN', 200, 2, { pageref: 'page_1' }),
  ];
  const response = await workerRead(entries);
  assert.deepEqual(response.harRedirects, { declarations: [{ sequence: 1, status: 302, destinationOrigin: 'https://start.example', laterMatch: 'later_exact_request', laterSequence: 3 }], omitted: 0, unreadable: 0 });
  // What the worker posts carries no path, query, fragment, page reference or header value.
  const posted = JSON.stringify(response);
  for (const value of ['PRIVATE-PATH', 'PRIVATE-TOKEN', 'PRIVATE-QUERY', 'frag', 'page_1', 'header-only', 'private-header-path']) assert.ok(!posted.includes(value), value);
  // The versioned report, which is downloaded and saved in a Case, is unchanged by the projection.
  const plain = await reviewSelectedInput(harBytes(entries), 'har', AT);
  assert.deepEqual(response.result, plain);
  assert.ok(!JSON.stringify(plain.report).includes('redirect'));
  assert.equal(readHarRedirectProjection(response.harRedirects)?.declarations.length, 1);
});

test('only recognised statuses with a readable credential-free HTTP(S) destination are declarations', async () => {
  const response = await workerRead([
    harEntry('https://start.example/a', 302, 0, {}, { redirectURL: 'https://user:secret@dest.example/' }),
    harEntry('https://start.example/b', 301, 1, {}, { redirectURL: 'javascript:alert(1)' }),
    harEntry('https://start.example/c', 307, 2, {}, { redirectURL: 'https://dest.example/\u0007' }),
    harEntry('https://start.example/d', 303, 3, {}, { redirectURL: 42 }),
    harEntry('https://start.example/e', 200, 4, {}, { redirectURL: 'https://dest.example/' }),
    harEntry('https://start.example/f', 304, 5, {}, { redirectURL: 'https://dest.example/' }),
    // An empty redirectURL records that no destination was reported, and raw headers are never read instead.
    harEntry('https://start.example/g', 308, 6),
    harEntry('https://start.example/h', 308, 7, {}, { redirectURL: '//other.example/x' }),
  ]);
  assert.deepEqual(response.harRedirects, { declarations: [{ sequence: 8, status: 308, destinationOrigin: 'https://other.example', laterMatch: 'not_established', laterSequence: null }], omitted: 0, unreadable: 4 });
});

test('a later candidate needs a strictly later dated exact URL, no conflicting page reference and no ambiguity', async () => {
  const redirect = (seconds: number | null, extra: Record<string, unknown> = {}) => harEntry('https://start.example/go', 302, seconds, extra, { redirectURL: 'https://dest.example/landing' });
  const cases: [string, unknown[], string][] = [
    ['shared origin only', [redirect(0), harEntry('https://dest.example/other', 200, 1)], 'not_established'],
    ['tied time', [redirect(0), harEntry('https://dest.example/landing', 200, 0)], 'not_established'],
    ['undated candidate', [redirect(0), harEntry('https://dest.example/landing', 200, null)], 'not_established'],
    ['undated redirect', [redirect(null), harEntry('https://dest.example/landing', 200, 1)], 'not_established'],
    ['earlier request', [harEntry('https://dest.example/landing', 200, 0), redirect(1)], 'not_established'],
    ['conflicting page', [redirect(0, { pageref: 'page_1' }), harEntry('https://dest.example/landing', 200, 1, { pageref: 'page_2' })], 'not_established'],
    ['unreadable source page', [redirect(0, { pageref: 12 }), harEntry('https://dest.example/landing', 200, 1)], 'not_established'],
    ['unreadable later page', [redirect(0), harEntry('https://dest.example/landing', 200, 1, { pageref: 'p'.repeat(301) })], 'not_established'],
    ['duplicate', [redirect(0), harEntry('https://dest.example/landing', 200, 1), harEntry('https://dest.example/landing', 200, 2)], 'ambiguous'],
    ['one candidate', [redirect(0), harEntry('https://dest.example/landing', 200, 1, { pageref: 'page_9' })], 'later_exact_request'],
  ];
  for (const [name, entries, expected] of cases) {
    const declaration = (await workerRead(entries)).harRedirects!.declarations[0]!;
    assert.equal(declaration.laterMatch, expected, name);
    assert.equal(declaration.destinationOrigin, 'https://dest.example', name);
  }
});

test('an unreadable request URL cannot resolve a relative destination, but does not hide an absolute declaration', async () => {
  const response = await workerRead([
    harEntry('not a URL', 302, 0, {}, { redirectURL: 'https://dest.example/landing' }),
    harEntry('not a URL', 302, 1, {}, { redirectURL: '/another' }),
    harEntry('https://dest.example/landing', 200, 2),
  ]);
  assert.deepEqual(response.harRedirects, { declarations: [{
    sequence: 1, status: 302, destinationOrigin: 'https://dest.example', laterMatch: 'later_exact_request', laterSequence: 3,
  }], omitted: 0, unreadable: 1 });
});

test('the redirect preview is capped before matching and discloses omissions; other inputs and the CLI get no projection', async () => {
  const entries = Array.from({ length: MAX_HAR_REDIRECT_DECLARATIONS + 3 }, (_, index) =>
    harEntry(`https://start.example/${index}`, 302, index, {}, { redirectURL: `https://dest.example/${index}` }));
  const capped = (await workerRead(entries)).harRedirects!;
  assert.deepEqual([capped.declarations.length, capped.omitted], [MAX_HAR_REDIRECT_DECLARATIONS, 3]);
  const text = await runMessageIntakeOperation({ kind: 'text', file: new Blob(['https://dest.example/x']), reviewedAt: AT });
  assert.ok(text.kind === 'review' && !('harRedirects' in text));
  // A malformed projection is rejected rather than shown.
  for (const value of [{ declarations: [{ sequence: 1, status: 200, destinationOrigin: 'https://dest.example', laterMatch: 'not_established', laterSequence: null }], omitted: 0, unreadable: 0 },
    { declarations: [{ sequence: 1, status: 302, destinationOrigin: 'https://dest.example/path', laterMatch: 'not_established', laterSequence: null }], omitted: 0, unreadable: 0 }]) {
    assert.equal(readHarRedirectProjection(value), null);
  }
  for (const format of [[], ['--json']]) {
    let stdout = '', stderr = '';
    const code = await runCli(['intake', 'har', 'archive.har', ...format], {
      readBinaryArtifactInput: async () => Buffer.from(harBytes([harEntry('https://start.example/go', 302, 0, {}, { redirectURL: 'https://dest.example/PRIVATE-CLI' })])),
      stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } }, now: () => AT,
      runUnifiedLookup: async () => { throw new Error('No collection'); },
    });
    assert.equal(code, 0, stderr);
    assert.ok(stdout.length > 0 && !stdout.includes('PRIVATE-CLI') && !stdout.includes('dest.example') && !/Declared redirect|redirectURL|harRedirects/u.test(stdout), format.join(' '));
  }
});

test('a host group filter key is the summary group identity, not a suffix or a displayed origin', () => {
  const summary = summariseHarHosts([entry(1, 'https://www.portal.example'), entry(2, 'https://cdn.portal.example'), entry(3, 'https://portal.example.net'), entry(4, 'https://192.0.2.10')]);
  // portal.example.net belongs to example.net, so a label suffix never joins it to portal.example.
  assert.deepEqual(summary.groups.map(group => group.label).sort(), ['192.0.2.10', 'example.net', 'portal.example']);
  assert.deepEqual(['https://www.portal.example', 'https://cdn.portal.example', 'https://portal.example.net', 'https://192.0.2.10', null].map(harHostGroupKey),
    ['portal.example', 'portal.example', 'example.net', '192.0.2.10', null]);
});

test('the record focus criteria are the summary\'s own failure and write-method counts', () => {
  const entries = [
    entry(1, 'https://www.portal.example', { status: null, reportedFailure: true }),
    entry(2, 'https://www.portal.example', { status: null }),
    entry(3, 'https://cdn.portal.example', { status: 404 }),
    entry(4, 'https://cdn.portal.example', { method: 'POST', status: null }),
    entry(5, 'https://api.other.example', { method: 'DELETE', status: 503 }),
    entry(6, 'https://api.other.example', { method: 'GET', status: 302 }),
    entry(7, null, { method: 'PUT', reportedFailure: true }),
  ];
  // A reported failure without a status counts; a missing status alone is neither a failure nor a success.
  assert.deepEqual(entries.filter(harEntryReportsFailure).map(item => item.sequence), [1, 3, 5, 7]);
  assert.deepEqual(entries.filter(harEntryUsesWriteMethod).map(item => item.sequence), [4, 5, 7]);
  const summary = summariseHarHosts(entries);
  const withOrigin = entries.filter(item => item.origin !== null);
  assert.equal(summary.groups.reduce((sum, group) => sum + group.failures, 0), withOrigin.filter(harEntryReportsFailure).length);
  assert.equal(summary.groups.reduce((sum, group) => sum + group.writeMethods, 0), withOrigin.filter(harEntryUsesWriteMethod).length);
  assert.equal(summary.requestsWithoutOrigin, 1);
});

test('group identity is resolved once per distinct origin without changing grouping, order or unreadable counts', () => {
  // Repeated exact origins, two origins sharing a registrable domain, an IP literal and an origin with no readable host.
  const entries = Array.from({ length: 300 }, (_, index) => entry(index + 1, ['https://www.portal.example', 'https://cdn.portal.example',
    'https://portal.example.net', 'https://192.0.2.10', 'not an origin'][index % 5]!, { method: index % 7 ? 'GET' : 'POST', status: index % 11 ? 200 : 500 }));
  const summary = summariseHarHosts(entries);
  assert.deepEqual(summary.groups.map(group => [group.label, group.requests, group.writeMethods, group.failures, group.origins.map(origin => [origin.origin, origin.requests])]), [
    ['portal.example', 120, entries.filter((item, index) => index % 5 < 2 && harEntryUsesWriteMethod(item)).length,
      entries.filter((item, index) => index % 5 < 2 && harEntryReportsFailure(item)).length, [['https://cdn.portal.example', 60], ['https://www.portal.example', 60]]],
    ['192.0.2.10', 60, entries.filter((item, index) => index % 5 === 3 && harEntryUsesWriteMethod(item)).length,
      entries.filter((item, index) => index % 5 === 3 && harEntryReportsFailure(item)).length, [['https://192.0.2.10', 60]]],
    ['example.net', 60, entries.filter((item, index) => index % 5 === 2 && harEntryUsesWriteMethod(item)).length,
      entries.filter((item, index) => index % 5 === 2 && harEntryReportsFailure(item)).length, [['https://portal.example.net', 60]]],
  ]);
  assert.equal(summary.requestsWithoutOrigin, 60);
});
