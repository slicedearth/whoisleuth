import assert from 'node:assert/strict';
import test from 'node:test';

import { canonicalRegistrableDomain } from '../packages/analysis/registrable-domain.mts';
import { allowanceBreadth, hostedTenantScope } from '../packages/investigation/hosted-tenant-scope.mts';

test('registration, service and tenant identities stay separate for each hosted case', () => {
  const tenant = hostedTenantScope({ registrableDomain: 'herokuapp.com', observedHostname: 'login.example-tenant.herokuapp.com' });
  assert.deepEqual(tenant && { ...tenant }, {
    registrableDomain: 'herokuapp.com', observedHostname: 'login.example-tenant.herokuapp.com', state: 'tenant_namespace',
    platformSuffix: 'herokuapp.com', tenantNamespace: 'example-tenant.herokuapp.com', reportingPlatform: null, aliasTarget: null,
    aliasSuffixes: [], sources: ['public_suffix_private_section'],
  });
  // The general rule is unchanged: registration identity still follows the ICANN section.
  assert.equal(canonicalRegistrableDomain('login.example-tenant.herokuapp.com'), 'herokuapp.com');
  assert.equal(hostedTenantScope({ registrableDomain: 'herokuapp.com', observedHostname: 'herokuapp.com' })?.state, 'platform_suffix');
  const storefront = hostedTenantScope({ registrableDomain: 'myshopify.com', observedHostname: 'example-shop.myshopify.com' });
  assert.deepEqual(storefront?.sources, ['public_suffix_private_section', 'reviewed_platform_route']);
  assert.equal(storefront?.reportingPlatform, 'Shopify storefront');
  const custom = hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'shop.example.com', aliasTargets: ['example.net', 'example-tenant.herokuapp.com.'] });
  assert.equal(custom?.state, 'custom_domain_indirect');
  assert.equal(custom?.aliasTarget, 'example-tenant.herokuapp.com');
  assert.equal(custom?.tenantNamespace, null);
  assert.equal(hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'www.example.com', aliasTargets: ['cdn.example.net'] })?.state, 'unknown');
});

test('malformed, mismatched and oversized hint inputs produce no hint instead of a guess', () => {
  assert.equal(hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'other.example' }), null);
  assert.equal(hostedTenantScope({ registrableDomain: 'Example.com', observedHostname: 'example.com' }), null);
  assert.equal(hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'bad host.example.com' }), null);
  const many = Array.from({ length: 16 }, (_, index) => `alias-${index}.example.net`);
  // Only the first bounded alias targets are read.
  assert.equal(hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'www.example.com', aliasTargets: [...many, 'late.herokuapp.com'] })?.state, 'unknown');
});

test('allowance breadth follows the registrable-domain matching rule, not suffix equality', () => {
  // A real broad suffix: the entry is the registrable domain of every tenant beneath it.
  assert.deepEqual(allowanceBreadth('herokuapp.com'), { kind: 'covers_tenants', entry: 'herokuapp.com', suffixes: ['herokuapp.com'] });
  assert.equal(canonicalRegistrableDomain('tenant.herokuapp.com'), 'herokuapp.com');
  // A nested private suffix: tenants beneath it are compared as amazonaws.com, so this exact entry matches none of them.
  assert.deepEqual(allowanceBreadth('s3.amazonaws.com'), { kind: 'nested_suffix_unmatched', entry: 's3.amazonaws.com', registrableDomain: 'amazonaws.com' });
  assert.equal(canonicalRegistrableDomain('tenant.s3.amazonaws.com'), 'amazonaws.com');
  assert.equal(allowanceBreadth('example-tenant.herokuapp.com'), null);
  assert.equal(allowanceBreadth('example.com'), null);
  assert.equal(allowanceBreadth('not a host'), null);
});

test('alias targets are read as a set: order never picks a provider and disagreeing suffixes name none', () => {
  const targets = ['first-tenant.herokuapp.com', 'second-tenant.github.io'];
  const forward = hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'shop.example.com', aliasTargets: targets });
  const reversed = hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'shop.example.com', aliasTargets: [...targets].reverse() });
  assert.deepEqual(forward && { ...forward }, reversed && { ...reversed });
  assert.equal(forward?.state, 'indirect_conflicting');
  assert.equal(forward?.platformSuffix, null);
  assert.equal(forward?.aliasTarget, null);
  assert.deepEqual(forward?.aliasSuffixes, ['github.io', 'herokuapp.com']);
  // Several targets under one suffix agree, and the reported target is chosen independently of order.
  const same = ['b-tenant.herokuapp.com', 'a-tenant.herokuapp.com'];
  const agree = hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'shop.example.com', aliasTargets: same });
  assert.equal(agree?.state, 'custom_domain_indirect');
  assert.equal(agree?.aliasTarget, hostedTenantScope({ registrableDomain: 'example.com', observedHostname: 'shop.example.com', aliasTargets: [...same].reverse() })?.aliasTarget);
});
