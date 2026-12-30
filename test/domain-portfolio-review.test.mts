import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  DOMAIN_PORTFOLIO_INPUT_SCHEMA,
  reviewDomainPortfolio,
} from '../lib/domain-portfolio-review.mts';

const NOW = '2026-08-05T00:00:00.000Z';

describe('domain portfolio review', () => {
  test('counts started days in either direction and includes exactly ninety days', () => {
    const day = 86_400_000;
    for (const [offset, expected] of [[-day - 1, -2], [-day, -1], [-1, -1], [0, 0], [1, 1],
      [day, 1], [day + 1, 2], [90 * day, 90], [90 * day + 1, undefined]] as const) {
      const { renewalQueue } = reviewDomainPortfolio({
        schema: DOMAIN_PORTFOLIO_INPUT_SCHEMA, version: 1, portfolioLabel: 'Renewal schedule',
        assets: [{ domain: 'one.example', criticality: 'standard', registrar: 'Registrar', registrarAccount: 'Primary',
          expiresAt: new Date(Date.parse(NOW) + offset).toISOString(), autoRenew: true, dnsProviders: [], mailProviders: [],
          certificateProviders: [], recoveryDomains: [], reviewedAt: NOW }],
      }, NOW);
      const first = renewalQueue[0];
      assert.equal(first?.daysUntilExpiry, expected);
      if (first) {
        assert.match(first.reasons[0]!, offset < 0 ? /overdue/u : offset > 0 ? /due in/u : /due now/u);
        assert.doesNotMatch(first.reasons[0]!, /\b1 days/u);
      }
    }
  });
  test('separates analyst assertions while exposing concentration, renewal, and recovery cycles', () => {
    const result = reviewDomainPortfolio({
      schema: DOMAIN_PORTFOLIO_INPUT_SCHEMA,
      version: 1,
      portfolioLabel: 'Defensive domains',
      assets: [
        {
          domain: 'one.example', criticality: 'critical', registrar: 'Registrar A', registrarAccount: 'Primary',
          expiresAt: '2026-08-20T00:00:00Z', autoRenew: true, dnsProviders: ['DNS A'], mailProviders: ['Mail A'],
          certificateProviders: ['CA A'], recoveryDomains: ['two.example'], reviewedAt: NOW,
        },
        {
          domain: 'two.example', criticality: 'high', registrar: 'Registrar A', registrarAccount: 'Primary',
          expiresAt: null, autoRenew: null, dnsProviders: ['DNS A'], mailProviders: [],
          certificateProviders: ['CA B'], recoveryDomains: ['one.example'], reviewedAt: NOW,
        },
      ],
    }, NOW);
    assert.equal(result.simulations.find((item) => item.dependencyType === 'registrar')?.share, 100);
    assert.equal(result.simulations.find((item) => item.dependencyType === 'dns')?.affectedCriticalDomains.length, 2);
    assert.equal(result.recoveryCycles.every((item) => item.reciprocal), true);
    assert.equal(result.renewalQueue.length, 2);
    assert.equal(result.unknownCounts.expiry, 1);
    assert.match(result.limitations.join(' '), /analyst-supplied/u);
  });

  test('rejects duplicate assets, secrets-by-shape, and unbounded provider arrays', () => {
    const base = {
      schema: DOMAIN_PORTFOLIO_INPUT_SCHEMA, version: 1, portfolioLabel: 'Fixture',
      assets: [{
        domain: 'one.example', criticality: 'standard', registrar: null, registrarAccount: null,
        expiresAt: null, autoRenew: null, dnsProviders: [], mailProviders: [], certificateProviders: [], recoveryDomains: [], reviewedAt: NOW,
      }],
    };
    assert.throws(() => reviewDomainPortfolio({ ...base, assets: [...base.assets, ...base.assets] }, NOW), /unique/u);
    assert.throws(() => reviewDomainPortfolio({
      ...base,
      assets: [{ ...base.assets[0], credential: 'not accepted' }],
    }, NOW), /unknown field/u);
    assert.throws(() => reviewDomainPortfolio({
      ...base,
      assets: [{ ...base.assets[0], dnsProviders: Array.from({ length: 17 }, (_, index) => `Provider ${index}`) }],
    }, NOW), /no more than 16/u);
    assert.throws(() => reviewDomainPortfolio({ ...base, portfolioLabel: 'Fixture\nsecret' }, NOW), /control characters/iu);
  });
});
