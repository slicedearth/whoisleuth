import assert from 'node:assert/strict';
import test from 'node:test';

import { describeHostnameBoundary } from '../packages/analysis/hostname-boundary.mts';
import { canonicalRegistrableDomain } from '../packages/analysis/registrable-domain.mts';
import { INCIDENT_PLATFORMS } from '../packages/cases/platform-reporting-routes.mts';
import { hostedTenantScope } from '../packages/investigation/hosted-tenant-scope.mts';

const read = (hostname: string) => {
  const boundary = describeHostnameBoundary(hostname)!;
  assert.equal(boundary.registrableDomain, canonicalRegistrableDomain(hostname), 'the shared registrable-domain rule decides the boundary');
  return [boundary.registrableDomain, boundary.prefix, boundary.leadingDomain];
};

test('a familiar name in front of the registrable domain is identified as only a prefix', () => {
  assert.deepEqual(read('example.com.signin.example'), ['signin.example', 'example.com', 'example.com']);
  assert.deepEqual(read('accounts.example.com.signin.example'), ['signin.example', 'accounts.example.com', 'accounts.example.com']);
  assert.deepEqual(read('example.com.help.signin.example'), ['signin.example', 'example.com.help', 'example.com'], 'the first name that reads as a domain is the one shown');
  assert.deepEqual(read('example.com-signin.example'), ['com-signin.example', 'example', 'example.com'], 'a hyphen does not hide the boundary');
  assert.deepEqual(read('www.example.co.uk.example.com.au'), ['example.com.au', 'www.example.co.uk', 'www.example.co.uk'], 'endings with several labels stay whole');
});

test('an ordinary subdomain is a prefix without being called another domain', () => {
  assert.deepEqual(read('accounts.example.com'), ['example.com', 'accounts', null]);
  assert.deepEqual(read('mail.accounts.example.co.uk'), ['example.co.uk', 'mail.accounts', null]);
  assert.deepEqual(read('www.com-services.example'), ['com-services.example', 'www', null], 'a lone www is not a familiar name');
  assert.deepEqual(read('example.com'), ['example.com', '', null]);
  assert.deepEqual(read('sign-in.example'), ['sign-in.example', '', null]);
});

test('unknown endings and shared platforms are stated, and unsupported hosts have no boundary', () => {
  assert.equal(describeHostnameBoundary('accounts.example.com')!.listed, true);
  assert.equal(describeHostnameBoundary('accounts.signin.example')!.listed, false, 'a reserved ending has no listed rule');
  assert.equal(describeHostnameBoundary('accounts.example.com')!.platformSuffix, null);
  let shared = 0;
  for (const suffix of INCIDENT_PLATFORMS.flatMap(platform => platform.hosts)) {
    const hostname = `example.com.tenant.${suffix}`, registrableDomain = canonicalRegistrableDomain(hostname)!;
    const boundary = describeHostnameBoundary(hostname)!, scope = hostedTenantScope({ registrableDomain, observedHostname: hostname })!;
    assert.equal(boundary.platformSuffix, scope.platformSuffix, suffix);
    assert.equal(boundary.leadingDomain, 'example.com', suffix);
    if (boundary.platformSuffix) shared += 1;
  }
  assert.ok(shared > 0, 'the reviewed platforms include shared endings');
  for (const hostname of ['localhost', '192.0.2.1', 'co.uk', '', 'bad host.example.com', '[2001:db8::1]']) assert.equal(describeHostnameBoundary(hostname), null, hostname);
});
