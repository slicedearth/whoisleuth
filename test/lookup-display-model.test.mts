import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildLookupLifecycleDates,
  buildLookupNetworkDisplay,
  buildLookupPageDisplay,
  buildLookupRegistryDisplay,
} from '../frontend/src/lib/analysis/lookup-display-model.ts';
import { registrationSourceNotice, registrationTraceState } from '../frontend/src/lib/analysis/lookup-registry-display.ts';
import { buildLookupPageProfileDisplay } from '../frontend/src/lib/analysis/lookup-page-profile-display.ts';
import {
  deliveryMetadataDisplay,
  publicationMetadataDisplay,
} from '../frontend/src/lib/analysis/lookup-homepage-metadata-display.ts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';
import { extractHtmlSignals } from '../lib/html-signals.mts';
import { buildHttpObservation, failedHttpObservation, skippedHttpObservation } from '../lib/http-intelligence.mts';
import {
  MAX_LOOKUP_DISPLAY_ARRAY_ITEMS,
  MAX_LOOKUP_DISPLAY_RECORDS,
  MAX_LOOKUP_DISPLAY_STRING_ITEMS,
  MAX_LOOKUP_DISPLAY_TEXT_LENGTH,
  rec,
  records,
  show,
  stringList,
  type JsonRecord,
} from '../frontend/src/lib/analysis/lookup-display-shared.ts';

test('keeps generic Lookup display fallbacks bounded and makes joined-value omission visible', () => {
  const recordValues = Array.from({ length: MAX_LOOKUP_DISPLAY_RECORDS + 25 }, (_, index) => ({ index }));
  assert.equal(records(recordValues).length, MAX_LOOKUP_DISPLAY_RECORDS);

  const strings = Array.from({ length: MAX_LOOKUP_DISPLAY_STRING_ITEMS + 25 }, (_, index) => `value-${index}\u0000`);
  const projected = stringList(strings);
  assert.equal(projected.length, MAX_LOOKUP_DISPLAY_STRING_ITEMS);
  assert.ok(projected.every((value) => value.length <= 1_024 && !/[\u0000-\u001f\u007f]/u.test(value)));

  const displayed = show(Array.from({ length: MAX_LOOKUP_DISPLAY_ARRAY_ITEMS + 6 }, (_, index) => `value-${index}`));
  assert.match(displayed, /… \(\+6 more\)$/u);
  assert.ok(displayed.length <= MAX_LOOKUP_DISPLAY_TEXT_LENGTH);
  assert.equal(show('x'.repeat(MAX_LOOKUP_DISPLAY_TEXT_LENGTH + 20)).length, MAX_LOOKUP_DISPLAY_TEXT_LENGTH);
  assert.deepEqual(stringList([Array.from({ length: 500 }, () => 'nested')]), []);
  assert.match(show(Array.from({ length: 500 }, () => 'nested')), /… \(\+436 more\)$/u);

  const cyclic: Record<string, unknown> = {};
  cyclic.name = cyclic;
  assert.equal(show(cyclic), '…');
});

test('derives registration authority trace state from source health rather than placeholder rows', () => {
  assert.equal(registrationTraceState('skipped', { hasPublication: true }), 'skipped');
  assert.equal(registrationTraceState('disabled', { hasPublication: true }), 'disabled');
  assert.equal(registrationTraceState('error', { hasPublication: true }), 'error');
  assert.equal(registrationTraceState('unsupported', { hasPublication: true }), 'unsupported');
  assert.equal(registrationTraceState('success', { hasPublication: false }), 'partial');
  assert.equal(registrationTraceState('success', { hasPublication: true }), 'complete');
});

test('explains absent registration services without replacing errors or not-found evidence', () => {
  assert.match(registrationSourceNotice('WHOIS', 'unsupported'), /No WHOIS service.*not a failed lookup/u);
  assert.match(registrationSourceNotice('RDAP', 'unsupported'), /No RDAP service.*domain-absence/u);
  assert.match(registrationSourceNotice('WHOIS', 'skipped'), /not queried/u);
  assert.match(registrationSourceNotice('RDAP', 'disabled'), /disabled/u);
  assert.equal(registrationSourceNotice('WHOIS', 'skipped', 'Requires permission.'), 'Requires permission.');
  for (const status of ['error', 'partial', 'not_found', 'success', 'complete', 'unknown']) {
    assert.equal(registrationSourceNotice('WHOIS', status, 'Not a replacement for the real source state'), '');
  }
  const bounded = registrationSourceNotice('WHOIS', 'skipped', `not queried\u0000${'x'.repeat(400)}`);
  assert.ok(bounded.length <= 300);
  assert.doesNotMatch(bounded, /\u0000/u);
});

test('projects fixed homepage metadata without retaining source values or inventing absence', () => {
  const publication = publicationMetadataDisplay(pagePublicationMetadataFixture());
  const delivery = deliveryMetadataDisplay(httpDeliveryMetadataFixture());
  assert.equal(publication?.complete, true);
  assert.match(publication?.rows.find((row) => row.id === 'publication.headings')?.value || '', /2 total · H1 1/u);
  assert.match(publication?.rows.find((row) => row.id === 'publication.twitter.fields')?.value || '', /title, image/u);
  assert.equal(delivery?.complete, true);
  assert.equal(delivery?.rows.find((row) => row.id === 'delivery.encoding.codings')?.value, 'br, gzip');
  assert.match(delivery?.rows.find((row) => row.id === 'delivery.cache.validators')?.value || '', /ETag Syntactically valid/u);
  assert.equal(publicationMetadataDisplay(null), null);
  assert.equal(deliveryMetadataDisplay(null), null);
  assert.equal(publicationMetadataDisplay({ ...pagePublicationMetadataFixture(), rawMeta: 'private value' }), null);
  assert.equal(deliveryMetadataDisplay({ ...httpDeliveryMetadataFixture(), rawHeaders: 'private value' }), null);
  assert.doesNotMatch(JSON.stringify({ publication, delivery }), /private value|W\/|Wed,|https:\/\//u);
});

test('qualifies incomplete homepage counts and malformed cache values without inventing absence', async () => {
  const localAttributeCap = (await extractHtmlSignals(
    `<body><img alt="${'x'.repeat(2_049)}"></body>`,
    'example.com',
  )).pageIdentity?.publicationMetadata;
  const localDisplay = publicationMetadataDisplay(localAttributeCap);
  assert.match(localDisplay?.rows.find((row) => row.id === 'publication.images')?.value || '', /^1 images/u);
  assert.doesNotMatch(localDisplay?.rows.find((row) => row.id === 'publication.images')?.value || '', /At least/iu);

  const documentCap = (await extractHtmlSignals(
    '<body><h1>Example</h1><img></body>',
    'example.com',
    { sourceTruncated: true },
  )).pageIdentity?.publicationMetadata;
  const cappedDisplay = publicationMetadataDisplay(documentCap);
  assert.match(cappedDisplay?.rows.find((row) => row.id === 'publication.headings')?.value || '', /At least 1 total · H1 At least 1/u);
  assert.match(cappedDisplay?.rows.find((row) => row.id === 'publication.images')?.value || '', /At least 1 images · missing At least 1/u);

  const values: Record<string, string> = {
    'cache-control': 'max-age=60, max-age=120',
    age: 'not-a-number',
  };
  const delivery = buildHttpObservation({
    response: { status: 200, headers: { get: (name: string) => values[name] ?? null } },
    requestedUrl: 'https://example.com/',
    finalUrl: 'https://example.com/',
    hops: [],
  }, { observedAt: '2026-08-14T00:00:00.000Z' }).response.deliveryMetadata;
  const deliveryDisplay = deliveryMetadataDisplay(delivery);
  assert.equal(deliveryDisplay?.rows.find((row) => row.id === 'delivery.cache.max_age')?.value, 'Not established');
  assert.equal(deliveryDisplay?.rows.find((row) => row.id === 'delivery.cache.age')?.value, 'Not established');
});

test('live timelines use source clocks, not a slow or fast browser clock', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const createdDateIso = '2026-08-02T00:00:02.000Z';
  const expiryDateIso = '2027-08-13T04:00:00.000Z';
  const authoritativeHop = 'whois.registry.example';
  const lookup = {
    type: 'domain' as const, query: 'example.test', registrableDomain: 'example.test',
    diagnostics: { whois: { status: 'complete' } }, rdap: {}, availability: {},
    whois: {
      parsed: { domainName: 'example.test', authoritativeHop, createdDateIso, expiryDateIso },
      chain: [
        { server: 'whois.iana.org', queriedAt: '2026-08-02T00:00:01Z' },
        { server: authoritativeHop, queriedAt: '2026-08-02T00:00:07Z' },
      ],
    },
  };
  const rdap = {
    ...lookup, whois: {}, diagnostics: { rdap: { status: 'success' } },
    rdap: { fetchedAt: '2026-08-02T00:00:07Z', parsed: { domain: 'example.test', createdDateIso, expiryDateIso } },
  };
  const dates = { created: createdDateIso, expires: expiryDateIso, updated: null };
  for (const clock of ['2026-08-01T23:55:07Z', '2026-08-02T00:00:06Z', '2026-08-02T00:00:08Z']) {
    t.mock.timers.setTime(Date.parse(clock));
    for (const result of [lookup, rdap]) {
      assert.deepEqual(buildLookupLifecycleDates(result), dates);
      assert.deepEqual(buildLookupLifecycleDates({ ...result, observedAt: '2026-08-02T00:00:06Z' }),
        { created: null, expires: null, updated: null });
      assert.deepEqual(buildLookupLifecycleDates({ ...result, observedAt: '2026-08-02T00:00:07Z' }), dates);
    }
  }
});

test('selects separately sourced lifecycle dates without treating missing values as dates', () => {
  const lookup = {
    type: 'domain' as const, query: 'example.test', observedAt: '2026-06-01T00:00:00.000Z',
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' } },
    availability: { source: 'rdap', createdDate: '2025-01-02T03:04:05.000Z' },
    rdap: { parsed: {
      events: [
        { action: 'expiration', date: '2027-01-02T03:04:05.000Z' },
        { action: 'last changed', date: '2026-01-02T03:04:05.000Z' },
      ],
      lifecycle: {},
    } },
    whois: { parsed: { lifecycle: {} } },
  };

  assert.deepEqual(buildLookupLifecycleDates(lookup), {
    created: '2025-01-02T03:04:05.000Z',
    expires: '2027-01-02T03:04:05.000Z',
    updated: '2026-01-02T03:04:05.000Z',
  });
  Object.assign(lookup.rdap.parsed, { eventsTruncated: true });
  assert.deepEqual(buildLookupLifecycleDates(lookup), { created: null, expires: null, updated: null });
});

test('bounds page, technology, and posture presentation models', () => {
  const page = buildLookupPageDisplay({
    pageIdentity: {
      documentLanguage: 'en',
      trackingIdentifiers: [{ type: 'tag-container', value: 'container-1' }],
      limitations: ['partial body'],
    },
    pageCanonical: {},
    pageMetaRefresh: {},
    pageOpenGraph: {},
    pageOpenGraphUrl: {},
    pageForms: {
      count: 2,
      postCount: 1,
      insecureActionCount: 1,
    },
    pageResources: { count: 3, externalOrigins: ['https://assets.example.test'] },
    pageResourceTypes: { script: 2 },
    pageDownloads: { count: 0, riskyCount: 0 },
    pageFingerprints: {
      normalizedHtml: { value: 'hash-1', tokenCount: 8 },
    },
    credentialSurfaceProfile: {
      forms: { count: 999, methods: {}, actions: {} },
      inputs: { count: 999, classifiedCount: 999, categories: {} },
      limitations: ['bounded'],
    },
    structuredDataIdentity: {
      entities: [{ types: ['Organization'], name: 'Example entity' }],
    },
    technologyProfile: {
      findings: Array.from({ length: 30 }, (_, index) => ({
        id: `indicator-${index}`,
        name: `Indicator ${index}`,
        category: 'platform',
        confidence: 'medium',
        evidence: [{ source: 'html', description: 'Observed signature.' }],
      })),
      limitations: ['static response only'],
    },
    pageRoleProfile: {
      findings: [{
        role: 'authentication',
        label: 'Authentication',
        confidence: 'high',
        evidence: ['Password-purpose input observed'],
      }],
      limitations: ['Static role limitation.'],
    },
    clientBehaviorProfile: {
      scriptSummary: {
        elementsObserved: 3,
        referencedScripts: 2,
        inlineScripts: 1,
        moduleScripts: 1,
      },
      indicators: [{
        id: 'browser_storage',
        label: 'Browser storage access',
        evidenceClass: 'inline_script',
        occurrences: 2,
        explanation: 'Inline script references a browser-local storage API.',
      }],
      limitations: ['Static behaviour limitation.'],
    },
    browserLibraryProfile: { findings: [] },
    observedNetworkContext: {},
    observedNetworkEndpoint: { selectedFrom: 'dns_a' },
    observedNetwork: { name: 'Example network' },
    securityPosture: {
      findings: Array.from({ length: 32 }, (_, index) => ({
        id: `header-${index}`,
        state: index === 0 ? 'unexpected' : 'observed',
        tone: index === 0 ? 'unexpected' : 'configured',
      })),
    },
    securityPostureSummary: { observed: 999, unavailable: 2 },
    pageComparison: null,
  });

  assert.equal(page.technologyFindings.length, 24);
  assert.equal(page.pageRoles[0]?.role, 'authentication');
  assert.equal(page.clientBehaviorIndicators[0]?.id, 'browser_storage');
  assert.equal(page.clientScriptSummary.moduleScripts, 1);
  assert.equal(page.credentialSurface.formCount, 50);
  assert.equal(page.credentialSurface.inputCount, 500);
  assert.equal(page.securityPostureSummary.observed, 32);
  assert.equal(page.securityPostureFindings.length, 32);
  assert.equal(page.securityPostureFindings[0]?.state, 'unavailable');
  assert.equal(page.securityPostureFindings[0]?.tone, 'neutral');
  assert.equal(page.observedNetworkSourceLabel, 'DNS A fallback');
  assert.equal(page.fingerprints[0]?.value, 'hash-1');
});

test('preserves admitted form ownership and uncertainty while withholding malformed attribution', () => {
  const attribution = {
    complete: true,
    unassociatedInputs: 0,
    forms: [{
      index: 1,
      categories: { password: 1, email: 0, username: 0, one_time_code: 0, payment: 0 },
      destinations: [{ relationship: 'same_origin', origin: 'https://example.test' }],
    }],
  };
  const display = (formAttribution: JsonRecord | undefined) => buildLookupPageProfileDisplay({
    credentialSurfaceProfile: formAttribution === undefined ? {} : { formAttribution }, structuredDataIdentity: {},
    technologyProfile: {}, browserLibraryProfile: {}, pageRoleProfile: {}, clientBehaviorProfile: {},
  }).credentialSurface.formAttribution;
  const before = structuredClone(attribution);
  assert.deepEqual(display(attribution), attribution);
  assert.deepEqual(attribution, before);

  const partial = {
    ...attribution, complete: false, unassociatedInputs: 1,
    forms: [{ ...attribution.forms[0], destinations: [{ relationship: 'unknown', origin: null }] }],
  };
  assert.deepEqual(display(partial), partial);
  assert.equal(display({ ...partial, complete: true }), null);
  assert.equal(display({
    ...attribution,
    forms: [{ ...attribution.forms[0], destinations: [{ relationship: 'same_origin', origin: 'https://example.test/private-path' }] }],
  }), null);
  assert.equal(display({ ...attribution, rawInput: 'private-input-sentinel' }), null);
  assert.equal(display(undefined), null);
});

test('projects v10 resource-only delivery evidence as an embedded dependency only', () => {
  const page = buildLookupPageDisplay({
    pageIdentity: {},
    pageCanonical: {},
    pageMetaRefresh: {},
    pageOpenGraph: {},
    pageOpenGraphUrl: {},
    pageForms: {},
    pageResources: {},
    pageResourceTypes: {},
    pageDownloads: {},
    pageFingerprints: {},
    credentialSurfaceProfile: {},
    structuredDataIdentity: {},
    technologyProfile: {
      profileVersion: 10,
      findings: [{
        id: 'fixture-embedded-delivery',
        name: 'Fixture embedded delivery asset',
        category: 'delivery platform',
        confidence: 'medium',
        evidence: [{
          source: 'resource origin',
          description: 'A retained resource origin uses fixture delivery infrastructure.',
        }],
      }],
    },
    browserLibraryProfile: {},
    pageRoleProfile: {},
    clientBehaviorProfile: {},
    observedNetworkContext: {},
    observedNetworkEndpoint: {},
    observedNetwork: {},
    securityPosture: {},
    securityPostureSummary: {},
    pageComparison: null,
  });

  assert.deepEqual(page.technologyFindings[0]?.roles, ['embedded_dependency']);
});

function emptyNetworkDisplayInput() {
  return {
    availability: {},
    reverseDns: {},
    reverseDnsRecords: {},
    dnsEvidence: {},
    dnsRecords: {},
    httpEvidence: {},
    httpResponse: {},
    httpSecurityHeaders: {},
    tlsEvidence: {},
    tlsCertificate: {},
    tlsSubject: {},
    tlsIssuer: {},
    tlsAltNames: {},
    tlsPublicKey: {},
    tlsCipher: {},
    tlsAuthorization: {},
    tlsHostname: {},
    tlsValidity: {},
    tlsDiagnostics: {},
  };
}

test('HTTP display keeps requested and final provenance separate without recovering omitted URL data', () => {
  const failed = failedHttpObservation([{ url: 'https://portal.example.test/selected?token=private-sentinel', error: 'Fixture timeout' }]);
  const successful = buildHttpObservation({
    requestedUrl: 'https://portal.example.test/selected?token=private-sentinel',
    finalUrl: 'https://destination.example.test/final?token=other-private-sentinel',
    response: new Response('', { status: 200 }),
  });
  for (const [observation, requested, final] of [
    [failed, 'https://portal.example.test/selected', 'Not retained'],
    [successful, 'https://portal.example.test/selected', 'https://destination.example.test/final'],
    [skippedHttpObservation(), 'Not retained', 'Not retained'],
  ] as const) {
    const retained: JsonRecord = JSON.parse(JSON.stringify(observation));
    const original = structuredClone(retained);
    const model = buildLookupNetworkDisplay({
      ...emptyNetworkDisplayInput(), httpEvidence: retained,
      httpResponse: rec(retained.response),
    });
    assert.equal(model.httpRows.find(row => row.label === 'Requested URL')?.value, requested);
    assert.equal(model.httpRows.find(row => row.label === 'Final URL')?.value, final);
    assert.doesNotMatch(JSON.stringify(model), /private-sentinel|token=/u);
    assert.deepEqual(retained, original);
  }
  const historical = buildLookupNetworkDisplay({ ...emptyNetworkDisplayInput(), httpEvidence: { requestUrl: 'https://example.test/' } });
  assert.equal(historical.httpRows.find(row => row.label === 'Final URL')?.value, 'Not retained');
});

test('unknown DNS collection states do not imply a completed non-observation', () => {
  for (const status of [undefined, 'unknown', 'unrecognised', 'unsupported']) {
    const diagnostic: { status?: string } = {};
    if (status !== undefined) diagnostic.status = status;
    const input = {
      ...emptyNetworkDisplayInput(),
      reverseDns: { ...diagnostic, diagnostics: { ptr: diagnostic } },
      dnsEvidence: { ...diagnostic, diagnostics: { a: diagnostic, mx: diagnostic } },
      dnsRecords: { a: [], mx: [] },
    };
    const original = structuredClone(input);
    const display = buildLookupNetworkDisplay(input);
    for (const label of ['A', 'MX']) {
      assert.equal(display.dnsRows.find(row => row.label === label)?.value,
        'Not established (source state unavailable)');
    }
    assert.equal(display.reverseDnsRows[0]?.value, status === 'unsupported'
      ? 'Not established (source unavailable or incomplete)'
      : 'Not established (source state unavailable)');
    assert.deepEqual(input, original);
  }
  for (const [status, expected] of [
    ['success', 'Not observed'], ['not_found', 'Not observed'], ['skipped', 'Not evaluated'],
  ] as const) {
    const display = buildLookupNetworkDisplay({
      ...emptyNetworkDisplayInput(),
      reverseDns: { status, diagnostics: { ptr: { status } } },
      dnsEvidence: { status, diagnostics: { mx: { status } } },
    });
    assert.equal(display.reverseDnsRows[0]?.value, expected);
    assert.equal(display.dnsRows.find(row => row.label === 'MX')?.value, expected);
  }
});

test('projects malformed, partial, incompatible, and conflicting network evidence without inventing absence', () => {
  const malformed = buildLookupNetworkDisplay({
    ...emptyNetworkDisplayInput(),
    dnsEvidence: {
      status: 'partial',
      diagnostics: {
        a: { status: 'error' },
        mx: { status: 'success' },
        https: { status: 'success' },
      },
    },
    dnsRecords: {
      a: [{ rawAddress: 'private malformed value' }],
      mx: [{ priority: 'invalid', exchange: { nested: true } }],
      https: [{ mode: 'future', priority: 1, target: 'edge.example.test' }],
    },
    httpResponse: { status: '200', server: { private: true } },
  });
  for (const label of ['A', 'MX', 'HTTPS service binding']) {
    assert.equal(
      malformed.dnsRows.find((row) => row.label === label)?.value,
      'Not established (malformed evidence)',
    );
  }
  assert.equal(malformed.httpRows.find((row) => row.label === 'Response')?.value, 'Not observed');
  assert.equal(malformed.httpMetadata.length, 0);
  assert.doesNotMatch(JSON.stringify(malformed), /private malformed value|\[object Object\]/u);

  const partial = buildLookupNetworkDisplay({
    ...emptyNetworkDisplayInput(),
    reverseDns: { status: 'partial', diagnostics: { ptr: { status: 'partial' } } },
    dnsEvidence: {
      status: 'partial',
      diagnostics: { a: { status: 'error' }, mx: { status: 'success' } },
    },
    dnsRecords: { a: [], mx: [] },
    tlsEvidence: {
      status: 'unsupported',
      source: 'tls',
      complete: false,
      compatibility: 'unsupported_version',
      findings: [],
    },
  });
  assert.equal(partial.dnsRows.find((row) => row.label === 'A')?.value, 'Not established (partial source)');
  assert.equal(partial.dnsRows.find((row) => row.label === 'MX')?.value, 'Not observed');
  assert.equal(
    partial.reverseDnsRows[0]?.value,
    'Not established (source unavailable or incomplete)',
  );
  assert.equal(partial.tlsFindings.length, 0);
  assert.equal(partial.leafCertificate.length, 0);
  assert.equal(partial.tlsRows.find((row) => row.label === 'Chain trust')?.value, 'Not observed');

  const incompatibleAndConflicting = buildLookupNetworkDisplay({
    ...emptyNetworkDisplayInput(),
    dnsEvidence: {
      status: 'partial',
      diagnostics: { https: { status: 'success' } },
      delegation: {
        delegationHealthVersion: 1,
        status: 'partial',
        complete: false,
        parent: { nameservers: ['ns-parent.example.test'] },
        registry: { nameservers: ['ns-registry.example.test'] },
        recordMatrix: [{
          type: 'A',
          state: 'different',
          observations: [
            { nameserver: 'ns1.example.test', state: 'success', values: ['192.0.2.1'] },
            { nameserver: 'ns2.example.test', state: 'success', values: ['192.0.2.2'] },
          ],
        }],
      },
    },
    dnsRecords: {
      https: [{
        mode: 'service',
        priority: 1,
        target: 'edge.example.test',
        targetIsOwner: false,
        serviceUnavailable: false,
        compatible: false,
        ttl: 300,
        parameters: { unsupportedMandatoryKeys: [99] },
      }],
    },
    tlsAuthorization: { authorized: false },
    tlsHostname: { matches: false },
  });
  assert.match(
    incompatibleAndConflicting.dnsRows.find((row) => row.label === 'HTTPS service binding')?.value ?? '',
    /unsupported mandatory keys 99.*not compatible with this parser/u,
  );
  assert.equal(incompatibleAndConflicting.dnsDelegation?.recordMatrix[0]?.state, 'different');
  assert.deepEqual(
    incompatibleAndConflicting.dnsDelegation?.recordMatrix[0]?.observations.map((item) => item.values),
    [['192.0.2.1'], ['192.0.2.2']],
  );
  assert.equal(incompatibleAndConflicting.tlsRows.find((row) => row.label === 'Chain trust')?.value, 'Not authorised');
  assert.equal(incompatibleAndConflicting.tlsRows.find((row) => row.label === 'Hostname')?.value, 'Mismatch');
});

test('keeps DNS, HTTP, and TLS display states explicit and bounded', () => {
  const network = buildLookupNetworkDisplay({
    availability: { dnssec: 'signed' },
    reverseDns: { diagnostics: { ptr: { status: 'error', error: 'lookup failed' } } },
    reverseDnsRecords: {},
    dnsEvidence: {
      status: 'partial',
      diagnostics: { https: { status: 'success' }, mx: { status: 'error', error: 'timeout' } },
      delegation: {
        delegationHealthVersion: 1,
        status: 'partial',
        complete: false,
        parent: { nameservers: [] },
        registry: { nameservers: [] },
        recordMatrix: [{
          type: 'TXT',
          state: 'partial',
          observations: [{
            nameserver: 'ns1.example.test',
            state: 'partial',
            values: ['x'.repeat(600), '\u0000bounded'],
            error: null,
            truncated: true,
            discarded: 3,
          }],
        }],
      },
    },
    dnsRecords: {
      https: [
        {
          mode: 'service',
          priority: 1,
          target: 'edge.example.test',
          parameters: { alpn: ['h2'], port: 443 },
          ttl: 300,
        },
      ],
    },
    httpEvidence: {
      transportSecurity: 'https',
      finalUrl: 'https://example.test/',
      attempts: [{ url: 'https://example.test/', error: 'timeout' }],
    },
    httpResponse: { status: 200, capturedBodyBytes: 2048 },
    httpSecurityHeaders: { strictTransportSecurity: 'observed' },
    tlsEvidence: {
      source: 'tls',
      findings: [{ label: 'Chain', detail: 'Review required', tone: 'warn' }],
      chain: [],
    },
    tlsCertificate: {},
    tlsSubject: {},
    tlsIssuer: {},
    tlsAltNames: {},
    tlsPublicKey: {},
    tlsCipher: {},
    tlsAuthorization: { authorized: false },
    tlsHostname: { matches: false },
    tlsValidity: { status: 'expired' },
    tlsDiagnostics: {},
  });

  assert.match(
    network.dnsRows.find((row) => row.label === 'HTTPS service binding')?.value || '',
    /Service priority 1/u,
  );
  assert.match(network.dnsQueryFailures, /MX: timeout/u);
  assert.equal(network.reverseDnsFailure, 'lookup failed');
  assert.equal(network.httpRows.find((row) => row.label === 'Body captured')?.value, '2.0 KiB');
  assert.equal(network.httpMetadata[0]?.value, 'Observed');
  assert.equal(network.tlsRows.find((row) => row.label === 'Chain trust')?.danger, true);
  assert.equal(network.tlsRows.find((row) => row.label === 'Validity')?.value, 'Expired');
  assert.equal(network.dnsDelegation?.recordMatrix[0]?.observations[0]?.values[0]?.length, 500);
  assert.equal(network.dnsDelegation?.recordMatrix[0]?.observations[0]?.values[1], 'bounded');
  assert.equal(network.dnsDelegation?.recordMatrix[0]?.observations[0]?.truncated, true);
  assert.equal(network.dnsDelegation?.recordMatrix[0]?.observations[0]?.discarded, 3);
});

test('keeps registry comparison and source diagnostics separately attributed', () => {
  const registry = buildLookupRegistryDisplay({
    result: {
      query: 'example.test',
      type: 'domain',
      fetchedAt: '2026-01-01T00:00:00.000Z',
      rdap: {},
      whois: {},
      availability: {},
      diagnostics: {},
    },
    rdapParsed: { objectClassName: 'domain', serverTruncated: true },
    whoisParsed: { registrar: 'Example Registrar', lifecycle: {} },
    whoisContactsByRole: {
      abuse: [{ name: 'Abuse desk', emails: ['abuse@example.test'] }],
    },
    populatedWhoisRoles: ['abuse'],
    comparison: {
      fields: [
        {
          label: 'Registrar',
          status: 'conflict',
          rdapState: 'value',
          whoisState: 'value',
          rdapDisplay: 'Registry value',
          whoisDisplay: 'WHOIS value',
        },
        {
          label: 'Registry object ID',
          status: 'whois_unavailable',
          rdapState: 'value',
          whoisState: 'unavailable',
          rdapDisplay: 'REGISTRY-OBJECT',
          whoisDisplay: 'Unsupported by source',
        },
      ],
    },
    registrarRdap: {
      status: 'partial',
      endpoint: 'https://rdap.example.test',
      attempts: [{ outcome: 'timeout' }, { outcome: 'success' }],
    },
    registrarRdapParsed: {},
    rdapDiagnostic: { status: 'success' },
    whoisDiagnostic: { status: 'complete' },
    registrarPublicationComparison: {
      fields: [
        {
          label: 'Updated',
          status: 'conflict',
          registryState: 'value',
          registrarState: 'value',
          registryDisplay: '2026-01-01',
          registrarDisplay: '2026-01-02',
        },
        {
          label: 'DNSSEC',
          status: 'equivalent',
          registryState: 'value',
          registrarState: 'value',
          registryDisplay: 'Signed',
          registrarDisplay: 'Signed',
        },
        {
          label: 'Nameservers',
          status: 'registrar_unavailable',
          registryState: 'value',
          registrarState: 'unavailable',
          registryDisplay: 'ns1.example.test',
          registrarDisplay: 'Unsupported by source',
        },
      ],
      counts: {
        equivalent: 1,
        conflict: 1,
        registry_only: 0,
        registrar_only: 0,
        registry_redacted: 0,
        registrar_redacted: 0,
        registry_unavailable: 0,
        registrar_unavailable: 1,
        registry_incomplete: 0,
        registrar_incomplete: 0,
      },
    },
  });

  assert.equal(registry.comparisonRows[0]?.tone, 'danger');
  assert.equal(registry.comparisonRows[0]?.rdapState, 'value');
  assert.equal(registry.comparisonRows[0]?.whoisState, 'value');
  assert.equal(registry.comparisonRows[0]?.rdapMatrixTone, 'conflict');
  assert.equal(registry.comparisonRows[0]?.whoisMatrixTone, 'conflict');
  assert.equal(registry.comparisonRows[1]?.rdapMatrixTone, 'observed');
  assert.equal(registry.comparisonRows[1]?.whoisMatrixTone, 'unavailable');
  assert.deepEqual(registry.comparisonMetrics, {
    equivalent: 1,
    conflict: 2,
    limitedOrSourceOnly: 2,
  });
  assert.equal(registry.registrarRdap.comparisonRows[0]?.tone, 'danger');
  assert.equal(registry.whoisContactRoles[0]?.contacts[0]?.identity, 'Abuse desk');
  assert.equal(registry.registrarRdap.label, 'partial');
  assert.equal(registry.registrarRdap.hasPublication, false);
  assert.deepEqual(registry.registrationTrace, { registry: 'partial', whois: 'complete' });
  assert.match(registry.diagnosticDetail({
    status: 'partial',
    attempts: [{ outcome: 'timeout' }, { outcome: 'success' }],
  }), /attempts: timeout → success/u);
  assert.match(registry.rdapPartialDetail, /some RDAP data was omitted/u);
  assert.equal(registry.registrarRdap.lagHint, null, 'a registrar-only date difference is not a registry-maintained field');
});

test('flags registrar copies that may lag the registry on registry-maintained fields', () => {
  const counts = { equivalent: 0, conflict: 2, registry_only: 0, registrar_only: 0, registry_redacted: 0, registrar_redacted: 0,
    registry_unavailable: 0, registrar_unavailable: 0, registry_incomplete: 0, registrar_incomplete: 0 };
  const row = (label: string, registryDisplay: string, registrarDisplay: string) => ({ label, status: 'conflict', registryState: 'value',
    registrarState: 'value', registryDisplay, registrarDisplay });
  const registry = buildLookupRegistryDisplay({
    result: { query: 'example.test', type: 'domain', fetchedAt: '2026-01-01T00:00:00.000Z', rdap: {}, whois: {}, availability: {}, diagnostics: {} },
    rdapParsed: { objectClassName: 'domain' }, whoisParsed: { lifecycle: {} }, whoisContactsByRole: {}, populatedWhoisRoles: [],
    comparison: { fields: [] },
    registrarRdap: { status: 'success', endpoint: 'https://rdap.example.test' }, registrarRdapParsed: { domain: 'example.test' },
    rdapDiagnostic: { status: 'success' }, whoisDiagnostic: { status: 'complete' },
    registrarPublicationComparison: { fields: [row('DNSSEC', 'Signed', 'Unsigned'), row('Name servers', 'ns1.example.test', 'ns-old.example.test')], counts },
  });
  for (const field of ['DNSSEC', 'Name servers']) assert.ok(registry.registrarRdap.lagHint?.includes(field), field);
});
