import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildCliLookupBrief, formatCliLookupBrief } from '../cli/lookup-brief.mts';
import { MAX_TERMINAL_VALUE_LENGTH } from '../cli/formatters/terminal.mts';
import { runCli } from '../cli/runner.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { classifyQuery } from '../lib/classify.mts';
import { parseRdap } from '../lib/rdap.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';

const NOW = '2026-08-05T02:00:00.000Z';

function lookup() {
  return {
    schema: 'whoisleuth.cli.lookup', version: 1, generatedAt: NOW, mode: 'deep', query: 'example.test', type: 'domain', registrableDomain: 'example.test',
    diagnostics: { rdap: { status: 'success', observedAt: NOW }, whois: { status: 'partial', observedAt: NOW } },
    rdap: { parsed: { domain: 'EXAMPLE.TEST', registrar: { name: 'Example Registrar' }, lifecycle: { createdDateIso: '2024-01-02T00:00:00.000Z' } } },
    whois: { parsed: {} },
    availability: { state: 'registered', activityStatus: 'active', pageTitle: 'Example service', dns: { status: 'success' }, http: { status: 'success' }, tls: { status: 'unavailable' } },
  };
}

function sourceBranch(output: string, label: string): string {
  const lines = output.split('\n');
  const start = lines.findIndex(line => line.trimStart().startsWith(`${label} [`));
  assert.ok(start >= 0, `The ${label} source must be present`);
  const indentation = lines[start]!.length - lines[start]!.trimStart().length;
  let end = start + 1;
  while (end < lines.length && lines[end]!.trim()
    && lines[end]!.length - lines[end]!.trimStart().length > indentation) end += 1;
  return lines.slice(start, end).join('\n');
}

describe('CLI Lookup brief', () => {
  test('separates facts from incomplete sources without copying raw evidence', () => {
    const brief = buildCliLookupBrief(JSON.stringify({ ...lookup(), rawWhois: 'private raw value' }), NOW);
    assert.equal(brief.target, 'example.test');
    assert.equal(brief.version, 3);
    const registrar = brief.facts.find((item) => item.label === 'Registrar' && item.value === 'Example Registrar');
    assert.equal(registrar?.source.label, 'Registry RDAP');
    assert.equal(registrar?.source.observedAt, NOW);
    assert.ok(brief.unknowns.includes('whois: partial'));
    assert.ok(brief.unknowns.includes('tls: unavailable'));
    assert.ok(brief.actionPlan.every((item) => item.expectedOutcome.length > 20));
    assert.match(brief.actionPlan.find((item) => item.id === 'source-state-review')?.expectedOutcome ?? '', /transient|persistent/u);
    assert.doesNotMatch(JSON.stringify(brief), /private raw value/u);
    assert.match(formatCliLookupBrief(brief), /Source-attributed facts/u);
    assert.doesNotMatch(formatCliLookupBrief(brief), /Verified facts/u);
    assert.match(formatCliLookupBrief(brief), /Recommended manual actions/u);
  });

  test('groups selected facts under their source without turning an empty branch into absence', () => {
    const brief = buildCliLookupBrief(JSON.stringify(lookup()), NOW);
    const before = JSON.stringify(brief);
    const output = formatCliLookupBrief(brief);
    const registry = sourceBranch(output, 'Registry RDAP');
    assert.match(registry, /\[success; observed 2026-08-05T02:00:00\.000Z\]/);
    assert.match(registry, /Registrar: Example Registrar/);
    assert.match(registry, /Created: 2024-01-02T00:00:00\.000Z/);
    assert.doesNotMatch(registry, /Page title|Website activity/);
    const http = sourceBranch(output, 'HTTP and static page identity');
    assert.match(http, /\[success; source time not recorded\]/);
    assert.match(http, /Page title: Example service/);
    assert.match(http, /Website activity: active/);
    assert.doesNotMatch(http, /Registrar:|Created:/);
    const dns = sourceBranch(output, 'DNS');
    assert.match(dns, /\[success; source time not recorded\]/);
    assert.match(dns, /No fact selected for this brief/);
    const whois = sourceBranch(output, 'WHOIS');
    assert.match(whois, /\[partial; observed 2026-08-05T02:00:00\.000Z\]/);
    assert.match(whois, /No fact selected for this brief/);
    assert.match(sourceBranch(output, 'TLS'), /\[unavailable; source time not recorded\]/);
    assert.doesNotMatch(dns + whois, /source (?:empty|absent)|no (?:records|evidence)/i);
    assert.equal(JSON.stringify(brief), before);
  });

  test('retains conflicting publication values with separate source states and times', () => {
    const source = lookup();
    source.diagnostics.rdap = { status: 'success', observedAt: NOW };
    source.diagnostics.whois = { status: 'complete', observedAt: '2026-08-05T01:59:00.000Z' };
    source.rdap.parsed.registrar = { name: 'Registry Registrar' };
    Object.assign(source.whois.parsed, { registrar: 'WHOIS Registrar' });
    const brief = buildCliLookupBrief(JSON.stringify(source), NOW);
    assert.deepEqual(brief.contradictions[0], {
      field: 'Registrar',
      detail: 'Registry RDAP and WHOIS publish different values for Registrar.',
      observations: [
        { source: brief.sourceHealth[0], state: 'value', value: 'Registry Registrar' },
        { source: brief.sourceHealth[2], state: 'value', value: 'WHOIS Registrar' },
      ],
    });
    const rendered = formatCliLookupBrief(brief);
    assert.match(rendered, new RegExp(`Registry Registrar.*observed ${NOW.replaceAll('.', '\\.')}`, 'u'));
    assert.match(rendered, /WHOIS Registrar.*observed 2026-08-05T01:59:00.000Z/u);
    assert.match(rendered, /Registry Registrar \(value state: value; source state: success;/);
    assert.match(rendered, /WHOIS Registrar \(value state: value; source state: complete;/);
  });

  test('reads registration and expiry dates from the canonical RDAP parser lifecycle', () => {
    const source = lookup();
    const parsed = parseRdap('domain', {
      ldhName: 'EXAMPLE.TEST',
      events: [
        { eventAction: 'registration', eventDate: '2024-01-02T00:00:00Z' },
        { eventAction: 'expiration', eventDate: '2028-03-04T00:00:00Z' },
      ],
    });
    assert.ok(parsed);
    Object.assign(source.rdap, {
      parsed: { ...parsed, registrar: { name: 'Example Registrar' } },
    });
    const brief = buildCliLookupBrief(JSON.stringify(source), NOW);
    assert.equal(brief.facts.find((item) => item.id === 'created')?.value, '2024-01-02T00:00:00.000Z');
    assert.equal(brief.facts.find((item) => item.id === 'expires')?.value, '2028-03-04T00:00:00.000Z');
    Object.assign(source.rdap.parsed, { eventsTruncated: true });
    const truncated = buildCliLookupBrief(JSON.stringify(source), NOW);
    assert.equal(truncated.facts.some(item => item.id === 'created' || item.id === 'expires'), false);

    Object.assign(source.rdap, {
      parsed: { registrar: { name: 'Example Registrar' }, lifecycle: {} },
    });
    const missing = buildCliLookupBrief(JSON.stringify(source), NOW);
    assert.equal(missing.facts.some((item) => item.id === 'created' || item.id === 'expires'), false);
  });

  test('registration facts come from the publication that names the domain and omit values an omission can affect', () => {
    const facts = (rdap: object, whois: object = {}, decision = 'rdap', limits: Readonly<{ diagnostic?: object; answer?: object }> = {}) => {
      const source = lookup();
      source.diagnostics.whois.status = 'complete';
      Object.assign(source.diagnostics.rdap, limits.diagnostic);
      Object.assign(source.rdap, { parsed: { registrar: { name: 'RDAP Registrar' }, nameservers: ['ns.rdap.example'], dnssec: 'signed', ...rdap } }, limits.answer);
      Object.assign(source.whois, { parsed: { domainName: 'example.test', registrar: 'WHOIS Registrar', nameservers: ['ns.whois.example'], dnssec: 'signed', ...whois } });
      Object.assign(source.availability, { source: decision, dnssec: 'signed' });
      const brief = buildCliLookupBrief(JSON.stringify(source), NOW);
      return { withheld: brief.limitations.some(item => /registration values are left out/u.test(item)),
        values: ['registrar', 'name-servers', 'dnssec'].map(id => { const item = brief.facts.find(fact => fact.id === id); return item ? `${item.value} (${item.source.id})` : null; }) };
    };
    const RDAP = ['RDAP Registrar (rdap)', 'ns.rdap.example (rdap)', 'signed (rdap)'];
    assert.deepEqual(facts({ domain: 'EXAMPLE.TEST.' }), { withheld: false, values: RDAP });
    for (const domain of ['other.test', undefined]) {
      assert.deepEqual(facts({ domain }, {}, 'whois'), { withheld: false, values: ['WHOIS Registrar (whois)', 'ns.whois.example (whois)', 'signed (whois)'] }, String(domain));
    }
    // The decision repeats DNSSEC from the RDAP publication that WHOIS replaced.
    for (const domain of ['other.test', undefined]) {
      assert.deepEqual(facts({ domain }), { withheld: true, values: ['WHOIS Registrar (whois)', 'ns.whois.example (whois)', null] }, String(domain));
    }
    for (const domain of ['other.test', undefined]) {
      for (const domainName of ['third.test', undefined]) {
        assert.deepEqual(facts({ domain }, { domainName }), { withheld: true, values: [null, null, null] }, `${domain} ${domainName}`);
      }
    }
    for (const limit of [{ complete: false }, { truncated: true }]) {
      for (const limits of [{ diagnostic: limit }, { answer: limit }]) {
        assert.deepEqual(facts({ domain: 'example.test' }, {}, 'rdap', limits), { withheld: true, values: [null, null, null] }, JSON.stringify(limits));
      }
    }
    // DNSSEC is what the named publication states, not what the decision repeats.
    const dnssec = (id: string, extra: object) => {
      const { values, withheld } = id === 'rdap' ? facts({ domain: 'example.test', ...extra }) : facts({ domain: 'other.test' }, extra, 'whois');
      return [values[2], withheld];
    };
    for (const id of ['rdap', 'whois']) {
      assert.deepEqual(dnssec(id, { dnssec: 'signed' }), [`signed (${id})`, false]);
      assert.deepEqual(dnssec(id, { dnssec: 'unsigned' }), [`unsigned (${id})`, false]);
      for (const extra of [{ dnssec: null }, { dnssecTruncated: true }, { dnssec: 'unsigned', serverTruncated: true }]) {
        assert.deepEqual(dnssec(id, extra), [null, true], `${id} ${JSON.stringify(extra)}`);
      }
    }
    // An independent decision value stays, and nothing is reported as left out when the publication had no value to give.
    assert.deepEqual(facts({ domain: 'other.test', registrar: null, nameservers: [] }, { domainName: 'third.test' }, 'dns'),
      { withheld: false, values: [null, null, 'signed (availability)'] });
    assert.deepEqual(facts({ domain: 'example.test', serverTruncated: true }), { withheld: true, values: [null, null, null] });
    assert.deepEqual(facts({ domain: 'example.test', truncatedEntityRoles: ['registrar'] }), { withheld: true, values: [null, RDAP[1], RDAP[2]] });
    assert.deepEqual(facts({ domain: 'example.test', nameserversTruncated: true }).values, [RDAP[0], null, RDAP[2]]);
    assert.deepEqual(facts({ domain: 'example.test', entitiesTruncated: true, eventsTruncated: true }), { withheld: false, values: RDAP });
  });

  test('registration dates come only from a publication that names the domain', () => {
    const DATE = '2024-01-02T00:00:00.000Z';
    const created = (domain: string | null, whois: object | null) => {
      const source = lookup();
      Object.assign(source.rdap.parsed, { domain });
      if (whois) {
        source.diagnostics.whois.status = 'complete';
        Object.assign(source.whois.parsed, { createdDateIso: DATE }, whois);
      }
      return buildCliLookupBrief(JSON.stringify(source), NOW).facts.find(item => item.id === 'created')?.source.id;
    };
    assert.equal(created('EXAMPLE.TEST.', null), 'rdap');
    for (const domain of ['other.test', null]) {
      assert.equal(created(domain, { domainName: 'example.test' }), 'whois');
      assert.equal(created(domain, { domainName: 'third.test' }), undefined);
      assert.equal(created(domain, null), undefined);
    }
  });

  test('sanitises retained page identity before building and presenting a brief', () => {
    const source = lookup();
    source.availability.pageTitle = 'Account\u009b\u202e centre\u00ad';
    const brief = buildCliLookupBrief(JSON.stringify(source), NOW);
    const pageTitle = brief.facts.find((item) => item.label === 'Page title');
    assert.equal(pageTitle?.value, 'Account centre');
    assert.doesNotMatch(formatCliLookupBrief(brief), /[\u0080-\u009f]|\p{Default_Ignorable_Code_Point}/u);
  });

  test('keeps the existing selected-value bound without losing source grouping', () => {
    const source = lookup();
    source.availability.pageTitle = `${'Long title '.repeat(100)}hidden-tail`;
    const brief = buildCliLookupBrief(JSON.stringify(source), NOW);
    const value = brief.facts.find(item => item.id === 'page-title')!.value;
    assert.equal(value.length, 300);
    const rendered = formatCliLookupBrief(brief);
    const title = sourceBranch(rendered, 'HTTP and static page identity')
      .split('\n').find(line => line.trimStart().startsWith('Page title:'))!
      .trimStart().slice('Page title: '.length);
    assert.equal(title.length, MAX_TERMINAL_VALUE_LENGTH);
    assert.ok(title.endsWith('…'));
    assert.ok(value.startsWith(title.slice(0, -1)));
    assert.doesNotMatch(rendered, /hidden-tail/);
    assert.equal(rendered.split('Page title:').length - 1, 1);
  });

  test('separates the registration target and observed host, without treating incomplete page checks as absence', () => {
    const host = 'portal.example.test';
    const source = lookup();
    Object.assign(source.rdap.parsed, { dnssec: 'signed' });
    for (const [page, hasPasswordField] of [
      ['complete', false], ['partial', false], ['partial', true], ['unavailable', false], [undefined, false],
    ] as const) {
      const raw = serializeCliLookupDocument(buildCliLookupDocument(host, classifyQuery(host), {
        ...source,
        availability: {
          ...source.availability,
          domain: source.registrableDomain,
          source: 'rdap',
          dnssec: 'signed',
          // A historical Lookup without an explicit scope collected at the apex.
          ...(page ? { observationHostname: host, webCollectionQuality: capturedWebCollectionQuality(page, 'unknown') } : {}),
          hasPasswordField,
          pageIdentity: { forms: { externalActionOrigins: [] } },
        },
      }, NOW, 'deep'));
      const brief = buildCliLookupBrief(raw, NOW);
      assert.equal(brief.target, source.registrableDomain);
      assert.equal(brief.observationHostname, page ? host : source.registrableDomain);
      assert.equal(brief.facts.find(item => item.id === 'registrar')?.source.id, 'rdap');
      assert.equal(brief.facts.find(item => item.id === 'dnssec')?.source.id, 'rdap');
      assert.equal(brief.sourceHealth.find(item => item.id === 'page_analysis')?.state, page ?? 'unknown');
      const password = brief.facts.find(item => item.id === 'password-input');
      if (page === 'complete') assert.match(password?.value ?? '', /^not observed/i);
      else if (hasPasswordField) assert.match(password?.value ?? '', /^observed/i);
      else assert.equal(password, undefined);
      assert.equal(brief.facts.some(item => item.id === 'external-form-actions'), page === 'complete');
      assert.equal(formatCliLookupBrief(brief).includes(host), page !== undefined);
    }
  });

  test('surfaces local certificate warning data as a review lead rather than a verdict', () => {
    const source = lookup();
    Object.assign(source, {
      sslbl: {
        sslblVersion: 1,
        source: 'sslbl',
        status: 'success',
        verdict: 'listed',
        complete: true,
        observedAt: NOW,
        fingerprintSha1: 'ab'.repeat(20),
        snapshot: { sourceUpdatedAt: '2026-08-04T00:00:00.000Z' },
      },
    });
    const brief = buildCliLookupBrief(JSON.stringify(source), NOW);
    const warningFact = brief.facts.find((item) => item.id === 'certificate-warning-data');
    assert.equal(warningFact?.value, 'Listed certificate review lead');
    assert.equal(warningFact?.source.label, 'Local SSLBL certificate snapshot');
    assert.equal(warningFact?.source.observedAt, NOW);
    assert.match(brief.actionPlan.find((item) => item.id === 'certificate-warning-review')?.expectedOutcome ?? '', /without treating it alone as a maliciousness verdict/u);
    assert.match(formatCliLookupBrief(brief), /Certificate warning data: Listed certificate review lead/u);
  });

  test('a later brief cannot restore an invalid capture clock from a fallback or a different source', () => {
    const source = lookup();
    const later = '2026-08-05T02:00:00.001Z';
    Object.assign(source.availability, {
      dns: { status: 'success', observedAt: NOW, checkedAt: later },
      http: { status: 'success', observedAt: later, checkedAt: NOW },
      pageIdentity: { status: 'success', observedAt: NOW },
      tls: { status: 'success', observedAt: '2026-08-05T12:00:00+10:00', checkedAt: NOW },
    });
    Object.assign(source, {
      sslbl: { status: 'success', observedAt: later, snapshot: { sourceUpdatedAt: NOW } },
    });
    const brief = buildCliLookupBrief(JSON.stringify(source), later);
    const bySource = (id: string) => brief.sourceHealth.find(item => item.id === id)?.observedAt;
    for (const id of ['dns', 'http', 'sslbl']) assert.equal(bySource(id), null, id);
    assert.equal(bySource('page_analysis'), NOW);
    assert.equal(bySource('tls'), NOW);
    assert.match(brief.limitations.join(' '), /HTTP: observation time withheld/u);
  });

  test('a slow brief clock withholds only later sources, including nested facts', () => {
    const source = lookup();
    const before = '2026-08-05T01:59:59.999Z';
    Object.assign(source.availability.dns, { observedAt: NOW });
    Object.assign(source.availability.http, { observedAt: before });
    const brief = buildCliLookupBrief(JSON.stringify(source), before);
    assert.equal(brief.observedAt, NOW);
    assert.equal(brief.sourceHealth.find(item => item.id === 'dns')?.observedAt, null);
    assert.equal(brief.sourceHealth.find(item => item.id === 'http')?.observedAt, before);
    assert.equal(brief.facts.find(item => item.id === 'registrar')?.source.observedAt, null);
    // A source that this review cannot date is limited, and the others keep the state that the file gives them.
    const states = (review: typeof brief) => Object.fromEntries(review.sourceHealth.map(({ id, state }) => [id, state]));
    const dated = buildCliLookupBrief(JSON.stringify(source), NOW);
    assert.deepEqual([states(dated).dns, states(dated).rdap], ['success', 'success']);
    assert.deepEqual(states(brief), { ...states(dated), dns: 'partial', rdap: 'partial' });
    assert.equal(brief.facts.find(item => item.id === 'registrar')?.source.state, 'partial');
    assert.match(formatCliLookupBrief(brief), /saved Lookup time is later than this brief/u);
  });

  test('a source is limited by a refused time that its file records, and not by one that was never recorded', () => {
    const source = lookup();
    const undated = { status: 'success', observedAt: null };
    Object.assign(source.availability, { http: undated, tls: undated });
    const states = (clockIssues?: Readonly<Record<string, unknown>>) => {
      const file = { ...source, diagnostics: { ...source.diagnostics, ...(clockIssues ? { clockIssues } : {}) } };
      const { sourceHealth } = buildCliLookupBrief(JSON.stringify(file), NOW);
      return ['http', 'tls'].map(id => sourceHealth.find(item => item.id === id)).map(item => [item?.state, item?.observedAt]);
    };
    assert.deepEqual(states(), [['success', null], ['success', null]]);
    assert.deepEqual(states({ http: { timeStatus: 'rejected' } }), [['partial', null], ['success', null]]);
  });

  test('routes the offline command without collecting', async () => {
    const raw = JSON.stringify(lookup());
    const expected = buildCliLookupBrief(raw, NOW);
    let requests = 0;
    const denied = () => { requests += 1; throw new Error('Offline brief attempted collection.'); };
    for (const mode of [[], ['--json'], ['--quiet']]) {
      let stdout = '', stderr = '';
      const code = await runCli(['brief', '--no-color', ...mode], {
        stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } }, now: () => NOW,
        readArtifactInput: async () => raw,
        runUnifiedLookup: denied, safeFetch: denied, resolvePublicAddresses: denied,
        whoisQuery: denied, fetchHomepage: denied, collectTlsIntelligence: denied,
      });
      assert.equal(code, EXIT_CODES.SUCCESS, stderr);
      assert.equal(stderr, '');
      assert.equal(requests, 0);
      if (mode.includes('--json')) assert.deepEqual(JSON.parse(stdout), expected);
      else if (mode.includes('--quiet')) assert.equal(stdout, '');
      else {
        assert.match(sourceBranch(stdout, 'Registry RDAP'), /Registrar: Example Registrar/);
        assert.match(sourceBranch(stdout, 'TLS'), /unavailable/);
      }
    }
  });
});
