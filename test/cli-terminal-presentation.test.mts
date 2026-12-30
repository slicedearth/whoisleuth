import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import EXIT_CODES from '../cli/exit-codes.mts';
import {
  appendDeliveryMetadataLines,
  appendPublicationMetadataLines,
} from '../cli/formatters/terminal-metadata.mts';
import { createTerminalProgress, lookupStage, safeProgressMessage } from '../cli/progress.mts';
import { runCli, VERSION } from '../cli/runner.mts';
import { CLI_COMMAND_REGISTRY, commandDefinition, commandNetworkLabel, HELP } from '../cli/command-reference.mts';
import { optionGuide } from '../cli/option-guide.mts';
import {
  HTTP_DELIVERY_LIMITATIONS,
  PAGE_PUBLICATION_LIMITATIONS,
} from '../lib/homepage-metadata-contract.mts';
import type { ClassifiedQuery } from '../lib/classify.mts';
import type { LookupSourceSettlement } from '../lib/lookup.mts';
import {
  neutralizeTerminalText,
  presentTerminalOutput,
  terminalPresentation,
  wrapTerminalOutput,
  type WritableTerminal,
} from '../cli/terminal-presentation.mts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';

function captureTerminal({ isTTY = true, columns = 52 }: { isTTY?: boolean; columns?: number } = {}) {
  let value = '';
  const stream: WritableTerminal = {
    isTTY,
    columns,
    write(chunk) {
      value += chunk;
    },
  };
  return { stream, value: () => value };
}

describe('CLI terminal presentation', () => {
  test('short help retains discovery, conditional collection and configuration boundaries', () => {
    assert.ok(HELP.trimEnd().split('\n').length <= 45);
    assert.ok(HELP.startsWith(`WHOISleuth CLI ${VERSION} · help · offline\n`));
    for (const command of CLI_COMMAND_REGISTRY.filter(item => item.documentation.common)) {
      const row = HELP.split('\n').find(line => line.startsWith('  ' + command.command + ' '));
      assert.ok(row?.endsWith('[' + commandNetworkLabel(command.command) + ']'), command.command);
    }
    for (const text of ['whoisleuth commands --find', 'whoisleuth commands --explain --browse',
      'whoisleuth <command> --help', 'without a confirmation prompt', 'asks before collecting',
      '--plan shows sources', 'registry-scaffold, --profile selects a fixture; --config is not accepted']) {
      assert.ok(HELP.includes(text), text);
    }
    assert.doesNotMatch(HELP, /help all/u);
  });

  test('keeps catalogue purpose, lookup syntax and network disclosures legible at 40, 80 and 120 columns', async () => {
    for (const columns of [40, 80, 120]) {
      const render = async (args: string[], color = false) => {
        const stdout = captureTerminal({ columns });
        assert.equal(await runCli(args, {
          stdout: stdout.stream, stderr: captureTerminal().stream, environment: { TERM: 'xterm', NO_COLOR: color ? '' : '1' },
          runUnifiedLookup: () => assert.fail('Help must stay offline'),
        }), EXIT_CODES.SUCCESS);
        return stdout.value();
      };
      const outputs = [];
      for (const args of [['--help'], ['commands', '--common'], ['lookup', '--help']]) {
        const plain = await render(args), styled = await render(args, true);
        outputs.push(plain);
        assert.equal(styled.replace(/\u001b\[[0-9;]+m/gu, ''), plain);
        assert.doesNotMatch(plain, /\u001b/u);
        for (const line of plain.split('\n')) assert.ok(line.length <= columns, line);
        if (args[0] !== 'lookup') {
          assert.ok(styled.includes('\u001b[33m[network unless --plan]\u001b[0m'));
          assert.ok(styled.includes('\u001b[36m[offline]\u001b[0m'));
        } else {
          assert.ok(styled.includes('\u001b[1;36mNever sends:\u001b[0m'));
          assert.ok(styled.includes('\u001b[36m--exact-url\u001b[0m'));
        }
      }
      const [root, catalogue, lookup] = outputs as [string, string, string];
      if (columns === 40) {
        assert.ok(root.includes('More: whoisleuth commands\n  whoisleuth <command> --help\nFlags:\n  whoisleuth commands --explain --browse\n'));
      }
      const rows = (text: string) => text.split('\n').flatMap(line =>
        line.match(/^(?:Investigate|Respond|Assure|Utilities):$/u) ? [line]
          : line.match(/^\s*([a-z-]+) .*(\[(?:network|offline).*\])$/u)?.slice(1) ?? []);
      assert.deepEqual(rows(root), rows(catalogue));
      assert.equal(rows(root).length, 4 + 2 * CLI_COMMAND_REGISTRY.filter(command => command.documentation.common).length);
      assert.doesNotMatch(catalogue, /\boffline\./u);
      assert.match(root, /whoisleuth commands --find "compare(?: saved lookups)?"/u);
      const usage = lookup.split('Usage:\n')[1]!.split('\n\n')[0]!;
      assert.ok(usage.split('\n').slice(1).every(row => row.startsWith('    ')));
      assert.ok(usage.includes('[--fail-on <policy[,policy...]>]'));
      assert.deepEqual(usage.match(/--[a-z-]+/gu)!.sort(),
        commandDefinition('lookup').grammar.options.filter(option => option.scope === 'command').map(option => option.option).sort());
      assert.match(lookup, /Sends:[\s\S]*Never sends:[\s\S]*Retains:[\s\S]*Interactive review:[\s\S]*Failure policies:/u);
      for (const sentence of commandDefinition('lookup').reference.boundary.split(/\. (?=[A-Z]|--)/u)) {
        assert.ok(lookup.replace(/\s+/gu, ' ').includes(sentence), sentence);
      }
    }
  });

  test('distinguishes header titles, offline status and the registrable boundary only on colour terminals', async () => {
    const render = async (args: string[], noColor = false) => {
      const stdout = captureTerminal({ columns: 100 }), stderr = captureTerminal();
      const result = await runCli(args, {
        stdout: stdout.stream, stderr: stderr.stream, environment: { TERM: 'xterm', NO_COLOR: noColor ? '1' : '' },
        runUnifiedLookup: () => assert.fail('Offline display must not collect'),
      });
      assert.equal(result, EXIT_CODES.SUCCESS, stderr.value());
      return stdout.value();
    };
    for (const [args, title] of [
      [['--help'], 'help'], [['view', '--help'], 'view help'],
      [['commands', '--explain', '--browse'], 'option guide'],
      [['lookup', 'login.example.co.uk', '--plan'], 'lookup preflight'],
    ] as const) {
      const styled = await render([...args]);
      assert.equal(styled.split('\n')[0], `\u001b[2mWHOISleuth CLI ${VERSION}\u001b[0m · \u001b[1;36m${title}\u001b[0m · \u001b[36moffline\u001b[0m`);
      assert.equal(styled.replace(/\u001b\[[0-9;]+m/gu, ''), await render([...args], true));
      if (title === 'lookup preflight') {
        const domain = '\u001b[1;36mexample\u001b[0m\u001b[2m.co.uk\u001b[0m';
        assert.ok(styled.includes('Target: ' + domain + '\nSubmitted hostname: login.' + domain));
      }
    }
    assert.match(await render(['lookup', '192.0.2.1', '--plan']), /Target: 192\.0\.2\.1\n/u);
  });

  test('preserves the entire conflicting flag list with hanging indents at each width', async () => {
    const original = optionGuide('lookup', '--browse').find(line => line.startsWith('Incompatible with:'))!;
    for (const columns of [40, 64, 100, 160]) {
      const stdout = captureTerminal({ columns });
      assert.equal(await runCli(['commands', '--explain', '--browse'], {
        stdout: stdout.stream, stderr: captureTerminal().stream, environment: { TERM: 'xterm', NO_COLOR: '1' },
      }), EXIT_CODES.SUCCESS);
      const block = stdout.value().match(/^  Incompatible with:.*(?:\n    --.*)*/mu)![0];
      assert.ok(block.split('\n').every(line => line.length <= columns), block);
      assert.equal(block.trim().replace(/\n    /gu, ' '), original);
    }
  });

  test('explains installed, command-specific options offline, without printing unrecognised input', async () => {
    const capture = async (...args: string[]) => {
      const stdout = captureTerminal({ isTTY: false }), stderr = captureTerminal({ isTTY: false });
      const code = await runCli(['commands', '--explain', ...args], {
        stdout: stdout.stream, stderr: stderr.stream,
        readDiffInput: () => assert.fail('No file inspection'), runUnifiedLookup: () => assert.fail('No collection'),
      });
      return { code, out: stdout.value(), err: stderr.value() };
    };
    const result = await capture('--browse');
    assert.equal(result.code, EXIT_CODES.SUCCESS);
    assert.match(result.out, /lookup \[network unless --plan\][\s\S]*Requires a positional target\.[\s\S]*Incompatible with: .*--json/u);
    assert.match(result.out, /Example: whoisleuth view lookup\.json --browse/u);
    assert.match(result.out, /Example: whoisleuth lookup example\.test --browse/u);
    assert.match(result.out, /Example: whoisleuth diff first\.json second\.json --browse/u);
    assert.doesNotMatch(result.out, /Example option:/u);
    const save = await capture('--save-lookup');
    assert.match(save.out, /--save-lookup <file>[\s\S]*Requires: --browse\./u);
    const missing = await capture('--private-flag');
    assert.equal(missing.code, EXIT_CODES.USAGE);
    assert.equal(missing.out, '');
    assert.match(missing.err, /^Usage error: No matching option.*Next:/u);
    assert.doesNotMatch(missing.err, /private-flag/u);
    assert.equal((await capture('--browse', '--json')).code, EXIT_CODES.USAGE);
    assert.equal((await capture('--save-lookup', '--mode', 'offline')).code, EXIT_CODES.USAGE);
  });

  test('plain pipeline output and linear reading require no styling, terminal control or extra collection', async () => {
    const execute = async (args: string[], isTTY = true) => {
      const stdout = captureTerminal({ isTTY, columns: 40 }), stderr = captureTerminal();
      let calls = 0;
      const code = await runCli(['lookup', 'example.test', '--deep', ...args], {
        stdout: stdout.stream, stderr: stderr.stream, environment: { TERM: 'xterm' },
        now: () => '2026-03-10T00:00:00.000Z',
        runUnifiedLookup: async () => {
          calls++;
          return {
            diagnostics: { rdap: { status: 'partial' }, whois: { status: 'unavailable' } },
            availability: { applicable: true, state: 'unknown', confidence: 'low', source: 'rdap' },
            rdap: { parsed: {}, raw: 'private body' },
          };
        },
      });
      return { code, calls, out: stdout.value(), err: stderr.value() };
    };
    const plain = await execute(['--plain']);
    assert.deepEqual(plain, await execute(['--plain'], false));
    const linear = await execute(['--linear']);
    for (const item of [plain, linear]) {
      assert.equal(item.code, EXIT_CODES.SUCCESS, item.err);
      assert.equal(item.calls, 1);
      assert.equal(item.err, '');
      assert.doesNotMatch(item.out, /\u001b|\r|private body/u);
    }
    assert.match(plain.out, /^target: example\.test\ntype: domain\nmode: deep/u);
    assert.match(plain.out, /rdap: partial; observed: unknown/u);
    assert.match(linear.out, /Target:\nQuery: example\.test[\s\S]*Collection:\nGenerated:/u);
    assert.ok(linear.out.length > plain.out.length);
    for (const flag of ['--plain', '--linear']) {
      const plan = await execute([flag, '--plan']);
      assert.equal(plan.calls, 0);
      assert.match(plan.out, /normalised target is sent/u);
      for (const conflict of ['--json', '--events', '--browse', '--summary', '--quiet']) {
        const result = await execute([flag, conflict]);
        assert.equal(result.code, EXIT_CODES.USAGE);
        assert.equal(result.calls, 0);
      }
    }
  });

  test('problem lines distinguish a command issue from a failed operation and never repeat raw details', async () => {
    for (const [isTTY, TERM] of [[false, 'xterm'], [true, 'dumb'], [true, 'xterm-256color']] as const) {
      const error = captureTerminal({ isTTY });
      const code = await runCli(['lookup', 'private.example.test'], {
        stderr: error.stream, stdout: captureTerminal({ isTTY }).stream, environment: { TERM },
        runUnifiedLookup: () => { throw new Error('private.example.test: /private/input.json?key=value\nmessage text'); },
      });
      assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
      const output = error.value();
      const clear = '\r\x1b[2K';
      const lines = output.split(clear);
      if (isTTY && TERM !== 'dumb') {
        assert.ok(lines.length >= 3);
        assert.match(lines[1]!, /Collecting registration evidence/u);
      } else assert.equal(lines.length, 1);
      assert.match(lines.at(-1)!, /^Lookup failed: .* Next: Run "whoisleuth lookup --help"\.\n$/u);
      assert.doesNotMatch(output, /private|key=value|message text/u);
    }
  });

  test('enables semantic colour and bounded wrapping only for an interactive terminal', () => {
    const output = captureTerminal({ columns: 48 });
    const presentation = terminalPresentation(output.stream, true, { TERM: 'xterm-256color' });
    assert.deepEqual(presentation, { color: true, interactive: true, palette: 'auto', width: 48 });

    const rendered = presentTerminalOutput(
      'Target:\nAvailability   Success\nAccess note    This deliberately long source limitation wraps at a word boundary.\n',
      presentation,
    );
    assert.match(rendered, /\u001b\[/u);
    const plain = rendered.replace(/\u001b\[[0-9;]*m/gu, '');
    assert.ok(plain.split('\n').filter(Boolean).every((line) => line.length <= 48));
    assert.match(plain, /Target:/u);
    assert.match(plain, /Success/u);
  });

  test('keeps redirected output plain and byte-shaped without terminal wrapping', () => {
    const output = captureTerminal({ isTTY: false, columns: 20 });
    const presentation = terminalPresentation(output.stream, true, { TERM: 'xterm-256color' });
    const source = 'Detail         This line remains unchanged when output is redirected.\n';
    assert.deepEqual(presentation, { color: false, interactive: false, palette: 'auto', width: null });
    assert.equal(presentTerminalOutput(source, presentation), source);
  });

  test('neutralises controls and invisible formatting while keeping line structure', () => {
    const hostile = 'Network  Example\u001b[31m red\u009b2J\r\tline\u202e reversed\u200b\u00ad\nNext  kept\n';
    const neutral = neutralizeTerminalText(hostile);
    assert.equal(neutral, 'Network  Example [31m red 2J  line reversed\nNext  kept\n');
    assert.doesNotMatch(neutral, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/u);
    assert.equal(neutralizeTerminalText('Detail         Plain output is unchanged.\n'), 'Detail         Plain output is unchanged.\n');
  });

  test('respects explicit and conventional colour opt-outs', () => {
    const output = captureTerminal();
    assert.equal(terminalPresentation(output.stream, false, { TERM: 'xterm' }).color, false);
    assert.equal(terminalPresentation(output.stream, true, { TERM: 'xterm', NO_COLOR: '1' }).color, false);
    assert.equal(terminalPresentation(output.stream, true, { TERM: 'xterm', NO_COLOR: '' }).color, true);
    assert.equal(terminalPresentation(output.stream, true, { TERM: 'dumb' }).interactive, false);
  });

  test('uses explicit light and dark palettes without changing colour eligibility', () => {
    const output = captureTerminal();
    const light = terminalPresentation(output.stream, true, { TERM: 'xterm' }, 'light');
    const dark = terminalPresentation(output.stream, true, { TERM: 'xterm' }, 'dark');
    assert.equal(light.palette, 'light');
    assert.equal(dark.palette, 'dark');
    assert.match(presentTerminalOutput('Target:\n', light), /\u001b\[1;34m/u);
    assert.match(presentTerminalOutput('Target:\n', dark), /\u001b\[1;96m/u);

    const redirected = captureTerminal({ isTTY: false });
    const plain = terminalPresentation(redirected.stream, true, { TERM: 'xterm' }, 'dark');
    assert.equal(plain.palette, 'dark');
    assert.equal(plain.color, false);
    assert.equal(presentTerminalOutput('Target:\n', plain), 'Target:\n');
  });

  test('preserves long unbroken evidence values instead of silently truncating them', () => {
    const token = 'x'.repeat(70);
    assert.equal(wrapTerminalOutput(`Value          ${token}\n`, 40), `Value          ${token}\n`);
  });

  test('keeps command examples copyable at the narrow terminal floor', () => {
    const command = '  cat domains.txt | whoisleuth bulk --jsonl';
    assert.equal(wrapTerminalOutput(`${command}\n`, 40), `${command}\n`);
  });
});

describe('CLI homepage metadata presentation', () => {
  test('renders publication summaries and keeps absent declarations explicit', () => {
    const observed: string[] = [];
    appendPublicationMetadataLines(observed, pagePublicationMetadataFixture(), 'standard');
    assert.deepEqual(observed, [
      'Publication    Complete · robots Observed · card Observed',
      'Robots         follow, index',
      'Card type      summary_large_image',
      'Static page    headings 2 · images 2 · blocking candidates 2',
    ]);

    const absent = pagePublicationMetadataFixture();
    absent.robots = {
      status: 'not_observed', complete: true, truncated: false, directives: [],
      recognizedDirectiveCount: 0, unknownDirectiveCount: 0, conflicting: false,
    };
    const absentLines: string[] = [];
    appendPublicationMetadataLines(absentLines, absent, 'standard');
    assert.match(absentLines.join('\n'), /No declaration observed in captured static HTML/u);

    const ignored: string[] = [];
    appendPublicationMetadataLines(ignored, observed, 'verbose');
    appendPublicationMetadataLines(ignored, pagePublicationMetadataFixture(), 'summary');
    assert.deepEqual(ignored, []);
  });

  test('renders verbose partial publication counts without weakening validation', () => {
    const complete = pagePublicationMetadataFixture();
    const partial = {
      ...complete,
      status: 'partial',
      complete: false,
      truncated: true,
      limitations: [
        PAGE_PUBLICATION_LIMITATIONS.scope,
        PAGE_PUBLICATION_LIMITATIONS.bounds,
      ],
      robots: {
        ...complete.robots,
        status: 'partial',
        complete: false,
        truncated: true,
      },
    };
    const lines: string[] = [];
    appendPublicationMetadataLines(lines, partial, 'verbose');
    assert.match(lines.join('\n'), /Publication\s+Partial/u);
    assert.match(lines.join('\n'), /Image alt\s+missing 1 · empty 0 · non-empty 1 · unclassified 0/u);
    assert.match(lines.join('\n'), /Blocking\s+scripts 1 · stylesheets 1 · static candidates only/u);
  });

  test('saved Lookup summaries separate a recorded zero from a count that was never recorded', async () => {
    const fixture = JSON.parse(await readFile(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8')) as {
      version: number; availability: Record<string, unknown>; collectionReceipt: unknown;
    };
    const view = async (evidence: Readonly<Record<string, unknown>>, version = fixture.version) => {
      const stdout = captureTerminal({ isTTY: false }), stderr = captureTerminal({ isTTY: false });
      const { http: _http, ...availability } = fixture.availability;
      const code = await runCli(['view', 'saved.json'], {
        stdout: stdout.stream, stderr: stderr.stream,
        // Older saved versions predate the collection receipt and are refused if they carry one.
        readDiffInput: async () => JSON.stringify({ ...fixture, version,
          collectionReceipt: version === fixture.version ? fixture.collectionReceipt : undefined,
          availability: { ...availability, ...evidence } }),
        runUnifiedLookup: () => assert.fail('A saved Lookup view must not collect.'),
      });
      assert.equal(code, EXIT_CODES.SUCCESS, stderr.value());
      return (label: string) => stdout.value().split('\n').find(line => line.startsWith(label)) ?? '';
    };
    const page = (forms: unknown, resources: unknown, downloads: unknown, lists: Record<string, unknown> = {}) => ({
      pageIdentity: { status: 'partial', complete: false, forms, resources, downloads, ...lists },
    });
    const missing = /not recorded/u;

    for (const version of [1, fixture.version]) {
      const partial = await view({
        ...page({ count: 2 }, { truncated: true }, { count: 1, riskyCount: null }, { contactDomains: ['mail.example.test'] }),
        credentialSurfaceProfile: { status: 'unavailable' },
        structuredDataIdentity: { status: 'unavailable' },
        clientBehaviorProfile: { status: 'partial', scriptSummary: { referencedScripts: 2 } },
      }, version);
      assert.match(partial('Page forms'), /2 total .*POST not recorded .*insecure actions not recorded/u);
      assert.match(partial('Resources'), /not recorded .*truncated/u);
      assert.match(partial('Downloads'), /1 retained .*review files not recorded/u);
      assert.match(partial('Relationships'), /embedded origins not recorded .*1 contact domain retained .*tracking identifiers not recorded/u);
      assert.match(partial('Credential UI'), /Unavailable .*not recorded/u);
      assert.match(partial('Form surface'), /forms not recorded .*inputs not recorded .*external actions not recorded/u);
      assert.match(partial('Structured ID'), /Unavailable .*not recorded/u);
      assert.match(partial('Scripts'), /elements not recorded .*2 referenced .*inline not recorded .*modules not recorded/u);
      for (const label of ['Page forms', 'Resources', 'Downloads', 'Relationships', 'Credential UI', 'Form surface', 'Structured ID', 'Scripts']) {
        assert.doesNotMatch(partial(label), /\b0\b/u, `${label}, version ${version}`);
      }
    }

    const rows = {
      'Page forms': ['0 total · 0 POST · 0 insecure actions', '1 total · 1 POST · 1 insecure action', '3 total · 3 POST · 3 insecure actions'],
      Resources: ['0 retained', '1 retained', '3 retained'],
      Downloads: ['0 review files', '1 review file', '3 review files'],
      Relationships: ['0 contact domains', '1 contact domain', '3 contact domains'],
      'Credential UI': ['0 classified inputs', '1 classified input', '3 classified inputs'],
      'Form surface': ['0 external actions', '1 external action', '3 external actions'],
      'Structured ID': ['0 declared entities', '1 declared entity', '3 declared entities'],
      Scripts: ['0 elements · 0 referenced · 0 inline · 0 modules', '1 element · 1 referenced · 1 inline · 1 module', '3 elements · 3 referenced · 3 inline · 3 modules'],
    } as const;
    for (const [index, count] of [0, 1, 3].entries()) {
      const names = Array.from({ length: count }, (_, item) => `host-${item}.example.test`);
      const measured = await view({
        ...page({ count, postCount: count, insecureActionCount: count }, { count }, { count, riskyCount: count },
          { embeddedOrigins: names, contactDomains: names, trackingIdentifiers: names }),
        credentialSurfaceProfile: { status: 'success', forms: { count, actions: { external: count } }, inputs: { count, classifiedCount: count } },
        structuredDataIdentity: { status: 'success', entities: names.map(name => ({ name, types: ['Organization'] })) },
        clientBehaviorProfile: { status: 'success', scriptSummary: {
          elementsObserved: count, referencedScripts: count, inlineScripts: count, moduleScripts: count,
        } },
      });
      for (const [label, expected] of Object.entries(rows)) {
        // The count and its noun must agree, so a singular never matches the start of a plural.
        assert.match(measured(label), new RegExp(`(?<!\\d)${expected[index]!}(?![a-z])`, 'u'), label);
        assert.doesNotMatch(measured(label), missing, label);
      }
    }
  });

  test('renders delivery declarations and distinguishes absent validators', () => {
    const observed: string[] = [];
    appendDeliveryMetadataLines(observed, httpDeliveryMetadataFixture(), true);
    assert.match(observed.join('\n'), /Delivery\s+Complete · encoding Observed · cache Observed/u);
    assert.match(observed.join('\n'), /Content coding\s+br, gzip/u);
    assert.match(observed.join('\n'), /Cache policy\s+public, immutable/u);
    assert.match(observed.join('\n'), /Validators\s+ETag, Last-Modified/u);

    const absent = {
      ...httpDeliveryMetadataFixture(),
      contentEncoding: { status: 'not_observed', codings: [], encoded: null, unknownCodingCount: 0 },
      cachePolicy: {
        status: 'not_observed',
        noStore: false, noCache: false, mustRevalidate: false, public: false, private: false, immutable: false,
        maxAgeSeconds: null, sMaxAgeSeconds: null, ageSeconds: null,
        maxAgePresent: false, sMaxAgePresent: false, agePresent: false, unknownDirectiveCount: 0,
        etag: { present: false, valid: null },
        lastModified: { present: false, valid: null },
        expires: { present: false, valid: null },
      },
    };
    const absentLines: string[] = [];
    appendDeliveryMetadataLines(absentLines, absent, true);
    assert.deepEqual(absentLines, [
      'Delivery       Complete · encoding Not observed · cache Not observed',
      'Validators     No validator declaration observed',
    ]);

    const ignored: string[] = [];
    appendDeliveryMetadataLines(ignored, null, true);
    assert.deepEqual(ignored, []);
  });

  test('renders partial delivery state without inventing absent coding evidence', () => {
    const partial = {
      ...httpDeliveryMetadataFixture(),
      status: 'partial',
      complete: false,
      truncated: true,
      limitations: [
        HTTP_DELIVERY_LIMITATIONS.scope,
        HTTP_DELIVERY_LIMITATIONS.bounds,
      ],
      contentEncoding: { status: 'partial', codings: [], encoded: null, unknownCodingCount: 0 },
    };
    const lines: string[] = [];
    appendDeliveryMetadataLines(lines, partial);
    assert.deepEqual(lines, [
      'Delivery       Partial · encoding Partial · cache Observed',
      'Cache policy   public, immutable',
    ]);
  });
});

describe('CLI progress presentation', () => {
  test('uses distinct stages and never calls a truncated or unsupported source complete', () => {
    for (const [state, complete, truncated, expected] of [
      ['pending', false, false, 'pending'], ['success', true, false, 'completed'],
      ['success', true, true, 'limited'], ['partial', false, false, 'limited'],
      ['unsupported', false, false, 'limited'], ['error', false, false, 'failed'],
    ] as const) assert.equal(lookupStage({ state, complete, truncated }), expected);
  });

  test('writes transient bounded status only to an enabled interactive stream', () => {
    const output = captureTerminal();
    const progress = createTerminalProgress(output.stream, {
      enabled: true,
      color: false,
      environment: { TERM: 'xterm' },
      now: () => 1_000,
    });
    progress.start('Collecting\nsource evidence');
    progress.update('Collected one source');
    progress.stop();
    assert.equal(progress.enabled, true);
    assert.match(output.value(), /Collecting source evidence/u);
    assert.match(output.value(), /Collected one source/u);
    assert.ok(output.value().endsWith('\r\u001b[2K'));
  });

  test('stays silent for pipes and sanitizes messages independently', () => {
    const output = captureTerminal({ isTTY: false });
    const progress = createTerminalProgress(output.stream, {
      enabled: true,
      color: true,
      environment: { TERM: 'xterm' },
    });
    progress.start('Should remain hidden');
    progress.stop();
    assert.equal(progress.enabled, false);
    assert.equal(output.value(), '');
    assert.equal(safeProgressMessage('  hello\nworld\u0000  '), 'hello world');
  });

  test('runner emits progress for deep terminal collection but not JSON', async () => {
    const terminalStdout = captureTerminal();
    const terminalStderr = captureTerminal();
    const runUnifiedLookup = async (_classified: ClassifiedQuery, options: {
      fast?: boolean;
      compact?: boolean;
      onSourceSettled?: (value: LookupSourceSettlement) => void;
    } = {}) => {
      options.onSourceSettled?.({
        source: 'rdap',
        state: 'success',
        complete: true,
        truncated: false,
        fragment: { status: 'success' },
      });
      return {
        availability: { applicable: false },
        rdap: { parsed: {} },
        whois: { parsed: {} },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'success' } },
      };
    };
    const code = await runCli(['lookup', 'AS65536', '--deep', '--no-color'], {
      stdout: terminalStdout.stream,
      stderr: terminalStderr.stream,
      environment: { TERM: 'xterm' },
      classifyQuery: () => ({ type: 'asn', value: 'AS65536' }),
      runUnifiedLookup,
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.match(terminalStderr.value(), /rdap completed · success · \d+ pending/u);
    assert.doesNotMatch(terminalStdout.value(), /\u001b\[/u);

    const jsonStdout = captureTerminal();
    const jsonStderr = captureTerminal();
    assert.equal(await runCli(['lookup', 'AS65536', '--deep', '--json'], {
      stdout: jsonStdout.stream,
      stderr: jsonStderr.stream,
      environment: { TERM: 'xterm' },
      classifyQuery: () => ({ type: 'asn', value: 'AS65536' }),
      runUnifiedLookup,
    }), EXIT_CODES.SUCCESS);
    assert.equal(jsonStderr.value(), '');
    assert.doesNotMatch(jsonStdout.value(), /\u001b\[/u);
    assert.equal(JSON.parse(jsonStdout.value()).schema, 'whoisleuth.cli.lookup');
  });
});
