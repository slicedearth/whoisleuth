import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassThrough, Writable } from 'node:stream';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { runCli } from '../cli/runner.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { classifyQuery } from '../lib/classify.mts';
import { MAX_MCP_MESSAGE_BYTES } from '../packages/contracts/local-tool-adapter.mts';
import EXIT_CODES from '../cli/exit-codes.mts';

const NOW = '2026-11-01T00:00:00.000Z';
function observation(address: string, at: string, dnsAt = at) {
  return serializeCliLookupDocument(buildCliLookupDocument('portal.example.test', classifyQuery('portal.example.test'), {
    rdap: { data: { publication: 'private-registry-payload' }, parsed: { registrar: { name: 'Example Registrar' },
      entitiesByRole: { registrant: [{ email: 'private-contact@example.test' }] } } },
    whois: { chain: [{ response: 'private-whois-publication' }] },
    availability: { domain: 'example.test', observationHostname: 'portal.example.test', state: 'registered',
      pageTitle: 'private-page-text', http: { status: 'success', observedAt: 'private-source-time' }, dns: { status: 'success', observedAt: dnsAt,
        diagnostics: { a: { status: 'success', detail: 'records' } }, records: {
        a: [address], caa: [{ critical: 0, tag: 'iodef', value: 'mailto:mcp-reporting-contact@example.test' }],
      } } },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'success' } },
  }, at, 'deep'));
}

function session(inputs: Record<string, string>) {
  const input = new PassThrough();
  const waiting = new Map<number, (value: Record<string, any>) => void>();
  let stderr = '', protocolText = '', pending = '', sequence = 0;
  const output = new Writable({ write(chunk, _encoding, done) {
    protocolText += chunk; pending += chunk;
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      const response = JSON.parse(pending.slice(0, newline)); pending = pending.slice(newline + 1);
      const waiter = waiting.get(response.id); waiting.delete(response.id); waiter?.(response);
    }
    done();
  } });
  const running = runCli(['mcp', '--stdio', '--allow-model-disclosure', ...Object.keys(inputs)], {
    stdin: input, stdout: output, stderr: new Writable({ write(chunk, _encoding, done) { stderr += chunk; done(); } }),
    now: () => NOW, readDiffInput: source => inputs[source]!,
    runUnifiedLookup: () => assert.fail('MCP cannot collect'),
  });
  const request = (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, any>>(resolve => {
    const id = ++sequence; waiting.set(id, resolve);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  return { input, running, request, stderr: () => stderr, protocolText: () => protocolText,
    initialise: () => request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline-test', version: '1' } }),
    call: async (name: string, args: Record<string, unknown> = {}) => (await request('tools/call', { name, arguments: args })).result,
  };
}

test('a comparison withholds an address difference when either DNS collection has no usable time', { timeout: 20_000 }, async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) });
  const first = '2026-10-30T00:00:00.000Z', second = '2026-10-31T00:00:00.000Z';
  const server = session({ 'left.json': observation('192.0.2.10', first), 'dated.json': observation('192.0.2.20', second),
    'unreadable.json': observation('192.0.2.20', second, 'private-source-time'),
    'late.json': observation('192.0.2.20', second, '2026-10-31T00:00:01.000Z') });
  t.after(() => server.input.end());
  await server.initialise();
  for (const [leftId, rightId, state] of [
    ['evidence-1', 'evidence-2', 'different'], ['evidence-1', 'evidence-3', 'unavailable'], ['evidence-1', 'evidence-4', 'unavailable'],
    ['evidence-3', 'evidence-1', 'unavailable'],
  ]) {
    const { content: [{ text }] } = await server.call('compare_observations', { leftId, rightId, offset: 0 });
    const addresses = (JSON.parse(text).rows as Record<string, unknown>[]).filter(row => row.category === 'dns'
      && /192\.0\.2\./u.test(`${row.left} ${row.right}`));
    // Both addresses stay on view, and only their comparison is withheld.
    assert.deepEqual([...new Set(addresses.map(row => row.state))], [state], `${leftId} with ${rightId}`);
    assert.doesNotMatch(text, /private-source-time/u);
  }
  server.input.end();
  assert.equal(await server.running, EXIT_CODES.SUCCESS, server.stderr());
});

test('real CLI stdio inspects frozen selected evidence, compares and plans without networking, private fields or writes', { timeout: 20_000 }, async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) });
  t.mock.method(net.Socket.prototype, 'connect', () => assert.fail('Offline MCP attempted a connection'));
  t.mock.method(globalThis, 'fetch', () => assert.fail('Offline MCP attempted fetch'));
  const files = { 'left.json': observation('192.0.2.10', '2026-10-30T00:00:00.000Z') + ' \n',
    'right.json': observation('192.0.2.20', '2026-10-31T00:00:00.000Z') };
  const original = files['left.json'];
  assert.match(original, /mcp-reporting-contact/u, 'the selected file retains the reporting contact');
  const server = session(files);
  t.after(() => server.input.end());
  assert.equal((await server.initialise()).result.serverInfo.name, 'whoisleuth-evidence');
  let preview = '';
  assert.equal(await runCli(['mcp', '--preview', ...Object.keys(files)], {
    stdout: new Writable({ write(chunk, _encoding, done) { preview += chunk; done(); } }),
    stderr: new PassThrough(), readDiffInput: path => files[path as keyof typeof files], now: () => NOW,
    runUnifiedLookup: () => assert.fail('Preview must not collect'),
  }), EXIT_CODES.SUCCESS);
  const lines = preview.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(new Set(lines.map(line => line.tool)).size, 5);
  assert.ok(lines.some(line => line.tool === 'compare_observations' && line.arguments.leftId === 'evidence-2'));
  assert.ok(lines.some(line => line.tool === 'plan_collection' && line.arguments.mode === 'deep'));
  const asn = 'AS64496';
  const mixed = { ...files, 'network.json': serializeCliLookupDocument(buildCliLookupDocument(asn, classifyQuery(asn), {
    rdap: { parsed: { name: 'Example ASN' } }, diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
  }, NOW, 'fast')) };
  let summary = '';
  assert.equal(await runCli(['mcp', '--preview-summary', ...Object.keys(mixed)], {
    stdout: new Writable({ write(chunk, _encoding, done) { summary += chunk; done(); } }),
    stderr: new PassThrough(), readDiffInput: path => mixed[path as keyof typeof mixed], now: () => NOW,
    runUnifiedLookup: () => assert.fail('Summary must not collect'),
  }), EXIT_CODES.SUCCESS);
  assert.match(summary, /Selected files: 3/u);
  assert.match(summary, /evidence-1 · saved_lookup ·/u);
  assert.match(summary, /SHA-256 [a-f0-9]{64}/u);
  assert.match(summary, /registration-state/u);
  assert.match(summary, /source-health/u);
  assert.match(summary, /Potential directed pairs: 2 \(upper bound/u);
  assert.match(summary, /row counts were not computed/u);
  assert.match(summary, /Exact preview: whoisleuth mcp --preview /u);
  assert.doesNotMatch(summary, /private-registry-payload|private-contact|private-whois-publication|private-page-text|mcp-reporting-contact|private-source-time|(?:left|right|network)\.json|portal\.example\.test|AS64496/u);
  assert.doesNotMatch(summary, /^\{"tool":/mu, 'The summary is human-readable, not the exact NDJSON preview.');
  for (const line of lines) {
    const response = await server.call(line.tool, line.arguments);
    assert.deepEqual(line.result, JSON.parse(response.content[0].text));
  }
  assert.doesNotMatch(preview, /private-registry-payload|private-contact|private-whois-publication|private-page-text|mcp-reporting-contact|private-source-time|left\.json|right\.json/u);
  const listed = JSON.parse((await server.call('list_evidence')).content[0].text);
  assert.equal(listed.evidence.length, 2);
  assert.equal(listed.evidence[0].digestSha256, createHash('sha256').update(original).digest('hex'));
  assert.equal(listed.evidence[0].byteLength, Buffer.byteLength(original));
  files['left.json'] = 'changed after selection';
  const inspected = JSON.parse((await server.call('inspect_evidence', { id: 'evidence-1' })).content[0].text);
  assert.equal(inspected.observationHostname, 'portal.example.test');
  assert.equal(inspected.observedAt, '2026-10-30T00:00:00.000Z');
  const rows: Record<string, unknown>[] = [];
  let totalRows = 0;
  let offset: number | null = 0;
  while (offset !== null) {
    const result = await server.call('compare_observations', { leftId: 'evidence-1', rightId: 'evidence-2', offset });
    assert.notEqual(result.isError, true);
    const comparison = JSON.parse(result.content[0].text);
    rows.push(...comparison.rows);
    totalRows = comparison.projection.totalRows;
    assert.equal(Object.values(comparison.counts as Record<string, number>).reduce((sum, count) => sum + count, 0), totalRows);
    offset = comparison.projection.nextOffset;
  }
  assert.equal(rows.length, totalRows);
  assert.ok(rows.some(row => row.category === 'dns' && row.state === 'different'
    && String(row.left).includes('192.0.2.10') && String(row.right).includes('192.0.2.20')));
  const plan = JSON.parse((await server.call('plan_collection', { id: 'evidence-1', mode: 'deep' })).content[0].text);
  assert.equal(plan.planning.networkRequestsMade, false);
  assert.equal(plan.target.query, 'portal.example.test');
  const invalid = await server.call('inspect_evidence', { id: 'evidence-1', path: '/unselected.json' });
  assert.equal(invalid.isError, true);
  assert.equal((await server.call('inspect_evidence', { id: 'evidence-8' })).isError, true);
  assert.ok((await server.request('tools/call', { name: 'lookup', arguments: { target: 'example.test' } })).error);
  const verified = JSON.parse((await server.call('verify_evidence', { id: 'evidence-1' })).content[0].text);
  assert.equal(verified.artifact.kind, 'saved_lookup');
  assert.equal(verified.state, 'structure_valid');
  server.input.end();
  assert.equal(await server.running, EXIT_CODES.SUCCESS, server.stderr());
  assert.doesNotMatch(server.protocolText(), /private-registry-payload|private-contact|private-whois-publication|private-page-text|mcp-reporting-contact|private-source-time|left\.json|right\.json/u);
});

test('MCP comparison and inspection use only a registration publication for the target', async () => {
  const save = (domain: string | null, value: string, at: string, extra: object = {}) => serializeCliLookupDocument(buildCliLookupDocument('example.test', classifyQuery('example.test'), {
    rdap: { fetchedAt: at, parsed: { domain, registrar: { name: `${value} registrar` }, dnssec: value === 'first' ? 'signed' : 'unsigned', nameservers: [`ns.${value}.example`], ...extra } },
    whois: { queriedAt: at, parsed: { domainName: 'example.test', registrar: 'WHOIS Registrar', dnssec: 'signed', nameservers: ['ns.whois.example'] } },
    availability: { domain: 'example.test', state: 'registered', source: 'rdap', dnssec: value === 'first' ? 'signed' : 'unsigned' },
    diagnostics: { rdap: { status: 'success', fetchedAt: at }, whois: { status: 'complete', queriedAt: at } },
  }, at, 'deep'));
  const EARLIER = '2026-10-30T00:00:00.000Z', LATER = '2026-10-31T00:00:00.000Z';
  const read = async (left: string, right: string) => {
    let output = '';
    assert.equal(await runCli(['mcp', '--preview', 'left.json', 'right.json'], {
      stdout: new Writable({ write(chunk, _encoding, done) { output += chunk; done(); } }), stderr: new PassThrough(),
      readDiffInput: source => source === 'left.json' ? left : right, now: () => NOW, runUnifiedLookup: () => assert.fail('MCP cannot collect'),
    }), EXIT_CODES.SUCCESS);
    const lines = output.trim().split('\n').map(line => JSON.parse(line));
    const rows = lines.filter(line => line.tool === 'compare_observations' && line.arguments.leftId === 'evidence-1').flatMap(line => line.result.rows);
    const inspected = lines.find(line => line.tool === 'inspect_evidence' && line.arguments.id === 'evidence-2').result;
    return { states: ['registration', 'dnssec', 'nameservers'].map(id => rows.find(row => row.id === id)?.state),
      dnssec: inspected.facts.find((fact: Record<string, unknown>) => fact.id === 'dnssec')?.value };
  };
  assert.deepEqual(await read(save('example.test', 'first', EARLIER), save('example.test', 'next', LATER)), { states: ['equal', 'different', 'different'], dnssec: 'unsigned' });
  for (const domain of ['other.test', null]) {
    assert.deepEqual(await read(save(domain, 'first', EARLIER), save(domain, 'next', LATER)), { states: ['unavailable', 'equal', 'equal'], dnssec: undefined }, String(domain));
  }
  assert.deepEqual(await read(save('example.test', 'first', EARLIER), save('example.test', 'next', LATER, { serverTruncated: true })),
    { states: ['equal', 'unavailable', 'unavailable'], dnssec: undefined });
  // The decision says unsigned in both; the publication is what counts.
  for (const [dnssec, state] of [['signed', 'equal'], [null, 'unavailable']] as const) {
    assert.deepEqual(await read(save('example.test', 'first', EARLIER), save('example.test', 'next', LATER, { dnssec })),
      { states: ['equal', state, 'different'], dnssec: dnssec ?? undefined });
  }
});

test('MCP requires startup disclosure and rejects redirected or stdin selection before reading evidence', async () => {
  for (const argv of [ ['mcp', 'input.json'], ['mcp', '--preview', '--stdio', '--allow-model-disclosure', 'input.json'],
    ['mcp', '--preview-summary', '--preview', 'input.json'], ['mcp', '--preview-summary', '--stdio', '--allow-model-disclosure', 'input.json'],
    ['mcp', '--allow-model-disclosure', 'input.json'], ['mcp', '--stdio', 'input.json'], ['mcp', '--stdio', '--allow-model-disclosure', '-'],
    ['mcp', '--stdio', '--allow-model-disclosure', 'input.json', '--output', 'result.json'] ]) {
    const code = await runCli(argv, { stdout: new PassThrough(), stderr: new PassThrough(),
      readDiffInput: () => assert.fail('Invalid MCP startup must not read files') });
    assert.equal(code, EXIT_CODES.USAGE);
  }
});

test('MCP closes on an oversized protocol frame without retaining or echoing it', { timeout: 20_000 }, async t => {
  const server = session({ 'selected.json': observation('192.0.2.10', NOW) });
  t.after(() => server.input.end());
  await server.initialise();
  server.input.write('x'.repeat(MAX_MCP_MESSAGE_BYTES + 1));
  assert.equal(await server.running, EXIT_CODES.LOOKUP_FAILED);
  assert.doesNotMatch(server.protocolText(), /xxxxx/u);
  assert.match(server.stderr(), /over-bound message/u);
});
