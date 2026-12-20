import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';

test('Fast registration avoids the website reader and a later Deep observation can load it', async t => {
  let loaded = false;
  const hook = registerHooks({
    load(url, context, next) {
      if (url.endsWith('/website-enrichment.mts')) loaded = true;
      return next(url, context);
    },
  });
  t.after(() => hook.deregister());

  const { runUnifiedLookup } = await import('../lib/lookup.mts');
  const { classifyQuery } = await import('../lib/classify.mts');
  const featurePolicy = networkFeaturePolicy({
    WHOISLEUTH_DISABLE_DNS_INTELLIGENCE: '1',
    WHOISLEUTH_DISABLE_WEBSITE_PROBE: '1',
    WHOISLEUTH_DISABLE_TLS_INTELLIGENCE: '1',
  });
  const result = await runUnifiedLookup(classifyQuery('example.test'), {
    fast: true, featurePolicy, fetchRdapRecord: async () => null, buildWhoisChain: async () => [],
  });
  assert.equal(result.availability?.state, 'unknown');
  assert.equal(loaded, false);

  const { checkDomainAvailability } = await import('../lib/domain-availability.mts');
  const deep = await checkDomainAvailability('example.test', {
    featurePolicy, whoisChain: null,
    rdapRecord: { upstreamStatus: 200, parsed: { domain: 'EXAMPLE.TEST', nameservers: [], statuses: [] } },
  });
  assert.equal(deep.state, 'registered');
  assert.equal(loaded, true);
});
