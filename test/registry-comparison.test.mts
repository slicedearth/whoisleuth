import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as comparison from '../frontend/src/lib/analysis/registry-comparison.ts';
import { parseRdap } from '../lib/rdap.mts';

function field<T extends { label: string }>(result: { fields: T[] }, label: string): T {
  const match = result.fields.find((item) => item.label === label);
  assert.ok(match);
  return match;
}

describe('compareRegistrySources', () => {
  test('maps EPP ok to active but preserves historical exports and independent locks', () => {
    const rdap = { statuses: ['active'] };
    const whois = { statuses: ['ok'] };
    const result = (options = {}) => field(comparison.compareRegistrySources(rdap, whois, options), 'Statuses').status;
    assert.equal(result({ legacyComparison: true }), 'conflict');
    assert.equal(result(), 'equivalent');
    whois.statuses.push('clientTransferProhibited');
    assert.equal(result(), 'conflict');
  });

  test('qualifies dropped nameservers, unknown DNSSEC and lost status entries on either side', () => {
    const observed = { nameservers: ['ns1.example.test'], statuses: ['active'], dnssec: 'Signed' };
    const partial = parseRdap('domain', {
      ldhName: 'example.test', nameservers: [{ ldhName: 'ns1.example.test' }, {}], status: ['active', null],
    });
    assert.ok(partial);
    const whois = { ...observed, dnssec: 'Unknown', fieldsTruncated: ['nameservers', 'statuses'] };
    for (const [left, right, status] of [[partial, observed, 'rdap_incomplete'], [observed, whois, 'whois_incomplete']] as const) {
      const result = comparison.compareRegistrySources(left, right);
      for (const label of ['Name servers', 'DNSSEC', 'Statuses']) assert.equal(field(result, label).status, status);
      assert.equal(field(result, 'Name servers').rdapDisplay, 'ns1.example.test');
      assert.equal(result.counts.conflict, 0);
    }
    for (const [left, right, status] of [[partial, observed, 'registry_incomplete'], [observed, partial, 'registrar_incomplete']] as const) {
      const result = comparison.compareRdapPublications(left, right);
      for (const label of ['Name servers', 'DNSSEC', 'Statuses']) assert.equal(field(result, label).status, status);
    }
  });

  test('withholds source failures and incomplete sets while retaining independent scalar disagreements', () => {
    const observed = { nameservers: ['ns1.example.test'], registrar: 'First', dnssec: 'Signed' };
    const other = { nameservers: ['ns2.example.test'], registrar: 'Second', dnssec: 'Unsigned' };
    for (const status of ['rate_limited', 'unavailable', 'stale', 'not_applicable']) {
      for (const source of [{}, other]) {
        const right = comparison.compareRegistrySources(observed, source, { whoisStatus: status });
        assert.equal(field(right, 'Registrar').status, 'whois_unavailable');
        assert.notEqual(field(right, 'Registrar').whoisDisplay, 'Not published');
        const left = comparison.compareRegistrySources(source, observed, { rdapStatus: status });
        assert.equal(field(left, 'Registrar').status, 'rdap_unavailable');
      }
    }
    assert.equal(comparison.compareRegistrySources(observed, other).counts.conflict, 3);
    const partial = comparison.compareRegistrySources(observed, { ...other, fieldsTruncated: ['dnssec'] }, { whoisStatus: 'partial' });
    assert.equal(field(partial, 'Name servers').status, 'whois_incomplete');
    assert.equal(field(partial, 'DNSSEC').status, 'whois_incomplete');
    assert.equal(field(partial, 'Registrar').status, 'conflict');
  });

  test('treats harmless registrar punctuation and casing differences as equivalent', () => {
    const result = comparison.compareRegistrySources(
      { registrar: { name: 'Example Registrar, LLC' } },
      { registrar: 'EXAMPLE REGISTRAR LLC' }
    );
    assert.equal(field(result, 'Registrar').status, 'equivalent');
  });

  test('compares registry and registrar identifiers independently of display names', () => {
    const result = comparison.compareRegistrySources(
      { handle: '12345_DOMAIN_COM-VRSN', registrarIanaId: '9999' },
      { registryDomainId: '12345 domain com vrsn', registrarIanaId: '9999' }
    );
    assert.equal(field(result, 'Registry object ID').status, 'equivalent');
    assert.equal(field(result, 'Registrar IANA ID').status, 'equivalent');
  });

  test('requires a complete recognised DNSSEC publication, not keywords in uncertain prose', () => {
    const rdap = { dnssec: 'Signed' };
    for (const dnssec of ['not secure', 'not yet signed', 'signed status unknown', 'unsigned or signed', 'signature pending']) {
      const result = comparison.compareRegistrySources(rdap, { dnssec });
      assert.equal(field(result, 'DNSSEC').status, 'whois_incomplete', dnssec);
      assert.equal(field(result, 'DNSSEC').whoisDisplay, dnssec);
      assert.equal(field(comparison.compareRdapPublications(rdap, { dnssec }), 'DNSSEC').status, 'registrar_incomplete');
    }
    for (const dnssec of ['Signed', 'signedDelegation', 'signed delegation', ' Secure ', 'yes', 'active']) {
      assert.equal(field(comparison.compareRegistrySources(rdap, { dnssec }), 'DNSSEC').status, 'equivalent', dnssec);
    }
    for (const dnssec of ['Unsigned', 'not signed', 'insecure', 'no', 'inactive']) {
      assert.equal(field(comparison.compareRegistrySources(rdap, { dnssec }), 'DNSSEC').status, 'conflict', dnssec);
    }
  });

  test('checks the calendar and companion before comparing dates in either publication', () => {
    const lifecycle = { createdDate: '2024-02-29' };
    for (const createdDate of ['2025-02-31', '2025-02-29T00:00:00Z', '2024-02-29 unknown', '31.02.2024']) {
      const result = comparison.compareRegistrySources({ lifecycle }, { createdDate, createdDateIso: null });
      assert.equal(field(result, 'Created').status, 'whois_incomplete', createdDate);
      assert.equal(field(result, 'Created').whoisDisplay, createdDate);
      const invalid = { events: [{ action: 'registration', date: createdDate }] };
      assert.equal(field(comparison.compareRegistrySources(invalid, { createdDate }), 'Created').status, 'rdap_incomplete');
      const publication = comparison.compareRdapPublications({ lifecycle }, { lifecycle: { createdDate } });
      assert.equal(field(publication, 'Created').status, 'registrar_incomplete');
    }
    for (const createdDate of ['29.02.2024', '29-Feb-2024', '20240229', '2024/02/29', '2024-03-01T00:30:00+02:00']) {
      assert.equal(field(comparison.compareRegistrySources({ lifecycle }, { createdDate }), 'Created').status, 'equivalent', createdDate);
    }
    for (const createdDate of ['2025-02-31', '2024-02-28']) {
      const result = comparison.compareRegistrySources({ lifecycle }, { createdDate, createdDateIso: '2024-02-29T00:00:00.000Z' });
      assert.equal(field(result, 'Created').status, 'whois_incomplete');
    }
  });

  test('compares lifecycle dates without false conflicts from timestamp precision', () => {
    const result = comparison.compareRegistrySources(
      { events: [{ action: 'registration', date: '2025-04-03T00:00:00.000Z' }] },
      { createdDate: '2025-04-03' }
    );
    assert.equal(field(result, 'Created').status, 'equivalent');
  });

  test('prefers deterministic RDAP lifecycle summaries over upstream event order', () => {
    const result = comparison.compareRegistrySources(
      {
        lifecycle: { expiryDate: '2028-01-01T00:00:00Z' },
        events: ['2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z'].map(date => ({ action: 'expiration', date })),
      },
      { expiryDate: '2028-01-01' }
    );
    assert.equal(field(result, 'Expires').status, 'equivalent');
    const inconsistent = comparison.compareRegistrySources({
      lifecycle: { expiryDate: '2028-01-01' }, events: [{ action: 'expiration', date: '2027-01-01' }],
    }, { expiryDate: '2028-01-01' });
    assert.equal(field(inconsistent, 'Expires').status, 'rdap_incomplete');
  });

  test('qualifies each publication against its own clock, without suppressing future expiry', () => {
    const creation = ['2018-06-01', '2020-06-01'].map(date => ({ action: 'registration', date }));
    const lifecycle = { createdDate: '2018-06-01', updatedDate: '2026-08-05', expiryDate: '2032-06-01' };
    const before = '2026-08-01T00:00:00Z', after = '2026-08-08T00:00:00Z';
    const source = { lifecycle };
    for (const events of [creation, [...creation].reverse()]) {
      const result = comparison.compareRegistrySources({ events }, lifecycle);
      assert.equal(field(result, 'Created').status, 'equivalent');
      assert.equal(field(comparison.compareRdapPublications(source, { events }), 'Created').status, 'equivalent');
    }
    for (const [left, right, side, role] of [[before, after, 'rdap', 'registry'], [after, before, 'whois', 'registrar']] as const) {
      const result = comparison.compareRegistrySources(source, lifecycle, {
        rdapFetchedAt: left, whoisQueriedAt: right, generatedAt: after,
      });
      assert.equal(field(result, 'Last updated').status, side + '_incomplete');
      assert.equal(field(result, 'Expires').status, 'equivalent');
      const publications = comparison.compareRdapPublications(source, source, {
        registryFetchedAt: left, registrarFetchedAt: right, generatedAt: after,
      });
      assert.equal(field(publications, 'Last updated').status, role + '_incomplete');
      assert.equal(field(publications, 'Expires').status, 'equivalent');
    }
    for (const rdapFetchedAt of [after, 'invalid']) {
      const result = comparison.compareRegistrySources(source, lifecycle, { rdapFetchedAt, generatedAt: before });
      assert.equal(field(result, 'Created').status, 'rdap_incomplete');
    }
  });

  test('uses ISO companions for comparison while preserving raw source display values', () => {
    const result = comparison.compareRegistrySources(
      {
        lifecycle: {
          createdDate: '2025-04-03T00:00:00Z',
          createdDateIso: '2025-04-03T00:00:00.000Z',
        },
      },
      {
        createdDate: '03.04.2025',
        createdDateIso: '2025-04-03T00:00:00.000Z',
      }
    );
    const created = field(result, 'Created');
    assert.equal(created.status, 'equivalent');
    assert.equal(created.rdapDisplay, '2025-04-03T00:00:00Z');
    assert.equal(created.whoisDisplay, '03.04.2025');
  });

  test('compares nameservers as a case-insensitive, order-independent set', () => {
    const result = comparison.compareRegistrySources(
      { nameservers: ['NS2.EXAMPLE.NET.', 'ns1.example.net'] },
      { nameservers: ['ns1.example.net.', 'ns2.example.net'] }
    );
    assert.equal(field(result, 'Name servers').status, 'equivalent');
  });

  test('normalizes status spacing and EPP-style camel casing', () => {
    const result = comparison.compareRegistrySources(
      { statuses: ['client transfer prohibited', 'serverDeleteProhibited'] },
      { statuses: ['server delete prohibited', 'clientTransferProhibited'] }
    );
    assert.equal(field(result, 'Statuses').status, 'equivalent');
  });

  test('reports a material conflict while preserving both source values', () => {
    const result = comparison.compareRegistrySources(
      { registrar: { name: 'Example Registrar One' } },
      { registrar: 'Example Registrar Two' }
    );
    const registrar = field(result, 'Registrar');
    assert.equal(registrar.status, 'conflict');
    assert.equal(registrar.rdapDisplay, 'Example Registrar One');
    assert.equal(registrar.whoisDisplay, 'Example Registrar Two');
    assert.equal(result.counts.conflict, 1);
  });

  test('distinguishes a value published by only one source from an absent value', () => {
    const result = comparison.compareRegistrySources({ dnssec: 'Signed' }, { dnssec: null });
    const dnssec = field(result, 'DNSSEC');
    assert.equal(dnssec.status, 'rdap_only');
    assert.equal(dnssec.rdapState, 'value');
    assert.equal(dnssec.whoisState, 'absent');
    assert.equal(dnssec.whoisDisplay, 'Not published');
  });

  test('distinguishes a value published by only WHOIS from an absent RDAP value', () => {
    const result = comparison.compareRegistrySources({ dnssec: null }, { dnssec: 'unsigned' });
    const dnssec = field(result, 'DNSSEC');
    assert.equal(dnssec.status, 'whois_only');
    assert.equal(dnssec.rdapState, 'absent');
    assert.equal(dnssec.whoisState, 'value');
    assert.equal(dnssec.rdapDisplay, 'Not published');
  });

  test('does not report RDAP-only publication when WHOIS failed', () => {
    const result = comparison.compareRegistrySources(
      { domain: 'example.com', registrar: { name: 'Example Registrar' } },
      {},
      { rdapStatus: 'success', whoisStatus: 'error' }
    );
    const registrar = field(result, 'Registrar');
    assert.equal(registrar.status, 'whois_unavailable');
    assert.equal(registrar.whoisState, 'unavailable');
    assert.equal(registrar.whoisDisplay, 'Source unavailable');
    assert.equal(result.counts.rdap_only, 0);
    assert.equal(result.counts.whois_unavailable, 2);
  });

  test('distinguishes unsupported and not-found RDAP from unpublished fields', () => {
    const unsupported = comparison.compareRegistrySources(
      {}, { domainName: 'example.com' },
      { rdapStatus: 'unsupported', whoisStatus: 'complete' }
    );
    assert.equal(field(unsupported, 'Domain').status, 'rdap_unavailable');
    assert.equal(field(unsupported, 'Domain').rdapDisplay, 'Unsupported by source');

    const notFound = comparison.compareRegistrySources(
      {}, { domainName: 'example.com' },
      { rdapStatus: 'not_found', whoisStatus: 'complete' }
    );
    assert.equal(field(notFound, 'Domain').status, 'rdap_unavailable');
    assert.equal(field(notFound, 'Domain').rdapDisplay, 'No matching registry object');
  });

  test('marks fields absent from a partial WHOIS chain as incomplete', () => {
    const result = comparison.compareRegistrySources(
      { domain: 'example.com', registrar: { name: 'Example Registrar' } },
      { domainName: 'EXAMPLE.COM' },
      { rdapStatus: 'success', whoisStatus: 'partial' }
    );
    assert.equal(field(result, 'Domain').status, 'equivalent');
    assert.equal(field(result, 'Registrar').status, 'whois_incomplete');
    assert.equal(field(result, 'Registrar').whoisDisplay, 'Not observed (partial source)');
    assert.equal(result.counts.whois_incomplete, 1);
  });

  test('compares values that are present even when the containing WHOIS chain is partial', () => {
    const result = comparison.compareRegistrySources(
      { registrar: { name: 'Example Registrar' } },
      { registrar: 'Example Registrar' },
      { rdapStatus: 'success', whoisStatus: 'partial' }
    );
    assert.equal(field(result, 'Registrar').status, 'equivalent');
  });

  test('treats a disabled source as unavailable rather than unpublished', () => {
    const result = comparison.compareRegistrySources(
      {},
      { registrar: 'Example Registrar' },
      { rdapStatus: 'disabled', whoisStatus: 'complete' }
    );
    const registrar = field(result, 'Registrar');
    assert.equal(registrar.status, 'rdap_unavailable');
    assert.equal(registrar.rdapDisplay, 'Disabled by deployment policy');
  });

  test('identifies redaction rather than displaying it as ordinary data', () => {
    const result = comparison.compareRegistrySources(
      { registrar: { name: 'Example Registrar' } },
      { registrar: 'REDACTED FOR PRIVACY' }
    );
    const registrar = field(result, 'Registrar');
    assert.equal(registrar.status, 'whois_redacted');
    assert.equal(registrar.whoisState, 'redacted');
    assert.equal(registrar.whoisDisplay, 'Redacted by source');
  });

  test('identifies redaction on the RDAP side the same way', () => {
    const result = comparison.compareRegistrySources(
      { registrar: { name: 'REDACTED FOR PRIVACY' } },
      { registrar: 'Example Registrar' }
    );
    const registrar = field(result, 'Registrar');
    assert.equal(registrar.status, 'rdap_redacted');
    assert.equal(registrar.rdapState, 'redacted');
  });

  test('treats both sources redacting the same field as equivalent, not a conflict', () => {
    const result = comparison.compareRegistrySources(
      { registrar: { name: 'REDACTED FOR PRIVACY' } },
      { registrar: 'Data Protected' }
    );
    assert.equal(field(result, 'Registrar').status, 'equivalent');
  });

  test('omits fields that neither source publishes', () => {
    const result = comparison.compareRegistrySources({}, {});
    assert.deepEqual(result.fields, []);
    assert.deepEqual(result.counts, {
      equivalent: 0, conflict: 0, rdap_only: 0, whois_only: 0, rdap_redacted: 0, whois_redacted: 0,
      rdap_unavailable: 0, whois_unavailable: 0, rdap_incomplete: 0, whois_incomplete: 0,
    });
    assert.deepEqual(result.sourceHealth, {
      rdap: { status: null, condition: 'complete' },
      whois: { status: null, condition: 'complete' },
    });
  });

  test('treats malformed imported structures as empty source records', () => {
    const result = comparison.compareRegistrySources(
      { lifecycle: 'invalid', events: [null, 'invalid'] },
      ['invalid'],
    );

    assert.deepEqual(result.fields, []);
  });
});

describe('compareRdapPublications', () => {
  test('reuses normalized domain, lifecycle, status, and nameserver comparisons', () => {
    const result = comparison.compareRdapPublications(
      {
        domain: 'EXAMPLE.TEST',
        handle: 'registry-specific-handle',
        lifecycle: { createdDate: '2025-04-03T00:00:00Z' },
        statuses: ['client transfer prohibited'],
        nameservers: ['NS2.EXAMPLE.TEST.', 'ns1.example.test'],
      },
      {
        domain: 'example.test',
        handle: 'registrar-specific-handle',
        lifecycle: { createdDate: '2025-04-03' },
        statuses: ['clientTransferProhibited'],
        nameservers: ['NS1.EXAMPLE.TEST.', 'ns2.example.test'],
      },
      { registryStatus: 'success', registrarStatus: 'success' },
    );

    assert.equal(result.fields.every((item) => item.status === 'equivalent'), true);
    assert.equal(result.fields.some((item) => item.label === 'Registry object ID'), false);
    assert.equal(result.counts.equivalent, 4);
    assert.deepEqual(result.sourceHealth, {
      registry: { status: 'success', condition: 'complete' },
      registrar: { status: 'success', condition: 'complete' },
    });
  });

  test('treats portable registrar lock statuses as equivalent to client-set registry statuses', () => {
    const result = comparison.compareRdapPublications(
      { statuses: ['client delete prohibited', 'clientTransferProhibited'] },
      { statuses: ['delete prohibited', 'transfer prohibited'] },
    );

    assert.equal(field(result, 'Statuses').status, 'equivalent');
    assert.equal(result.counts.conflict, 0);
  });

  test('keeps registry-set locks distinct from generic registrar lock statuses', () => {
    const result = comparison.compareRdapPublications(
      { statuses: ['serverDeleteProhibited'] },
      { statuses: ['delete prohibited'] },
    );

    assert.equal(field(result, 'Statuses').status, 'conflict');
  });

  test('preserves both publications when a portable field conflicts', () => {
    const result = comparison.compareRdapPublications(
      { domain: 'example.test', lifecycle: { expiryDate: '2030-01-01' } },
      { domain: 'example.test', lifecycle: { expiryDate: '2031-01-01' } },
    );
    const expiry = field(result, 'Expires');
    assert.equal(expiry.status, 'conflict');
    assert.equal(expiry.registryDisplay, '2030-01-01');
    assert.equal(expiry.registrarDisplay, '2031-01-01');
    assert.equal(result.counts.conflict, 1);
  });

  test('distinguishes source-only and redacted publication states', () => {
    const result = comparison.compareRdapPublications(
      { domain: 'example.test', dnssec: 'signed', registrar: { name: 'Data Protected' } },
      { domain: 'example.test', dnssec: null, registrar: { name: 'Example Registrar' } },
    );
    assert.equal(field(result, 'DNSSEC').status, 'registry_only');
    assert.equal(field(result, 'Registrar').status, 'registry_redacted');
    assert.equal(result.counts.registrar_only, 0);
  });

  test('keeps unavailable registrar publication distinct from an absent value', () => {
    const result = comparison.compareRdapPublications(
      { domain: 'example.test', dnssec: 'signed' },
      {},
      { registryStatus: 'success', registrarStatus: 'error' },
    );
    assert.equal(field(result, 'Domain').status, 'registrar_unavailable');
    assert.equal(field(result, 'DNSSEC').status, 'registrar_unavailable');
    assert.equal(result.counts.registry_only, 0);
    assert.equal(result.counts.registrar_unavailable, 2);
  });

  test('does not mutate either RDAP publication', () => {
    const registry = { domain: 'example.test', handle: 'registry-handle', statuses: ['active'] };
    const registrar = { domain: 'example.test', handle: 'registrar-handle', statuses: ['active'] };
    const beforeRegistry = structuredClone(registry);
    const beforeRegistrar = structuredClone(registrar);
    comparison.compareRdapPublications(registry, registrar);
    assert.deepEqual(registry, beforeRegistry);
    assert.deepEqual(registrar, beforeRegistrar);
  });

  test('ignores malformed nested registrar lifecycle data', () => {
    const result = comparison.compareRdapPublications(
      { domain: 'example.test' },
      { domain: 'example.test', lifecycle: 'invalid' },
    );

    assert.equal(field(result, 'Domain').status, 'equivalent');
    assert.equal(result.counts.conflict, 0);
  });
});
