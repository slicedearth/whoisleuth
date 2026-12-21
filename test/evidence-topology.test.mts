import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  EVIDENCE_TOPOLOGY_VERSION,
  MAX_EVIDENCE_TOPOLOGY_NODES,
  buildLookupEvidenceTopologyNodes,
  horizontalConnectionPath,
  normalizeEvidenceTopologyStatus,
  projectEvidenceTopology,
} from '../frontend/src/lib/analysis/evidence-topology.ts';
import type { EvidenceTopologyInput } from '../frontend/src/lib/analysis/evidence-topology.ts';

describe('evidence topology projection', () => {
  test('topology lines meet their node and spread evenly inside the straight edges of the target', () => {
    for (const side of ['left', 'right'] as const) {
      const inputs = Array.from({ length: MAX_EVIDENCE_TOPOLOGY_NODES }, (_, index) => ({
        id: 'sample-' + index, label: 'Sample ' + index, side,
      }));
      const { target, nodes, edges } = projectEvidenceTopology({ label: 'sample.example' }, inputs);
      const ports = edges.map((edge, index) => {
        const node = nodes[index]!;
        const coordinates = edge.path.slice(1).split(/[,C]/u).map(Number);
        const [nodeX, nodeY, portX, portY] = side === 'left'
          ? [coordinates[0]!, coordinates[1]!, coordinates[6]!, coordinates[7]!]
          : [coordinates[6]!, coordinates[7]!, coordinates[0]!, coordinates[1]!];
        assert.equal(nodeY, node.y + node.height / 2);
        assert.equal(nodeX, side === 'left' ? node.x + node.width : node.x);
        assert.equal(portX, side === 'left' ? target.x : target.x + target.width);
        assert.ok(portY >= target.y + 12 && portY <= target.y + target.height - 12);
        return portY;
      });
      assert.equal(ports.length, MAX_EVIDENCE_TOPOLOGY_NODES);
      assert.ok(ports.every((y, index) => !index || y - ports[index - 1]! >= 5));
    }
  });

  test('uses bounded deterministic D3 geometry without changing source attribution', () => {
    const nodes: EvidenceTopologyInput[] = [
      { id: 'registry-rdap', label: 'Registry RDAP', detail: 'Authoritative registry publication', status: 'success', href: '#evidence-registry', side: 'left', glyph: 'R', family: 'registry' },
      { id: 'dns', label: 'DNS', detail: 'One record family was unavailable', status: 'partial', href: '#evidence-dns', side: 'right', glyph: 'D', family: 'network' },
      { id: 'technology', label: 'Technology', detail: 'Derived from bounded website evidence', status: 'observed', href: '#evidence-technology', side: 'right', provenance: 'derived', glyph: 'T' },
    ];
    const first = projectEvidenceTopology({ label: 'example.test', detail: 'Domain', status: 'registered' }, nodes);
    const second = projectEvidenceTopology({ label: 'example.test', detail: 'Domain', status: 'registered' }, nodes);

    assert.deepEqual(first, second);
    assert.equal(first.version, EVIDENCE_TOPOLOGY_VERSION);
    assert.equal(first.nodes.length, 3);
    assert.equal(first.edges.length, 3);
    assert.equal(first.counts.success, 1);
    assert.equal(first.counts.observed, 1);
    assert.equal(first.counts.partial, 1);
    assert.deepEqual(first.provenanceCounts, { direct: 2, derived: 1 });
    assert.equal(first.nodes.find((node) => node.id === 'technology')?.provenance, 'derived');
    assert.equal(first.nodes.find((node) => node.id === 'technology')?.family, 'derived');
    assert.equal(first.nodes.find((node) => node.id === 'dns')?.family, 'network');
    assert.ok(first.edges.every((edge) => /^M.+C.+$/u.test(edge.path)));
  });

  test('caps nodes and strings, deduplicates ids, and rejects unsafe anchors', () => {
    const nodes: EvidenceTopologyInput[] = Array.from({ length: MAX_EVIDENCE_TOPOLOGY_NODES + 4 }, (_, index) => ({
      id: index === 1 ? 'source-0' : `source-${index}`,
      label: `Source ${index} ${'x'.repeat(80)}`,
      detail: 'y'.repeat(300),
      status: 'success',
      href: index === 0 ? 'https://outside.invalid/' : index === 2 ? '#valid-anchor' : '#bad?anchor',
      side: index % 2 ? 'left' as const : 'right' as const,
    }));
    const graph = projectEvidenceTopology({ label: 'z'.repeat(200) }, nodes);

    assert.equal(graph.nodes.length, MAX_EVIDENCE_TOPOLOGY_NODES);
    assert.equal(graph.truncated, true);
    assert.ok(graph.nodes.every((node) => node.label.length <= 40 && node.detail.length <= 120));
    assert.equal(graph.nodes.find((node) => node.id === 'source-0')?.href, '');
    assert.equal(graph.nodes.find((node) => node.id === 'source-2')?.href, '#valid-anchor');
    assert.ok(graph.nodes.every((node) => node.family === 'registry'));
  });

  test('every admitted column distribution fits without overlapping source cards', () => {
    for (let total = 0; total <= MAX_EVIDENCE_TOPOLOGY_NODES; total += 1) {
      for (let left = 0; left <= total; left += 1) {
        const graph = projectEvidenceTopology({ label: 'example.test' },
          Array.from({ length: total }, (_, index) => ({
            id: `source-${index}`, label: `Source ${index}`,
            side: index < left ? 'left' as const : 'right' as const,
          })));
        assert.equal(graph.nodes.length, total);
        assert.equal(graph.truncated, false);
        for (const node of graph.nodes) {
          assert.ok(node.x >= 0 && node.y >= 0);
          assert.ok(node.x + node.width <= graph.width);
          assert.ok(node.y + node.height <= graph.height);
        }
        for (const side of ['left', 'right']) {
          const column = graph.nodes.filter((node) => node.side === side).sort((a, b) => a.y - b.y);
          for (let index = 1; index < column.length; index += 1) {
            const previous = column[index - 1]!;
            const current = column[index]!;
            assert.ok(current.y > previous.y + previous.height,
              `${left}/${total - left} ${side} cards need visible separation`);
          }
        }
      }
    }
  });

  test('sanitises terminal controls and bidi formatting in displayed evidence text', () => {
    const graph = projectEvidenceTopology(
      { label: 'Target\u009b\u202e label', detail: 'Target\u00ad detail' },
      [{ id: 'page', label: 'Page\u202e identity', detail: 'Account\u009b centre\u00ad' }],
    );
    assert.equal(graph.target.label, 'Target label');
    assert.equal(graph.nodes[0]?.label, 'Page identity');
    assert.equal(graph.nodes[0]?.detail, 'Account centre');
    assert.doesNotMatch(JSON.stringify(graph), /[\u0080-\u009f]|\p{Default_Ignorable_Code_Point}/u);
  });

  test('does not describe wholly invalid bounded candidates as hidden evidence', () => {
    const graph = projectEvidenceTopology(
      { label: 'example.test' },
      Array.from({ length: MAX_EVIDENCE_TOPOLOGY_NODES * 4 + 1 }, () => ({ id: '', label: '' })),
    );

    assert.equal(graph.nodes.length, 0);
    assert.equal(graph.truncated, false);
  });

  test('reserves bounded map space for every represented evidence family', () => {
    const direct = Array.from({ length: MAX_EVIDENCE_TOPOLOGY_NODES + 1 }, (_, index): EvidenceTopologyInput => ({
      id: `direct-${index}`,
      label: `Direct ${index}`,
      status: 'success',
      side: index % 2 ? 'left' : 'right',
      family: index === 0 ? 'registry' : index === 1 ? 'network' : 'web',
    }));
    const graph = projectEvidenceTopology({ label: 'example.test' }, [
      ...direct,
      { id: 'technology', label: 'Technology', status: 'success', side: 'right', provenance: 'derived' },
    ]);

    assert.equal(graph.nodes.length, MAX_EVIDENCE_TOPOLOGY_NODES);
    assert.equal(graph.truncated, true);
    assert.ok(graph.nodes.some((node) => node.id === 'technology'));
    assert.deepEqual(graph.provenanceCounts, { direct: MAX_EVIDENCE_TOPOLOGY_NODES - 1, derived: 1 });
  });

  test('preserves explicit incomplete and failure states instead of implying absence', () => {
    assert.equal(normalizeEvidenceTopologyStatus('success'), 'success');
    assert.equal(normalizeEvidenceTopologyStatus('complete'), 'complete');
    assert.equal(normalizeEvidenceTopologyStatus('registered'), 'registered');
    assert.equal(normalizeEvidenceTopologyStatus('active'), 'active');
    assert.equal(normalizeEvidenceTopologyStatus('observed'), 'observed');
    assert.equal(normalizeEvidenceTopologyStatus('success', { complete: false }), 'partial');
    assert.equal(normalizeEvidenceTopologyStatus('success', { truncated: true }), 'partial');
    assert.equal(normalizeEvidenceTopologyStatus('not_found'), 'not_found');
    assert.equal(normalizeEvidenceTopologyStatus('unsupported'), 'unsupported');
    assert.equal(normalizeEvidenceTopologyStatus('inconclusive'), 'inconclusive');
    assert.equal(normalizeEvidenceTopologyStatus('rate_limited'), 'rate_limited');
    assert.equal(normalizeEvidenceTopologyStatus('timeout'), 'error');
    assert.equal(normalizeEvidenceTopologyStatus('something-new'), 'unknown');
    for (const status of ['error', 'skipped', 'disabled', 'rate_limited', 'unsupported', 'inconclusive']) {
      assert.equal(normalizeEvidenceTopologyStatus(status, { complete: false }), status);
      assert.equal(normalizeEvidenceTopologyStatus(status, { truncated: true }), status);
    }
    assert.equal(normalizeEvidenceTopologyStatus('unknown', { complete: false }), 'unknown');
  });

  test('creates a curved horizontal connector', () => {
    assert.equal(horizontalConnectionPath({ x: 10, y: 20 }, { x: 110, y: 60 }), 'M10,20C60,20,60,60,110,60');
  });

  test('builds separately attributed lookup nodes from bounded source records', () => {
    const nodes = buildLookupEvidenceTopologyNodes({
      targetType: 'domain',
      diagnostics: {
        rdap: { status: 'success', endpoint: 'https://rdap.example.test/domain/example.test', transportSecurity: 'https' },
        whois: { status: 'complete', authoritativeHop: 'whois.registry.example.test' },
      },
      registrarRdap: { status: 'unsupported' },
      observedNetworkContext: { contextVersion: 1, status: 'success' },
      observedNetworkEndpoint: { address: '192.0.2.44' },
      dnsEvidence: { source: 'dns', status: 'success', complete: false },
      reverseDns: { source: 'reverse_dns', status: 'not_found', complete: true },
      reverseDnsRecords: { ptr: [] },
      httpEvidence: { source: 'http', status: 'success', complete: true, transportSecurity: 'https' },
      httpResponse: { status: 200 },
      tlsEvidence: { source: 'tls', status: 'success', complete: true, protocol: 'TLSv1.3' },
      pageIdentity: { source: 'html', status: 'success', complete: true, title: 'Example page' },
      structuredDataIdentity: { source: 'html', status: 'partial', complete: false, entities: [{ type: 'Organization' }] },
      technologyProfile: { source: 'derived', status: 'success', complete: true, findings: [{ id: 'server' }] },
      securityPosture: { source: 'derived', status: 'partial', complete: false },
      securityPostureSummary: { label: 'Review required' },
    });

    assert.equal(nodes.find((node) => node.id === 'registry-rdap')?.family, 'registry');
    assert.deepEqual(
      nodes.find((node) => node.id === 'whois'),
      {
        id: 'whois',
        label: 'WHOIS',
        detail: 'whois.registry.example.test',
        status: 'success',
        href: '#evidence-registry',
        side: 'left',
        glyph: 'W',
        family: 'registry',
      },
    );
    assert.equal(nodes.find((node) => node.id === 'dns')?.status, 'partial');
    assert.equal(nodes.find((node) => node.id === 'network')?.detail, '192.0.2.44');
    assert.equal(nodes.find((node) => node.id === 'structured-identity')?.detail, '1 publisher-declared entity');
    assert.equal(nodes.find((node) => node.id === 'technology')?.provenance, 'derived');
    assert.equal(nodes.find((node) => node.id === 'posture')?.status, 'partial');
    assert.equal(nodes.some((node) => node.id === 'security-txt'), false);
  });

  test('keeps failed and intentionally uncollected source-node states terminal', () => {
    const nodes = buildLookupEvidenceTopologyNodes({
      targetType: 'domain',
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
      dnsEvidence: { source: 'dns', status: 'error', complete: false },
      httpEvidence: { source: 'http', status: 'error', complete: false },
      tlsEvidence: { source: 'tls', status: 'unsupported', complete: false },
      pageIdentity: { source: 'html', status: 'skipped', complete: false },
    });
    assert.deepEqual(
      Object.fromEntries(nodes.filter((node) => ['dns', 'http', 'tls', 'page'].includes(node.id)).map((node) => [node.id, node.status])),
      { dns: 'error', http: 'error', tls: 'unsupported', page: 'skipped' },
    );
    assert.equal(nodes.find((node) => node.id === 'dns')?.detail, 'error');
  });

  test('omits domain-only nodes for a non-domain target with no source evidence', () => {
    const nodes = buildLookupEvidenceTopologyNodes({
      targetType: 'ipv4',
      diagnostics: { rdap: { status: 'success' } },
    });

    assert.deepEqual(nodes.map((node) => node.id), ['registry-rdap']);
    assert.equal(nodes[0]?.label, 'RDAP');
  });
});
