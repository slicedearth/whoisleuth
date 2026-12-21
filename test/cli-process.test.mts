import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { MAX_CLI_ERROR_MESSAGE_LENGTH, boundedCliErrorMessage } from '../cli/errors.mts';
import { HELP, commandHelp } from '../cli/command-reference.mts';
import { CLI_SOURCE_EXECUTABLE } from '../tools/cli-source-executable.mts';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dirname, '..');
const BIN = join(ROOT, CLI_SOURCE_EXECUTABLE);

function savedLookup() {
  return {
    schema: 'whoisleuth.cli.lookup',
    version: 1,
    generatedAt: '2026-07-14T08:00:00.000Z',
    mode: 'deep',
    query: 'example.test',
    type: 'domain',
    inputHostname: 'example.test',
    registrableDomain: 'example.test',
    isSubdomain: false,
    rdap: {
      rdapServer: 'https://rdap.example.test/domain/example.test',
      upstreamStatus: 200,
      parsed: {
        domain: 'EXAMPLE.TEST',
        registrar: { name: 'Example Registrar' },
        statuses: ['active'],
        nameservers: ['NS1.EXAMPLE.TEST'],
      },
      data: { objectClassName: 'domain', fixtureSecret: 'raw JSON only' },
      registrarRdap: {
        status: 'success',
        data: { registrarSecret: 'must not enter portable comparison output' },
        parsed: {
          domain: 'example.test',
          registrar: { name: 'Example Registrar' },
          statuses: ['active'],
          nameservers: ['ns1.example.test'],
          entitiesByRole: { abuse: [{ email: 'private@example.test' }] },
        },
      },
    },
    whois: {
      parsed: {
        domainName: 'EXAMPLE.TEST',
        registrar: 'Example Registrar',
        statuses: ['active'],
        nameservers: ['ns1.example.test'],
        chainStatus: 'complete',
      },
      chain: [{ server: 'whois.example.test', response: 'fixture response body' }],
    },
    availability: { applicable: true, domain: 'example.test', state: 'registered', confidence: 'high' },
    diagnostics: {
      version: 4,
      rdap: { status: 'success', registrar: { status: 'success' } },
      whois: { status: 'complete' },
      availability: { status: 'complete' },
    },
  };
}

function runBinary(args: string[], input = '', cwd = ROOT) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    input,
    timeout: 10_000,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  });
}

// Installed-tarball verification is owned by tools/cli-package.mts.
describe('source CLI process boundary', () => {
  test('ordinary explicit help renders without execution, configuration or collection modules', () => {
    const guard = `import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (['--version', '-V'].includes(process.argv[2]) && specifier.endsWith('/command-reference.mts')) throw new Error('Version requested the command catalogue.');
    if (/\\/(?:runner|config-profile|input|output-file|interactive-launcher|.*-command-runner)\\.m[jt]s$/.test(specifier)) {
      throw new Error('Static information attempted to load an execution module: ' + specifier);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (/^node:(?:fs(?:\\/promises)?|net|http|https|tls|dns(?:\\/promises)?|child_process)$/.test(url)) {
      throw new Error('Static information attempted to load an evidence or collection service: ' + url);
    }
    return next(url, context);
  },
});`;
    // The registry test exercises every command and help alias through the same entry path.
    for (const { args, output } of [
      { args: ['--help'], output: HELP },
      { args: ['lookup', '-h'], output: commandHelp('lookup') },
      { args: ['verify-artifact', '--help'], output: commandHelp('verify-artifact') },
      { args: ['--version'] },
    ]) {
      const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(guard)}`, BIN, ...args], {
        cwd: ROOT, encoding: 'utf8', timeout: 10_000, maxBuffer: 256 * 1024,
        env: { ...process.env, NO_COLOR: '1', XDG_CONFIG_HOME: '/unavailable/configuration' },
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
      assert.equal(result.stderr, '');
      if (output !== undefined) assert.equal(result.stdout, output);
      else assert.ok(result.stdout.trim(), 'The requested version must be printed');
    }
  });
  test('version preserves the source executable stream and exit contract', () => {
    const packageDocument = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as unknown;
    assert.ok(packageDocument && typeof packageDocument === 'object' && !Array.isArray(packageDocument));
    const version = (packageDocument as Record<string, unknown>).version;
    assert.equal(typeof version, 'string');

    const result = runBinary(['--version']);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${version}\n`);
    assert.equal(result.stderr, '');
  });

  test('usage failures preserve the source executable stream and exit contract', () => {
    for (const args of [['https://example.test/?secret=retained'], ['lookup', '--typo=retained']]) {
      const rejected = runBinary(args);
      assert.equal(rejected.status, 2);
      assert.equal(rejected.stdout, '');
      assert.match(rejected.stderr, /whoisleuth (?:commands --common|lookup --help)/u);
      assert.doesNotMatch(rejected.stderr, /retained|secret|example\.test/u);
    }
    const invalid = runBinary(['not-a-command']);
    assert.equal(invalid.status, 2);
    assert.equal(invalid.stdout, '');
    assert.match(invalid.stderr, /^Usage error: Unknown command/);
    assert.equal(invalid.stderr.trim().split('\n').length, 1);

    for (const ambiguous of ['report.json', 'not.a.command', 'typo.internal', 'service.onion', 'router.home.arpa', '1.0.0.127.in-addr.arpa']) {
      const result = runBinary([ambiguous, '--plan', '--json']);
      assert.equal(result.status, 2, ambiguous);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /^Usage error: Unknown command/u);
    }
  });

  test('direct targets preserve the explicit offline Lookup planning contract', () => {
    const direct = runBinary(['example.test', '--deep', '--plan', '--json']);
    const explicit = runBinary(['lookup', 'example.test', '--deep', '--plan', '--json']);
    assert.equal(direct.status, 0, direct.stderr);
    assert.equal(direct.stderr, '');
    assert.equal(direct.stdout, explicit.stdout);
    const document = JSON.parse(direct.stdout);
    assert.equal(document.schema, 'whoisleuth.cli.lookup-plan');
    assert.equal(document.planning.networkRequestsMade, false);
  });

  test('planning, command discovery and completion do not load collection or unrelated analysis', () => {
    const guard = `import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  if (/\\/lib\\/(?:lookup|rdap|whois|whois-transport|safe-fetch)\\.m[jt]s$/.test(url)
    || /\\/packages\\/(?:analysis\\/risk-scoring|investigation\\/(?:intake-context|investigation-manifest)|monitoring\\/domain-feed|cases\\/case-claim-reproduction)\\.m[jt]s$/.test(url)
    || /\\/cli\\/(?:lookup-collection-runner|lookup-browser|registry-cohort|risk-calibration|lookalike-calibration)\\.m[jt]s$/.test(url)) {
    throw new Error('Offline startup loaded unrelated code: ' + url);
  }
  return next(url, context);
} });`;
    for (const [args, verify] of [
      [['lookup', 'example.test', '--plan', '--json'], (output: string) => {
        const plan = JSON.parse(output);
        assert.equal(plan.target.normalized, 'example.test');
        assert.equal(plan.planning.networkRequestsMade, false);
      }],
      [['commands', '--json'], (output: string) => {
        assert.equal(JSON.parse(output).schema, 'whoisleuth.cli.command-catalogue');
      }],
      [['completion', 'bash'], (output: string) => {
        assert.ok(output.includes('-F _whoisleuth_completion whoisleuth'), 'The script must register the completion function.');
      }],
    ] as const) {
      const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(guard)}`, BIN, ...args], {
        cwd: ROOT, encoding: 'utf8', timeout: 10_000, maxBuffer: 256 * 1024,
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
      assert.equal(result.stderr, '');
      verify(result.stdout);
    }
  });

  test('saved lookup comparison is a real-process offline transformation', () => {
    const result = runBinary(['compare', '--json'], JSON.stringify(savedLookup()));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    const document = JSON.parse(result.stdout);
    assert.equal(document.schema, 'whoisleuth.cli.compare');
    assert.equal(document.version, 3);
    assert.equal(document.counts.conflict, 0);
    assert.equal(document.registrarPublicationComparison.counts.conflict, 0);
    assert.ok(document.registrarPublicationComparison.counts.equivalent > 0);
    assert.doesNotMatch(result.stdout, /fixtureSecret|fixture response body|registrarSecret|private@example/);
  });

  test('opens a literal help or profile filename after the separator without invoking help or configuration', () => {
    const directory = mkdtempSync(join(tmpdir(), 'whoisleuth-literal-input-'));
    try {
      for (const filename of ['--help', '--profile']) {
        writeFileSync(join(directory, filename), JSON.stringify(savedLookup()));
        const result = runBinary(['compare', '--json', '--', filename], '', directory);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        assert.equal(JSON.parse(result.stdout).schema, 'whoisleuth.cli.compare');
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

test('CLI error text is one bounded control-safe line at every entry point', () => {
  const message = boundedCliErrorMessage(new Error(`failure\n\u202edetail\u0000${'x'.repeat(500)}`));
  assert.ok(message.length <= MAX_CLI_ERROR_MESSAGE_LENGTH);
  assert.doesNotMatch(message, /[\x00-\x1f\x7f\u202e]/);
  assert.match(message, /^failure detail/);
});

test('serverless deployment roots exclude the local CLI implementation', () => {
  const config = readFileSync(join(ROOT, 'netlify.toml'), 'utf8');
  assert.match(config, /^\s*publish\s*=\s*"frontend\/build"\s*$/m);
  assert.match(config, /^\s*functions\s*=\s*"netlify\/functions"\s*$/m);
  assert.doesNotMatch(config, /^\s*(publish|functions)\s*=\s*"(?:bin|cli)(?:\/|\")/m);
});
