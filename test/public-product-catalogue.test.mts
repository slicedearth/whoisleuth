import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { CLI_COMMAND_REGISTRY } from '../cli/command-reference.mts';
import { buildCliLookupDiff } from '../cli/lookup-diff.mts';
import { parseCliLookupDocument } from '../cli/saved-lookup.mts';
import { runCli } from '../cli/runner.mts';
import { parseLookupEvidenceReplay } from '../frontend/src/lib/analysis/lookup-evidence-replay.ts';
import { createCase, CASE_SCHEMA_VERSION } from '../packages/cases/case-model.mts';
import {
  INVESTIGATION_PLAN_RECIPES,
  buildWorkflowRecipeCatalogue,
} from '../cli/investigation-plan.mts';
import { registryStandardsCoverageSnapshot } from '../lib/registry-capabilities.mts';
import { CAPABILITY_MANIFEST } from '../packages/contracts/capability-manifest.mts';
import { CLI_HELP_GROUP_ORDER } from '../packages/contracts/cli-command-semantics.mts';
import {
  CLI_PUBLIC_GUIDANCE,
  COVERAGE_DISTINCTIONS,
  METHODOLOGY_TOPICS,
} from '../packages/contracts/public-product.mts';
import {
  publicCliCatalogue,
  publicCoverage,
  publicExamples,
  publicMethodology,
  renderPublicCliCatalogueModule,
  renderPublicCliGrammarModule,
  renderPublicCliGuidanceModule,
  renderPublicCliIndexModule,
  renderPublicCoverageModule,
  renderPublicCoverageSummaryModule,
  renderPublicExamplesIndexModule,
  renderPublicExamplesModule,
  renderPublicTerminalDemoModule,
  renderPublicExampleOutputModules,
  GENERATED_MODULE_NOTICE,
  renderPublicMethodologyModule,
} from '../tools/public-product-catalogue-renderer.mts';
import {
  CANONICAL_TRAILING_SLASH_REDIRECTS,
  PRERENDERED_ROUTES,
  renderPublicRobots,
  renderPublicSitemap,
} from '../lib/prerendered-routes.mts';
import { WHOISLEUTH_SITE_ORIGIN } from '../lib/project-metadata.mts';
import { writeAtomically, obsoleteExampleOutputs } from '../tools/public-product-catalogue.mts';
import { PUBLIC_CLI_CATALOGUE } from '../frontend/src/lib/generated/public-cli-catalogue.ts';
import { PUBLIC_CLI_GRAMMAR } from '../frontend/src/lib/generated/public-cli-grammar.ts';
import { PUBLIC_CLI_GUIDANCE } from '../frontend/src/lib/generated/public-cli-guidance.ts';
import { PUBLIC_EXAMPLE_LOADERS } from '../frontend/src/lib/generated/public-examples.ts';
import { locateExampleCue, publicExampleReadings } from '../frontend/src/lib/analysis/public-example-readings.ts';

const GENERATED_DIRECTORY = new URL('../frontend/src/lib/generated/', import.meta.url);
const ROUTES_DIRECTORY = new URL('../frontend/src/routes/(public)/', import.meta.url);

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('public product catalogue', () => {
  test('each interpretation points to a line in the generated example or its safe package summary', async () => {
    for (const load of Object.values(PUBLIC_EXAMPLE_LOADERS)) {
      const example = await load();
      const reading = publicExampleReadings[example.id];
      const anchor = locateExampleCue(example.id, example.content);
      assert.ok(anchor, example.id);
      assert.equal(example.content.slice(anchor.start, anchor.end), reading.cue);
      assert.ok(example.content.split('\n')[anchor.line - 1]?.includes(reading.cue));
      assert.ok(example.content.includes(anchor.before + reading.cue + anchor.after));
      assert.equal(locateExampleCue(example.id, example.content + '\n' + example.content), null);
      assert.equal(locateExampleCue(example.id, 'missing'), null);
      if (example.id === 'case-handoff') {
        assert.equal(anchor.start, example.content.indexOf(reading.cue));
        assert.equal(locateExampleCue(example.id, example.content.replace(reading.cue, '')), null);
      }
      if ('binaryBase64' in example) assert.ok(!example.content.includes(example.binaryBase64));
    }
  });
  test('the two-command Lookup handoff retains a private original and creates a validated browser replay', async t => {
    const now = '2026-10-01T00:00:00.000Z';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-lookup-handoff-'));
    try {
      const fixture = JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v1.json', import.meta.url), 'utf8'));
      fixture.rdap.data = { publication: 'private-original-payload' };
      const recipe = CLI_PUBLIC_GUIDANCE.interchangeRecipes.find(item => item.id === 'lookup-replay')!;
      const sink = { write() {} };
      for (const command of recipe.commands) {
        const argv = command.split(' ').slice(1).map(token => ['lookup.json', 'evidence.json'].includes(token) ? path.join(root, token) : token);
        let diagnostics = '';
        assert.equal(await runCli(argv, { stdout: sink, stderr: { write(value) { diagnostics += value; } }, now: () => now,
          runUnifiedLookup: async () => fixture }), 0, diagnostics);
      }
      const original = readFileSync(path.join(root, 'lookup.json'), 'utf8');
      const portable = readFileSync(path.join(root, 'evidence.json'), 'utf8');
      assert.match(original, /private-original-payload/u);
      assert.doesNotMatch(portable, /private-original-payload/u);
      await assert.rejects(parseLookupEvidenceReplay(original), /private CLI Lookup/u);
      const replay = await parseLookupEvidenceReplay(portable);
      assert.equal(replay.target, 'example.test');
      assert.equal(replay.exportedAt, now);
      assert.equal(replay.availability, 'registered');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test('Watchlist export help agrees with an actual offline export', async () => {
    let help = '', exported = '';
    const input = readFileSync(new URL('./fixtures/brand-candidate-workflow/candidate-watch-input-v1.json', import.meta.url), 'utf8');
    assert.equal(await runCli(['watchlist-review', '--help'], {
      stdout: { write(value) { help += value; } }, stderr: { write() {} },
    }), 0);
    assert.equal(await runCli(['watchlist-review', 'export', '--json'], {
      stdout: { write(value) { exported += value; } }, stderr: { write() {} },
      readArtifactInput: async () => input, now: () => '2026-10-01T00:00:00.000Z',
    }), 0);
    const document = JSON.parse(exported);
    assert.equal(document.schema, 'whoisleuth.watchlists');
    assert.ok(help.includes(`Watchlist schema ${document.version}`));
  });

  test('published Case handoff commands create the file consumed by the next step', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-public-handoff-'));
    const now = '2026-10-01T00:00:00.000Z';
    const source = path.join(root, 'cases.json'), output = path.join(root, 'case-pack.json');
    try {
      writeFileSync(source, JSON.stringify({ version: CASE_SCHEMA_VERSION, cases: [createCase({ domain: 'handoff.example' }, now)] }));
      const recipe = CLI_PUBLIC_GUIDANCE.interchangeRecipes.find(item => item.id === 'case-handoff')!;
      const commands = recipe.commands.map(command => (command.match(/"[^"]*"|\S+/gu) ?? []).slice(1)
        .map(token => token.startsWith('"') ? token.slice(1, -1) : token)
        .map(token => token === 'cases.json' ? source : token === 'case-pack.json' ? output : token));
      const sink = { write() {} };
      assert.equal(await runCli(commands[0], { stdout: sink, stderr: sink, now: () => now }), 0);
      const original = readFileSync(output, 'utf8');
      assert.equal(JSON.parse(original).packet.schema, 'whoisleuth.cli.case-pack');
      let review = '';
      assert.equal(await runCli(commands[1], { stdout: { write(value) { review += value; } }, stderr: sink, now: () => now }), 0);
      assert.notEqual(JSON.parse(review).summary.status, 'blocked');
      assert.notEqual(await runCli(commands[0], { stdout: sink, stderr: sink, now: () => now }), 0);
      assert.equal(readFileSync(output, 'utf8'), original);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('generated command data preserves every canonical field after sharing repeated options', () => {
    assert.deepEqual(PUBLIC_CLI_CATALOGUE, JSON.parse(JSON.stringify(publicCliCatalogue())));
    assert.deepEqual(PUBLIC_CLI_GRAMMAR, Object.fromEntries(CLI_COMMAND_REGISTRY.map(definition => [definition.command, definition.grammar])));
  });

  test('projects all installed commands and fixed workflows from canonical metadata', () => {
    const catalogue = publicCliCatalogue();
    const workflows = buildWorkflowRecipeCatalogue();
    assert.equal(catalogue.commandCount, CLI_COMMAND_REGISTRY.length);
    assert.deepEqual(catalogue.groups, CLI_HELP_GROUP_ORDER);
    assert.deepEqual(catalogue.commands.map((command) => command.id), CLI_COMMAND_REGISTRY.map((command) => command.command));
    assert.deepEqual(catalogue.workflows.recipes, workflows.recipes);
    assert.deepEqual(catalogue.workflows.limitations, workflows.limitations);
    assert.deepEqual(catalogue.workflows.recipes.map((recipe) => recipe.id), INVESTIGATION_PLAN_RECIPES);
    assert.equal(new Set(catalogue.workflows.recipes.map((recipe) => recipe.id)).size, catalogue.workflows.recipes.length);
    assert.ok(catalogue.workflows.recipes.some((recipe) => recipe.runnableByWorkflowRun));

    for (const [index, command] of catalogue.commands.entries()) {
      const definition = CLI_COMMAND_REGISTRY[index]!;
      assert.equal(command.description, definition.reference.description);
      assert.equal(command.group, definition.help.group);
      assert.equal(command.common, definition.documentation.common);
      assert.equal(command.networkEffect, definition.execution.networkEffect);
      assert.deepEqual(command.inputs, definition.grammar.positionals);
      assert.deepEqual(command.importantOptions, definition.completion.options);
      assert.deepEqual(command.supportedSchemaIdentifiers, definition.documentation.supportedSchemaIdentifiers);
      assert.deepEqual(command.presentationOptions, definition.documentation.presentationOptions);
      assert.equal(command.fileOutput, definition.grammar.options.some((option) => option.option === '--output'));
      assert.deepEqual(command.primaryEvidenceArtefacts, definition.documentation.primaryEvidenceArtefacts);
    }
  });

  test('separates native artefacts, format flags and output destinations', () => {
    const commands = publicCliCatalogue().commands;
    const exported = commands.find((command) => command.id === 'export')!;
    assert.deepEqual(exported.primaryEvidenceArtefacts, ['Portable evidence report']);
    assert.deepEqual(exported.presentationOptions, [
      { option: '--markdown', format: 'Markdown' },
      { option: '--html', format: 'HTML' },
    ]);
    assert.equal(exported.fileOutput, true);
    const inventory = commands.find((command) => command.id === 'commands')!;
    assert.deepEqual(inventory.primaryEvidenceArtefacts, []);
    assert.deepEqual(inventory.presentationOptions, [{ option: '--json', format: 'JSON' }]);
  });

  test('keeps methodology and coverage tied to canonical contract owners', () => {
    const methodology = publicMethodology();
    const coverage = publicCoverage();
    const registry = registryStandardsCoverageSnapshot();
    assert.deepEqual(methodology.topics, METHODOLOGY_TOPICS);
    const authority = methodology.topics.find((topic) => topic.id === 'authority');
    assert.ok(authority);
    assert.match(authority.summary, /registration publications take precedence/iu);
    assert.match(authority.summary, /inconclusive.*positive authoritative DNS delegation.*registered status at medium confidence/iu);
    assert.match(authority.summary, /Missing DNS never proves availability/u);
    assert.deepEqual(coverage.distinctions, COVERAGE_DISTINCTIONS);
    assert.equal(coverage.capabilities.length, CAPABILITY_MANIFEST.capabilities.length);
    assert.deepEqual(coverage.capabilities.map((item) => item.id), CAPABILITY_MANIFEST.capabilities.map((item) => item.id));
    assert.equal(coverage.summary.registrySnapshot.verifiedAt, registry.verifiedAt);
    assert.deepEqual(coverage.summary.registrySnapshot.counts, registry.counts);
    assert.equal(coverage.capabilities.every((item) => item.runtimeAvailability === 'not_evaluated_by_public_catalogue'), true);
  });

  test('builds deterministic, marked and target-safe examples through canonical builders', () => {
    const first = publicExamples();
    const second = publicExamples();
    assert.deepEqual(first, second);
    assert.equal(new Set(first.examples.map((example) => example.id)).size, first.examples.length);
    assert.ok(first.examples.some((example) => example.format === 'terminal'));
    assert.ok(first.examples.some((example) => example.format === 'JSON'));
    assert.equal(first.examples.every((example) => example.synthetic), true);
    for (const example of first.examples) {
      if (example.format === 'terminal') {
        assert.equal(example.content.startsWith(example.notice), true, example.id);
        continue;
      }
      if (example.format === 'ZIP') {
        // A binary example shows a readable summary and downloads its exact package bytes.
        assert.ok('binaryBase64' in example && example.mediaType === 'application/zip', example.id);
        const bytes = Buffer.from((example as { binaryBase64: string }).binaryBase64, 'base64');
        assert.equal(bytes.subarray(0, 2).toString('latin1'), 'PK');
        assert.equal(example.content.startsWith(example.notice), true, example.id);
        assert.match(example.content, new RegExp(`${bytes.byteLength} bytes`, 'u'));
        assert.ok(example.command.split(' ').includes(example.downloadName));
        continue;
      }
      const document = JSON.parse(example.content) as { cases?: readonly { tags?: readonly string[] }[] };
      if (example.direction === 'input') {
        assert.ok(example.command.split(' ').includes(example.downloadName));
        assert.ok(!Object.hasOwn(document, 'id'));
        continue;
      }
      assert.equal(document.cases?.every((item) => item.tags?.includes('synthetic')) ?? false, true, example.id);
    }
    assert.ok(first.examples.some((example) => example.large));
    const content = strings(first).join('\n');
    assert.match(content, /example\.test/u);
    assert.doesNotMatch(content, /192\.0\.2\.0\/24|AS64496/u);
    assert.match(content, /Offline evidence review[\s\S]*State  not found/u);
    assert.doesNotMatch(content, /(?:\/Users\/|\/home\/|[A-Z]:\\\\)/u);
    assert.doesNotMatch(content, /-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----/u);
    assert.doesNotMatch(content, /(?:^|[\r\n])(?:Cookie|Set-Cookie|Authorization):/iu);
    assert.doesNotMatch(content, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu);
    const publicHostnames = content.match(/\b[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.(?:com|net|org|io)\b/giu) ?? [];
    assert.deepEqual([...new Set(publicHostnames)], ['github.com']);
  });

  test('the downloadable quick tasks inspect and compare two actual saved Lookups', () => {
    const files = publicExamples().examples.filter(example => example.id.startsWith('saved-lookup-'));
    assert.equal(files.length, 2);
    const [earlier, later] = files;
    assert.deepEqual(files.map(file => file.downloadName), ['earlier.json', 'later.json']);
    const first = parseCliLookupDocument(earlier!.content);
    assert.equal(first.query, 'example.test');
    const second = parseCliLookupDocument(later!.content);
    assert.ok(Date.parse(second.generatedAt) > Date.parse(first.generatedAt));
    const comparison = buildCliLookupDiff(earlier!.content, later!.content, second.generatedAt, { domainMode: 'same' });
    const row = comparison.comparison.rows.find(item => item.id === 'dns-a');
    assert.equal(row?.state, 'different');
    assert.equal(row?.left, '192.0.2.10');
    assert.equal(row?.right, '192.0.2.22');
    for (const file of files) assert.ok(later!.command.split(' ').includes(file.downloadName));
  });

  test('methodology claims preserve the supplied input accounts and do not turn a failed recheck into absence', () => {
    const methodology = publicMethodology();
    assert.deepEqual(methodology, publicMethodology());
    const conflict = methodology.examples.find(example => example.id === 'conflicting-page-accounts');
    const recheck = methodology.examples.find(example => example.id === 'unavailable-page-recheck');
    assert.ok(conflict && recheck);
    const input = JSON.parse(publicExamples().examples.find(example => example.id === 'case-assess-input')!.content);
    const later = JSON.parse(publicExamples().examples.find(example => example.id === 'case-recheck-input')!.content);
    assert.deepEqual(input.evidence.map((item: { stance: string }) => item.stance), ['supports', 'contradicts']);
    for (const [index, source] of conflict.sources.entries()) {
      const { id: _id, role: _role, ...pin } = source;
      assert.deepEqual(pin, input.evidence[index].pin);
    }
    assert.equal(conflict.sources[0]!.sourceState, 'partial');
    assert.match(conflict.sources[0]!.value, /form asking for a password/u);
    assert.notEqual(conflict.sources[0]!.source, conflict.sources[1]!.source);
    assert.match(conflict.sources[1]!.value, /no password form was seen/u);
    assert.match(conflict.unknowns.join(' '), /not directly comparable/u);
    assert.match(conflict.conclusion, /does not establish.*every visitor/u);
    assert.equal(recheck.sources[1]!.value, later.comparisonSummary);
    assert.equal(recheck.sources[1]!.sourceState, 'unavailable');
    assert.equal(recheck.sources[1]!.observationHostname, null);
    assert.ok(Date.parse(recheck.sources[0]!.observedAt) < Date.parse(recheck.sources[1]!.observedAt));
    assert.match(recheck.sources[0]!.role, /Earlier capture only/u);
    assert.match(recheck.conclusion, /not evidence for or against the current state/u);
    assert.match(recheck.conclusion, /Not established.*no later page content/u);
    for (const example of methodology.examples) {
      assert.ok(METHODOLOGY_TOPICS.some(topic => example.rule.href === `#method-${topic.id}`));
      assert.ok(publicExamples().examples.some(input => example.example.href === `/examples#example-${input.id}`));
      assert.equal(new Set(example.sources.map(source => source.id)).size, example.sources.length);
    }
    assert.doesNotMatch(strings(methodology.examples).join('\n'), /(?:\/Users\/|\/home\/|Cookie:|Authorization:|Set-Cookie:)/iu);
  });

  test('retains byte-exact generated frontend projections without browser execution imports', () => {
    const artifacts = [
      ['public-cli-catalogue.ts', renderPublicCliCatalogueModule()],
      ['public-cli-grammar.ts', renderPublicCliGrammarModule()],
      ['public-cli-guidance.ts', renderPublicCliGuidanceModule()],
      ['public-terminal-demo.ts', renderPublicTerminalDemoModule()],
      ['public-cli-index.ts', renderPublicCliIndexModule()],
      ['public-coverage.ts', renderPublicCoverageModule()],
      ['public-coverage-summary.ts', renderPublicCoverageSummaryModule()],
      ['public-examples.ts', renderPublicExamplesModule()],
      ...renderPublicExampleOutputModules().map(({ name, content }) => [name, content] as const),
      ['public-examples-index.ts', renderPublicExamplesIndexModule()],
      ['public-methodology.ts', renderPublicMethodologyModule()],
    ] as const;
    for (const [name, expected] of artifacts) {
      const retained = readFileSync(new URL(name, GENERATED_DIRECTORY), 'utf8');
      assert.equal(retained, expected, name);
      assert.doesNotMatch(retained, /from ['"](?:node:|\.\.\/\.\.\/\.\.\/cli\/)/u, name);
    }
    assert.deepEqual(CLI_PUBLIC_GUIDANCE.commonWorkflows.map((item) => item.command).slice(-2), [
      'whoisleuth workflow-plan --explain evidence-handoff',
      'whoisleuth case-pack cases.json --audience public --reviewed --json',
    ]);
  });

  test('installation guidance retains distinct request, storage and distribution boundaries', () => {
    const modes = PUBLIC_CLI_GUIDANCE.operationModes;
    assert.deepEqual(modes.map(mode => mode.id), ['hosted-console', 'local-console', 'main-cli', 'rendered-capture']);
    const [hosted, local, cli, capture] = modes;
    assert.equal(hosted.nodeRequirement, null);
    assert.match(hosted.requests, /website service.*host/u);
    assert.match(hosted.storage, /browser profile/u);
    assert.match(hosted.offline, /not an offline installation/u);
    assert.match(local.availability, /Local archive only/u);
    assert.match(local.storage, /SQLite.*plaintext/u);
    assert.match(local.offline, /--offline/u);
    assert.match(local.offline, /host-scoped, not isolated by port/u);
    assert.match(cli.availability, /Public npm package/u);
    assert.match(cli.requests, /your computer, not the hosted/u);
    assert.match(capture.availability, /local archive only/u);
    assert.match(capture.prerequisites, /separately installed matching browser.*sandbox/u);
    assert.match(capture.requests, /executes page JavaScript/u);
    assert.match(capture.storage, /unencrypted/u);
    assert.match(capture.offline, /Comparison.*no request/u);
    for (const [mode, manifestPath] of [
      [local, '../packages/local-application/package.json'],
      [cli, '../packages/cli/package.template.json'],
      [capture, '../packages/web-capture/package.json'],
    ] as const) {
      const manifest = JSON.parse(readFileSync(new URL(manifestPath, import.meta.url), 'utf8'));
      assert.equal(mode.nodeRequirement, manifest.engines.node);
      assert.equal(Object.hasOwn(mode, 'packageManifest'), false);
    }
    const localManifest = JSON.parse(readFileSync(new URL('../packages/local-application/package.json', import.meta.url), 'utf8'));
    const captureManifest = JSON.parse(readFileSync(new URL('../packages/web-capture/package.json', import.meta.url), 'utf8'));
    assert.equal(localManifest.private, true);
    assert.equal(captureManifest.private, true);
  });

  test('discovers individual example payloads from the same canonical catalogue', async () => {
    const examples = publicExamples().examples;
    assert.deepEqual(Object.keys(PUBLIC_EXAMPLE_LOADERS), examples.map(example => example.id));
    for (const [id, load] of Object.entries(PUBLIC_EXAMPLE_LOADERS)) {
      assert.deepEqual(await load(), examples.find(example => example.id === id));
    }
    const unsafe = [{ ...examples[0]!, id: '../escape' }] as unknown as Parameters<typeof renderPublicExampleOutputModules>[0];
    assert.throws(() => renderPublicExampleOutputModules(unsafe), /filename-safe/u);
    assert.throws(() => renderPublicExampleOutputModules([examples[0]!, examples[0]!]), /unique/u);
  });

  test('identifies retired generated examples without deleting unexpected local material', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-example-outputs-'));
    try {
      assert.deepEqual(obsoleteExampleOutputs(path.join(root, 'absent'), []), []);
      writeFileSync(path.join(root, 'current.ts'), `${GENERATED_MODULE_NOTICE}export const value = 1;`);
      writeFileSync(path.join(root, 'retired.ts'), `${GENERATED_MODULE_NOTICE}export const value = 2;`);
      assert.deepEqual(obsoleteExampleOutputs(root, ['current.ts']), [path.join(root, 'retired.ts')]);
      assert.equal(readFileSync(path.join(root, 'retired.ts'), 'utf8').includes('value = 2'), true);
      writeFileSync(path.join(root, 'local.ts'), 'export const local = true;');
      assert.throws(() => obsoleteExampleOutputs(root, ['current.ts']), /not marked as generated/u);
      rmSync(path.join(root, 'local.ts'));
      writeFileSync(path.join(root, 'notes.md'), 'Keep this local note.');
      assert.throws(() => obsoleteExampleOutputs(root, ['current.ts']), /unrecognised entry/u);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test('registers every public reference route, canonical redirect and sitemap URL', () => {
    const routes = ['/cli', '/methodology', '/coverage', '/examples'] as const;
    const redirects = new Map(CANONICAL_TRAILING_SLASH_REDIRECTS);
    const robots = readFileSync(new URL('../frontend/static/robots.txt', import.meta.url), 'utf8');
    const sitemap = readFileSync(new URL('../frontend/static/sitemap.xml', import.meta.url), 'utf8');
    assert.equal(robots, renderPublicRobots());
    assert.equal(sitemap, renderPublicSitemap());
    for (const route of routes) {
      assert.ok(PRERENDERED_ROUTES.includes(route));
      assert.equal(redirects.get(`${route}/`), route);
      assert.ok(sitemap.includes(`<loc>${WHOISLEUTH_SITE_ORIGIN}${route}</loc>`));
    }
  });

  test('uses one top-level analyst-job vocabulary across public and console orientation', () => {
    const surfaces = ['./+page.svelte', '../(console)/dashboard/+page.svelte', './resources/+page.svelte'];
    for (const path of surfaces) {
      const source = readFileSync(new URL(path, ROUTES_DIRECTORY), 'utf8');
      assert.doesNotMatch(source, /PracticalWorkflow|Discover, Verify, Package, Recheck|practical loop/iu, path);
    }
    assert.deepEqual(METHODOLOGY_TOPICS.find((topic) => topic.id === 'jobs')?.states, ['investigate', 'respond', 'assure']);
  });

  test('does not remove a temporary file owned by another public-product writer', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-public-product-writer-'));
    const output = path.join(root, 'generated.ts');
    const existingTemporary = `${output}.tmp`;
    try {
      writeFileSync(existingTemporary, 'other writer', 'utf8');
      writeAtomically(output, 'current generated module');
      assert.equal(readFileSync(output, 'utf8'), 'current generated module');
      assert.equal(readFileSync(existingTemporary, 'utf8'), 'other writer');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
