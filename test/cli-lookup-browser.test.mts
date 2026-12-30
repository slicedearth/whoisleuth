import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { CliUsageError, parseCliArguments } from '../cli/arguments.mts';
import type { LookupSourceSettlement } from '../lib/lookup-source-progress.mts';
import type { LookupOptions } from '../lib/lookup.mts';
import {
  MAX_LOOKUP_BROWSER_SEARCH_BYTES,
  MAX_LOOKUP_BROWSER_SEARCH_SCALARS,
  MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES,
  browseLookupOperation,
  browseLookupDocument,
  boundedSearchText,
  buildLookupBrowserHelpFrame,
  buildLookupBrowserSearchFrame,
  buildLookupBrowserPanels,
  buildLookupCollectionFrame,
  canBrowseLookup,
  findLookupBrowserMatches,
  renderedPanelLineOffset,
  renderLookupBrowser,
  terminalDisplayWidth,
} from '../cli/lookup-browser.mts';
import { formatTerminalLookup } from '../cli/formatters/terminal.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { classifyQuery } from '../lib/classify.mts';
import { buildCliLookupDocument, parseSavedLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildLookupBrowserFrame, buildLookupDiffBrowserPanels } from '../cli/lookup-browser-view.mts';
import { compareSavedLookupDocuments } from '../cli/lookup-diff.mts';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function lookupDocument() {
  return {
    schema: 'whoisleuth.cli.lookup',
    version: 1,
    generatedAt: '2026-08-13T00:00:00.000Z',
    query: 'example.test',
    type: 'domain',
    mode: 'deep',
    rdap: { parsed: { domain: 'EXAMPLE.TEST' } },
    availability: {
      applicable: true,
      state: 'registered',
      confidence: 'high',
      activityStatus: 'active',
      dns: {
        source: 'dns',
        status: 'partial',
        complete: false,
        diagnostics: {
          a: { status: 'success', detail: 'records' },
          aaaa: { status: 'error' },
          mx: { status: 'success' },
          spf: { status: 'success' },
          dmarc: { status: 'success' },
        },
        records: {
          a: ['192.0.2.10'],
          aaaa: [],
          cname: [],
          ns: ['ns1.example.test'],
          mx: [{ priority: 10, exchange: 'mail.example.test' }],
          spf: ['v=spf1 -all'],
          dmarc: ['v=DMARC1; p=reject'],
          caa: [{ critical: 0, tag: 'issue', value: 'ca.example' }],
          soa: [{ nsname: 'ns1.example.test', serial: 2026081301 }],
          https: [],
        },
        hasMx: true,
        hasNullMx: false,
        mxHosts: ['mail.example.test'],
        hasSpf: true,
        hasDmarc: true,
      },
      http: {
        source: 'http',
        status: 'success',
        transportSecurity: 'https',
        response: { status: 200 },
      },
      tls: {
        source: 'tls',
        status: 'success',
        protocol: 'TLSv1.3',
        cipher: { standardName: 'TLS_AES_256_GCM_SHA384' },
        authorization: { authorized: true },
        hostname: { matches: true },
        validity: { status: 'valid' },
        certificate: {
          subject: { commonNames: ['example.test'] },
          issuer: { commonNames: ['Fixture issuing CA'] },
          validTo: '2027-08-13T00:00:00.000Z',
          fingerprintSha256: 'ab'.repeat(32),
          publicKey: { type: 'rsa', bits: 2048, curve: null },
          subjectAltNames: { dnsNames: ['example.test'], ipAddresses: [], classes: { dns: 1 }, truncated: false },
        },
        limitations: ['One observed endpoint does not establish every edge.'],
        privateCertificateBytes: 'must-not-render',
      },
      pageIdentity: {
        source: 'html', status: 'success', complete: true, truncated: false,
        documentLanguage: 'en', canonical: { url: 'https://example.test/', queryOmitted: false, pathTruncated: false },
        resources: { count: 3, byType: { image: 1, script: 2 }, externalOrigins: [], truncated: false },
        forms: { count: 1, postCount: 1, insecureActionCount: 0, externalActionOrigins: [], truncated: false },
        downloads: { count: 0, explicitCount: 0, riskyCount: 0, riskyFileTypes: [], externalOrigins: [], truncated: false },
        embeddedOrigins: [], contactDomains: [], trackingIdentifiers: [],
      },
    },
    networkContext: {
      contextVersion: 1, source: 'ip_rdap', status: 'success', complete: true, truncated: false,
      endpoint: { address: '192.0.2.10', family: 4, selectedFrom: 'tls_connection' },
      network: { handle: 'NET-EXAMPLE', name: 'Example edge network', cidrs: ['192.0.2.0/24'], country: 'AU', networkType: 'DIRECT ALLOCATION' },
      limitations: ['One endpoint is point-in-time context.'], abuseRouting: [],
    },
    whois: { parsed: { domainName: 'EXAMPLE.TEST' } },
    diagnostics: {
      rdap: { status: 'success', endpoint: 'https://rdap.invalid/domain/example.test' },
      whois: { status: 'partial' },
      availability: { status: 'complete' },
      registryAccess: { suffix: 'test', whoisAccessProfile: 'generic', rdapAccessProfile: 'iana-bootstrap' },
    },
    timing: {
      totalMs: 123,
      sources: [{ source: 'dns', outcome: 'partial', durationMs: 20 }],
    },
  };
}

function capture() {
  let value = '';
  return {
    stream: new Writable({ write(chunk, _encoding, callback) { value += chunk.toString(); callback(); } }),
    value: () => value,
  };
}

class BrowserInput extends EventEmitter {
  isTTY = true;
  isRaw = false;
  paused = true;
  readableFlowing?: boolean | null;
  setRawMode(value: boolean) { this.isRaw = value; }
  resume() { this.paused = false; }
  pause() { this.paused = true; }
  isPaused() { return this.paused; }
}

class BrowserOutput extends EventEmitter {
  isTTY = true;
  columns = 92;
  rows = 24;
  value = '';
  write(chunk: string) { this.value += chunk; return true; }
}

describe('lookup terminal evidence browser', () => {
  test('quitting pauses a previously idle TTY without taking over an already active reader', async () => {
    for (const initialFlow of [null, true] as const) {
      const input = new BrowserInput();
      input.readableFlowing = initialFlow;
      input.paused = false; // Node does not initially report an idle TTY as paused.
      const output = new BrowserOutput();
      const session = browseLookupDocument(lookupDocument(), { input, output, environment: { TERM: 'xterm' } });
      input.emit('data', 'q');
      await session;
      assert.equal(input.paused, initialFlow === null);
      assert.equal(input.isRaw, false);
      assert.equal(input.listenerCount('data'), 0);
    }
  });

  test('opens validated saved evidence and comparisons through the real offline command paths', async () => {
    const earlier = serializeCliLookupDocument(buildCliLookupDocument('example.test', classifyQuery('example.test'), lookupDocument(), '2026-08-13T00:00:00.000Z', 'deep'));
    const laterResult = lookupDocument();
    laterResult.availability.dns.records.a = ['192.0.2.20'];
    const later = serializeCliLookupDocument(buildCliLookupDocument('example.test', classifyQuery('example.test'), laterResult, '2026-08-14T00:00:00.000Z', 'deep'));
    for (const argv of [['view', 'earlier.json', '--browse'], ['diff', 'earlier.json', 'later.json', '--browse']]) {
      const input = new BrowserInput();
      const output = new BrowserOutput();
      output.columns = 120;
      const stderr = capture();
      let reads = 0;
      input.resume = () => {
        input.paused = false;
        queueMicrotask(() => input.emit('data', '/192.0.2.10\r'));
        queueMicrotask(() => input.emit('data', argv[0] === 'diff' ? 'fbq' : 'q'));
      };
      const code = await runCli(argv, {
        stdin: input, stdout: output, stderr: stderr.stream, environment: { TERM: 'xterm' },
        now: () => '2026-08-15T00:00:00.000Z',
        readDiffInput: (source) => { reads += 1; return source === 'earlier.json' ? earlier : later; },
        runUnifiedLookup: () => assert.fail('Offline viewing must not collect'),
      });
      assert.equal(code, EXIT_CODES.SUCCESS, stderr.value());
      assert.equal(reads, argv[0] === 'view' ? 1 : 2);
      assert.match(output.value, /192\.0\.2\.10/u);
      if (argv[0] === 'diff') {
        assert.match(output.value, /192\.0\.2\.20/u);
        assert.match(output.value, /192\.0\.2\.10.* │ .*192\.0\.2\.20/u);
        assert.match(output.value.split('\u001b[2J\u001b[H').at(-1)!, /Match 1\//u, 'Back restores the match before cycling focus');
        assert.match(output.value, /different/u);
        assert.match(output.value, /not recorded|unavailable/u);
      }
      assert.equal(input.isRaw, false);
      assert.equal(input.paused, true);
      assert.equal(input.listenerCount('data'), 0);
      assert.equal(stderr.value(), '');
    }
  });

  test('rejects noninteractive or stdin browsing and incompatible output before reading files', async () => {
    for (const argv of [
      ['view', 'earlier.json', '--browse'], ['view', '--browse'],
      ['diff', '-', 'later.json', '--browse'], ['diff', 'earlier.json', 'later.json', '--browse', '--json'],
      ['view', 'earlier.json', '--browse', '--output', 'result.txt'],
    ]) {
      const code = await runCli(argv, {
        stdout: capture().stream, stderr: capture().stream,
        readDiffInput: () => assert.fail('Invalid browsing must not read evidence'),
      });
      assert.equal(code, EXIT_CODES.USAGE);
    }
  });

  test('builds bounded DNS, mail, web, TLS, source, and collection panels from one retained result', () => {
    const document = lookupDocument();
    const panels = buildLookupBrowserPanels(document);
    assert.deepEqual(panels.map((panel) => panel.label), [
      'Target',
      'Key facts',
      'Registration',
      'DNS',
      'Mail',
      'Website and security',
      'TLS and certificate',
      'Network',
      'Source health',
      'Collection',
    ]);
    const terminal = formatTerminalLookup(document, { detail: 'verbose' });
    assert.match(terminal, /DNS:\nEvidence\s+Partial/u);
    assert.match(terminal, /A\s+192\.0\.2\.10/u);
    assert.match(terminal, /Query states\s+AAAA Error/u);
    assert.match(terminal, /Mail:\nEvidence\s+Partial/u);
    assert.match(terminal, /Mail exchange\s+MX observed/u);
    assert.match(terminal, /SPF policy\s+v=spf1 -all/u);
    assert.match(terminal, /TLS and certificate:\nEvidence\s+Success/u);
    assert.match(terminal, /Issuer\s+Fixture issuing CA/u);
    assert.doesNotMatch(terminal, /must-not-render|privateCertificateBytes/u);
  });

  test('reports a mail absence only from a query that settled', () => {
    const settled = { status: 'not_found', detail: 'no_data', truncated: false, discarded: 0 };
    const lines = (spf: Record<string, unknown> | undefined, hasSpf = false, mx: Record<string, unknown> = settled, hasNullMx = false, recorded = hasNullMx) => {
      const document = lookupDocument();
      Object.assign(document.availability.dns, {
        hasMx: false, hasNullMx: recorded, mxHosts: [], hasSpf, hasDmarc: false, diagnostics: { mx, ...(spf ? { spf } : {}), dmarc: settled },
        records: { ...document.availability.dns.records, mx: hasNullMx ? [{ priority: 0, exchange: '.' }] : [], spf: hasSpf ? ['v=spf1 -all'] : [], dmarc: [] },
      });
      const terminal = formatTerminalLookup(parseSavedLookupDocument(JSON.stringify({ ...document, registrableDomain: document.query })), { detail: 'verbose' });
      return ['Mail exchange', 'SPF', 'DMARC', 'Query states'].map(label => new RegExp(`^${label} {2,}(?!v=)(\\S.*)$`, 'mu').exec(terminal)?.[1] ?? null);
    };
    const absent = ['No MX observed', 'No record observed', 'No record observed', null];
    assert.deepEqual(lines(settled), absent);
    // Older files can lack the detail, or the diagnostic itself.
    assert.deepEqual(lines({ status: 'not_found' }), absent);
    assert.deepEqual(lines(undefined), absent);
    for (const query of [{ status: 'success', detail: 'timeout' }, { status: 'success', detail: 'name_not_found' }, { status: 'not_found', detail: 'timeout' }, { status: 'error', detail: 'timeout' }]) {
      // The other mail queries keep their own answers. A record is observed beside a failed query, but not beside one that contradicts itself.
      assert.deepEqual(lines(query), ['No MX observed', 'Unavailable', 'No record observed', 'SPF Error'], JSON.stringify(query));
      assert.deepEqual(lines(query, true), ['No MX observed', query.status === 'error' ? 'Record observed' : 'Unavailable', 'No record observed', 'SPF Error'], JSON.stringify(query));
    }
    assert.deepEqual(lines(settled, true), ['No MX observed', 'Unavailable', 'No record observed', 'SPF Error'], 'a query that found nothing denies the record');
    for (const limit of [{ complete: false }, { truncated: true }, { discarded: 1 }]) {
      const query = { ...settled, status: 'success', detail: 'records', ...limit };
      assert.deepEqual(lines(query), ['No MX observed', 'Unavailable', 'No record observed', 'SPF Partial'], JSON.stringify(query));
      assert.deepEqual(lines(query, true), ['No MX observed', 'Record observed', 'No record observed', 'SPF Partial'], JSON.stringify(query));
    }
    // A null MX must be the only record, so a cut answer cannot establish it.
    const nullMx = { ...settled, status: 'success', detail: 'records' };
    assert.deepEqual(lines(settled, false, nullMx, true), ['Null MX observed', ...absent.slice(1)]);
    assert.deepEqual(lines(settled, false, { ...nullMx, discarded: 1 }, true), ['Unavailable', 'No record observed', 'No record observed', 'MX Partial']);
    // A flag that contradicts the MX answer states neither a null MX nor, beside a null MX record, its absence.
    assert.deepEqual(lines(settled, false, nullMx, true, false), ['Unavailable', ...absent.slice(1)]);
    assert.deepEqual(lines(settled, false, settled, false, true), absent);
  });

  test('keeps every canonical verbose formatter section reachable and searchable', () => {
    const document = lookupDocument();
    Reflect.set(document, 'sslbl', {
      status: 'success', complete: true, truncated: false, match: false,
      observedAt: document.generatedAt,
    });
    const terminalHeadings = formatTerminalLookup(document, { detail: 'verbose' })
      .split('\n')
      .filter((line) => line.endsWith(':'))
      .map((line) => line.slice(0, -1));
    const panels = buildLookupBrowserPanels(document);
    assert.equal(terminalHeadings.length, 11);
    assert.deepEqual(panels.map((panel) => panel.label), terminalHeadings);
    assert.equal(panels.at(-1)?.label, 'Collection');
    const matches = findLookupBrowserMatches(panels, document.generatedAt);
    assert.ok(matches.matches.some((match) => panels[match.panelIndex]?.label === 'Collection'));
  });

  test('discloses record and collection truncation while removing terminal direction controls', () => {
    const document = lookupDocument();
    document.availability.dns.records.a = Array.from({ length: 100 }, (_, index) => `192.0.2.${index}`);
    document.availability.dns.records.dmarc = [`v=DMARC1; p=reject; rua=mailto:${'x'.repeat(320)}\u202e`];
    document.availability.dns.records.spf = [`v=spf1 include:${'y'.repeat(320)}\u2066 -all`];
    Reflect.set(document.availability.dns.records, 'https', [{
      type: 'HTTPS', priority: 1, target: `${'edge'.repeat(62)}.test`,
      parameters: { alpn: ['h2', 'h3', 'hq', 'http/1.1', 'acme', 'fixture'] },
    }]);
    document.availability.tls.certificate.subject.commonNames = [
      `${'z'.repeat(320)}\u202d`, 'two.example.test', 'three.example.test', 'four.example.test',
      'five.example.test', 'six.example.test', 'seven.example.test',
    ];
    document.availability.tls.certificate.issuer.commonNames = [
      'Issuer one', 'Issuer two', 'Issuer three', 'Issuer four', 'Issuer five', 'Issuer six',
    ];
    document.availability.tls.limitations = ['one', 'two', 'three', 'four', 'five'];
    const terminal = formatTerminalLookup(document, { detail: 'verbose' });
    assert.match(terminal, /A\s+.*\+95 more/u);
    assert.match(terminal, /DMARC policy\s+.*…/u);
    assert.match(terminal, /SPF policy\s+.*…/u);
    assert.match(terminal, /Subject\s+.*…/u);
    assert.match(terminal, /Subject\s+.*\+2 more/u);
    assert.match(terminal, /Issuer\s+.*\+1 more/u);
    assert.match(terminal, /HTTPS\s+.*ALPN h2, h3, hq, http\/1\.1 · \+2 more/u);
    assert.match(terminal, /Limitation\s+\+2 more retained limitations/u);
    assert.doesNotMatch(terminal, /[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u);
  });

  test('renders a height-bounded, width-bounded view without untrusted controls', () => {
    const document = lookupDocument();
    document.query = `example.test\n${'界'.repeat(400)}`;
    const rendered = renderLookupBrowser(document, { activeIndex: 3, width: 54, height: 12, color: false });
    assert.match(rendered, /WHOISleuth evidence browser/u);
    assert.match(rendered, /View 4\/10/u);
    assert.match(rendered, /DNS:/u);
    assert.match(rendered, /Target\s+example\.test.*…/u);
    assert.match(rendered, /Mode\s+Deep/u);
    assert.doesNotMatch(rendered, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u);
    assert.ok(rendered.split('\n').length <= 12);
    assert.ok(rendered.trimEnd().split('\n').every((line) => terminalDisplayWidth(line) <= 54));
  });

  test('keeps enriched website, TLS, and network disclosures reachable in a minimum-size terminal', () => {
    const document = lookupDocument();
    const panels = buildLookupBrowserPanels(document);
    const finalDisclosures = new Map([
      ['Website and security', /tracking\s+identifiers/u],
      ['TLS and certificate', /establish\s+every\s+edge/u],
      ['Network', /point-in-time\s+context/u],
    ]);
    for (const [label, finalDisclosure] of finalDisclosures) {
      const activeIndex = panels.findIndex((panel) => panel.label === label);
      assert.notEqual(activeIndex, -1);
      const rendered = renderLookupBrowser(document, {
        activeIndex,
        scrollOffset: Number.MAX_SAFE_INTEGER,
        width: 40,
        height: 12,
        color: false,
      });
      assert.match(rendered, new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}:`));
      assert.match(rendered, /lines \d+-\d+\/\d+/u);
      assert.match(rendered, finalDisclosure);
      assert.match(rendered, /\? help.*q quit/u);
      assert.ok(rendered.trimEnd().split('\n').every((line) => terminalDisplayWidth(line) <= 40));
    }
  });

  test('requires both terminal directions and disables browsing under CI or dumb terminals', () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    assert.equal(canBrowseLookup(input, output, { TERM: 'xterm-256color' }), true);
    assert.equal(canBrowseLookup(input, output, { TERM: 'dumb' }), false);
    assert.equal(canBrowseLookup(input, output, { CI: 'true', TERM: 'xterm' }), false);
    input.isTTY = false;
    assert.equal(canBrowseLookup(input, output, { TERM: 'xterm' }), false);
    input.isTTY = true;
    output.columns = 20;
    output.rows = 8;
    assert.equal(canBrowseLookup(input, output, { TERM: 'xterm' }), false);
  });

  test('navigates across fragmented arrows and resize events, then restores terminal state on close', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    const browsing = browseLookupDocument(lookupDocument(), {
      input,
      output,
      environment: { TERM: 'xterm-256color', NO_COLOR: '1' },
    });
    input.emit('data', '\u001b');
    input.emit('data', '[C');
    input.emit('data', '4');
    output.rows = 12;
    output.emit('resize');
    input.emit('data', '\u001b');
    input.emit('data', '[B');
    output.columns = 40;
    output.emit('resize');
    input.emit('data', 'q');
    await browsing;
    assert.match(output.value, /\u001b\[\?1049h/u);
    assert.match(output.value, /Key facts:/u);
    assert.match(output.value, /DNS:/u);
    assert.match(output.value, /lines 2-/u);
    assert.match(output.value, /\u001b\[\?1049l/u);
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
    const finalFrame = output.value.split('\u001b[2J\u001b[H').at(-1) || '';
    assert.ok(finalFrame.split('\n').length <= output.rows, 'resize must not scroll the header off screen');
    assert.ok(finalFrame.split('\n').every((line) => terminalDisplayWidth(line) <= 40));
  });

  test('lets a pending console read stop before restoring the shell', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    let reading = true;
    input.pause = () => {
      process.nextTick(() => { reading = false; });
    };
    input.setRawMode = (raw) => {
      if (!raw) assert.equal(reading, false, 'restored input while still reading');
      input.isRaw = raw;
    };
    const browsing = browseLookupDocument(lookupDocument(), {
      input, output, environment: { TERM: 'xterm' },
    });
    input.emit('data', 'q');
    await browsing;
    assert.equal(input.isRaw, false);
    assert.match(output.value, /\u001b\[\?1049l/u);
  });

  test('ignores unsupported CSI sequences and keeps the selected panel across an undersized viewport', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    const browsing = browseLookupDocument(lookupDocument(), {
      input,
      output,
      environment: { TERM: 'xterm-256color', NO_COLOR: '1' },
    });
    input.emit('data', '\u001b[>0c');
    assert.equal(input.isRaw, true);
    input.emit('data', '4');
    const frame = () => output.value.split('\u001b[2J\u001b[H').at(-1)!;
    assert.match(frame(), /DNS:/u);
    const original = frame();
    const { columns, rows } = output;
    output.columns = 20;
    output.rows = 8;
    output.emit('resize');
    assert.match(frame(), /40x12/u);
    assert.ok(terminalDisplayWidth(frame()) < output.columns);
    input.emit('data', '\u001b[C1');
    Object.assign(output, { columns, rows });
    output.emit('resize');
    assert.equal(frame(), original);
    output.rows = 5;
    output.emit('resize');
    input.emit('data', 'q');
    await browsing;
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('rejects abort and cleanup failures without leaving raw mode or listeners behind', async () => {
    const abortedInput = new BrowserInput();
    const abortedOutput = new BrowserOutput();
    const controller = new AbortController();
    const aborted = browseLookupDocument(lookupDocument(), {
      input: abortedInput,
      output: abortedOutput,
      signal: controller.signal,
      environment: { TERM: 'xterm-256color', NO_COLOR: '1' },
    });
    controller.abort();
    await assert.rejects(aborted, { name: 'AbortError' });
    assert.equal(abortedInput.isRaw, false);
    assert.equal(abortedInput.listenerCount('data'), 0);

    const failingInput = new BrowserInput();
    const failingOutput = new BrowserOutput();
    const originalWrite = failingOutput.write.bind(failingOutput);
    failingOutput.write = (chunk: string) => {
      if (chunk.includes('\u001b[?1049l')) throw new Error('fixture terminal restore failure');
      return originalWrite(chunk);
    };
    const failedCleanup = browseLookupDocument(lookupDocument(), {
      input: failingInput,
      output: failingOutput,
      environment: { TERM: 'xterm-256color', NO_COLOR: '1' },
    });
    failingInput.emit('data', 'q');
    await assert.rejects(failedCleanup, /terminal restore failure/u);
    assert.equal(failingInput.isRaw, false);
    assert.equal(failingInput.listenerCount('data'), 0);

    const combinedInput = new BrowserInput();
    const combinedOutput = new BrowserOutput();
    const combinedController = new AbortController();
    const combinedWrite = combinedOutput.write.bind(combinedOutput);
    combinedOutput.write = (chunk: string) => {
      if (chunk.includes('\u001b[?1049l')) throw new Error('combined restore failure');
      return combinedWrite(chunk);
    };
    const combinedFailure = browseLookupDocument(lookupDocument(), {
      input: combinedInput,
      output: combinedOutput,
      signal: combinedController.signal,
      environment: { TERM: 'xterm-256color', NO_COLOR: '1' },
    });
    combinedController.abort();
    await assert.rejects(combinedFailure, /Aborted; terminal cleanup also failed: combined restore failure/u);
    assert.equal(combinedInput.isRaw, false);
    assert.equal(combinedInput.listenerCount('data'), 0);
  });

  test('renders progress before one Deep collection and transitions to final panels in one terminal lifecycle', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    let collectionCalls = 0;
    let releaseCollection!: () => void;
    const collectionHold = new Promise<void>((resolve) => { releaseCollection = resolve; });
    const browsing = browseLookupOperation({
      input,
      output,
      query: 'example.test',
      mode: 'deep',
      plannedSources: ['rdap', 'dns'],
      color: false,
      environment: { TERM: 'xterm' },
      collect: async ({ onSourceSettled }) => {
        collectionCalls += 1;
        onSourceSettled({
          source: 'rdap',
          state: 'success',
          complete: true,
          truncated: false,
          fragment: { status: 'success', limitation: 'Fixture source settled.' },
        });
        await collectionHold;
        return lookupDocument();
      },
    });
    assert.equal(collectionCalls, 0);
    assert.match(output.value, /Collection in progress/u);
    assert.match(output.value, /rdap\s+pending/u);
    assert.match(output.value, /dns\s+pending/u);

    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(collectionCalls, 1);
    assert.match(output.value, /rdap\s+completed · success · Fixture source settled\./u);
    output.rows = 8;
    output.emit('resize');
    releaseCollection();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.doesNotMatch(output.value, /View 1\/10/u);
    output.rows = 12;
    output.emit('resize');
    assert.match(output.value, /View 1\/10/u);
    input.emit('data', 'q');
    assert.equal((await browsing).schema, 'whoisleuth.cli.lookup');
    assert.equal(collectionCalls, 1);
    assert.equal(output.value.split('\u001b[?1049h').length - 1, 1);
    assert.equal(output.value.split('\u001b[?1049l').length - 1, 1);
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('keeps Fast progress coarse and cancels the single active collection from the browser', async () => {
    const frame = buildLookupCollectionFrame('example.test', 'fast', [], {
      width: 48,
      height: 12,
      color: false,
    });
    assert.match(frame, /Registration evidence\s+collecting/u);
    assert.match(frame, /Per-source states are not fabricated/u);
    assert.doesNotMatch(frame, /rdap|dns|whois/u);

    const input = new BrowserInput();
    const output = new BrowserOutput();
    let collectionSignal: AbortSignal | null = null;
    const browsing = browseLookupOperation({
      input,
      output,
      query: 'example.test',
      mode: 'fast',
      color: false,
      environment: { TERM: 'xterm' },
      collect: ({ signal }) => new Promise((_resolve, reject) => {
        collectionSignal = signal;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    input.emit('data', 'q');
    await assert.rejects(browsing, { name: 'AbortError' });
    assert.ok(collectionSignal);
    assert.equal((collectionSignal as AbortSignal).aborted, true);
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('returns from collection help without cancelling, then cancels on an explicit q', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    let collectionSignal: AbortSignal | null = null;
    let collectionCalls = 0;
    const browsing = browseLookupOperation({
      input,
      output,
      query: 'example.test',
      mode: 'fast',
      color: false,
      environment: { TERM: 'xterm' },
      collect: ({ signal }) => new Promise((_resolve, reject) => {
        collectionCalls += 1;
        collectionSignal = signal;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    input.emit('data', '?');
    assert.match(output.value, /q \/ Ctrl-C\s+cancel collection/u);
    assert.match(output.value, /\? \/ Esc\s+return to collection progress/u);
    input.emit('data', '\u001b');
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    assert.ok(collectionSignal);
    assert.equal((collectionSignal as AbortSignal).aborted, false);
    assert.equal(collectionCalls, 1);
    assert.match(output.value, /Collection in progress/u);
    input.emit('data', 'q');
    await assert.rejects(browsing, { name: 'AbortError' });
    assert.equal((collectionSignal as AbortSignal).aborted, true);
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('fails closed for duplicate or unplanned Deep settlements and ignores late events after cleanup', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    let lateSettlement: ((value: LookupSourceSettlement) => void) | null = null;
    const browsing = browseLookupOperation({
      input,
      output,
      query: 'example.test',
      mode: 'deep',
      plannedSources: ['rdap'],
      color: false,
      environment: { TERM: 'xterm' },
      collect: async ({ onSourceSettled }) => {
        lateSettlement = onSourceSettled;
        const value = {
          source: 'rdap', state: 'success', complete: true, truncated: false, fragment: { status: 'success' },
        } as const;
        onSourceSettled(value);
        onSourceSettled(value);
        return lookupDocument();
      },
    });
    await assert.rejects(browsing, /unplanned or duplicate source settlement/u);
    const afterCleanup = output.value;
    const late = lateSettlement as ((value: LookupSourceSettlement) => void) | null;
    late?.({ source: 'whois', state: 'error', complete: false, truncated: false, fragment: { status: 'error' } });
    assert.equal(output.value, afterCleanup);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('provides bounded help and rendered-panel search without exposing omitted evidence', async () => {
    const document = lookupDocument();
    const panels = buildLookupBrowserPanels(document);
    const matches = findLookupBrowserMatches(panels, 'DNS');
    assert.ok(matches.matches.length >= 1);
    assert.equal(matches.truncated, false);
    assert.equal(findLookupBrowserMatches(panels, 'privateCertificateBytes').matches.length, 0);
    assert.throws(() => boundedSearchText('x'.repeat(MAX_LOOKUP_BROWSER_SEARCH_SCALARS + 1)), /limited/u);
    assert.throws(
      () => boundedSearchText('界'.repeat(Math.floor(MAX_LOOKUP_BROWSER_SEARCH_BYTES / 3) + 1)),
      /limited/u,
    );
    assert.throws(() => boundedSearchText('safe\u202eunsafe'), /limited/u);
    assert.throws(() => boundedSearchText('safe\u009bunsafe'), /limited/u);

    const help = buildLookupBrowserHelpFrame(document, { width: 40, height: 12, color: false });
    const draft = buildLookupBrowserSearchFrame(document, '界'.repeat(24) + 'last', '', { width: 40, height: 12 });
    assert.match(draft, /Search  …界+last/u);
    const search = buildLookupBrowserSearchFrame(document, 'dns', '', { width: 40, height: 12, color: false });
    assert.match(help, /evidence browser help/u);
    assert.match(search, /Search\s+dns/u);
    for (const frame of [help, search, draft]) {
      assert.ok(frame.split('\n').length <= 12);
      assert.ok(frame.trimEnd().split('\n').every((line) => terminalDisplayWidth(line) <= 40));
    }

    const input = new BrowserInput();
    const output = new BrowserOutput();
    const browsing = browseLookupDocument(document, {
      input,
      output,
      color: false,
      environment: { TERM: 'xterm' },
    });
    input.emit('data', '?');
    assert.match(output.value, /evidence browser help/u);
    input.emit('data', '?');
    input.emit('data', '/DNS\r');
    assert.match(output.value, /Match 1\//u);
    const frame = () => output.value.split('\u001b[2J\u001b[H').at(-1)!;
    assert.match(frame(), /Key facts:/u);
    assert.match(frame(), /› Nameservers.*\[DNS\]/u);
    const heading = matches.matches.findIndex(hit => hit.heading && panels[hit.panelIndex]?.label === 'DNS');
    assert.ok(heading > 0);
    for (let index = 0; index < heading; index++) input.emit('data', 'n');
    assert.match(frame(), /› \[DNS\]:/u);
    input.emit('data', 'Nq');
    await browsing;
  });

  test('a narrow terminal reveals a hit inside a long value, not just in the footer', async () => {
    const document = lookupDocument();
    Object.assign(document.availability, { pageTitle: 'word '.repeat(40) + 'needle' });
    const input = new BrowserInput();
    const output = new BrowserOutput();
    output.columns = 40;
    output.rows = 12;
    const browsing = browseLookupDocument(document, { input, output, color: false, environment: { TERM: 'xterm' } });
    try {
      input.emit('data', '/needle\r');
      for (const width of [40, 67, 40]) {
        output.columns = width;
        output.emit('resize');
        const frame = output.value.split('\u001b[2J\u001b[H').at(-1)!.trimEnd().split('\n');
        assert.match(frame[3]!, /\[\d+ [^\]]+\]/u);
        assert.match(frame.slice(5, -2).join(''), /needle/u);
      }
    } finally {
      input.emit('data', 'q');
      await browsing;
    }
  });

  test('keeps the active panel and footer keys legible without relying on colour', () => {
    const document = lookupDocument();
    const plain = renderLookupBrowser(document, { width: 40, height: 12, color: false });
    const styled = renderLookupBrowser(document, { width: 40, height: 12, color: true, palette: 'light' });
    assert.match(styled, /\u001b\[7m\[1 /u);
    assert.match(styled, /\u001b\[1;34mq\u001b\[0m quit/u);
    assert.equal(styled.replace(/\u001b\[[\d;]+m/gu, ''), plain);
  });

  test('filters local actions, navigates split arrows and restores search, panel and scroll positions', async () => {
    const input = new BrowserInput(), output = new BrowserOutput();
    output.columns = 40;
    output.rows = 12;
    const browsing = browseLookupDocument(lookupDocument(), { input, output, environment: { TERM: 'xterm', NO_COLOR: '1' } });
    const press = (text: string) => {
      input.emit('data', text);
      return output.value.split('\u001b[2J\u001b[H').at(-1)!;
    };
    assert.match(output.value, /: actions/u);
    assert.match(press(':'), /Local actions · 1\/\d+[\s\S]*› Panel 1/u);
    press('\u001b[');
    assert.match(press('B'), /› Panel 2/u);
    assert.match(press('\r'), /View 2\/10/u);
    assert.match(press(':ds\u007fNs'), /› Panel 4 · DNS/u);
    const dns = press('\r');
    assert.match(dns, /DNS:\n[\s\S]*View 4\/10 · lines 1-/u);
    assert.doesNotMatch(press(':bottom\r'), /lines 1-/u);
    assert.equal(press('b'), dns);
    assert.match(press(':search\r'), /evidence browser search/u);
    const first = press('example.test\r');
    assert.match(first, /Match 1\//u);
    assert.match(press(':next match\r'), /Match 2\//u);
    assert.equal(press(':back\r'), first);
    assert.match(press(':help\r'), /:  find a panel or local action/u);
    assert.equal(press('?'), first);
    assert.match(press(':q?b\r'), /No matches/u);
    assert.equal(press('\u001bx'), first);
    assert.doesNotMatch(press(':clear\r'), /Match 1\//u);
    assert.doesNotMatch(output.value, /must-not-render|\u001b\[[0-9;]+m/u);
    for (const frame of output.value.split('\u001b[2J\u001b[H').slice(1)) {
      assert.ok(frame.split('\n').length <= 12 && frame.split('\n').every(line => terminalDisplayWidth(line) <= 40), frame);
    }
    press('q');
    await browsing;
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount('data'), 0);
    assert.equal(output.listenerCount('resize'), 0);
  });

  test('the action filter bounds text, refuses malformed input and keeps the selected row visible on resize', async () => {
    const input = new BrowserInput(), output = new BrowserOutput();
    const browsing = browseLookupDocument(lookupDocument(), { input, output, color: false, environment: { TERM: 'xterm' } });
    const latest = () => output.value.split('\u001b[2J\u001b[H').at(-1)!;
    input.emit('data', ':\u001b[A');
    output.columns = 40;
    output.rows = 12;
    output.emit('resize');
    assert.match(latest(), /› Bottom of panel/u);
    input.emit('data', 'a'.repeat(MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES + 1));
    input.emit('data', '\r');
    assert.match(latest(), /Local actions[\s\S]*input is limited/u);
    assert.doesNotMatch(output.value, /aaaaa/u);
    input.emit('data', Buffer.from([0xff]));
    assert.match(latest(), /valid UTF-8/u);
    input.emit('data', '\u00ad');
    assert.match(latest(), /not valid bounded/u);
    assert.doesNotMatch(latest(), /\u00ad/u);
    input.emit('data', '界'.repeat(MAX_LOOKUP_BROWSER_SEARCH_SCALARS + 1));
    assert.match(latest(), /search is limited/u);
    assert.ok(latest().split('\n').every(line => terminalDisplayWidth(line) <= 40));
    input.emit('data', '\u001bxq');
    await browsing;
  });

  test('underlines only the differing grapheme span of a declared change across stacked and aligned views', () => {
    const panel = { id: 'dns', label: 'DNS', pairStarts: new Set([1, 4]), differenceStarts: new Set([1]), lines: [
      'Mail servers [different]', '  Left: 界e\u0301.example.test', '  Right: 界界.example.test',
      'Other [unavailable]', '  Left: 界e\u0301.example.test', '  Right: 界界.example.test',
    ] };
    const query = findLookupBrowserMatches([panel], '界界').matches[0]!;
    for (const width of [40, 96, 97, 160]) {
      const options = { panels: [panel], width, height: 24 };
      const plain = buildLookupBrowserFrame({}, options).value;
      const styled = buildLookupBrowserFrame({}, { ...options, color: true, palette: 'light' }).value;
      assert.equal(styled.replace(/\u001b\[[0-9;]+m/gu, ''), plain);
      assert.match(styled, /\u001b\[1;34m +\^/u);
      assert.equal(plain.match(/\^/gu)?.length, 3);
      assert.doesNotMatch(plain.split('Other [unavailable]')[1]!, /\^/u);
      if (width < 97) assert.match(plain, /\n {10}\^\n  Right: 界界.example.test\n {11}\^\^\n/u);
      else assert.match(plain, /\n {10}\^ +│ {12}\^\^\n/u);
      const match = buildLookupBrowserFrame({}, { ...options, searchMatch: query }).value;
      assert.match(match, /› +Right: \[界界\]/u);
      assert.doesNotMatch(match, /\^/u);
      for (const frame of [plain, styled, match]) assert.ok(frame.split('\n').every(line => terminalDisplayWidth(line) <= width));
    }
    const long = '界'.repeat(44);
    const changed = { ...panel, lines: ['Nameservers [different]', '  Left: ' + long, '  Right: ' + long + 'more'] };
    for (const width of [40, 97]) {
      const frame = buildLookupBrowserFrame({}, { panels: [changed], width, height: 24 }).value;
      assert.equal(frame.match(/界/gu)?.length, 88);
      assert.equal(frame.match(/\^/gu)?.length, 4);
      assert.ok(frame.split('\n').every(line => terminalDisplayWidth(line) <= width));
    }
  });

  test('stacks narrow comparisons, aligns wide pairs, and locates wrapped matches on the correct side', () => {
    const panel = { id: 'dns', label: 'DNS', pairStarts: new Set([1]), lines: [
      'Nameservers', '  Left: ' + '界'.repeat(70) + ' alpha', '  Right: ' + 'word '.repeat(24) + 'bravo', 'Source: retained',
    ] };
    const searchMatch = findLookupBrowserMatches([panel], 'bravo').matches[0]!;
    for (const width of [40, 92, 95, 96, 97, 100, 120, 160]) {
      const frame = buildLookupBrowserFrame({}, { panels: [panel], searchMatch, width, height: 36, color: false });
      const beforeSearch = buildLookupBrowserFrame({}, { panels: [panel], width, height: 36, color: false });
      assert.equal(beforeSearch.value.includes(' │ '), frame.value.includes(' │ '));
      const lines = frame.value.split('\n');
      assert.ok(lines.every(line => terminalDisplayWidth(line) <= width), frame.value);
      assert.equal((frame.value.match(/界/gu) ?? []).length, 70);
      assert.equal((frame.value.match(/word/gu) ?? []).length, 24);
      assert.match(frame.value, /alpha/u);
      const hit = renderedPanelLineOffset(panel, 2, width - 2, searchMatch.contentOffset);
      assert.match(lines[5 + hit]!, /› .*bravo/u);
      if (width >= 97) {
        assert.match(frame.value, /Left: .* │ .*Right:/u);
        assert.match(lines[5 + hit]!, / │ › /u);
      } else {
        assert.doesNotMatch(frame.value, / │ /u);
        assert.match(frame.value, /alpha\n  Right:/u);
      }
    }
    const unpaired = { id: 'notes', label: 'Notes', lines: ['  Left: retained', '  Right: repeated'] };
    assert.doesNotMatch(buildLookupBrowserFrame({}, { panels: [unpaired], width: 160 }).value, / │ /u);
  });

  test('holds the comparison layout at phone and wide terminal sizes in both palettes', () => {
    const panel = { id: 'dns', label: 'DNS', pairStarts: new Set([1]), lines: [
      'Mail servers', '  Left: mail.example.test', '  Right: relay.example.test', 'Source: saved files',
    ] };
    for (const width of [40, 100]) {
      const expected = [
        'WHOISleuth evidence browser', 'Target  example.test', 'Mode    Deep',
        '[1 DNS]', 'DNS:', 'Mail servers',
        ...(width === 40 ? ['  Left: mail.example.test', '  Right: relay.example.test']
          : ['  Left: mail.example.test                        │   Right: relay.example.test']),
        'Source: saved files',
        width === 40 ? 'View 1/1 · lines 1-4/4' : 'View 1/1 · lines 1-3/3',
        width === 40 ? '←→ ↑↓ · : actions / find ? help q quit' : '←→ panels ↑↓ scroll : actions / find ? help q quit',
      ].join('\n');
      for (const palette of ['light', 'dark'] as const) {
        const rendered = buildLookupBrowserFrame({ mode: 'deep', query: 'example.test' },
          { panels: [panel], width, height: 12, color: true, palette }).value;
        assert.match(rendered, /\u001b\[7m\[1 DNS\]/u);
        assert.equal(rendered.replace(/\u001b\[[0-9;]*m/gu, ''), expected);
      }
    }
  });

  test('Back toggles the last two locations without changing panels when typing a search', async () => {
    const input = new BrowserInput(), output = new BrowserOutput();
    output.columns = 40;
    output.rows = 12;
    const browsing = browseLookupDocument(lookupDocument(), { input, output, color: false, environment: { TERM: 'xterm' } });
    const latest = () => output.value.split('\u001b[2J\u001b[H').at(-1)!;
    input.emit('data', '4jj');
    const start = latest();
    assert.match(start, /View 4\/10 · lines 3-/u);
    input.emit('data', '/example.test\r');
    assert.match(latest(), /Match 1\//u);
    assert.match(latest(), /b back/u);
    input.emit('data', 'b');
    assert.equal(latest(), start);
    input.emit('data', 'b');
    assert.match(latest(), /Match 1\//u);
    input.emit('data', '2');
    output.columns = 120;
    output.emit('resize');
    input.emit('data', 'b');
    assert.match(latest(), /› .*example\.test/u);
    input.emit('data', '/bb');
    assert.match(latest(), /Search  bb/u);
    input.emit('data', '\rqq');
    await browsing;
  });

  test('marks each wrapped occurrence separately from a matching panel heading', () => {
    const panel = { id: 'dns', label: 'DNS', lines: ['DNS ' + 'word '.repeat(11) + 'dns'] };
    const { matches } = findLookupBrowserMatches([panel], 'DNS');
    assert.equal(matches.length, 3);
    const frames = matches.map(searchMatch => buildLookupBrowserFrame({}, {
      panels: [panel], searchMatch, width: 40, height: 12, color: false,
    }).value);
    assert.match(frames[0]!, /› \[DNS\]:/u);
    assert.match(frames[1]!, /› \[DNS\] word/u);
    assert.match(frames[2]!, /› [^\n]*\[dns\]/u);
    assert.ok(frames.every(frame => frame.split('\n').every(line => terminalDisplayWidth(line) <= 40)));
    assert.equal(findLookupBrowserMatches([{ ...panel, lines: ['a'.repeat(1000)] }], 'a').truncated, true);
  });

  test('highlights only the active characters, even in a repeated wide-cell match or reflowed pair', () => {
    const panel = { id: 'dns', label: 'DNS', pairStarts: new Set([0]), lines: [
      'Left: one 界A', 'Right: 界a and 界A',
    ] };
    const { matches } = findLookupBrowserMatches([panel], '界a');
    assert.equal(matches.length, 3);
    for (const width of [40, 120]) {
      for (const color of [true, false]) {
        const { value } = buildLookupBrowserFrame({}, { panels: [panel], searchMatch: matches[2]!, width, color });
        assert.ok(value.includes(color ? '界a and [\u001b[7m界A\u001b[0m]' : '界a and [界A]'));
        assert.ok(value.includes('Left: one 界A'));
        assert.ok(value.split('\n').every(line => terminalDisplayWidth(line) <= width));
      }
    }
  });

  test('maps search results to wrapped display lines and recomputes that position after resize', async () => {
    const document = lookupDocument();
    document.availability.dns.records.a = [
      `${'192.0.2.10 long retained registration detail '.repeat(4)}`,
      'needle.example.test',
    ];
    const panels = buildLookupBrowserPanels(document);
    const dnsIndex = panels.findIndex((panel) => panel.label === 'DNS');
    const dnsPanel = panels[dnsIndex]!;
    const result = findLookupBrowserMatches(panels, 'needle.example.test');
    const match = result.matches.find((candidate) => candidate.panelIndex === dnsIndex)!;
    const narrowOffset = renderedPanelLineOffset(dnsPanel, match.lineIndex, 40);
    const wideOffset = renderedPanelLineOffset(dnsPanel, match.lineIndex, 92);
    assert.ok(narrowOffset > wideOffset);

    const input = new BrowserInput();
    const output = new BrowserOutput();
    output.columns = 40;
    const browsing = browseLookupDocument(document, { input, output, color: false, environment: { TERM: 'xterm' } });
    input.emit('data', '/needle.example.test\r');
    let latestFrame = output.value.split('\u001b[2J\u001b[H').at(-1) || '';
    assert.match(latestFrame, /needle\.example\.test/u);
    output.columns = 92;
    output.emit('resize');
    latestFrame = output.value.split('\u001b[2J\u001b[H').at(-1) || '';
    assert.match(latestFrame, /needle\.example\.test/u);
    input.emit('data', 'q');
    await browsing;
  });

  test('handles split UTF-8 search input, rejects malformed bytes, and consumes overlay Escape prefixes once', async () => {
    const document = lookupDocument();
    document.availability.dns.records.ns = ['ns.界.example.test'];
    const input = new BrowserInput();
    const output = new BrowserOutput();
    const browsing = browseLookupDocument(document, { input, output, color: false, environment: { TERM: 'xterm' } });

    input.emit('data', '?');
    input.emit('data', Buffer.from('\u001bx'));
    assert.equal(input.listenerCount('data'), 1);
    input.emit('data', '?');
    assert.match(output.value, /evidence browser help/u);
    input.emit('data', '?');
    input.emit('data', '/');
    const encoded = Buffer.from('界');
    input.emit('data', encoded.subarray(0, 1));
    input.emit('data', encoded.subarray(1, 2));
    input.emit('data', encoded.subarray(2));
    input.emit('data', '\r');
    assert.match(output.value, /Match 1\//u);

    input.emit('data', '/');
    input.emit('data', Buffer.from([0xe7]));
    input.emit('data', Buffer.from([0x0d]));
    assert.match(output.value, /valid UTF-8/u);
    input.emit('data', Buffer.from('\u001bx'));
    assert.equal(input.listenerCount('data'), 1);
    input.emit('data', '/safe\u009b');
    assert.match(output.value, /Search input is not valid bounded UTF-8 text/u);
    assert.doesNotMatch(output.value, /\u009b/u);
    input.emit('data', '\u001b');
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    input.emit('data', 'q');
    await browsing;
  });

  test('attaches navigation before resume can cancel and never starts collection afterwards', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    let collectionCalls = 0;
    input.resume = () => {
      input.paused = false;
      input.emit('data', 'q');
    };
    await assert.rejects(browseLookupOperation({
      input,
      output,
      query: 'example.test',
      mode: 'fast',
      color: false,
      environment: { TERM: 'xterm' },
      collect: async () => { collectionCalls += 1; return lookupDocument(); },
    }), { name: 'AbortError' });
    assert.equal(collectionCalls, 0);
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('does not start collection when buffered cancellation flushes on the next tick', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    let collectionCalls = 0;
    input.resume = () => {
      input.paused = false;
      process.nextTick(() => input.emit('data', 'q'));
    };
    await assert.rejects(browseLookupOperation({
      input,
      output,
      query: 'example.test',
      mode: 'fast',
      color: false,
      environment: { TERM: 'xterm' },
      collect: async () => { collectionCalls += 1; return lookupDocument(); },
    }), { name: 'AbortError' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(collectionCalls, 0);
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('treats Ctrl-D and terminal end as cancellation with complete cleanup', async () => {
    for (const terminate of [
      (input: BrowserInput) => input.emit('data', '\u0004'),
      (input: BrowserInput) => input.emit('end'),
    ]) {
      const collectingInput = new BrowserInput();
      const collectingOutput = new BrowserOutput();
      let signal: AbortSignal | null = null;
      const collecting = browseLookupOperation({
        input: collectingInput,
        output: collectingOutput,
        query: 'example.test',
        mode: 'fast',
        color: false,
        environment: { TERM: 'xterm' },
        collect: ({ signal: supplied }) => new Promise((_resolve, reject) => {
          signal = supplied;
          supplied.addEventListener('abort', () => reject(supplied.reason), { once: true });
        }),
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      terminate(collectingInput);
      await assert.rejects(collecting, { name: 'AbortError' });
      assert.ok(signal);
      assert.equal((signal as AbortSignal).aborted, true);
      assert.equal(collectingInput.isRaw, false);
      assert.equal(collectingInput.listenerCount('data'), 0);
      assert.equal(collectingInput.listenerCount('end'), 0);

      const finalInput = new BrowserInput();
      const finalOutput = new BrowserOutput();
      const final = browseLookupDocument(lookupDocument(), {
        input: finalInput, output: finalOutput, color: false, environment: { TERM: 'xterm' },
      });
      terminate(finalInput);
      await assert.rejects(final, { name: 'AbortError' });
      assert.equal(finalInput.isRaw, false);
      assert.equal(finalInput.listenerCount('data'), 0);
      assert.equal(finalInput.listenerCount('end'), 0);
      assert.match(finalOutput.value, /\u001b\[\?1049l/u);
    }
  });

  test('rejects oversized input chunks before decoding or retaining search text', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    const browsing = browseLookupDocument(lookupDocument(), {
      input, output, color: false, environment: { TERM: 'xterm' },
    });
    input.emit('data', '/');
    input.emit('data', Buffer.alloc(MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES + 1, 0x61));
    assert.match(output.value, /Search input is limited/u);
    assert.doesNotMatch(output.value, new RegExp(`a{${MAX_LOOKUP_BROWSER_SEARCH_SCALARS}}`, 'u'));
    input.emit('data', '\u001b');
    await new Promise((resolve) => setTimeout(resolve, 50));
    input.emit('data', 'q');
    await browsing;

    for (const oversized of [
      Buffer.alloc(MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES + 1, 0x61),
      'a'.repeat(MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES + 1),
    ]) {
      const pendingInput = new BrowserInput();
      const pendingOutput = new BrowserOutput();
      const pending = browseLookupDocument(lookupDocument(), {
        input: pendingInput, output: pendingOutput, color: false, environment: { TERM: 'xterm' },
      });
      pendingInput.emit('data', '\u001b[');
      pendingInput.emit('data', oversized);
      pendingInput.emit('data', 'q');
      await pending;
      assert.equal(pendingInput.listenerCount('data'), 0);
      assert.equal(pendingInput.isRaw, false);
    }
  });
});

describe('lookup browse CLI contract', () => {
  for (const browse of [false, true]) for (const mode of ['fast', 'deep', 'selected-url'] as const) {
    test(`${browse ? 'browse' : 'ordinary'} ${mode} collection retains its exact scope and cancellation owner`, async () => {
      const outer = new AbortController(), interactive = new AbortController();
      const settlement: LookupSourceSettlement = {
        source: 'rdap', state: 'success', complete: true, truncated: false,
        fragment: { status: 'success' },
      };
      let calls = 0;
      let collectedOptions: LookupOptions | undefined;
      const displayed: LookupSourceSettlement[] = [];
      const errors = capture();
      const code = await runCli([
        'lookup', mode === 'selected-url' ? 'https://example.test/review' : 'example.test',
        ...(mode === 'fast' ? [] : ['--deep']),
        ...(mode === 'selected-url' ? ['--exact-url'] : []),
        ...(browse ? ['--browse'] : ['--json']),
      ], {
        stdout: capture().stream, stderr: errors.stream,
        signal: outer.signal,
        canBrowseLookup: () => true,
        browseLookupOperation: async options => options.collect!({
          signal: interactive.signal,
          onSourceSettled: value => { displayed.push(value); },
        }),
        runUnifiedLookup: async (_classified, options) => {
          calls++;
          collectedOptions = options;
          options?.onSourceSettled?.(settlement);
          return lookupDocument();
        },
      });
      assert.equal(code, EXIT_CODES.SUCCESS, errors.value());
      assert.equal(calls, 1);
      // Assertions belong outside the CLI's production error boundary, so a
      // contract mismatch is reported directly rather than as a lookup error.
      assert.ok(collectedOptions);
      const { onSourceSettled, onCollectionReceipt, ...scope } = collectedOptions;
      assert.deepEqual(scope, {
        fast: mode === 'fast', compact: false,
        signal: browse ? interactive.signal : outer.signal,
        ...(mode === 'selected-url' ? { selectedUrl: 'https://example.test/review' } : {}),
      });
      assert.equal(typeof onCollectionReceipt, 'function');
      assert.equal(typeof onSourceSettled, mode === 'fast' ? 'undefined' : 'function');
      assert.equal(displayed.length, browse && mode !== 'fast' ? 1 : 0);
      for (const value of displayed) assert.equal(value, settlement);
    });
  }

  test('parses the explicit presentation flag and rejects incompatible output paths and modes', () => {
    assert.deepEqual(parseCliArguments(['lookup', 'example.test', '--deep', '--browse']), {
      action: 'lookup', query: 'example.test', output: 'terminal', deep: true, detail: 'standard', strictExit: false,
      events: false, plan: false, includeAttribution: true, observerLabel: null, vantageLabel: null,
      quiet: false, color: true, browse: true,
    });
    assert.throws(() => parseCliArguments(['lookup', 'example.test', '--browse', '--json']), CliUsageError);
    assert.throws(() => parseCliArguments(['lookup', 'example.test', '--browse', '--verbose']), CliUsageError);
    assert.throws(() => parseCliArguments(['lookup', 'example.test', '--browse', '--output', 'result.txt']), CliUsageError);
  });

  test('fails browser preflight before collection and reserves interactive stdin for navigation', async () => {
    let collected = 0;
    const stderr = capture();
    const unsupported = await runCli(['lookup', 'example.test', '--browse'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      canBrowseLookup: () => false,
      runUnifiedLookup: async () => { collected += 1; return lookupDocument(); },
    });
    assert.equal(unsupported, EXIT_CODES.USAGE);
    assert.equal(collected, 0);
    assert.match(stderr.value(), /interactive terminal input and output/u);

    const stdout = new BrowserOutput();
    stdout.rows = 8;
    const streams = { stdout, stdin: new BrowserInput(), stderr: stderr.stream, environment: { TERM: 'xterm' } };
    assert.equal(await runCli(['lookup', 'example.test', '--browse'], {
      ...streams, runUnifiedLookup: async () => { collected += 1; return lookupDocument(); },
    }), EXIT_CODES.USAGE);
    assert.equal(collected, 0);
    assert.match(stderr.value(), /40 columns.*12 rows/u);
    assert.equal(await runCli(['doctor', '--json'], streams), EXIT_CODES.SUCCESS);
    assert.match(stdout.value, /92x8.*--browse.*40 columns.*12 rows/u);

    const missing = await runCli(['lookup', '--browse'], {
      stdout: capture().stream,
      stderr: capture().stream,
      canBrowseLookup: () => true,
      runUnifiedLookup: async () => { collected += 1; return lookupDocument(); },
    });
    assert.equal(missing, EXIT_CODES.USAGE);
    assert.equal(collected, 0);
  });

  test('collects once, passes the exact document to the browser, and keeps ordinary stdout empty', async () => {
    const stdout = capture();
    let collected = 0;
    let browsed = 0;
    const code = await runCli(['lookup', 'example.test', '--deep', '--browse'], {
      stdout: stdout.stream,
      stderr: capture().stream,
      canBrowseLookup: () => true,
      runUnifiedLookup: async () => { collected += 1; return lookupDocument(); },
      browseLookupOperation: async (options) => {
        browsed += 1;
        const document = await options.collect!({
          signal: new AbortController().signal,
          onSourceSettled: () => undefined,
        });
        assert.equal(document.schema, 'whoisleuth.cli.lookup');
        assert.equal(document.query, 'example.test');
        assert.equal(document.mode, 'deep');
        return document;
      },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(collected, 1);
    assert.equal(browsed, 1);
    assert.equal(stdout.value(), '');
  });

  test('reports abort plus terminal-cleanup failure as an operational failure', async () => {
    const controller = new AbortController();
    const stderr = capture();
    const code = await runCli(['lookup', 'example.test', '--browse'], {
      stdout: capture().stream,
      stderr: stderr.stream,
      signal: controller.signal,
      canBrowseLookup: () => true,
      runUnifiedLookup: async () => lookupDocument(),
      browseLookupOperation: async () => {
        controller.abort();
        throw new AggregateError(
          [new DOMException('Aborted', 'AbortError'), new Error('fixture terminal cleanup failed')],
          'Aborted; terminal cleanup also failed: fixture terminal cleanup failed',
        );
      },
    });
    assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
    assert.match(stderr.value(), /terminal cleanup also failed/u);
    assert.doesNotMatch(stderr.value(), /^Cancelled by analyst\.$/mu);
  });

  test('passes the selected palette and writes the exact completed document only after browser cleanup', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-lookup-palette-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const destination = join(directory, 'fixture-review.json');
    const stderr = capture();
    const events: string[] = [];
    let savedPath = '';
    let savedContent = '';
    const code = await runCli([
      'lookup', 'example.test', '--deep', '--browse', '--palette', 'light', '--save-lookup', destination,
    ], {
      stdout: capture().stream,
      stderr: stderr.stream,
      canBrowseLookup: () => true,
      runUnifiedLookup: async () => lookupDocument(),
      browseLookupOperation: async (options) => {
        assert.equal(options.palette, 'light');
        events.push('browser-start');
        const document = await options.collect!({
          signal: new AbortController().signal,
          onSourceSettled: () => undefined,
        });
        events.push('browser-closed');
        return document;
      },
      writePrivateFile: async (path, content, options) => {
        events.push('saved');
        savedPath = String(path);
        assert.equal(typeof content, 'string');
        if (typeof content !== 'string') assert.fail('A saved Lookup must remain text JSON.');
        savedContent = content;
        assert.match(options?.existingFileMessage || '', /already exists/u);
        return savedPath;
      },
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.deepEqual(events, ['browser-start', 'browser-closed', 'saved']);
    assert.equal(savedPath, destination);
    const saved = JSON.parse(savedContent);
    assert.equal(saved.schema, 'whoisleuth.cli.lookup');
    assert.equal(saved.query, 'example.test');
    assert.equal(saved.mode, 'deep');
    assert.match(stderr.value(), /Saved the completed private Lookup JSON/u);
    assert.match(stderr.value(), /raw public registry and WHOIS responses.*review it before sharing/u);
  });
});

describe('saved Lookup diff review focus', () => {
  const fixture = readFileSync(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8');
  const AT = '2026-08-15T00:00:00.000Z';

  test('plain, linear, redirected and JSON results stay free of terminal change markers', async () => {
    const changed = fixture.replaceAll('Example Registrar', 'Other Registrar');
    const read = async (isTTY: boolean, ...flags: string[]) => {
      const output = new BrowserOutput(), error = capture();
      output.columns = 40;
      output.isTTY = isTTY;
      const code = await runCli(['diff', 'earlier.json', 'later.json', ...flags], {
        stdout: output, stderr: error.stream, environment: { TERM: 'xterm' }, now: () => AT,
        readDiffInput: source => source === 'earlier.json' ? fixture : changed,
        runUnifiedLookup: () => assert.fail('No collection during comparison'),
      });
      assert.equal(code, EXIT_CODES.SUCCESS, error.value());
      return output.value;
    };
    const tty = await read(true, '--no-color');
    assert.match(tty, /Left:  Example Registrar\n {9}\^{7}\n  Right: Other Registrar\n {9}\^{5}\n/u);
    assert.equal(tty.match(/\^/gu)?.length, 12, 'do not underline unavailable fields');
    const json = await read(true, '--json');
    assert.equal(json, await read(false, '--json'));
    assert.equal(JSON.parse(json).comparison.counts.different, 1);
    for (const result of [json, await read(false), await read(true, '--linear'), await read(true, '--plain')]) {
      assert.doesNotMatch(result, /\^|\u001b/u);
    }
  });

  test('focus views filter existing rows and always keep the full counts', () => {
    const document = parseSavedLookupDocument(fixture);
    const same = compareSavedLookupDocuments(document, document, AT, { domainMode: 'same' });
    const all = buildLookupDiffBrowserPanels(same);
    assert.equal(all.find(panel => panel.id === 'dns')?.label, 'DNS');
    assert.deepEqual(buildLookupDiffBrowserPanels(same, 'all'), all);
    const rows = (panels: ReturnType<typeof buildLookupDiffBrowserPanels>) => panels.slice(1).flatMap(panel => panel.lines.filter(line => /\[[a-z ]+\]$/u.test(line)));
    assert.equal(rows(all).length, 29);
    // No difference was recorded: Differences shows only the overview, which keeps every count and says this is not equivalence.
    const differences = buildLookupDiffBrowserPanels(same, 'differences');
    assert.deepEqual(differences.map(panel => panel.id), ['overview']);
    const overview = differences[0]!.lines.join('\n');
    for (const line of ['equal: 4', 'unavailable: 25', 'Rows: 29 · different: 0 · unresolved: 25', 'Showing: Differences (0 of 29 rows)']) assert.ok(overview.includes(line), line);
    assert.match(overview, /not equivalence: 25 rows are unresolved/u);
    const unresolved = rows(buildLookupDiffBrowserPanels(same, 'unresolved'));
    assert.equal(unresolved.length, 25);
    assert.ok(unresolved.every(line => /\[(?:unavailable|not recorded|conflicting|missing)\]$/u.test(line)));
    // Identical historical registration values do not establish equality without their assessment source.
    const registration = same.comparison.rows.find(row => row.id === 'registration');
    assert.deepEqual([registration?.state, registration?.left, registration?.right], ['unavailable', 'registered', 'registered']);
    // The comparison itself is untouched by any focus.
    assert.deepEqual(same.comparison.counts, { conflicting: 0, different: 0, equal: 4, missing: 0, not_recorded: 0, unavailable: 25 });
  });

  test('the f control reaches a real difference, returns to unchanged rows and clears stale matches, without new reads', async () => {
    // The real v3 saved Lookup and the same file with another registrar: one recorded difference beside unresolved rows.
    const changed = JSON.parse(fixture);
    changed.generatedAt = '2026-08-21T00:00:00.000Z';
    changed.rdap.parsed.registrar.name = 'Other Registrar';
    changed.whois.parsed.registrar = 'Other Registrar';
    const later = JSON.stringify(changed);
    const input = new BrowserInput();
    const output = new BrowserOutput();
    output.columns = 40;
    const stderr = capture();
    const frames: string[] = [];
    const write = output.write.bind(output);
    output.write = (chunk: string) => { frames.push(chunk); return write(chunk); };
    let reads = 0;
    const keys = ['/Example Registrar\r', 'f', 'l', ':focus\r', 'f', '?', '?', 'q'];
    input.resume = () => {
      input.paused = false;
      for (const key of keys) queueMicrotask(() => input.emit('data', key));
    };
    const code = await runCli(['diff', 'earlier.json', 'later.json', '--browse', '--no-color'], {
      stdin: input, stdout: output, stderr: stderr.stream, environment: { TERM: 'xterm' }, now: () => AT,
      readDiffInput: (source) => { reads += 1; return source === 'earlier.json' ? fixture : later; },
      runUnifiedLookup: () => assert.fail('Offline viewing must not collect'),
    });
    assert.equal(code, EXIT_CODES.SUCCESS, stderr.value());
    assert.equal(reads, 2, 'focus changes never reread the inputs');
    const text = frames.map(frame => frame.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '')).filter(Boolean);
    const at = (needle: string, from = 0) => text.findIndex((frame, index) => index >= from && frame.includes(needle));
    // The search matched before the focus changed; afterwards the stale match status is gone.
    const matched = at('Match 1/');
    const differences = at('· Differences', matched);
    assert.ok(matched !== -1 && differences > matched);
    assert.ok(!text[differences]!.includes('Match 1/'));
    // The current Registration panel still has a row in this focus, so it stays: the recorded difference is shown.
    assert.match(text[differences]!, /Registrar \[different\][\s\S]*Other Registrar/u);
    assert.match(text[differences]!, /Other Registrar\n +\^\^\^\^\^\n/u);
    assert.match(text[differences]!, /View 2\/2/u);
    // l moves on to the overview, which keeps every count.
    const overview = at('different: 1', differences);
    assert.ok(overview > differences);
    const unresolved = at('· Unresolved', overview);
    assert.ok(unresolved > overview);
    // A third f returns to every row, including the unchanged ones, on the same panel.
    const all = at('· All rows', unresolved);
    assert.ok(all > unresolved);
    assert.match(text[all]!, /Showing: All rows|\[equal\]/u);
    assert.ok(text.some(frame => frame.includes('f  All → Differences → Unresolved')), 'help names the control');
    // Narrow and without colour: every rendered line fits 40 columns and carries no colour sequence.
    for (const frame of frames) assert.equal(/\u001b\[[0-9;]*m/u.test(frame), false);
    for (const line of text.join('\n').split('\n')) assert.ok(terminalDisplayWidth(line) <= 40, line);
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('at the minimum terminal size the first frame shows the totals, and an empty Differences view says it is not equivalence', async () => {
    const input = new BrowserInput();
    const output = new BrowserOutput();
    output.columns = 40;
    output.rows = 12;
    const frames: string[] = [];
    const write = output.write.bind(output);
    output.write = (chunk: string) => { frames.push(chunk); return write(chunk); };
    input.resume = () => {
      input.paused = false;
      for (const key of ['f', 'q']) queueMicrotask(() => input.emit('data', key));
    };
    const stderr = capture();
    const code = await runCli(['diff', 'earlier.json', 'later.json', '--browse', '--no-color'], {
      stdin: input, stdout: output, stderr: stderr.stream, environment: { TERM: 'xterm' }, now: () => AT,
      readDiffInput: () => fixture, runUnifiedLookup: () => assert.fail('Offline viewing must not collect'),
    });
    assert.equal(code, EXIT_CODES.SUCCESS, stderr.value());
    const text = frames.map(frame => frame.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '')).filter(frame => frame.includes('Overview:'));
    // The initial rendered frame, at 40 columns by the minimum height, keeps the totals above the fold.
    assert.match(text[0]!, /Rows: 29 · different: 0 · unresolved:\s*25/u);
    assert.match(text[0]!, /All rows/u);
    // The first Differences frame states that no recorded difference is not equivalence.
    const differences = text.find(frame => frame.includes('· Differences'))!;
    assert.match(differences, /No row is recorded as different\. That is\s+not equivalence: 25 rows are\s+unresolved\./u);
    for (const frame of text) assert.ok(frame.split('\n').length <= output.rows, 'each frame fits the minimum height');
  });

  test('comparison shortcuts keep their order as the terminal narrows', () => {
    for (const width of [40, 100]) {
      const frame = buildLookupBrowserFrame(lookupDocument(), { width, height: 20, diffFocus: 'differences', canGoBack: true }).value;
      assert.match(frame, /\/ find f focus b back \? help q quit/u);
    }
  });

  test('ordinary Lookup browsing has no focus control', () => {
    const frame = renderLookupBrowser(lookupDocument(), { width: 60, height: 20 });
    assert.equal(frame.includes('f focus'), false);
    assert.equal(buildLookupBrowserHelpFrame(lookupDocument(), { width: 60, height: 20 }).includes('cycle All'), false);
  });
});
