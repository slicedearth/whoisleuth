import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { deferred } from './deferred.mts';

import {
  checkDomainPosture,
  type DomainPostureCollectorDependencies,
} from '../lib/domain-posture.mts';
import { requiredValue } from './value-assertions.mts';
import { parseRdap } from '../lib/rdap.mts';
import { formatTerminalPosture } from '../cli/formatters/terminal.mts';
import { parseDomainPostureHttpResponse } from '../frontend/src/lib/analysis/client-response-contracts.ts';
import { MAX_POSTURE_CHECK_RECORDS, MAX_POSTURE_RECORD_LENGTH } from '../packages/evidence/domain-posture-context.mts';

const OBSERVED_AT = '2026-08-30T02:30:00.000Z';

type FixtureValue = unknown[] | Error | Promise<unknown[]>;
type FixtureOptions = Readonly<{
  txt?: Readonly<Record<string, FixtureValue>>;
  mx?: FixtureValue;
  ns?: FixtureValue;
  caa?: FixtureValue;
  rdap?: unknown | Error;
  mtaSts?: Readonly<{ text: string; contentType: string | null; error: string | null }>;
  now?: () => Date;
  setTimer?: DomainPostureCollectorDependencies['setTimer'];
  clearTimer?: DomainPostureCollectorDependencies['clearTimer'];
}>;

function registryRecord(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    fetchedAt: OBSERVED_AT,
    parsed: {
      domain: 'example.test',
      nameserversTruncated: false,
      dnssec: 'Signed',
      statuses: ['client transfer prohibited'],
      statusesTruncated: false,
      serverTruncated: false,
      nameservers: ['ns1.example.net', 'ns2.example.net'],
      dsData: [{ keyTag: 12345 }],
      dsDataTruncated: false,
      ...overrides,
    },
  };
}

function fixtureDependencies(options: FixtureOptions = {}) {
  const calls: string[] = [];
  const resolve = async (kind: string, name: string, value: FixtureValue | undefined): Promise<unknown[]> => {
    calls.push(`${kind} ${name}`);
    if (value instanceof Error) throw value;
    return await (value ?? []);
  };
  const dependencies: DomainPostureCollectorDependencies = {
    resolveTxt: (name) => resolve('TXT', name, options.txt?.[name]),
    resolveMx: (name) => resolve('MX', name, options.mx),
    resolveNs: (name) => resolve('NS', name, options.ns),
    resolveCaa: (name) => resolve('CAA', name, options.caa),
    fetchRdapRecord: (async (_type: string, name: string) => {
      calls.push(`RDAP ${name}`);
      if (options.rdap instanceof Error) throw options.rdap;
      return options.rdap === undefined ? registryRecord() : options.rdap;
    }) as DomainPostureCollectorDependencies['fetchRdapRecord'],
    fetchMtaStsPolicy: async (name) => {
      calls.push(`MTA-STS ${name}`);
      return options.mtaSts ?? {
        text: 'version: STSv1\nmode: enforce\nmx: mail.example.net\nmax_age: 86400\n',
        contentType: 'text/plain',
        error: null,
      };
    },
    now: options.now ?? (() => new Date(OBSERVED_AT)),
    setTimer: options.setTimer ?? ((callback, milliseconds) => setTimeout(callback, milliseconds)),
    clearTimer: options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)),
  };
  return { calls, dependencies };
}

function completeFixture(ns: unknown[] = ['ns2.example.net.', 'ns1.example.net.']) {
  return fixtureDependencies({
    txt: {
      'example.test': ['v=spf1 include:_spf.example.net -all'],
      '_spf.example.net': ['v=spf1 -all'],
      '_dmarc.example.test': ['v=DMARC1; p=reject; sp=reject; np=reject; rua=mailto:aggregate@reports.example.net'],
      'example.test._report._dmarc.reports.example.net': ['v=DMARC1'],
      '_mta-sts.example.test': ['v=STSv1; id=20260830'],
      '_smtp._tls.example.test': ['v=TLSRPTv1; rua=mailto:tls@example.test'],
      'default._bimi.example.test': [],
      'selector._domainkey.example.test': [],
    },
    mx: [{ priority: 10, exchange: 'mail.example.net' }],
    ns,
    caa: [{ critical: 0, issue: 'ca.example' }],
  });
}

function checkById(
  report: Awaited<ReturnType<typeof checkDomainPosture>>,
  id: string,
) {
  return requiredValue(report.checks.find((item) => item.id === id));
}

describe('domain-posture collection orchestration', () => {
  test('a limited policy does not invalidate the whole report or appear absent or complete', async () => {
    for (const excess of [0, 1]) {
      const length = MAX_POSTURE_RECORD_LENGTH + excess;
      const policy = 'v=spf1'.padEnd(length - 4, ' ') + '-all';
      const many = Array.from({ length: MAX_POSTURE_CHECK_RECORDS + excess }, (_, index) => 'v=spf1 ip4:192.0.2.' + index + ' -all');
      for (const records of [[policy.match(/.{1,255}/gu)], many]) {
        const fixture = fixtureDependencies({
          txt: { 'example.test': ['unrelated', ...records] }, mx: [{ priority: 10, exchange: 'mail.example.test' }],
        });
        const result = await checkDomainPosture('example.test', {}, fixture.dependencies);
        const parsed = parseDomainPostureHttpResponse(JSON.parse(JSON.stringify(result)), 'example.test');
        assert.ok(parsed.ok);
        assert.equal(checkById(result, 'mx').status, 'pass');
        const spf = checkById(result, 'spf');
        if (excess) {
          assert.equal(spf.status, 'info');
          assert.match(spf.detail, /incomplete/u);
          assert.deepEqual(spf.records, []);
          assert.notEqual(result.spfExpansion.state, 'complete');
        } else {
          assert.equal(spf.status, records === many ? 'danger' : 'pass');
          assert.equal(spf.records.length, records.length);
        }
      }
    }
  });

  test('malformed exchangers qualify the primary check, inbound policies and defensive profile together', async () => {
    for (const record of [{ priority: 10, exchange: 'bad host' }, {}, null, { priority: 9, exchange: '.' }]) {
      const fixture = fixtureDependencies({ mx: [record] });
      const report = await checkDomainPosture('example.test', { mailProtectionProfile: 'defensive_no_mail' }, fixture.dependencies);
      const mx = checkById(report, 'mx');
      assert.equal(mx.sourceContext?.state, 'partial');
      assert.equal(mx.status, 'info');
      assert.match(mx.detail, /incomplete/u);
      for (const id of ['mta_sts', 'tls_rpt']) assert.match(checkById(report, id).detail, /applicability is unknown/iu);
      assert.equal(checkById(report, 'defensive_mail_profile').status, 'info');
    }
  });

  test('preserves failed MX and malformed RDAP DS uncertainty through collection and terminal output', async () => {
    const parsed = parseRdap('domain', { ldhName: 'example.test', secureDNS: { delegationSigned: false,
      dsData: [{ keyTag: 1234, algorithm: 8, digestType: 2, digest: 'not-hex' }] } });
    assert.ok(parsed);
    assert.equal(parsed.dsDataTruncated, true);
    assert.deepEqual(parsed.dsData, []);
    const fixture = fixtureDependencies({ mx: new Error('SERVFAIL'), rdap: { fetchedAt: OBSERVED_AT, parsed } });
    const report = await checkDomainPosture('example.test', {}, fixture.dependencies);
    assert.equal(checkById(report, 'dnssec').status, 'warning');
    assert.equal(checkById(report, 'dnssec_delegation_consistency').status, 'info');
    assert.match(checkById(report, 'tls_rpt').detail, /applicability is unknown/iu);
    const output = formatTerminalPosture(report);
    assert.match(output, /Retained DS evidence is incomplete/u);
    assert.match(output, /applicability is unknown/iu);
    assert.doesNotMatch(output, /no receiving mail exchanger|no retained DS records agree/iu);
  });

  test('additional DNS collection requires explicit selection and reuses the exact-name observations', async () => {
    const fixture = completeFixture();
    const additional = { id: 'dmarc_inheritance', label: 'Inherited DMARC policy', status: 'info' as const, summary: 'Exact-name policy.', detail: 'Publication only.', records: [], remediation: '' };
    let calls = 0;
    const dependencies = { ...fixture.dependencies, collectDnsInheritanceReview: async (...args: Parameters<NonNullable<DomainPostureCollectorDependencies['collectDnsInheritanceReview']>>) => {
      calls++; assert.equal(args[0], 'example.test');
      assert.deepEqual(args[1].records, ['v=DMARC1; p=reject; sp=reject; np=reject; rua=mailto:aggregate@reports.example.net']);
      assert.deepEqual(args[2].records, ['ns2.example.net.', 'ns1.example.net.']);
      assert.equal(args[3]?.signal, controller.signal);
      return { checks: [additional], dmarcAuthorizations: [{ destination: 'reports.example.net', reportType: 'aggregate' as const,
        recordName: 'example.test._report._dmarc.reports.example.net', state: 'authorized' as const, error: null }] };
    } };
    const controller = new AbortController();
    const ordinary = await checkDomainPosture('example.test', {}, dependencies);
    assert.equal(calls, 0); assert.equal(ordinary.checks.some(item => item.id === additional.id), false);
    const selected = await checkDomainPosture('example.test', { includeInheritedDns: true, signal: controller.signal }, dependencies);
    assert.equal(calls, 1); assert.deepEqual(checkById(selected, additional.id), additional);
    assert.equal(selected.summary.info, ordinary.summary.info + 1);
    assert.equal(selected.checks.length, ordinary.checks.length + 1);
  });

  test('cancellation starts no collection or enrichment and drains already-started sources', async () => {
    const untouched = completeFixture();
    await assert.rejects(checkDomainPosture('example.test', { signal: AbortSignal.abort(new Error('fixture cancellation')) }, untouched.dependencies), /fixture cancellation/u);
    assert.deepEqual(untouched.calls, []);

    const controller = new AbortController();
    const mx = deferred<unknown[]>(), registry = deferred<null>();
    const started = deferred<void>();
    const fixture = fixtureDependencies({ mx: mx.promise });
    let settled = false;
    const result = checkDomainPosture('example.test', { signal: controller.signal }, {
      ...fixture.dependencies,
      fetchRdapRecord: async (_type, _domain, options) => {
        assert.equal(options?.signal, controller.signal); started.resolve(); return registry.promise;
      },
      fetchMtaStsPolicy: async () => assert.fail('cancelled initial collection must not start enrichment'),
    });
    void result.then(() => { settled = true; }, () => { settled = true; });
    const rejected = assert.rejects(result, /fixture cancellation/u);
    await started.promise;
    controller.abort(new Error('fixture cancellation'));
    registry.reject(controller.signal.reason);
    await Promise.resolve();
    assert.equal(settled, false);
    mx.resolve([]);
    await rejected;
    assert.equal(fixture.calls.length, 8);
  });

  test('cancelled policy enrichment waits for the other started source before releasing', async () => {
    const controller = new AbortController(), started = deferred<void>();
    const policy = deferred<{ text: string; contentType: string | null; error: string | null }>();
    const spf = deferred<unknown[]>();
    const fixture = completeFixture();
    let settled = false;
    const result = checkDomainPosture('example.test', { signal: controller.signal }, {
      ...fixture.dependencies,
      resolveTxt: name => name === '_spf.example.net' ? spf.promise : fixture.dependencies.resolveTxt(name),
      fetchMtaStsPolicy: async (_domain, signal) => {
        assert.equal(signal, controller.signal); started.resolve(); return policy.promise;
      },
    });
    void result.then(() => { settled = true; }, () => { settled = true; });
    const rejected = assert.rejects(result, /fixture cancellation/u);
    await started.promise;
    controller.abort(new Error('fixture cancellation'));
    policy.reject(controller.signal.reason);
    await Promise.resolve();
    assert.equal(settled, false);
    spf.resolve(['v=spf1 -all']);
    await rejected;
  });

  test('uses DNS completion and retained registry fetch times without adding requests', async () => {
    const fixture = completeFixture(['ns1.example.net.', 'NS1.EXAMPLE.NET.', 'ns2.example.net.']);
    const original = fixture.dependencies.fetchRdapRecord;
    const fetchRdapRecord = (async (...args: Parameters<typeof original>) => ({
      ...await original(...args), fetchedAt: '2026-08-29T00:00:00.000Z',
    })) as typeof original;
    const report = await checkDomainPosture('example.test', {}, { ...fixture.dependencies, fetchRdapRecord });
    assert.deepEqual(checkById(report, 'nameservers').sourceContext, { version: 1, source: 'dns_ns', observedAt: OBSERVED_AT, state: 'complete', omittedRecords: 0 });
    assert.deepEqual(checkById(report, 'mx').sourceContext, { version: 1, source: 'dns_mx', observedAt: OBSERVED_AT, state: 'complete', omittedRecords: 0 });
    assert.deepEqual(checkById(report, 'caa').sourceContext, { version: 1, source: 'dns_caa', observedAt: OBSERVED_AT, state: 'complete', omittedRecords: 0 });
    assert.deepEqual(checkById(report, 'registration_lock').sourceContext, { version: 1, source: 'registry_rdap', observedAt: '2026-08-29T00:00:00.000Z', state: 'complete', omittedRecords: 0 });
    assert.equal(fixture.calls.filter((call) => call.startsWith('NS ')).length, 1);
    assert.equal(fixture.calls.filter((call) => call.startsWith('RDAP ')).length, 1);
  });

  test('missing, malformed and truncated sources do not acquire complete comparison context', async () => {
    const fixture = fixtureDependencies({
      ns: new Error('Fixture resolver unavailable'),
      mx: [{ priority: 10, exchange: 'mail.example.test' }, { invalid: true }],
      caa: [{ critical: 0, unsupported: 'value' }],
      rdap: registryRecord({ statusesTruncated: true }),
    });
    const report = await checkDomainPosture('example.test', {}, fixture.dependencies);
    assert.equal(checkById(report, 'nameservers').sourceContext?.state, 'unavailable');
    assert.equal(checkById(report, 'mx').sourceContext?.state, 'partial');
    assert.equal(checkById(report, 'caa').sourceContext?.state, 'partial');
    assert.equal(checkById(report, 'registration_lock').sourceContext?.state, 'partial');
    const legacy = registryRecord();
    delete (legacy as Partial<typeof legacy>).fetchedAt;
    const unknown = await checkDomainPosture('example.test', {}, fixtureDependencies({ rdap: legacy }).dependencies);
    assert.equal(checkById(unknown, 'registration_lock').sourceContext?.observedAt, null);
  });

  test('maps complete injected DNS, RDAP, MTA-STS and time evidence into stable source-attributed output', async () => {
    const first = completeFixture();
    const second = completeFixture(['ns1.example.net.', 'ns2.example.net.']);
    const options = { dkimSelectors: ['selector'] };
    const firstReport = await checkDomainPosture('EXAMPLE.TEST.', options, first.dependencies);
    const secondReport = await checkDomainPosture('example.test', options, second.dependencies);

    assert.deepEqual(firstReport, secondReport);
    assert.equal(firstReport.checkedAt, OBSERVED_AT);
    assert.equal(firstReport.domain, 'example.test');
    assert.equal(checkById(firstReport, 'dnssec').status, 'pass');
    assert.equal(checkById(firstReport, 'registration_lock').status, 'pass');
    assert.equal(checkById(firstReport, 'nameservers').status, 'pass');
    assert.equal(checkById(firstReport, 'mta_sts').status, 'pass');
    assert.equal(firstReport.spfExpansion.state, 'complete');
    assert.deepEqual(firstReport.dmarcAuthorizations.map((item) => ({
      recordName: item.recordName,
      state: item.state,
    })), [{
      recordName: 'example.test._report._dmarc.reports.example.net',
      state: 'authorized',
    }]);
    assert.deepEqual(firstReport.externalDependencies.map((item) => ({
      kind: item.kind,
      target: item.target,
      source: item.source,
    })), [
      { kind: 'nameserver', target: 'ns1.example.net', source: 'DNS NS' },
      { kind: 'nameserver', target: 'ns2.example.net', source: 'DNS NS' },
      { kind: 'mail_exchange', target: 'mail.example.net', source: 'DNS MX' },
      { kind: 'spf_include', target: '_spf.example.net', source: 'SPF include' },
      { kind: 'dmarc_reporting', target: 'reports.example.net', source: 'DMARC aggregate reporting' },
    ]);
    assert.deepEqual(first.calls, second.calls);
    assert.equal(first.calls.filter((call) => call === 'MTA-STS example.test').length, 1);
    assert.equal(first.calls.filter((call) => call === 'RDAP example.test').length, 1);
  });

  test('keeps resolver, registry and MTA-STS failures explicit instead of converting them into absence', async () => {
    const fixture = fixtureDependencies({
      txt: {
        'example.test': ['v=spf1 -all'],
        '_dmarc.example.test': new Error('DMARC resolver unavailable'),
        '_mta-sts.example.test': ['v=STSv1; id=20260830'],
      },
      mx: [{ priority: 10, exchange: 'mail.example.net' }],
      ns: ['ns1.example.net'],
      rdap: new Error('RDAP deadline expired'),
      mtaSts: { text: '', contentType: null, error: 'Policy fetch timed out.' },
    });
    const report = await checkDomainPosture('example.test', {}, fixture.dependencies);

    assert.equal(checkById(report, 'dmarc').status, 'info');
    assert.match(checkById(report, 'dmarc').detail, /resolver unavailable/u);
    assert.equal(checkById(report, 'dnssec').status, 'info');
    assert.match(checkById(report, 'dnssec').detail, /RDAP deadline expired/u);
    assert.equal(checkById(report, 'registration_lock').status, 'info');
    assert.equal(checkById(report, 'mta_sts').status, 'danger');
    assert.match(checkById(report, 'mta_sts').detail, /timed out/u);
  });

  test('applies the production DNS timeout at the injected resolver boundary', async () => {
    const scheduled: number[] = [];
    const fixture = fixtureDependencies({
      txt: {
        'example.test': new Promise<unknown[]>(() => {}),
      },
      setTimer(callback, milliseconds) {
        scheduled.push(milliseconds);
        return setTimeout(callback, 0);
      },
      clearTimer(handle) {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
    });
    const report = await checkDomainPosture('example.test', {}, fixture.dependencies);

    assert.equal(checkById(report, 'spf').status, 'info');
    assert.match(checkById(report, 'spf').detail, /TXT example\.test timed out/u);
    assert.ok(scheduled.length >= 8);
    assert.ok(scheduled.every((milliseconds) => milliseconds === 6_000));
  });

  test('shares one enrichment deadline across SPF and DMARC follow-up work', async () => {
    const start = Date.parse(OBSERVED_AT);
    let clock = start;
    const fixture = fixtureDependencies({
      txt: {
        'example.test': ['v=spf1 include:_spf.example.net -all'],
        '_dmarc.example.test': ['v=DMARC1; p=reject; rua=mailto:aggregate@reports.example.net'],
        '_mta-sts.example.test': ['v=STSv1; id=fixture'],
      },
      now: () => new Date(clock),
    });
    const fetchMtaStsPolicy = async () => {
      clock = start + 6_501;
      return { text: '', contentType: null, error: 'Fixture policy unavailable' };
    };
    const report = await checkDomainPosture('example.test', {}, { ...fixture.dependencies, fetchMtaStsPolicy });

    assert.equal(report.spfExpansion.state, 'partial');
    assert.match(requiredValue(report.spfExpansion.branches.find((branch) => branch.domain === '_spf.example.net')).issues.join(' '), /deadline/u);
    assert.equal(report.dmarcAuthorizations[0]?.state, 'unavailable');
    assert.match(report.dmarcAuthorizations[0]?.error ?? '', /deadline/u);
    assert.ok(!fixture.calls.includes('TXT _spf.example.net'));
    assert.ok(!fixture.calls.includes('TXT example.test._report._dmarc.reports.example.net'));
    assert.equal(report.checkedAt, new Date(clock).toISOString());
  });

  test('bounds selectors, SPF policy expansion and DMARC reporting authorisations', async () => {
    const includes = Array.from({ length: 14 }, (_, index) => `_spf${index}.example.net`);
    const destinations = Array.from({ length: 14 }, (_, index) => `mailto:r${index}@reports${index}.example.net`).join(',');
    const txt: Record<string, FixtureValue> = {
      'example.test': [`v=spf1 ${includes.map((name) => `include:${name}`).join(' ')} -all`],
      '_dmarc.example.test': [`v=DMARC1; p=reject; rua=${destinations}`],
    };
    for (const include of includes) txt[include] = ['v=spf1 -all'];
    const fixture = fixtureDependencies({ txt });
    const selectors = Array.from({ length: 12 }, (_, index) => `s${index}`);
    const report = await checkDomainPosture('example.test', {
      dkimSelectors: selectors,
      retiredDkimSelectors: ['s0', 'retired-one', 'retired-two'],
    }, fixture.dependencies);

    assert.equal(report.dkimSelectors.length, 10);
    assert.deepEqual(report.retiredDkimSelectors, []);
    assert.equal(fixture.calls.filter((call) => /_domainkey/u.test(call)).length, 10);
    assert.equal(report.spfExpansion.lookupLimit, 11);
    assert.ok(report.spfExpansion.lookupsUsed <= report.spfExpansion.lookupLimit);
    assert.ok(report.spfExpansion.branches.length <= 32);
    assert.equal(report.dmarcAuthorizations.length, 10);
    assert.match(requiredValue(report.checks.find((item) => item.id === 'dmarc')).detail, /10 of 14 destinations reviewed; 4 not checked/u);
  });

  test('does not present capped self-reporting destinations as complete external authorisation', async () => {
    const self = Array.from({ length: 10 }, (_, index) => `mailto:r${index}@example.test`);
    const fixture = fixtureDependencies({ txt: {
      '_dmarc.example.test': [`v=DMARC1; p=reject; rua=${[...self, 'mailto:report@reports.example.net'].join(',')}`],
    } });
    const report = await checkDomainPosture('example.test', {}, fixture.dependencies);
    assert.equal(report.dmarcAuthorizations.length, 10);
    assert.ok(report.dmarcAuthorizations.every((item) => item.state === 'self'));
    const dmarc = requiredValue(report.checks.find((item) => item.id === 'dmarc'));
    assert.equal(dmarc.status, 'warning');
    assert.match(dmarc.detail, /10 of 11 destinations reviewed; 1 not checked/u);
    assert.ok(!fixture.calls.some((call) => call.includes('_report._dmarc.reports.example.net')));
  });

  test('does not start collection for an invalid target or fetch MTA-STS without a valid advertisement', async () => {
    const invalid = fixtureDependencies();
    await assert.rejects(
      checkDomainPosture('not-a-domain', {}, invalid.dependencies),
      /Invalid domain name/u,
    );
    assert.deepEqual(invalid.calls, []);

    const unadvertised = fixtureDependencies({
      txt: { '_mta-sts.example.test': [] },
    });
    await checkDomainPosture('example.test', {}, unadvertised.dependencies);
    assert.equal(unadvertised.calls.some((call) => call.startsWith('MTA-STS ')), false);
  });

  test('reports DNS independently of the registry publisher, whole answer and individual set limits', async () => {
    const ns = ['ns1.example.net', 'ns2.example.net'];
    const short = { nameservers: ns.slice(0, 1) };
    for (const rdap of [null, new Error('No response'), registryRecord({ ...short, domain: 'other.test' }),
      registryRecord({ ...short, domain: null }), registryRecord({ ...short, serverTruncated: true }),
      { ...registryRecord(short), complete: false }]) {
      const report = await checkDomainPosture('example.test', {}, fixtureDependencies({ ns, rdap }).dependencies);
      const check = checkById(report, 'nameservers');
      assert.equal(check.status, 'pass');
      assert.deepEqual(check.records, ns);
      assert.match(check.detail, /comparison unavailable.*DS count unavailable/u);
      assert.match(formatTerminalPosture(report), /DS count unavailable/u);
      for (const id of ['dnssec', 'dnssec_delegation_consistency', 'registration_lock']) {
        assert.equal(checkById(report, id).status, 'info');
      }
    }
    for (const limited of ['ns', 'ds', 'neither']) {
      const parsed = parseRdap('domain', {
        ldhName: 'example.test',
        nameservers: [{ ldhName: ns[0] }, ...(limited === 'ns' ? [{}] : [])],
        secureDNS: { delegationSigned: false, dsData: limited === 'ds' ? [{}] : [] },
      });
      const report = await checkDomainPosture('example.test', {}, fixtureDependencies({ ns, rdap: { parsed } }).dependencies);
      const check = checkById(report, 'nameservers');
      assert.equal(check.status, limited === 'ns' ? 'pass' : 'warning');
      assert.equal(check.detail.includes('comparison unavailable'), limited === 'ns');
      assert.match(check.detail, limited === 'ds' ? /DS count unavailable/u : /0 registry DS records/u);
    }
  });

  test('preserves DNS and RDAP nameserver disagreement as a review warning', async () => {
    const fixture = fixtureDependencies({
      ns: ['ns1.example.net'],
      rdap: registryRecord({ nameservers: ['ns2.example.net'] }),
    });
    const report = await checkDomainPosture('example.test', {}, fixture.dependencies);

    const nameservers = checkById(report, 'nameservers');
    assert.equal(nameservers.status, 'warning');
    assert.match(nameservers.summary, /sets differ/u);
    assert.match(nameservers.detail, /transient|publication-limited/u);
  });
});
