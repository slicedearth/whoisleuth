import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildPostureReport, fetchMtaStsPolicy, matchesMtaPattern, normalizeAuditDomain, normalizeDkimSelectors } from '../lib/domain-posture.mts';
import { requiredValue } from './value-assertions.mts';
import { expandSpfPolicy, SPF_PERMISSIVE_PATH_ISSUE, validateDmarcExternalReporting } from '../lib/domain-posture-analysis.mts';

const RSA_2048_PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoUwDmvRvwyuGHZ0vZBD3z+Zyusi3f+ccPP7s6IGnw5talY8ZpxC8SAB29A4zsGU8azxzEkhiiPeNlal0nBrVu5mfVeCJ8vUMIxiVZf3sSEpPRO9JM0KtF9FjujN2lR2c6pAFIUurSHR5zHsopgZUqzDIfy54PQ2UUMDgzy9avfmCqbStL+t7EHDPaydIw9PrKihG8pdhtiVEX0gbkmVnBSl3BLt5zmN/I7p6MnAJddRXZBQIljpGU4bQh2JpISKaewTpjicPVhmlYM09ssUWUkmIfI55Tf26HwO5N6z9hmEUpWbyVMe0hXTydNUgxJK+460H0f0QQdVHc8sDsgPEcwIDAQAB';

function query<T>(records: T[] = [], error: string | null = null): { records: T[]; error: string | null } {
  return { records, error };
}

function strongInput(): Parameters<typeof buildPostureReport>[1] {
  return {
    spf: query(['v=spf1 include:_spf.example.net -all']),
    dmarc: query(['v=DMARC1; p=reject; sp=reject; np=reject; rua=mailto:dmarc@example.com']),
    dmarcAuthorizations: [{ destination: 'example.com', reportType: 'aggregate', recordName: null, state: 'self', error: null }],
    mx: query([{ priority: 10, exchange: 'mail.example.com' }]),
    dnssec: { value: 'Signed', error: null },
    caa: query([{ critical: 0, issue: 'letsencrypt.org' }]),
    mtaStsDns: query(['v=STSv1; id=20260710']),
    mtaStsPolicy: {
      text: 'version: STSv1\nmode: enforce\nmx: mail.example.com\nmax_age: 86400\n',
      contentType: 'text/plain; charset=utf-8',
      error: null,
    },
    tlsRpt: query(['v=TLSRPTv1; rua=mailto:tls@example.com']),
    bimi: query(['v=BIMI1; l=https://example.com/logo.svg']),
    dkim: [{ selector: 'selector1', records: [`v=DKIM1; p=${RSA_2048_PUBLIC_KEY}`], error: null }],
  };
}

function byId(report: ReturnType<typeof buildPostureReport>, id: string) {
  return requiredValue(report.checks.find((item) => item.id === id));
}

test('distinguishes a logo opt-out and reporting-only CAA from enforcement', () => {
  const input = strongInput();
  input.bimi = query(['v=BIMI1; l=; a=;']);
  input.caa = query([{ critical: 0, iodef: 'mailto:security@example.test' }]);
  const report = buildPostureReport('example.test', input);
  assert.equal(byId(report, 'bimi').status, 'info');
  assert.match(byId(report, 'bimi').summary, /declin/i);
  assert.equal(byId(report, 'caa').status, 'warning');
  assert.match(byId(report, 'caa').summary, /issuance/i);
});

test('does not follow redirects or includes made unreachable by all', async () => {
  const expansion = await expandSpfPolicy('example.test',
    query(['v=spf1 redirect=other.example -all include:third.example']),
    async () => assert.fail('An unreachable branch was queried'));
  assert.equal(expansion.dnsLookupTerms, 0);
  assert.equal(expansion.branches.length, 1);
});

test('SPF expansion-to-report conserves qualifiers, ordering and permissive-path caveats', async () => {
  const fixtures: Record<string, ReturnType<typeof query<string>>> = {
    'allow.example.net': query(['v=spf1 +all']),
    'block.example.net': query(['v=spf1 +all']),
    'redirect.example.net': query(['v=spf1 redirect=allow.example.net']),
    'normal.example.net': query(['v=spf1 ip4:192.0.2.0/24 -all']),
    'failed.example.net': query([], 'fixture resolver failed'),
  };
  for (const [policy, warning, state] of [
    ['v=spf1 include:allow.example.net -all', true, 'complete'],
    ['v=spf1 +include:allow.example.net -all', true, 'complete'],
    ['v=spf1 include:redirect.example.net -all', true, 'complete'],
    ['v=spf1 redirect=allow.example.net', true, 'complete'],
    ['v=spf1 -include:allow.example.net -all', false, 'complete'],
    ['v=spf1 ?include:allow.example.net -all', false, 'complete'],
    ['v=spf1 ~include:allow.example.net -all', false, 'complete'],
    ['v=spf1 -all include:allow.example.net', false, 'complete'],
    ['v=spf1 -all redirect=allow.example.net', false, 'complete'],
    ['v=spf1 -include:block.example.net include:allow.example.net -all', false, 'complete'],
    ['v=spf1 include:normal.example.net -all', false, 'complete'],
    ['v=spf1 ip4:192.0.2.0/24 -all', false, 'complete'],
    ['v=spf1 include:failed.example.net -all', false, 'partial'],
    [`v=spf1 ${Array.from({ length: 11 }, () => 'include:allow.example.net').join(' ')} -all`, false, 'partial'],
    ['v=spf1 include:failed.example.net include:allow.example.net -all', true, 'partial'],
  ] as const) {
    const input = strongInput();
    input.spf = query([policy]);
    const requests: string[] = [];
    input.spfExpansion = await expandSpfPolicy('example.test', input.spf, async hostname => {
      requests.push(hostname);
      return fixtures[hostname] ?? query([]);
    });
    assert.equal(input.spfExpansion.state, state, policy);
    assert.equal(input.spfExpansion.issues.includes(SPF_PERMISSIVE_PATH_ISSUE), warning, policy);
    const report = buildPostureReport('example.test', input);
    const check = byId(report, 'spf');
    if (warning) {
      assert.equal(check.status, 'warning', policy);
      assert.match(check.detail, /permissive \+all evidence/u);
      assert.ok(check.detail.includes(`Expanded policy: ${state}.`));
    } else if (state === 'partial') assert.equal(check.status, 'warning', policy);
    else if (policy === 'v=spf1 include:normal.example.net -all' || policy === 'v=spf1 ip4:192.0.2.0/24 -all') assert.equal(check.status, 'pass', policy);
    assert.equal(requests.length, input.spfExpansion.lookupsUsed - 1, policy);
    assert.deepEqual(Object.keys(input.spfExpansion).sort(), ['branches', 'dnsLookupTerms', 'issues', 'lookupLimit', 'lookupsUsed', 'maxDepth', 'state', 'version', 'voidLookupLimit', 'voidLookups'].sort());
    assert.ok(input.spfExpansion.branches.every(branch => !Object.hasOwn(branch, 'mechanisms') && !Object.hasOwn(branch, 'policy')));
  }
});

test('malformed reporting evidence cannot become a passing posture check', async () => {
  const input = strongInput();
  input.dmarc = query(['v=DMARC1; p=reject; rua=mailto:reports@external.example.net']);
  input.dmarcAuthorizations = await validateDmarcExternalReporting('example.test', input.dmarc, async () => query(['v=DMARC10']));
  input.tlsRpt = query(['v=TLSRPTv1; rua=not-a-uri']);
  const report = buildPostureReport('example.test', input);
  assert.equal(byId(report, 'dmarc').status, 'warning');
  assert.match(byId(report, 'dmarc').summary, /authorisation is incomplete/u);
  assert.equal(byId(report, 'tls_rpt').status, 'danger');
});

describe('selector and MTA-STS hostname normalization', () => {
  test('normalizes IDNs and rejects non-domain audit targets', () => {
    assert.equal(normalizeAuditDomain('BÜCHER.example.'), 'xn--bcher-kva.example');
    assert.equal(normalizeAuditDomain(`example.com${'.'.repeat(100_000)}`), 'example.com');
    assert.equal(normalizeAuditDomain('.example.com'), null);
    assert.equal(normalizeAuditDomain('localhost'), null);
    assert.equal(normalizeAuditDomain('bad label.example'), null);
  });

  test('keeps only unique, valid, bounded DKIM selectors', () => {
    assert.deepEqual(
      normalizeDkimSelectors([' Selector1 ', 'selector1', 'mail.2026', '-bad', '', ...Array(12).fill(0).map((_, i) => `s${i}`)]),
      ['selector1', 'mail.2026', 's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7']
    );
    assert.deepEqual(
      normalizeDkimSelectors([`${'.'.repeat(100_000)}selector${'.'.repeat(100_000)}`]),
      ['selector']
    );
  });

  test('matches exact and wildcard MTA-STS MX patterns without matching the wildcard base', () => {
    assert.equal(matchesMtaPattern('mail.example.com.', 'mail.example.com'), true);
    assert.equal(matchesMtaPattern('mx1.mail.example.com', '*.mail.example.com'), true);
    assert.equal(matchesMtaPattern('mail.example.com', '*.mail.example.com'), false);
    assert.equal(matchesMtaPattern('sub.mx1.mail.example.com', '*.mail.example.com'), false);
    assert.equal(matchesMtaPattern('MAIL.EXAMPLE.TEST.', '*.EXAMPLE.TEST.'), true);
    assert.equal(matchesMtaPattern('notexample.test', '*.example.test'), false);
    assert.equal(matchesMtaPattern('.example.test', '*.example.test'), false);
    assert.equal(matchesMtaPattern('-bad.example.test', '*.example.test'), false);
  });
});

describe('MTA-STS policy transport', () => {
  test('requests only the fixed HTTPS policy URL and does not follow redirects', async () => {
    const calls: Array<{ url: string; redirectsLeft: number | undefined }> = [];
    const result = await fetchMtaStsPolicy('example.test', async (url, _options, redirectsLeft) => {
      calls.push({ url, redirectsLeft });
      return new Response('', {
        status: 302,
        headers: { location: 'http://policy.example.test/mta-sts.txt' },
      });
    });
    assert.deepEqual(calls, [{
      url: 'https://mta-sts.example.test/.well-known/mta-sts.txt',
      redirectsLeft: 0,
    }]);
    assert.equal(result.text, '');
    assert.match(requiredValue(result.error), /HTTP 302/u);
  });

  test('retains a bounded direct HTTPS 200 policy response', async () => {
    const result = await fetchMtaStsPolicy('example.test', async () => new Response(
      'version: STSv1\nmode: testing\nmx: mx.example.test\nmax_age: 86400\n',
      { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } },
    ));
    assert.equal(result.error, null);
    assert.equal(result.contentType, 'text/plain; charset=utf-8');
    assert.match(result.text, /mode: testing/u);
  });

  test('rejects partial and non-200 successful policy responses', async () => {
    for (const status of [200, 201, 206]) {
      const result = await fetchMtaStsPolicy('example.test', async () => new Response(
        'version: STSv1\nmode: enforce\nmx: mx.example.test\nmax_age: 86400\n',
        { status, headers: { 'content-type': 'text/plain', ...(status !== 201 ? { 'content-range': 'bytes 0-63/128' } : {}) } },
      ));
      assert.equal(result.text, '');
      assert.match(requiredValue(result.error), status === 200 ? /partial response/u : new RegExp(`HTTP ${status}`, 'u'));
    }
  });
});

describe('buildPostureReport', () => {
  test('does not treat a multi-label MX as covered by a wildcard policy', () => {
    const input = strongInput();
    input.mx = query([{ priority: 10, exchange: 'sub.mail.example.test' }]);
    input.mtaStsPolicy = {
      text: 'version: STSv1\nmode: enforce\nmx: *.example.test\nmax_age: 86400\n',
      contentType: 'text/plain', error: null,
    };
    const result = byId(buildPostureReport('example.test', input), 'mta_sts');
    assert.equal(result.status, 'danger');
    assert.match(result.detail ?? '', /sub\.mail\.example\.test/u);
  });
  test('reports a fully configured domain without warnings or dangers', () => {
    const report = buildPostureReport('example.com', strongInput());
    assert.equal(report.summary.danger, 0);
    assert.equal(report.summary.warning, 0);
    assert.equal(report.summary.pass, 9);
  });

  test('treats missing SPF and DMARC as actionable weaknesses', () => {
    const input = strongInput();
    input.spf = query([]);
    input.dmarc = query([]);
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'spf').status, 'warning');
    assert.equal(byId(report, 'dmarc').status, 'danger');
    assert.equal(byId(report, 'bimi').status, 'warning');
  });

  test('flags an advertised MTA-STS policy that omits a live MX host', () => {
    const input = strongInput();
    input.mx = query([
      { priority: 10, exchange: 'mail.example.com' },
      { priority: 20, exchange: 'backup.example.com' },
    ]);
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'mta_sts').status, 'danger');
    assert.match(byId(report, 'mta_sts').detail, /backup\.example\.com/);
  });

  test('withholds MTA-STS coverage when MX evidence failed or is malformed', () => {
    const failed = strongInput();
    failed.mx = query([], 'MX resolver timed out');
    const failedCheck = byId(buildPostureReport('example.com', failed), 'mta_sts');
    assert.equal(failedCheck.status, 'info');
    assert.match(failedCheck.summary, /coverage could not be evaluated/iu);

    const malformed = strongInput();
    malformed.mx = query([{ priority: 10, exchange: 'bad host' }]);
    const malformedCheck = byId(buildPostureReport('example.com', malformed), 'mta_sts');
    assert.equal(malformedCheck.status, 'info');
    assert.match(malformedCheck.summary, /coverage is incomplete/iu);
  });

  test('does not claim a DNS policy is absent when its query failed', () => {
    const input = strongInput();
    input.caa = query([], 'resolver timed out');
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'caa').status, 'info');
    assert.match(byId(report, 'caa').summary, /could not be completed/);
  });

  test('explains that DKIM was not checked when no selectors were supplied', () => {
    const input = strongInput();
    input.dkim = [];
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'dkim').status, 'info');
    assert.match(byId(report, 'dkim').summary, /no selectors configured/);
  });

  test('accepts null MX as an explicit no-inbound-mail posture', () => {
    const input = strongInput();
    input.mx = query([{ priority: 0, exchange: '' }]);
    input.mtaStsDns = query([]);
    input.mtaStsPolicy = null;
    input.tlsRpt = query([]);
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'mx').status, 'pass');
    assert.equal(byId(report, 'mta_sts').status, 'info');
    assert.equal(byId(report, 'tls_rpt').status, 'info');
  });

  test('keeps missing mail policies separate from failed, empty and null MX evidence', () => {
    for (const [mx, detail, status] of [
      [query([], 'MX resolver timed out'), /applicability is unknown.*MX lookup failed/iu, 'info'],
      [query([], 'SERVFAIL'), /applicability is unknown.*MX lookup failed/iu, 'info'],
      [query([]), /No MX records were observed.*does not establish/iu, 'info'],
      [query([{ priority: 0, exchange: '.' }]), /Null MX explicitly declares/iu, 'info'],
      [query([{ priority: 10, exchange: 'mail.example.test' }]), /^$/u, 'warning'],
      [query([{ priority: 10, exchange: 'bad host' }]), /applicability is unknown.*MX evidence is incomplete/iu, 'info'],
    ] as const) {
      const input = strongInput();
      input.mx = mx;
      input.tlsRpt = query([]);
      input.mtaStsDns = query([]);
      for (const id of ['tls_rpt', 'mta_sts']) {
        const item = byId(buildPostureReport('example.test', input), id);
        assert.equal(item.status, status);
        assert.match(item.detail, detail);
        if (status === 'info') assert.equal(item.remediation, '');
      }
      if (mx.error) assert.equal(byId(buildPostureReport('example.test', input), 'mx').status, 'info');
    }
  });

  test('never treats truncated DS evidence as a complete consistency result', () => {
    const input = strongInput();
    input.registry = { statuses: [], nameservers: [], dsRecordCount: 0, dsDataTruncated: true, error: null };
    for (const value of ['Signed', 'Unsigned']) {
      input.dnssec.value = value;
      for (const count of [0, 1]) {
        input.registry.dsRecordCount = count;
        const item = byId(buildPostureReport('example.test', input), 'dnssec_delegation_consistency');
        assert.equal(item.status, 'info');
        assert.match(item.summary, /incomplete/u);
        assert.equal(item.remediation, '');
      }
    }
    input.registry.dsDataTruncated = false;
    input.registry.dsRecordCount = 0;
    assert.equal(byId(buildPostureReport('example.test', input), 'dnssec_delegation_consistency').status, 'pass');
    assert.equal(byId(buildPostureReport('example.test', input), 'dnssec').status, 'warning');
  });

  test('keeps enforced DMARC actionable when aggregate reporting is absent', () => {
    const input = strongInput();
    input.dmarc = query(['v=DMARC1; p=reject; sp=reject; np=reject']);
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'dmarc').status, 'warning');
    assert.match(byId(report, 'dmarc').summary, /reporting is not configured/);
  });

  test('evaluates defensive no-mail posture without treating it as an active-mail profile', () => {
    const input = strongInput();
    input.spf = query(['v=spf1 -all']);
    input.mx = query([{ priority: 0, exchange: '' }]);
    input.mailProtectionProfile = 'defensive_no_mail';
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'defensive_mail_profile').status, 'pass');

    input.spf = query(['v=spf1 include:_spf.example.net -all']);
    assert.equal(byId(buildPostureReport('example.com', input), 'defensive_mail_profile').status, 'warning');

    for (const policy of [
      'v=spf1 ip4:192.0.2.0/24 -all',
      'v=spf1 ip6:2001:db8::/32 -all',
      'v=spf1 ?ip4:192.0.2.1 -all',
      'v=spf1 -include:invalid..example -all',
      'v=spf1 -exists:invalid..example -all',
    ]) {
      input.spf = query([policy]);
      assert.equal(byId(buildPostureReport('example.com', input), 'defensive_mail_profile').status, 'warning', policy);
    }
    input.spf = query(['v=spf1 -ip4:192.0.2.0/24 -all']);
    assert.equal(byId(buildPostureReport('example.com', input), 'defensive_mail_profile').status, 'pass');
  });

  test('keeps retired DKIM selector publication separate from active key validation', () => {
    const input = strongInput();
    input.dkim.push({ selector: 'retired', retired: true, records: [`v=DKIM1; p=${RSA_2048_PUBLIC_KEY}`], error: null });
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'dkim').status, 'pass');
    assert.equal(byId(report, 'dkim_retired').status, 'warning');
    assert.match(byId(report, 'dkim_retired').summary, /remain published/u);
  });

  test('reports registry transfer restrictions and delegation disagreement as separate evidence', () => {
    const input = strongInput();
    input.registry = {
      statuses: ['client transfer prohibited'],
      nameservers: ['ns1.example.net'],
      dsRecordCount: 1,
      error: null,
    };
    input.nameservers = query(['ns2.example.net']);
    const report = buildPostureReport('example.com', input);
    assert.equal(byId(report, 'registration_lock').status, 'pass');
    assert.equal(byId(report, 'nameservers').status, 'warning');
  });

  test('keeps DNSSEC delegation and retained DS consistency source-attributed', () => {
    const input = strongInput();
    input.registry = {
      statuses: [],
      nameservers: [],
      dsRecordCount: 1,
      error: null,
    };
    assert.equal(byId(buildPostureReport('example.test', input), 'dnssec_delegation_consistency').status, 'pass');

    input.registry.dsRecordCount = 0;
    const missingDs = byId(buildPostureReport('example.test', input), 'dnssec_delegation_consistency');
    assert.equal(missingDs.status, 'info');
    assert.match(missingDs.detail, /keys instead of DS/iu);

    input.registry.dsDataTruncated = true;
    assert.equal(byId(buildPostureReport('example.test', input), 'dnssec_delegation_consistency').status, 'info');

    input.dnssec.value = 'Unsigned';
    input.registry.dsDataTruncated = false;
    input.registry.dsRecordCount = 1;
    assert.equal(byId(buildPostureReport('example.test', input), 'dnssec_delegation_consistency').status, 'warning');
  });
});

test('DMARC posture follows RFC 9989 test mode and keeps failure reports distinct from aggregate reports', async () => {
  const input = strongInput();
  input.dmarc = query(['v=DMARC1; p=reject; sp=reject; np=reject; t=y; rua=mailto:dmarc@example.com; ruf=mailto:failures@example.com']);
  const dmarc = byId(buildPostureReport('example.com', input), 'dmarc');
  assert.match(dmarc.summary, /test mode \(t=y\): p=reject applies as quarantine/u);
  assert.match(dmarc.detail ?? '', /failure reports can contain message header fields or content, including personal information/u);
});
