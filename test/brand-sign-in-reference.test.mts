import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSignInReference, readReportedSignIn, readSignInReference, SIGN_IN_COMPARISON_LABELS } from '../packages/workspace/brand-sign-in-reference.mts';
import { MAX_INTAKE_URL_LENGTH } from '../packages/contracts/message-intake.mts';
import { createLinkIntake } from '../packages/investigation/link-intake.mts';

import { checkReturnUri } from '../frontend/src/lib/analysis/return-uri.ts';

const NOW = '2026-09-01T00:00:00.000Z';
const TENANT = '00000000-0000-4000-8000-000000000001';
const OTHER_TENANT = '00000000-0000-4000-8000-000000000002';
const APPLICATION = '00000000-0000-4000-8000-0000000000a1';
const OTHER_APPLICATION = '00000000-0000-4000-8000-0000000000b2';
const request = (tenant: string, query = `client_id=${APPLICATION}&response_type=code`) => `https://login.example/${tenant}/oauth2/v2.0/authorize?${query}`;
/** The real intake path: the reported side reads only the origin and exact URL of the link the intake admitted. */
function admitted(text: string) {
  const intake = createLinkIntake();
  intake.addText(text);
  const { links, targets, rejected } = intake.result();
  const authorisation = links[0]?.authorisation;
  return { link: links[0] ? { origin: links[0].origin, exactUrl: targets[0]!.exactUrl,
    redirectOrigin: authorisation?.redirectOrigin ?? null, duplicateParameters: authorisation?.duplicateParameters ?? [],
    scopes: authorisation?.scopes ?? [], omittedParameters: authorisation?.omittedParameters ?? true,
    ...(targets[0]!.ambiguousSignInFields ? { ambiguousSignInFields: targets[0]!.ambiguousSignInFields } : {}),
    ...(targets[0]!.scopesComplete === undefined ? {} : { scopesComplete: targets[0]!.scopesComplete }) } : null,
  clientId: authorisation?.clientId ?? null, rejected, authorisation };
}
function reportedFrom(url: string, clientId?: string | null) {
  const { link, clientId: intakeClientId } = admitted(url);
  assert.ok(link, 'the intake admits the reported link');
  return readReportedSignIn(link, clientId === undefined ? intakeClientId : clientId);
}
const reference = (overrides: Record<string, unknown> = {}) => readSignInReference({
  market: 'au', origin: 'https://login.example/', tenantId: TENANT.toUpperCase(), applicationId: APPLICATION, reviewedAt: '2026-08-15T00:00:00Z', ...overrides,
}, NOW);

test('an exact origin, tenant and application match is reported only when every stated field agrees', () => {
  const expected = reference();
  assert.deepEqual([expected.market, expected.origin, expected.tenantId], ['AU', 'https://login.example', TENANT]);
  const result = compareSignInReference(expected, reportedFrom(request(TENANT), APPLICATION.toUpperCase()));
  assert.equal(result.state, 'matches');
  assert.deepEqual(result.fields, { origin: 'matched', tenant: 'matched', application: 'matched', returnOrigin: 'not_compared' });
  assert.match(result.limitations.join(' '), /not an authentication, consent or safety verdict/u);
});

test('exact pasted links keep suffix punctuation, while affected prose fields and invalid scope separators do not match', () => {
  const link = request(TENANT, `response_type=code&client_id=${APPLICATION}.`);
  const exact = admitted(link);
  assert.equal(exact.clientId, `${APPLICATION}.`);
  assert.notEqual(compareSignInReference(reference(), reportedFrom(link)).fields.application, 'matched');
  const prose = compareSignInReference(reference(), reportedFrom(`Review this request: ${link}`));
  assert.equal(prose.fields.application, 'not_reported');
  assert.equal(prose.fields.tenant, 'matched');
  const displayScopes = reference({ scopes: 'read write' });
  const malformed = request(TENANT, `client_id=${APPLICATION}&scope=read%09write`);
  const result = compareSignInReference(displayScopes, reportedFrom(malformed));
  assert.equal(result.scopes?.state, 'not_comparable');
  assert.equal(result.fields.application, 'matched');
});

test('the same origin with another application, or only another tenant, is distinguishable from a match and from each other', () => {
  const differentApplication = compareSignInReference(reference(), reportedFrom(request(TENANT), OTHER_APPLICATION));
  assert.deepEqual([differentApplication.state, differentApplication.fields.application], ['different_application', 'different']);
  const differentTenant = compareSignInReference(reference(), reportedFrom(request(OTHER_TENANT), APPLICATION));
  assert.deepEqual([differentTenant.state, differentTenant.fields.tenant, differentTenant.fields.application], ['different_tenant', 'different', 'matched']);
  assert.match(SIGN_IN_COMPARISON_LABELS[differentTenant.state], /different tenant/u);
  const both = compareSignInReference(reference(), reportedFrom(request(OTHER_TENANT), OTHER_APPLICATION));
  assert.equal(both.state, 'different_application', 'a different application is the stronger headline');
  const otherOrigin = compareSignInReference(reference(), reportedFrom(`https://login.example.net/${TENANT}/oauth2/authorize`, APPLICATION));
  assert.equal(otherOrigin.state, 'different_origin');
});

test('missing, placeholder or unchecked identifiers stay unknown rather than matching', () => {
  const placeholder = compareSignInReference(reference(), reportedFrom(request('common'), APPLICATION));
  assert.deepEqual([placeholder.state, placeholder.fields.tenant, placeholder.reported.tenantPlaceholder], ['not_established', 'not_reported', true]);
  assert.match(placeholder.limitations.join(' '), /multi-tenant routing name/u);
  const noClient = compareSignInReference(reference(), reportedFrom(request(TENANT), null));
  assert.deepEqual([noClient.state, noClient.fields.application], ['application_not_established', 'not_reported']);
  const unchecked = compareSignInReference(reference({ applicationId: '' }), reportedFrom(request(TENANT), APPLICATION));
  assert.deepEqual([unchecked.state, unchecked.fields.application], ['application_not_established', 'not_in_reference']);
  const insecure = compareSignInReference(reference(), reportedFrom(`http://login.example/${TENANT}/oauth2/authorize`, APPLICATION));
  assert.deepEqual([insecure.state, insecure.fields.origin], ['not_established', 'not_reported']);
  const originOnly = compareSignInReference(reference({ tenantId: null, applicationId: null }), reportedFrom('https://login.example/authorize', null));
  assert.deepEqual([originOnly.state, originOnly.fields.tenant, originOnly.fields.application], ['application_not_established', 'not_compared', 'not_compared']);
  assert.match(SIGN_IN_COMPARISON_LABELS[originOnly.state], /application not established/u);
});

test('a long link the intake admitted keeps its reported origin and tenant', () => {
  const padding = 'x'.repeat(4096);
  const long = request(TENANT, `client_id=${APPLICATION}&response_type=code&state=${padding}`);
  assert.ok(long.length > 2048 && long.length <= MAX_INTAKE_URL_LENGTH);
  const reported = reportedFrom(long);
  assert.deepEqual([reported.origin, reported.tenantId, reported.applicationId], ['https://login.example', TENANT, APPLICATION]);
  assert.equal(compareSignInReference(reference(), reported).state, 'matches');
});

test('an admitted link whose canonical form grows past the input bound is still compared from its admitted origin and tenant', () => {
  // Each "é" is one input character and six canonical characters, so 1,500 of them expand the link by 7,500 characters.
  const expanding = (tenantPath: string, client = APPLICATION) => request(tenantPath, `client_id=${client}&response_type=code&state=${'\u00e9'.repeat(1500)}`);
  const raw = expanding(TENANT);
  const { link } = admitted(raw);
  assert.ok(link);
  assert.ok(raw.length <= MAX_INTAKE_URL_LENGTH && link.exactUrl.length > MAX_INTAKE_URL_LENGTH, `${raw.length} -> ${link.exactUrl.length}`);
  const matched = compareSignInReference(reference(), reportedFrom(raw));
  assert.deepEqual([matched.state, matched.fields], ['matches', { origin: 'matched', tenant: 'matched', application: 'matched', returnOrigin: 'not_compared' }]);
  assert.deepEqual([matched.reported.origin, matched.reported.tenantId], ['https://login.example', TENANT]);
  const otherTenant = compareSignInReference(reference(), reportedFrom(expanding(OTHER_TENANT)));
  assert.deepEqual([otherTenant.state, otherTenant.fields.tenant], ['different_tenant', 'different']);
  const otherApplication = compareSignInReference(reference(), reportedFrom(expanding(TENANT, OTHER_APPLICATION)));
  assert.deepEqual([otherApplication.state, otherApplication.fields.application], ['different_application', 'different']);
  const noApplication = compareSignInReference(reference(), reportedFrom(expanding(TENANT), null));
  assert.deepEqual([noApplication.state, noApplication.fields.application], ['application_not_established', 'not_reported']);
});

test('a link over the input bound is still rejected by the intake, and a projection that is not an admitted origin states nothing', () => {
  const overLimit = request(TENANT, `client_id=${APPLICATION}&state=${'x'.repeat(MAX_INTAKE_URL_LENGTH)}`);
  const rejected = admitted(overLimit);
  assert.deepEqual([rejected.link, rejected.rejected], [null, 1]);
  const exactUrl = request(TENANT);
  for (const origin of ['https://login.example/', 'https://login.example:8443', 'http://login.example', 'https://login.example.net', 'https://user@login.example']) {
    const reported = readReportedSignIn({ origin, exactUrl }, APPLICATION);
    assert.deepEqual([reported.origin, reported.tenantId], [null, null], origin);
  }
});

test('the reference is validated on its own and never learns values from the reported request', () => {
  for (const [overrides, pattern] of [
    [{ origin: 'http://login.example' }, /HTTPS/u], [{ origin: 'https://login.example:8443' }, /port/u],
    [{ reviewedAt: '2026-10-01T00:00:00Z' }, /future/u], [{ reviewedAt: '' }, /reviewed/u],
    [{ tenantId: 'organizations' }, /specific tenant/u], [{ applicationId: 'bad id!' }, /application ID/u], [{ market: 'Australia' }, /market/u],
  ] as const) assert.throws(() => reference(overrides), pattern, JSON.stringify(overrides));
  const expected = reference({ tenantId: null, applicationId: null });
  const before = JSON.stringify(expected);
  const result = compareSignInReference(expected, reportedFrom(request(TENANT), APPLICATION));
  assert.equal(JSON.stringify(result.reference), before);
  assert.equal(result.reference.tenantId, null);
  assert.equal(result.reference.applicationId, null);
  assert.equal(result.state, 'application_not_established');
  assert.ok(Object.isFrozen(expected));
});

test('an optional expected return origin is compared with the admitted redirect_uri origin only', () => {
  const withReturn = (query: string) => request(TENANT, `client_id=${APPLICATION}&response_type=code${query}`);
  const callback = '&redirect_uri=https%3A%2F%2Fapp.example%2Fcallback%3Fnext%3D%2Fhome';
  // Without an expectation nothing changes: no field, no headline change, no extra limitation.
  const plain = compareSignInReference(reference(), reportedFrom(withReturn(callback)));
  const before = compareSignInReference(reference(), reportedFrom(request(TENANT)));
  assert.deepEqual([plain.state, plain.fields.returnOrigin, plain.limitations], [before.state, 'not_compared', before.limitations]);
  assert.equal(plain.reference.returnOrigin, null);

  const expected = reference({ returnOrigin: 'https://app.example/' });
  const matched = compareSignInReference(expected, reportedFrom(withReturn(callback)));
  assert.deepEqual([matched.state, matched.fields.returnOrigin, matched.reported.returnOrigin], ['matches', 'matched', 'https://app.example']);
  assert.match(matched.limitations.join(' '), /not redirect-URI validation/u);
  const different = compareSignInReference(expected, reportedFrom(withReturn('&redirect_uri=https%3A%2F%2Fapp.example.net%2Fcallback')));
  assert.deepEqual([different.state, different.fields.returnOrigin], ['different_return_origin', 'different']);
  assert.match(SIGN_IN_COMPARISON_LABELS[different.state], /different return origin/u);
  const missing = compareSignInReference(expected, reportedFrom(withReturn('')));
  assert.deepEqual([missing.state, missing.fields.returnOrigin], ['return_origin_not_established', 'not_reported']);
  // A repeated redirect_uri never matches, even when both copies name the expected origin.
  const duplicated = compareSignInReference(expected, reportedFrom(withReturn(`${callback}${callback}`)));
  assert.deepEqual([duplicated.state, duplicated.fields.returnOrigin, duplicated.reported.returnOriginDuplicated], ['return_origin_not_established', 'not_reported', true]);
  assert.match(duplicated.limitations.join(' '), /repeats redirect_uri/u);
  // A return origin only qualifies a match; it never upgrades or replaces a stronger result.
  const otherApplication = compareSignInReference(expected, reportedFrom(withReturn(callback), OTHER_APPLICATION));
  assert.equal(otherApplication.state, 'different_application');
  const noApplication = compareSignInReference(reference({ applicationId: null, returnOrigin: 'https://app.example' }), reportedFrom(withReturn(callback)));
  assert.equal(noApplication.state, 'application_not_established');
});

test('the expected return origin must be an origin, and a projection that is not one states nothing', () => {
  assert.equal(reference({ returnOrigin: 'http://localhost:8400' }).returnOrigin, 'http://localhost:8400');
  for (const returnOrigin of ['https://app.example/callback', 'https://app.example/?next=1', 'https://user@app.example', 'ftp://app.example', 'app.example']) {
    assert.throws(() => reference({ returnOrigin }), /return origin only/u, returnOrigin);
  }
  const exactUrl = request(TENANT);
  for (const redirectOrigin of ['https://app.example/callback', 'not a url', 'javascript:alert(1)']) {
    assert.equal(readReportedSignIn({ origin: 'https://login.example', exactUrl, redirectOrigin }, APPLICATION).returnOrigin, null, redirectOrigin);
  }
});

test('optional expected scopes are compared as exact tokens beside the headline, and incomplete declarations are not comparable', () => {
  const withScope = (scope: string) => request(TENANT, `client_id=${APPLICATION}&response_type=code${scope}`);
  const plain = compareSignInReference(reference(), reportedFrom(withScope('&scope=openid%20profile')));
  assert.equal(plain.scopes, null, 'nothing is compared without an expectation');
  const expected = reference({ scopes: 'openid profile mail.read' });
  assert.deepEqual(expected.scopes, ['openid', 'profile', 'mail.read']);
  const compared = compareSignInReference(expected, reportedFrom(withScope('&scope=openid%20profile%20Mail.Read%20offline_access')));
  // Tokens are case-sensitive and shorthand is not expanded; the headline is unchanged by scopes.
  assert.deepEqual([compared.state, compared.scopes?.state, compared.scopes?.additional, compared.scopes?.notStated],
    ['matches', 'compared', ['Mail.Read', 'offline_access'], ['mail.read']]);
  assert.match(compared.limitations.join(' '), /exact, case-sensitive tokens.*do not show what was granted/u);
  const same = compareSignInReference(reference({ scopes: 'profile openid' }), reportedFrom(withScope('&scope=openid+profile')));
  assert.deepEqual([same.scopes?.additional, same.scopes?.notStated], [[], []]);
  const clipped = Array.from({ length: 65 }, (_, index) => `scope.${index}`).join('%20');
  for (const [query, issue] of [
    ['', 'none_retained'], ['&scope=', 'none_retained'], ['&scope=openid&scope=profile', 'repeated'],
    [`&scope=${clipped}`, 'incomplete'], ['&scope=openid%20%3Cbad%3E', 'incomplete'],
  ] as const) {
    const result = compareSignInReference(expected, reportedFrom(withScope(query)));
    assert.deepEqual([result.scopes?.state, result.scopes?.issue, result.scopes?.additional, result.scopes?.notStated], ['not_comparable', issue, [], []], query);
    assert.equal(result.state, 'matches', 'an incomparable scope declaration never changes the headline');
  }
  for (const scopes of ['open id!', 'a'.repeat(161), Array.from({ length: 65 }, (_, index) => `s${index}`).join(' ')]) {
    assert.throws(() => reference({ scopes }), /expected scopes/u, scopes.slice(0, 20));
  }
});

test('a complete scope declaration is compared even when an unrelated authorisation parameter was omitted', () => {
  const expected = reference({ scopes: 'openid profile' });
  const withQuery = (query: string) => request(TENANT, `client_id=${APPLICATION}&scope=openid%20profile${query}`);
  for (const query of ['&response_type=code&prompt=unsupported_value', '&response_type=code&redirect_uri=not-a-url', '&response_type=code%20unsupported']) {
    const { authorisation } = admitted(withQuery(query));
    // The retained review still records the omission; only the scope list itself decides whether scopes are compared.
    assert.equal(authorisation?.omittedParameters, true, query);
    const result = compareSignInReference(expected, reportedFrom(withQuery(query)));
    assert.deepEqual([result.scopes?.state, result.scopes?.issue, result.scopes?.additional, result.scopes?.notStated], ['compared', null, [], []], query);
  }
  // Missing, repeated, clipped and unreadable scope lists stay not comparable beside an unrelated omission.
  const clipped = Array.from({ length: 65 }, (_, index) => `scope.${index}`).join('%20');
  for (const [query, issue] of [
    ['&prompt=unsupported_value', 'none_retained'], ['&scope=&prompt=unsupported_value', 'none_retained'],
    ['&scope=openid&scope=profile&prompt=unsupported_value', 'repeated'],
    [`&scope=${clipped}&prompt=unsupported_value`, 'incomplete'], ['&scope=openid%20%3Cbad%3E&prompt=unsupported_value', 'incomplete'],
  ] as const) {
    const result = compareSignInReference(expected, reportedFrom(request(TENANT, `client_id=${APPLICATION}&response_type=code${query}`)));
    assert.deepEqual([result.scopes?.state, result.scopes?.issue], ['not_comparable', issue], query);
    assert.equal(result.state, 'matches', 'the headline is unchanged');
  }
  // A caller without the transient scope completeness keeps the stricter rule.
  const { link } = admitted(withQuery('&response_type=code&prompt=unsupported_value'));
  const { scopesComplete: _transient, ...withoutTransient } = link!;
  assert.equal(readReportedSignIn(withoutTransient, APPLICATION).scopeIssue, 'incomplete');
  // Scope completeness is transient: it is never part of the retained intake report.
  const intake = createLinkIntake();
  intake.addText(withQuery('&response_type=code&prompt=unsupported_value'));
  const { links, targets } = intake.result();
  assert.equal(targets[0]!.scopesComplete, true);
  assert.ok(!JSON.stringify(links).includes('scopesComplete'));
  assert.deepEqual(Object.keys(links[0]!.authorisation!).sort(), ['clientId', 'duplicateParameters', 'kind', 'omittedParameters', 'prompt', 'redirectOrigin', 'responseTypes', 'scopes']);
});

test('a declaration whose only token is rejected is not comparable and is never read as an absent scope', () => {
  const expected = reference({ scopes: 'openid' });
  for (const scope of ['%3Cbad%3E', 'caf%C3%A9', 'x'.repeat(161)]) {
    const url = request(TENANT, `client_id=${APPLICATION}&response_type=code&scope=${scope}`);
    // The declaration is present, but the intake retained no readable token from it.
    assert.deepEqual(admitted(url).authorisation?.scopes, [], scope);
    const result = compareSignInReference(expected, reportedFrom(url));
    assert.deepEqual([result.state, result.scopes?.state, result.scopes?.issue], ['matches', 'not_comparable', 'none_retained'], scope);
  }
  // The retained intake report is unchanged: it still records the omission and no scope tokens.
  const { authorisation } = admitted(request(TENANT, `client_id=${APPLICATION}&response_type=code&scope=%3Cbad%3E`));
  assert.deepEqual([authorisation?.scopes, authorisation?.omittedParameters], [[], true]);
});

test('the exact return comparison preserves literal components and returns no supplied query values', () => {
  const uri = 'https://app.example/go?a=1&b=2';
  function review(expected: string, duplicate = false) {
    const param = '&redirect_uri=' + encodeURIComponent(uri);
    const { link } = admitted(request(TENANT) + param + (duplicate ? param : ''));
    assert.ok(link);
    return checkReturnUri(expected, { ambiguousSignInFields: [], ...link });
  }
  assert.equal(review(uri), 'Exact match');
  assert.equal(review('https://app.example:443/Go?b=2&a=1'), 'Different: scheme or authority, path, query');
  assert.match(review(uri, true)!, /Not comparable/);
  assert.throws(() => review('https://name@app.example/go'));
});
