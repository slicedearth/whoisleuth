import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLookupAssetGraph,
  countLookupAssetGraphEdgesByLens,
  projectLookupAssetGraph,
  LOOKUP_ASSET_GRAPH_VERSION,
} from '../frontend/src/lib/analysis/lookup-asset-graph.ts';
import { buildTlsObservation } from '../lib/tls-intelligence.mts';
import { lookupSourceTraces } from '../frontend/src/lib/analysis/lookup-source-traces.ts';

test('source traces join exact graph IDs, not shared evidence destinations, labels or times', () => {
  const graph = fixture();
  const sections = [
    { id: 'dns', label: 'DNS', href: '#evidence-dns' },
    { id: 'registry-rdap', label: 'Registry', href: '#evidence-registry' },
    { id: 'whois', label: 'WHOIS', href: '#evidence-registry' },
  ];
  const traces = lookupSourceTraces(graph, sections);
  const dns = traces.find(trace => trace.source.label === 'DNS');
  assert.ok(dns);
  assert.equal(dns.section?.id, 'dns');
  assert.equal(dns.observedAt, '2026-07-31T00:00:01.000Z');
  assert.equal(traces.find(trace => trace.source.label === 'Registry RDAP')?.section?.id, 'registry-rdap');
  assert.ok(dns.edgeIds.size > 1);
  for (const edge of graph.edges) assert.equal(dns.edgeIds.has(edge.id), edge.sourceId === dns.source.id);
  const ambiguous = lookupSourceTraces(graph, [...sections, sections[0]!]);
  assert.equal(ambiguous.find(trace => trace.source.id === dns.source.id)?.section, null);
  const edge = graph.edges.find(edge => dns.edgeIds.has(edge.id))!;
  const otherEdges = graph.edges.filter(item => item !== edge);
  const mixed = lookupSourceTraces({ ...graph, edges: [...otherEdges, { ...edge, observedAt: null }] }, sections);
  assert.equal(mixed.find(trace => trace.source.id === dns.source.id)?.observedAt, null);
  assert.equal(mixed.at(-1)?.observedAt, null);
  for (const altered of [
    { ...graph, edges: [...graph.edges, edge] },
    { ...graph, sources: [...graph.sources, dns.source] },
    { ...graph, edges: [...otherEdges, { ...edge, sourceLabel: 'Other' }] },
    { ...graph, edges: [...otherEdges, { ...edge, target: 'missing' }] },
  ]) assert.equal(lookupSourceTraces(altered, sections).some(trace => trace.source.id === dns.source.id), false);
});

function fixture() {
  return buildLookupAssetGraph({
    target: 'example.test',
    observedAt: '2026-07-31T00:00:00.000Z',
    dnsEvidence: {
      status: 'success',
      complete: true,
      observedAt: '2026-07-31T00:00:01.000Z',
      records: {},
      delegation: {
        observedAt: '2026-07-31T00:00:01.000Z',
        status: 'partial',
        complete: false,
        registry: { nameservers: ['ns1.example.test'] },
        parent: { nameservers: ['ns1.example.test', 'ns2.example.test'] },
        authorities: [{
          nameserver: 'ns1.example.test',
          state: 'success',
          addressSource: 'registry_glue',
          addresses: ['192.0.2.53'],
        }],
        limitations: ['One delegated nameserver did not return complete direct evidence.'],
      },
    },
    dnsRecords: {
      a: ['192.0.2.10'],
      cname: [],
      ns: ['ns1.example.test'],
      mx: [{ exchange: 'mail.example.test', priority: 10 }],
      https: [{ target: 'edge.example.test', priority: 1 }],
    },
    observedNetworkContext: {
      status: 'success',
      complete: true,
      observedAt: '2026-07-31T00:00:02.000Z',
      limitations: ['The endpoint can represent shared delivery infrastructure.'],
    },
    observedNetworkEndpoint: { address: '192.0.2.10', selectedFrom: 'tls_connection' },
    observedNetwork: { name: 'Example network', cidrs: ['192.0.2.0/24'] },
    rdapEvidence: { status: 'success', complete: true, fetchedAt: '2026-07-31T00:00:00.000Z' },
    rdapParsed: { domain: 'example.test', registrar: { name: 'Example Registrar' } },
    httpEvidence: {
      status: 'success',
      complete: true,
      finalUrl: 'https://www.example.test/',
      observedAt: '2026-07-31T00:00:03.000Z',
    },
    pageCanonical: { url: 'https://example.test/' },
    pageOpenGraphUrl: { url: 'https://identity.example/' },
    pageForms: { externalActionOrigins: ['https://forms.example/'] },
    pageResources: { externalOrigins: ['https://assets.example/'] },
    pageIdentity: {
      observedAt: '2026-07-31T00:00:03.000Z',
      status: 'success',
      complete: true,
      trackingIdentifiers: [{ type: 'tag-container', value: 'TAG-1234' }],
    },
    structuredDataIdentity: {
      observedAt: '2026-07-31T00:00:03.000Z',
      status: 'success',
      complete: true,
      entities: [{
        types: ['Organization'],
        name: 'Example Publisher',
        declaredOrigin: 'https://publisher.example/',
        sameAsHosts: ['profile.example'],
      }],
    },
    tlsEvidence: { status: 'success', complete: true, observedAt: '2026-07-31T00:00:04.000Z' },
    tlsCertificate: {
      fingerprintSha256: 'a'.repeat(64),
      validFrom: '2026-07-01T00:00:00.000Z',
      validTo: '2026-10-01T00:00:00.000Z',
    },
    tlsAuthorization: { authorized: true, error: null },
    tlsHostname: { matches: true, error: null },
    tlsAltNames: { dnsNames: ['example.test', '*.example.test'] },
    tlsPublicKey: { type: 'rsa', bits: 2048, fingerprintSha256: 'b'.repeat(64) },
    tlsIssuer: { organizations: ['Example Certificate Authority'], commonNames: ['Example issuing CA'] },
    certificatePolicyReview: {
      observedAt: '2026-07-31T00:00:04.000Z',
      findings: [{
        id: 'caa',
        label: 'Current CAA and observed issuer',
        state: 'indeterminate',
        limitations: ['Parent policy was not collected.'],
      }],
    },
    profileDomains: {
      official: ['example.test'],
      partner: ['identity.example'],
      allowlisted: ['profile.example'],
    },
  });
}

test('asset graph keeps separately attributed typed relationships', () => {
  const graph = fixture();
  assert.equal(graph.version, LOOKUP_ASSET_GRAPH_VERSION);
  assert.equal(graph.truncated, false);
  assert.ok(graph.nodes.some((node) => node.kind === 'target' && node.label === 'example.test'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'resolves-to' && edge.sourceLabel === 'DNS'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'registered-with' && edge.sourceLabel === 'IP RDAP'));
  assert.ok(graph.nodes.some((node) => node.kind === 'prefix' && node.label === '192.0.2.0/24'));
  assert.ok(graph.nodes.some((node) => node.kind === 'registrar' && node.label === 'Example Registrar'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'form-destination'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'declares-publisher'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'declares-same-as'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'declares-open-graph' && edge.boundary === 'reviewed_profile'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'form-destination' && edge.boundary === 'external'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'uses-key'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'reviewed-hostname-match'));
  assert.ok(graph.edges.some((edge) => edge.kind === 'reviewed-runtime-trust'));
  assert.match(
    graph.nodes.find((node) => node.kind === 'certificate')?.detail ?? '',
    /Valid from 2026-07-01T00:00:00\.000Z · Valid to 2026-10-01T00:00:00\.000Z/u,
  );
  assert.ok(graph.edges.every((edge) => edge.observedAt !== null));
  assert.ok(graph.edges.every((edge) => graph.sources.some((source) => source.id === edge.sourceId)));
  assert.ok(graph.sources.some((source) => source.label === 'DNS' && source.href === '#evidence-dns'));
});

test('graph lenses reuse one model without cross-contaminating evidence classes', () => {
  const graph = fixture();
  const counts = countLookupAssetGraphEdgesByLens(graph);
  const identity = projectLookupAssetGraph(graph, 'identity');
  const delegation = projectLookupAssetGraph(graph, 'delegation');
  const certificate = projectLookupAssetGraph(graph, 'certificate');

  assert.deepEqual(counts, {
    all: graph.edges.length,
    identity: identity.edges.length,
    delegation: delegation.edges.length,
    certificate: certificate.edges.length,
  });
  assert.ok(identity.edges.some((edge) => edge.kind === 'form-destination'));
  assert.ok(identity.edges.some((edge) => edge.kind === 'authorizes-name' && edge.boundary === 'same_registrable_domain'));
  assert.ok(identity.edges.every((edge) => edge.lenses.includes('identity')));
  assert.ok(delegation.edges.some((edge) => edge.kind === 'registry-publishes'));
  assert.ok(delegation.edges.some((edge) => edge.completeness === 'partial'));
  assert.ok(certificate.edges.some((edge) => edge.kind === 'authorizes-name'));
  assert.ok(certificate.edges.some((edge) => edge.kind === 'issued-by'));
  assert.ok(certificate.edges.some((edge) => edge.kind === 'reviewed-hostname-match'));
  assert.ok(certificate.edges.some((edge) => edge.kind === 'reviewed-runtime-trust'));
  assert.ok(certificate.edges.some((edge) => edge.kind === 'reviewed-against-policy'));
  assert.equal(identity.nodes.find((node) => node.label === 'https://identity.example')?.group, 'identity');
  assert.equal(delegation.nodes.find((node) => node.label === 'ns1.example.test')?.group, 'dns');
  assert.equal(certificate.nodes.find((node) => node.label === '*.example.test')?.group, 'certificate');
});

test('origin relationships preserve scheme and effective port before classifying trust', () => {
  const graph = buildLookupAssetGraph({
    target: 'example.test',
    observedAt: '2026-07-31T00:00:00.000Z',
    httpEvidence: {
      status: 'success',
      complete: true,
      finalUrl: 'https://example.test/path',
      observedAt: '2026-07-31T00:00:01.000Z',
    },
    pageIdentity: { status: 'success', complete: true },
    pageCanonical: { url: 'https://example.test:443/canonical' },
    pageForms: { externalActionOrigins: ['http://example.test', 'https://example.test:8443'] },
    pageResources: { externalOrigins: ['http://example.test', 'https://example.test:8443'] },
  });
  const identity = projectLookupAssetGraph(graph, 'identity');
  const formEdges = graph.edges.filter((edge) => edge.kind === 'form-destination');
  const resourceEdges = graph.edges.filter((edge) => edge.kind === 'loads-from');

  assert.equal(graph.edges.find((edge) => edge.kind === 'redirects-to')?.boundary, 'same_registrable_domain');
  assert.equal(graph.edges.find((edge) => edge.kind === 'declares-canonical')?.boundary, 'same_origin');
  assert.equal(formEdges.length, 2);
  assert.equal(resourceEdges.length, 2);
  assert.ok([...formEdges, ...resourceEdges].every((edge) => edge.boundary === 'same_registrable_domain'));
  assert.deepEqual(
    graph.nodes.filter((node) => node.kind === 'origin').map((node) => node.label).sort(),
    ['http://example.test', 'https://example.test', 'https://example.test:8443'],
  );
  assert.equal(identity.edges.filter((edge) => edge.kind === 'form-destination').length, 2);
  assert.equal(identity.edges.filter((edge) => edge.kind === 'loads-from').length, 2);
});

test('asset graph reads the ordered issuer names emitted by the TLS normaliser', () => {
  const tls = buildTlsObservation({
    connectedAddress: '93.184.216.34',
    sniHost: 'example.test',
    protocol: 'TLSv1.3',
    cipher: { name: 'TLS_AES_256_GCM_SHA384', standardName: 'TLS_AES_256_GCM_SHA384', version: 'TLSv1.3' },
    authorized: true,
    hostnameMatches: true,
    peerCertificate: {
      subject: { CN: 'example.test' },
      issuer: { O: ['Primary Example CA', 'Secondary Example CA'], CN: 'Example issuing CA' },
      serialNumber: '01',
      valid_from: 'Jul  1 00:00:00 2026 GMT',
      valid_to: 'Aug  1 00:00:00 2026 GMT',
      fingerprint256: Array.from({ length: 32 }, () => 'AA').join(':'),
      bits: 2048,
      ca: false,
    },
  }, {
    observedAt: '2026-07-31T00:00:00.000Z',
    now: new Date('2026-07-31T00:00:00.000Z'),
  });
  assert.deepEqual(tls.certificate?.issuer.organizations, ['Primary Example CA', 'Secondary Example CA']);
  const graph = buildLookupAssetGraph({
    target: 'example.test',
    observedAt: tls.observedAt,
    tlsEvidence: tls,
    tlsCertificate: tls.certificate,
    tlsIssuer: tls.certificate?.issuer,
  });
  const issuedBy = graph.edges.find((edge) => edge.kind === 'issued-by');
  assert.ok(issuedBy);
  assert.equal(graph.nodes.find((node) => node.id === issuedBy.target)?.label, 'Primary Example CA');
  assert.equal(issuedBy.sourceLabel, 'TLS certificate');
  assert.ok(projectLookupAssetGraph(graph, 'certificate').edges.some((edge) => edge.id === issuedBy.id));
});

test('graph keeps independent DNS answers separate and does not attach a foreign TLS certificate', () => {
  const failed = { status: 'success', detail: 'records', error: 'SERVFAIL' };
  const input = {
    target: 'alpha.example',
    dnsEvidence: { status: 'success', complete: true, diagnostics: { a: failed, aaaa: { status: 'success', detail: 'records' }, mx: failed } },
    dnsRecords: { a: ['192.0.2.1'], aaaa: ['2001:db8::1'], mx: [{ priority: 10, exchange: 'mail.example' }] },
    tlsEvidence: { status: 'success', complete: true, sniHost: 'other.example' },
    tlsCertificate: { fingerprintSha256: 'a'.repeat(64) },
    tlsPublicKey: { fingerprintSha256: 'b'.repeat(64) }, tlsHostname: { matches: true },
  };
  const graph = buildLookupAssetGraph(input);
  const edge = (label: string) => graph.edges.find(item => item.target === graph.nodes.find(node => node.label === label)?.id);
  assert.equal(edge('192.0.2.1')?.completeness, 'partial');
  assert.equal(edge('2001:db8::1')?.completeness, 'complete');
  assert.equal(edge('mail.example')?.completeness, 'partial');
  assert.ok(!graph.edges.some(item => item.kind === 'presents-certificate'));
  const same = buildLookupAssetGraph({ ...input, tlsEvidence: { ...input.tlsEvidence, sniHost: input.target, spkiSha256: 'c'.repeat(64) } });
  assert.ok(same.edges.some(item => item.kind === 'presents-certificate'));
  assert.ok(!same.edges.some(item => item.kind === 'uses-key'));
});

test('a registrar limit makes a complete link partial and leaves an unknown one unknown', () => {
  const link = (rdapEvidence: object, rdapDiagnostic?: object, publication: object = {}) => buildLookupAssetGraph({
    target: 'example.test', rdapEvidence, rdapDiagnostic, rdapParsed: { domain: 'example.test', registrar: { name: 'Example Registrar' }, ...publication },
  }).edges.find(edge => edge.kind === 'registered-via')?.completeness;
  const complete = { complete: true }, limited = { serverTruncated: true };
  assert.equal(link(complete), 'complete');
  assert.equal(link(complete, undefined, limited), 'partial');
  // A stated limit counts even where no source state was kept.
  for (const diagnostic of [{ complete: false }, { truncated: true }]) assert.equal(link(complete, diagnostic), 'partial');
  assert.equal(link({ status: 'success' }, { status: 'success' }, limited), 'unknown');
});

test('asset graph bounds hostile or excessive collections', () => {
  const graph = buildLookupAssetGraph({
    target: 'example.test',
    dnsEvidence: { status: 'success', complete: true },
    dnsRecords: {
      a: Array.from({ length: 200 }, (_, index) => `192.0.2.${index}`),
      ns: Array.from({ length: 200 }, (_, index) => `ns${index}.example.test`),
    },
    pageResources: {
      externalOrigins: Array.from({ length: 200 }, (_, index) => `https://asset-${index}.example/`),
    },
  });
  assert.equal(graph.edges.length, 192);
  assert.equal(graph.truncated, true);
  assert.deepEqual(graph.coverage.inputs.find((row) => row.id === 'dns.a'), {
    id: 'dns.a', supplied: 200, inspected: 200, admitted: 64, invalid: 0, duplicates: 0, omitted: 136,
  });
  assert.equal(graph.nodes.some((node) => node.label.includes('\u0000')), false);
});

test('asset graph collapses high-degree visual branches without dropping accessible edges', () => {
  const graph = buildLookupAssetGraph({
    target: 'example.test',
    dnsEvidence: { status: 'success', complete: true },
    dnsRecords: {
      a: Array.from({ length: 16 }, (_, index) => `192.0.2.${index + 1}`),
    },
  });
  const projection = projectLookupAssetGraph(graph, 'all');
  assert.equal(projection.edges.length, 16);
  assert.equal(projection.collapsedGroups.length, 1);
  assert.equal(projection.collapsedGroups[0]?.hubId, graph.targetId);
  assert.equal(projection.collapsedGroups[0]?.omittedEdges, 6);
  assert.ok(projection.nodes.some((node) => node.id === `collapsed-${graph.targetId}`));
  assert.equal(
    projection.links.find((link) => String(link.id).startsWith('collapsed-link-'))?.kind,
    'summary',
  );
  assert.equal(
    projection.links.filter((link) => !String(link.id).startsWith('collapsed-link-')).length,
    10,
  );
});

test('high-degree visual branches retain representative evidence families', () => {
  const graph = buildLookupAssetGraph({
    target: 'example.test',
    observedAt: '2026-08-01T00:00:00.000Z',
    dnsEvidence: { status: 'success', complete: true },
    dnsRecords: {
      a: Array.from({ length: 16 }, (_, index) => `192.0.2.${index + 1}`),
      ns: ['ns1.example.test'],
    },
    rdapEvidence: { status: 'success', complete: true },
    rdapParsed: { domain: 'example.test', registrar: { name: 'Example Registrar' } },
    httpEvidence: {
      status: 'success',
      complete: true,
      finalUrl: 'https://www.example.test/',
    },
    pageOpenGraphUrl: { url: 'https://identity.example/' },
    tlsEvidence: { status: 'success', complete: true },
    tlsCertificate: { fingerprintSha256: 'a'.repeat(64) },
  });
  const projection = projectLookupAssetGraph(graph, 'all');
  const representedGroups = new Set(projection.nodes.map((node) => node.group));

  assert.deepEqual(
    [...representedGroups].filter((group) => group !== 'focus' && group !== 'summary').sort(),
    ['certificate', 'dns', 'identity', 'network', 'registration'],
  );
  assert.equal(projection.edges.length, graph.edges.length);
  assert.ok(projection.collapsedGroups.some((group) => group.hubId === graph.targetId));
});

test('visual links keep partial and unknown evidence distinct from derived analysis', () => {
  const graph = fixture();
  const projection = projectLookupAssetGraph(graph, 'all');
  const partialIds = new Set(graph.edges
    .filter((edge) => edge.completeness === 'partial')
    .map((edge) => edge.id));
  const unknownIds = new Set(graph.edges
    .filter((edge) => edge.completeness === 'unknown')
    .map((edge) => edge.id));

  assert.ok(partialIds.size > 0);
  assert.ok(projection.links.some((link) => partialIds.has(link.id) && link.kind === 'partial'));
  assert.ok(projection.links.every((link) => !unknownIds.has(link.id) || link.kind === 'unknown'));
  assert.equal(projection.links.some((link) => link.kind === 'derived'), false);
});
