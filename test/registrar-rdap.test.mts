import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  fetchRegistrarRdapRecord,
  selectRegistrarRdapLink,
} from '../lib/rdap.mts';
import { registrarRdapTransport } from '../lib/rdap-registrar.mts';
import { RdapBodyAdmissionError } from '../lib/rdap-transport.mts';
import { deferred } from './deferred.mts';

type RegistrarFetch = NonNullable<
  NonNullable<Parameters<typeof fetchRegistrarRdapRecord>[2]>['fetchUpstream']
>;

function link(href: string, extra: Record<string, unknown> = {}) {
  return { rel: 'related', href, type: 'application/rdap+json', ...extra };
}

function registryRecord(domain: string, links: readonly unknown[]) {
  return {
    rdapServer: `https://registry.test/rdap/domain/${domain}`,
    parsed: { domain: domain.toUpperCase(), links },
  };
}

function registrarDiagnostic(error: unknown): Record<string, unknown> {
  assert.ok(error instanceof Error);
  assert.ok('registrarRdap' in error);
  const diagnostic = error.registrarRdap;
  assert.ok(typeof diagnostic === 'object' && diagnostic !== null && !Array.isArray(diagnostic));
  return diagnostic as Record<string, unknown>;
}

function registrarAttemptOutcome(error: unknown): unknown {
  const diagnostic = registrarDiagnostic(error);
  const attempt = diagnostic.attempt;
  assert.ok(typeof attempt === 'object' && attempt !== null && !Array.isArray(attempt));
  assert.ok('outcome' in attempt);
  return attempt.outcome;
}

describe('registrar RDAP link selection', () => {
  test('selects the first eligible complete domain-object link', () => {
    const links = [
      link('http://insecure.test/domain/selection.example'),
      link('https://first.test/rdap/domain/selection.example'),
      link('https://second.test/domain/selection.example'),
    ];
    assert.equal(
      selectRegistrarRdapLink('selection.example', links),
      'https://first.test/rdap/domain/selection.example'
    );
  });

  test('ignores ineligible neighbours without changing the eligible result', () => {
    const eligible = link('https://registrar.test/domain/neighbours.example');
    const rejected = [
      link('https://registrar.test/domain/other.example'),
      link('https://registrar.test/domain/neighbours.example?q=1'),
    ];
    assert.equal(selectRegistrarRdapLink('neighbours.example', [...rejected, eligible]), eligible.href);
    assert.equal(selectRegistrarRdapLink('neighbours.example', [rejected[1], eligible, rejected[0]]), eligible.href);
  });

  test('accepts a trailing slash, media-type parameters, and an explicit default HTTPS port', () => {
    assert.equal(
      selectRegistrarRdapLink('compatible.example', [link(
        'https://registrar.test:443/rdap/domain/compatible.example/',
        { type: 'application/rdap+json; charset=utf-8' }
      )]),
      'https://registrar.test/rdap/domain/compatible.example/'
    );
  });

  test('matches Unicode input against its canonical A-label path', () => {
    assert.equal(
      selectRegistrarRdapLink('bücher.example', [
        link('https://registrar.test/domain/xn--bcher-kva.example'),
      ]),
      'https://registrar.test/domain/xn--bcher-kva.example'
    );
  });

  test('rejects every unsafe or incompatible link rule independently', () => {
    const domain = 'blocked.example';
    const invalid = [
      link(`http://registrar.test/domain/${domain}`),
      link(`https://user@registrar.test/domain/${domain}`),
      link(`https://registrar.test:8443/domain/${domain}`),
      link(`https://registrar.test/domain/${domain}?view=full`),
      link(`https://registrar.test/domain/${domain}#record`),
      link(`https://127.0.0.1/domain/${domain}`),
      link(`https://[::1]/domain/${domain}`),
      link('https://registrar.test/rdap'),
      link('https://registrar.test/domain/other.example'),
      link(`https://registrar.test/domain/${domain}`, { rel: 'self' }),
      link(`https://registrar.test/domain/${domain}`, { type: 'application/json' }),
      link(`https://${'a'.repeat(2050)}.test/domain/${domain}`),
      link(`https://registrar.test/domain/${domain}\nforged`),
    ];
    for (const candidate of invalid) {
      assert.equal(selectRegistrarRdapLink(domain, [candidate]), null, candidate.href);
    }
  });

  test('rejects a self-loop to the registry domain endpoint', () => {
    assert.equal(
      selectRegistrarRdapLink(
        'loop.example',
        [link('https://registry.test/RDAP/DOMAIN/LOOP.EXAMPLE/')],
        'https://registry.test/rdap/domain/loop.example'
      ),
      null
    );
  });
});

describe('registrar RDAP fetching', () => {
  test('uses an explicit override or the injected safe redirect-aware default', () => {
    const override = (async () => ({ status: 200, ok: true, text: '{}', url: 'https://override.test' })) as RegistrarFetch;
    const safeDefault = (async () => ({ status: 200, ok: true, text: '{}', url: 'https://default.test' })) as RegistrarFetch;
    assert.equal(registrarRdapTransport(override, safeDefault), override);
    assert.equal(registrarRdapTransport(undefined, safeDefault), safeDefault);
  });

  test('returns separately attributed parsed data without mutating the registry record', async () => {
    const domain = 'success-registrar.example';
    const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
    const before = structuredClone(record);
    const result = await fetchRegistrarRdapRecord(domain, record, {
      fetchUpstream: async (url, options, timeout) => {
        assert.equal(url, `https://registrar.test/domain/${domain}`);
        assert.equal(new Headers(options.headers).get('Accept'), 'application/rdap+json');
        assert.equal(timeout, 7000);
        return {
          status: 200,
          ok: true,
          text: JSON.stringify({
            objectClassName: 'domain',
            ldhName: domain.toUpperCase(),
            status: ['active'],
            entities: [{ roles: ['abuse'], vcardArray: ['vcard', [['email', {}, 'text', 'abuse@registrar.test']]] }],
          }),
        };
      },
    });

    assert.equal(result.status, 'success');
    assert.equal(result.endpoint, `https://registrar.test/domain/${domain}`);
    assert.ok(result.parsed);
    assert.equal(result.parsed.domain, domain.toUpperCase());
    assert.equal(requiredValue(requiredValue(result.parsed.abuse).emails[0]), 'abuse@registrar.test');
    assert.equal(result.attempt.outcome, 'success');
    assert.equal(result.attempt.selected, true);
    assert.deepEqual(record, before);
  });

  test('does not reuse a prior unsupported or successful result when the link changes', async () => {
    const domain = 'unsupported-registrar.example';
    const requests: string[] = [];
    const fetchUpstream: RegistrarFetch = async url => {
      requests.push(url);
      return { status: 200, ok: true, text: JSON.stringify({ objectClassName: 'domain', ldhName: domain }) };
    };
    const collect = (links: unknown[]) => fetchRegistrarRdapRecord(domain, registryRecord(domain, links), { fetchUpstream });
    const first = `https://registrar.test/first/domain/${domain}`;
    const next = `https://registrar.test/next/domain/${domain}`;
    assert.equal((await collect([])).status, 'unsupported');
    assert.equal((await collect([link(first)])).endpoint, first);
    assert.equal((await collect([link(first)])).endpoint, first);
    assert.equal((await collect([link(next)])).endpoint, next);
    assert.equal((await collect([])).status, 'unsupported');
    assert.deepEqual(requests, [first, next]);
  });

  test('cancellation reaches the admitted registrar request and does not cache its late result', async () => {
    const domain = 'cancel-registrar.example';
    const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
    const controller = new AbortController(), started = deferred<AbortSignal | null | undefined>();
    const held = deferred<Awaited<ReturnType<RegistrarFetch>>>();
    const result = { status: 404, ok: false, text: '{"errorCode":404}' };
    const pending = fetchRegistrarRdapRecord(domain, record, { signal: controller.signal,
      fetchUpstream: async (_url, options) => { started.resolve(options.signal); return held.promise; } });
    assert.equal(await started.promise, controller.signal);
    controller.abort();
    held.resolve(result);
    await assert.rejects(pending, { name: 'AbortError' });
    let requests = 0;
    assert.equal((await fetchRegistrarRdapRecord(domain, record, { fetchUpstream: async () => { requests++; return result; } })).status, 'not_found');
    assert.equal(requests, 1);
  });

  test('returns and caches a registrar 404 as diagnostic-only not_found', async () => {
    const domain = 'missing-registrar.example';
    const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
    let calls = 0;
    const options = {
      fetchUpstream: async () => {
        calls += 1;
        return { status: 404, ok: false, text: JSON.stringify({ errorCode: 404 }) };
      },
    };
    const first = await fetchRegistrarRdapRecord(domain, record, options);
    const second = await fetchRegistrarRdapRecord(domain, record, options);
    assert.equal(first.status, 'not_found');
    assert.ok('parsed' in first && first.attempt);
    assert.equal(first.parsed, null);
    assert.equal(first.attempt.outcome, 'not_found');
    assert.equal(second.status, 'not_found');
    assert.equal(calls, 1);
  });

  test('caches a bounded registrar 404 without requiring explanatory JSON, but not a malformed 200', async () => {
    for (const [index, text] of ['', '<html>Missing</html>', '{'].entries()) {
      const domain = `missing-body-${index}.example`;
      const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
      let calls = 0;
      const fetchUpstream = async () => {
        calls++;
        return { status: 404, ok: false, text };
      };
      for (let read = 0; read < 2; read++) {
        const value = await fetchRegistrarRdapRecord(domain, record, { fetchUpstream });
        assert.ok(value.status === 'not_found' && 'data' in value);
        assert.equal(value.data, null);
        assert.equal(value.parsed, null);
        assert.match(value.attempt.detail ?? '', /no usable JSON/iu);
      }
      assert.equal(calls, 1);
    }
    const domain = 'broken-registrar.example';
    const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
    await assert.rejects(fetchRegistrarRdapRecord(domain, record, {
      fetchUpstream: async () => ({ status: 200, ok: true, text: '<html>Invalid</html>' }),
    }), error => registrarAttemptOutcome(error) === 'invalid_json');
  });

  test('rejects wrong-domain registrar objects with bounded attempt provenance', async () => {
    const domain = 'validation-registrar.example';
    const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
    await assert.rejects(
      fetchRegistrarRdapRecord(domain, record, {
        fetchUpstream: async () => ({
          status: 200,
          ok: true,
          text: JSON.stringify({ objectClassName: 'domain', ldhName: 'OTHER.EXAMPLE' }),
        }),
      }),
      (error) => {
        const diagnostic = registrarDiagnostic(error);
        assert.equal(diagnostic.status, 'error');
        assert.equal(registrarAttemptOutcome(error), 'invalid_response');
        assert.match(String(diagnostic.detail), /did not match/i);
        return true;
      }
    );
  });

  test('accepts only redirects that remain inside the HTTPS matching-object boundary', async () => {
    const acceptedDomain = 'redirect-ok-registrar.example';
    const accepted = await fetchRegistrarRdapRecord(
      acceptedDomain,
      registryRecord(acceptedDomain, [link(`https://registrar.test/domain/${acceptedDomain}`)]),
      { fetchUpstream: async () => ({
        status: 200, ok: true,
        finalUrl: `https://regional-registrar.test/rdap/domain/${acceptedDomain}`,
        text: JSON.stringify({ objectClassName: 'domain', ldhName: acceptedDomain.toUpperCase() }),
      }) }
    );
    assert.equal(accepted.endpoint, `https://regional-registrar.test/rdap/domain/${acceptedDomain}`);
    assert.equal(accepted.transportSecurity, 'https');

    for (const [domain, finalUrl] of [
      ['redirect-http-registrar.example', 'http://registrar.test/domain/redirect-http-registrar.example'],
      ['redirect-path-registrar.example', 'https://registrar.test/rdap'],
      ['redirect-name-registrar.example', 'https://registrar.test/domain/other.example'],
      ['redirect-query-registrar.example', 'https://registrar.test/domain/redirect-query-registrar.example?view=full'],
      ['redirect-fragment-registrar.example', 'https://registrar.test/domain/redirect-fragment-registrar.example#record'],
    ] as const) {
      const admittedEndpoint = `https://registrar.test/domain/${domain}`;
      const record = registryRecord(domain, [link(admittedEndpoint)]);
      await assert.rejects(
        fetchRegistrarRdapRecord(domain, record, { fetchUpstream: async () => ({
          status: 200, ok: true, finalUrl,
          text: JSON.stringify({ objectClassName: 'domain', ldhName: domain.toUpperCase() }),
        }) }),
        (error) => registrarAttemptOutcome(error) === 'invalid_response'
          && registrarDiagnostic(error).endpoint === admittedEndpoint,
        domain
      );
    }
  });

  test('classifies HTTP, JSON, timeout, and oversized-body failures', async () => {
    const scenarios: Array<readonly [string, RegistrarFetch, string]> = [
      ['rate-registrar.example', async () => ({ status: 429, ok: false, text: '{}' }), 'rate_limited'],
      ['server-registrar.example', async () => ({ status: 503, ok: false, text: '<html>' }), 'server_error'],
      ['json-registrar.example', async () => ({ status: 200, ok: true, text: '<html>' }), 'invalid_json'],
      ['timeout-registrar.example', async () => { const error = new Error('timed out'); error.name = 'AbortError'; throw error; }, 'timeout'],
      ['large-registrar.example', async () => { throw new Error('Response exceeded 2000000 bytes'); }, 'invalid_response'],
      ['encoded-registrar.example', async () => { throw new RdapBodyAdmissionError(200, 'invalid_encoding'); }, 'invalid_response'],
    ];
    for (const [domain, fetchUpstream, expected] of scenarios) {
      const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
      await assert.rejects(
        fetchRegistrarRdapRecord(domain, record, { fetchUpstream }),
        (error) => registrarAttemptOutcome(error) === expected,
        domain
      );
    }
  });

  test('does not cache transient failures', async () => {
    const domain = 'retry-registrar.example';
    const record = registryRecord(domain, [link(`https://registrar.test/domain/${domain}`)]);
    let calls = 0;
    const fetchUpstream = async () => {
      calls += 1;
      if (calls === 1) throw new Error('temporary network failure');
      return {
        status: 200,
        ok: true,
        text: JSON.stringify({ objectClassName: 'domain', ldhName: domain.toUpperCase() }),
      };
    };
    await assert.rejects(fetchRegistrarRdapRecord(domain, record, { fetchUpstream }));
    const result = await fetchRegistrarRdapRecord(domain, record, { fetchUpstream });
    assert.equal(result.status, 'success');
    assert.equal(calls, 2);
  });
});
