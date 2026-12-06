import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSignInReference, readReportedSignIn, readSignInReference, SIGN_IN_COMPARISON_LABELS } from '../packages/workspace/brand-sign-in-reference.mts';
import { MAX_INTAKE_URL_LENGTH } from '../packages/contracts/message-intake.mts';

const NOW = '2026-09-01T00:00:00.000Z';
const TENANT = '00000000-0000-4000-8000-000000000001';
const OTHER_TENANT = '00000000-0000-4000-8000-000000000002';
const APPLICATION = '00000000-0000-4000-8000-0000000000a1';
const OTHER_APPLICATION = '00000000-0000-4000-8000-0000000000b2';
const request = (tenant: string, query = `client_id=${APPLICATION}&response_type=code`) => `https://login.example/${tenant}/oauth2/v2.0/authorize?${query}`;
const reference = (overrides: Record<string, unknown> = {}) => readSignInReference({
  market: 'au', origin: 'https://login.example/', tenantId: TENANT.toUpperCase(), applicationId: APPLICATION, reviewedAt: '2026-08-15T00:00:00Z', ...overrides,
}, NOW);

test('an exact origin, tenant and application match is reported only when every stated field agrees', () => {
  const expected = reference();
  assert.deepEqual([expected.market, expected.origin, expected.tenantId], ['AU', 'https://login.example', TENANT]);
  const result = compareSignInReference(expected, readReportedSignIn(request(TENANT), APPLICATION.toUpperCase()));
  assert.equal(result.state, 'matches');
  assert.deepEqual(result.fields, { origin: 'matched', tenant: 'matched', application: 'matched' });
  assert.match(result.limitations.join(' '), /not an authentication, consent or safety verdict/u);
});

test('the same origin with another application, or only another tenant, is distinguishable from a match and from each other', () => {
  const differentApplication = compareSignInReference(reference(), readReportedSignIn(request(TENANT), OTHER_APPLICATION));
  assert.deepEqual([differentApplication.state, differentApplication.fields.application], ['different_application', 'different']);
  const differentTenant = compareSignInReference(reference(), readReportedSignIn(request(OTHER_TENANT), APPLICATION));
  assert.deepEqual([differentTenant.state, differentTenant.fields.tenant, differentTenant.fields.application], ['different_tenant', 'different', 'matched']);
  assert.match(SIGN_IN_COMPARISON_LABELS[differentTenant.state], /different tenant/u);
  const both = compareSignInReference(reference(), readReportedSignIn(request(OTHER_TENANT), OTHER_APPLICATION));
  assert.equal(both.state, 'different_application', 'a different application is the stronger headline');
  const otherOrigin = compareSignInReference(reference(), readReportedSignIn(`https://login.example.net/${TENANT}/oauth2/authorize`, APPLICATION));
  assert.equal(otherOrigin.state, 'different_origin');
});

test('missing, placeholder or unchecked identifiers stay unknown rather than matching', () => {
  const placeholder = compareSignInReference(reference(), readReportedSignIn(request('common'), APPLICATION));
  assert.deepEqual([placeholder.state, placeholder.fields.tenant, placeholder.reported.tenantPlaceholder], ['not_established', 'not_reported', true]);
  assert.match(placeholder.limitations.join(' '), /multi-tenant routing name/u);
  const noClient = compareSignInReference(reference(), readReportedSignIn(request(TENANT), null));
  assert.deepEqual([noClient.state, noClient.fields.application], ['application_not_established', 'not_reported']);
  const unchecked = compareSignInReference(reference({ applicationId: '' }), readReportedSignIn(request(TENANT), APPLICATION));
  assert.deepEqual([unchecked.state, unchecked.fields.application], ['application_not_established', 'not_in_reference']);
  const insecure = compareSignInReference(reference(), readReportedSignIn(`http://login.example/${TENANT}/oauth2/authorize`, APPLICATION));
  assert.deepEqual([insecure.state, insecure.fields.origin], ['not_established', 'not_reported']);
  const originOnly = compareSignInReference(reference({ tenantId: null, applicationId: null }), readReportedSignIn('https://login.example/authorize', null));
  assert.deepEqual([originOnly.state, originOnly.fields.tenant, originOnly.fields.application], ['application_not_established', 'not_compared', 'not_compared']);
  assert.match(SIGN_IN_COMPARISON_LABELS[originOnly.state], /application not established/u);
});

test('a long link the intake admitted keeps its reported origin and tenant', () => {
  const padding = 'x'.repeat(4096);
  const long = request(TENANT, `client_id=${APPLICATION}&response_type=code&state=${padding}`);
  assert.ok(long.length > 2048 && long.length <= MAX_INTAKE_URL_LENGTH);
  const reported = readReportedSignIn(long, APPLICATION);
  assert.deepEqual([reported.origin, reported.tenantId], ['https://login.example', TENANT]);
  assert.equal(compareSignInReference(reference(), reported).state, 'matches');
  const overLimit = request(TENANT, `client_id=${APPLICATION}&state=${'x'.repeat(MAX_INTAKE_URL_LENGTH)}`);
  assert.deepEqual([readReportedSignIn(overLimit, APPLICATION).origin, readReportedSignIn(overLimit, APPLICATION).tenantId], [null, null]);
});

test('the reference is validated on its own and never learns values from the reported request', () => {
  for (const [overrides, pattern] of [
    [{ origin: 'http://login.example' }, /HTTPS/u], [{ origin: 'https://login.example:8443' }, /port/u],
    [{ reviewedAt: '2026-10-01T00:00:00Z' }, /future/u], [{ reviewedAt: '' }, /reviewed/u],
    [{ tenantId: 'organizations' }, /specific tenant/u], [{ applicationId: 'bad id!' }, /application ID/u], [{ market: 'Australia' }, /market/u],
  ] as const) assert.throws(() => reference(overrides), pattern, JSON.stringify(overrides));
  const expected = reference({ tenantId: null, applicationId: null });
  const before = JSON.stringify(expected);
  const result = compareSignInReference(expected, readReportedSignIn(request(TENANT), APPLICATION));
  assert.equal(JSON.stringify(result.reference), before);
  assert.equal(result.reference.tenantId, null);
  assert.equal(result.reference.applicationId, null);
  assert.equal(result.state, 'application_not_established');
  assert.ok(Object.isFrozen(expected));
});
