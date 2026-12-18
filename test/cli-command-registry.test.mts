import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CLI_PARSERS, CliUsageError, parseCliArguments, type CliCommand } from '../cli/arguments.mts';
import { buildCliCommandCatalogue, selectCliCommands } from '../cli/command-catalogue.mts';
import {
  CLI_COMMAND_REGISTRY,
  CLI_COMMANDS,
  CLI_META_ACTIONS,
  COMMAND_COLLECTION,
  COMMAND_DETAILS,
  COMMAND_USAGE,
  HELP,
  HELP_COMMANDS_BY_GROUP,
  OPTIONS_BY_COMMAND,
  RUNNABLE_INVESTIGATION_PLAN_RECIPES,
  commandHelp,
  commandOptionHelp,
  commandDefaultNumber,
  commandDefaultText,
  cliMetaActionForInvocation,
  cliInvocationNetworkEffect,
  commandOptionSpec,
  commandDefinition,
  commandPositionalSpecs,
  isCliCommand,
  metaActionDefinition,
  staticCliHelp,
  type CliGrammarConstraint,
  type CliHandlerOwner,
  type CliNetworkEffect,
} from '../cli/command-reference.mts';
import { buildShellCompletion } from '../cli/completion.mts';
import { MAX_INVESTIGATION_MANIFEST_ARTIFACTS } from '../packages/investigation/investigation-manifest.mts';
import {
  runDiscriminatedCommandHandler,
  type DiscriminatedCommandHandlerMap,
} from '../cli/discriminated-command-handlers.mts';
import { buildInvestigationPlan, INVESTIGATION_PLAN_RECIPES } from '../cli/investigation-plan.mts';
import { buildCliManual } from '../cli/manual.mts';
import { ASSURANCE_COMMAND_HANDLERS } from '../cli/assurance-command-runner.mts';
import { EVIDENCE_COMMAND_HANDLERS } from '../cli/evidence-command-runner.mts';
import { HISTORY_COMMAND_HANDLERS } from '../cli/history-command-runner.mts';
import { FAMILY_COMMANDS } from '../cli/inline-command-runner.mts';
import { REVIEW_COMMAND_HANDLERS } from '../cli/review-command-runner.mts';
import { INLINE_CLI_COMMANDS } from '../cli/runner.mts';
import { SUPPORT_COMMAND_HANDLERS } from '../cli/support-command-runner.mts';
import { WORKFLOW_COMMAND_HANDLERS } from '../cli/workflow-command-runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { CLI_PUBLIC_GUIDANCE } from '../packages/contracts/public-product.mts';
import { CLI_SOURCE_EXECUTABLE } from '../tools/cli-source-executable.mts';
import {
  CLI_COMMAND_SEMANTICS,
  CLI_HELP_GROUP_ORDER,
} from '../packages/contracts/cli-command-semantics.mts';
import {
  SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS,
  WORKSPACE_ARCHIVE_VERSION,
} from '../packages/contracts/case-portability.mts';
import {
  prepareBashCompletionBatch,
  preparePowerShellCompletionBatch,
  prepareZshCompletionBatch,
} from './support/shell-completion-harness.mts';

const REPOSITORY_ROOT = fileURLToPath(new URL('..', import.meta.url));

test('option help explains every accepted option without changing the public grammar', () => {
  for (const command of CLI_COMMAND_REGISTRY) {
    const help = commandOptionHelp(command.command);
    assert.deepEqual(help.map(option => option.option), command.grammar.options.map(option => option.option));
    for (const option of help) {
      assert.ok(option.description.trim(), `${command.command} ${option.option}`);
      assert.ok(commandHelp(command.command).includes(option.description));
    }
  }
  assert.equal(commandOptionHelp('bulk').find(option => option.option === '--concurrency')?.defaultDescription, '4 in Fast mode; 2 in Deep mode');
  assert.equal(commandDefaultNumber('discover-scan', '--scan-limit'), 100);
  assert.equal(commandDefaultNumber('discover-scan', '--scan-limit', true), 50);
  assert.equal(commandDefaultNumber('discover-scan', '--chunk-size'), 25);
  assert.equal(commandDefaultNumber('monitor-once', '--limit'), 20);
  assert.equal(commandDefaultNumber('monitor-once', '--concurrency'), 2);
  assert.equal(commandDefaultText('discover', '--keyboard'), 'qwerty');
  assert.equal(commandDefaultText('posture', '--mail-profile'), 'standard');
  assert.throws(() => commandDefaultNumber('lookup', '--concurrency'), /No numeric default/u);
  assert.throws(() => commandDefaultText('bulk', '--concurrency'), /No text default/u);
});

test('large option vocabularies remain complete without overwhelming focused usage', () => {
  const help = commandHelp('verify-artifact');
  assert.match(help, /Default exit 0 means the report was produced, not that its checks passed/u);
  assert.match(COMMAND_USAGE['verify-artifact'], /--manifest-entry <manifest-entry>/u);
  assert.doesNotMatch(COMMAND_USAGE['verify-artifact'], /artifact-129/u);
  const specification = commandOptionSpec('verify-artifact', '--manifest-entry')!;
  const details = help.split('--manifest-entry values:\n')[1];
  assert.ok(details);
  for (const value of specification.values) assert.ok(details.split('\n').includes(`  ${value}`));
  assert.equal(parseCliArguments(['verify-artifact', 'evidence.json', '--manifest', 'manifest.json', '--manifest-entry', specification.values.at(-1)!]).action, 'verify-artifact');
});

test('export guidance preserves the independently published evidence versions', () => {
  assert.match(COMMAND_DETAILS.export.boundary, /published v2 schemas 27, 28/u);
  assert.match(COMMAND_DETAILS.export.boundary, /exact v1 schema 26/u);
});

function assertDeepFrozen(value: unknown, path = 'registry', seen = new Set<object>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, path);
  for (const [key, child] of Object.entries(value)) assertDeepFrozen(child, `${path}.${key}`, seen);
}

function withoutOption(argv: readonly string[], option: string, arity: 0 | 1): string[] {
  const retained: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === option) {
      if (arity === 1) index += 1;
      continue;
    }
    retained.push(argv[index]!);
  }
  return retained;
}

function withGrammarOption(
  command: CliCommand,
  option: string,
  value: string,
  whenOptionPresent: string | null = null,
): string[] {
  const specification = commandOptionSpec(command, option);
  assert.ok(specification && specification.arity === 1, `${command} ${option}`);
  if (command === 'case' && ['--manifest-entry', '--comparison-manifest-entry'].includes(option)) {
    const argv = ['case', 'compare', 'baseline.json', '--input', 'comparison.json', '--receipt-digest', 'a'.repeat(64)];
    if (option === '--comparison-manifest-entry') argv.push('--comparison-receipt-digest', 'b'.repeat(64));
    return [...argv, option, value];
  }
  let argv = withoutOption(MINIMUM_ARGUMENTS[command], option, 1);
  if (command === 'workflow-plan' && option === '--explain') argv = ['workflow-plan'];
  if (option === '--fail-on') argv = argv.filter((argument) => argument !== '--plan');
  if (option === '--manifest-entry' && !argv.includes('--manifest')) argv.push('--manifest', 'manifest.json');
  if (option === '--check-intended' && !argv.includes('--against-lookup')) argv.push('--against-lookup', 'later.json');
  if (option === '--require-intended' && !argv.includes('--against-lookup')) argv.push('--against-lookup', 'later.json', '--check-intended', 'mx');
  if (whenOptionPresent === '--deep') {
    argv = argv.filter((argument) => argument !== '--fast' && argument !== '--deep');
    argv.push('--deep');
  }
  argv.push(option, value);
  return argv;
}

function optionValue(command: CliCommand, option: string): string {
  const specification = commandOptionSpec(command, option);
  assert.ok(specification && specification.arity === 1, `${command} ${option}`);
  if (specification.values.length > 0) return specification.values[0]!;
  if (specification.valueKind === 'integer') return String(specification.integerRanges[0]!.minimum);
  if (specification.valueKind === 'file') return `${option.slice(2)}.json`;
  if (command === 'domain-feed' && option === '--select') return 'host:example.test';
  return option === '--configuration-digest' ? `sha256:${'a'.repeat(64)}` : 'fixture';
}

function minimumArguments(command: CliCommand): readonly string[] {
  const definition = commandDefinition(command);
  const argv: string[] = [command];
  for (const positional of definition.grammar.positionals) {
    for (let index = 0; index < positional.minimum; index += 1) {
      argv.push(positional.valueKind === 'enum'
        ? positional.values[0]!
        : positional.valueKind === 'file' ? `${positional.name}-${index + 1}.json` : 'fixture');
    }
  }
  const requiredOptions = definition.grammar.constraints
    .filter((constraint): constraint is Extract<CliGrammarConstraint, { kind: 'required' }> => constraint.kind === 'required')
    .flatMap((constraint) => constraint.options);
  for (const option of requiredOptions) {
    const specification = commandOptionSpec(command, option)!;
    argv.push(option, ...(specification.arity === 1 ? [optionValue(command, option)] : []));
  }
  // Recipe discovery is a purpose-specific mode: the mechanical grammar permits
  // either two positional values or one of these discovery options.
  if (command === 'workflow-plan') argv.push('--list');
  // Exercise the local mode without granting disclosure for a protocol session.
  if (command === 'mcp') argv.push('--preview');
  // The current SSLBL edition is one of two mutually exclusive options, which the grammar cannot require together.
  if (command === 'certificate-editions') argv.push('--source-cache', 'source-cache.json');
  // Case creation can omit a source; the minimal read operation cannot.
  if (command === 'case') argv.push('cases.json');
  return Object.freeze(argv);
}

const MINIMUM_ARGUMENTS = Object.freeze(Object.fromEntries(
  CLI_COMMANDS.map((command) => [command, minimumArguments(command)]),
)) as Readonly<Record<CliCommand, readonly string[]>>;

function ensureOption(argv: readonly string[], command: CliCommand, option: string, value?: string): string[] {
  const specification = commandOptionSpec(command, option);
  assert.ok(specification, `${command} ${option}`);
  const retained = withoutOption(argv, option, specification.arity);
  return specification.arity === 0
    ? [...retained, option]
    : [...retained, option, value ?? optionValue(command, option)];
}

function referencedConstraintOptions(constraint: CliGrammarConstraint): readonly string[] {
  if (constraint.kind === 'mutually_exclusive' || constraint.kind === 'required') return constraint.options;
  if (constraint.kind === 'excludes_all' || constraint.kind === 'value_excludes') {
    return [constraint.option, ...constraint.excludedOptions];
  }
  return [constraint.option, ...constraint.requiredOptions];
}

describe('canonical CLI command registry', () => {
  test('keeps one ordered, unique, deeply immutable exported command contract', () => {
    const assertCanonicalProjection = (definitions: readonly Readonly<{ command: string; order: number }>[]) => {
      if (new Set(definitions.map((definition) => definition.command)).size !== definitions.length
        || definitions.some((definition, order) => definition.order !== order)) {
        throw new TypeError('CLI command projection is duplicated or out of order.');
      }
    };
    assert.ok(CLI_COMMAND_REGISTRY.length > 0);
    assert.doesNotThrow(() => assertCanonicalProjection(CLI_COMMAND_REGISTRY));
    assert.throws(() => assertCanonicalProjection([
      ...CLI_COMMAND_REGISTRY,
      { ...CLI_COMMAND_REGISTRY[0]!, order: CLI_COMMAND_REGISTRY.length },
    ]), /duplicated or out of order/u);
    assert.deepEqual(CLI_COMMANDS, CLI_COMMAND_REGISTRY.map((definition) => definition.command));
    assert.equal(new Set(CLI_COMMANDS).size, CLI_COMMANDS.length);
    assertDeepFrozen(CLI_COMMAND_REGISTRY);
    assertDeepFrozen(INVESTIGATION_PLAN_RECIPES, 'investigationRecipes');
    for (const [order, definition] of CLI_COMMAND_REGISTRY.entries()) {
      assert.equal(definition.order, order);
      assert.equal(commandDefinition(definition.command), definition);
      assert.equal(isCliCommand(definition.command), true);
      assert.equal(definition.grammar.parserKey, definition.command);
    }
    assert.equal(isCliCommand('not-a-command'), false);

    const helpCommands = Object.values(HELP_COMMANDS_BY_GROUP).flat();
    assert.deepEqual(Object.keys(HELP_COMMANDS_BY_GROUP), [...CLI_HELP_GROUP_ORDER]);
    assert.equal(helpCommands.length, CLI_COMMANDS.length);
    assert.deepEqual([...helpCommands].sort(), [...CLI_COMMANDS].sort());
    assert.equal(new Set(helpCommands).size, CLI_COMMANDS.length);
    assert.equal(CLI_HELP_GROUP_ORDER.every((group) => HELP_COMMANDS_BY_GROUP[group].length > 0), true);
    assert.deepEqual(Object.keys(CLI_COMMAND_SEMANTICS), [...CLI_COMMANDS]);
    for (const definition of CLI_COMMAND_REGISTRY) {
      assert.equal(definition.help.group, CLI_COMMAND_SEMANTICS[definition.command].group);
    }
  });

  test('owns typed option grammar, bounded values, ranges, occurrences, and constraints', () => {
    for (const definition of CLI_COMMAND_REGISTRY) {
      const optionNames = definition.grammar.options.map((option) => option.option);
      assert.equal(new Set(optionNames).size, optionNames.length, definition.command);
      assert.deepEqual(optionNames, [
        ...definition.completion.commonOptions,
        ...definition.completion.options,
      ], definition.command);
      for (const option of definition.grammar.options) {
        assert.equal(commandOptionSpec(definition.command, option.option), option);
        assert.equal(option.arity, option.valueKind === 'flag' ? 0 : 1);
        assert.equal(typeof option.acceptsOptionLikeValue, 'boolean');
        assert.equal(option.values.length > 0, option.valueKind === 'enum' || option.valueKind === 'policy_list');
        assert.equal(option.integerRanges.length > 0, option.valueKind === 'integer');
        assert.equal(option.metaAction, option.option === '--help' ? 'help' : null);
        for (const range of option.integerRanges) {
          assert.equal(Number.isSafeInteger(range.minimum), true);
          assert.equal(Number.isSafeInteger(range.maximum), true);
          assert.ok(range.minimum >= 1 && range.maximum >= range.minimum);
          if (range.whenOptionPresent !== null) assert.equal(optionNames.includes(range.whenOptionPresent), true);
        }
      }
      assert.equal(commandPositionalSpecs(definition.command), definition.grammar.positionals);
      for (const positional of definition.grammar.positionals) {
        assert.ok(positional.minimum >= 0 && positional.maximum >= positional.minimum, definition.command);
        assert.equal(positional.values.length > 0, positional.valueKind === 'enum', `${definition.command} ${positional.name}`);
        if (positional.inputSource === 'argv_or_stdin') assert.equal(positional.minimum, 0, definition.command);
        for (const option of positional.requiredWhenOptions) {
          assert.equal(optionNames.includes(option), true, `${definition.command} ${positional.name} ${option}`);
        }
      }
      assert.deepEqual(definition.grammar.metaActions, ['help']);
      for (const constraint of definition.grammar.constraints) {
        for (const option of referencedConstraintOptions(constraint)) {
          assert.equal(optionNames.includes(option), true, `${definition.command} ${option}`);
        }
      }
    }

    assert.deepEqual(commandOptionSpec('bulk', '--concurrency')?.integerRanges, [
      { minimum: 1, maximum: 8, whenOptionPresent: null },
      { minimum: 1, maximum: 3, whenOptionPresent: '--deep' },
    ]);
    assert.deepEqual(commandOptionSpec('discover-scan', '--scan-limit')?.integerRanges, [
      { minimum: 1, maximum: 500, whenOptionPresent: null },
      { minimum: 1, maximum: 50, whenOptionPresent: '--deep' },
    ]);
    assert.deepEqual(commandOptionSpec('monitor-once', '--limit')?.integerRanges, [
      { minimum: 1, maximum: 20, whenOptionPresent: null },
    ]);
    assert.equal(commandOptionSpec('http', '--scenario'), null);
    assert.equal(commandOptionSpec('workflow-run', '--resume')?.valueKind, 'file');
    assert.equal(commandOptionSpec('workflow-run', '--select')?.valueKind, 'text');
    assert.equal(commandOptionSpec('workflow-run', '--select')?.occurrence, 'repeatable');
    assert.equal(commandOptionSpec('bulk', '--resume')?.valueKind, 'flag');
    assert.deepEqual(commandPositionalSpecs('manifest'), [
      { name: 'artefacts', valueKind: 'file', minimum: 1, maximum: MAX_INVESTIGATION_MANIFEST_ARTIFACTS, values: [], inputSource: 'argv', requiredWhenOptions: [] },
    ]);
    assert.deepEqual(commandPositionalSpecs('page-compare'), [
      { name: 'sources', valueKind: 'file', minimum: 2, maximum: 2, values: [], inputSource: 'argv', requiredWhenOptions: [] },
    ]);
    assert.deepEqual(commandPositionalSpecs('workflow-run'), [
      { name: 'recipe', valueKind: 'enum', minimum: 1, maximum: 1, values: RUNNABLE_INVESTIGATION_PLAN_RECIPES, inputSource: 'argv', requiredWhenOptions: [] },
      { name: 'subject', valueKind: 'text', minimum: 1, maximum: 1, values: [], inputSource: 'argv', requiredWhenOptions: [] },
    ]);
    assert.deepEqual(commandPositionalSpecs('workflow-plan'), [
      { name: 'recipe', valueKind: 'enum', minimum: 0, maximum: 1, values: INVESTIGATION_PLAN_RECIPES, inputSource: 'argv', requiredWhenOptions: [] },
      { name: 'subject', valueKind: 'text', minimum: 0, maximum: 1, values: [], inputSource: 'argv', requiredWhenOptions: [] },
    ]);
    assert.deepEqual(commandPositionalSpecs('lookup'), [
      { name: 'target', valueKind: 'text', minimum: 0, maximum: 1, values: [], inputSource: 'argv_or_stdin', requiredWhenOptions: ['--browse'] },
    ]);
    assert.deepEqual(CLI_META_ACTIONS, [
      { id: 'help', aliases: ['--help', '-h'], scope: 'root_or_command', precedence: 'before_command_grammar', bypassesOrdinaryRequirements: true, acceptsAdditionalArguments: false },
      { id: 'version', aliases: ['--version', '-V'], scope: 'root_only', precedence: 'before_command_grammar', bypassesOrdinaryRequirements: true, acceptsAdditionalArguments: false },
    ]);
    assert.equal(metaActionDefinition('help'), CLI_META_ACTIONS[0]);
    assert.equal(metaActionDefinition('version'), CLI_META_ACTIONS[1]);
    assertDeepFrozen(CLI_META_ACTIONS, 'metaActions');
    assert.deepEqual(
      CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
        .filter((option) => option.occurrence === 'idempotent')
        .map((option) => option.option))
        .filter((option, index, values) => values.indexOf(option) === index)
        .sort(),
      ['--human-reviewed', '--no-color', '--personal-data-reviewed', '--quiet', '--redactions-confirmed'],
    );
    assert.throws(
      () => parseCliArguments(['monitor-once', '--limit', '2', '--limit', '3']),
      /--limit may be supplied only once/u,
    );
    assert.throws(
      () => parseCliArguments(['monitor-once', '--concurrency', '2', '--concurrency', '3']),
      /--concurrency may be supplied only once/u,
    );
  });

  test('binds every command to one parser and its own minimal accepted action', () => {
    assert.deepEqual(Object.keys(CLI_PARSERS).sort(), [...CLI_COMMANDS].sort());
    assert.deepEqual(Object.keys(MINIMUM_ARGUMENTS), CLI_COMMANDS);
    for (const command of CLI_COMMANDS) {
      const parsed = parseCliArguments(MINIMUM_ARGUMENTS[command]);
      assert.equal(parsed.action, command, command);
    }
  });

  test('models stdin positional alternatives and pre-grammar meta actions exactly', () => {
    const stdinCommands = [
      'lookup', 'ct-search', 'discover', 'discover-scan', 'posture', 'http', 'tls', 'registry-support',
    ] as const;
    for (const command of stdinCommands) {
      assert.equal(parseCliArguments([command]).action, command);
      const [positional] = commandPositionalSpecs(command);
      assert.equal(positional?.minimum, 0, command);
      assert.equal(positional?.inputSource, 'argv_or_stdin', command);
    }
    assert.deepEqual(commandPositionalSpecs('lookup')[0]?.requiredWhenOptions, ['--browse']);
    assert.throws(
      () => parseCliArguments(['lookup', '--browse']),
      /requires a positional target/iu,
    );

    for (const command of CLI_COMMANDS) {
      assert.deepEqual(parseCliArguments([command, '--help']), { action: 'help', command });
      assert.deepEqual(parseCliArguments([command, '-h']), { action: 'help', command });
      for (const option of commandDefinition(command).grammar.options.filter((item) => item.scope === 'command')) {
        const optionArguments = option.arity === 0 ? [option.option] : [option.option, optionValue(command, option.option)];
        assert.throws(
          () => parseCliArguments([command, '--help', ...optionArguments]),
          /Help accepts only an optional command name/u,
          `${command} help with ${option.option}`,
        );
      }
    }
    assert.deepEqual(parseCliArguments(['example.test', '--help']), { action: 'help', command: 'lookup' });
    assert.deepEqual(parseCliArguments(['example.test', '-h']), { action: 'help', command: 'lookup' });
    assert.deepEqual(parseCliArguments(['--help']), { action: 'help' });
    assert.deepEqual(parseCliArguments(['-h']), { action: 'help' });
    assert.deepEqual(parseCliArguments(['--version']), { action: 'version' });
    assert.deepEqual(parseCliArguments(['-V']), { action: 'version' });

    for (const alias of metaActionDefinition('help').aliases) {
      assert.equal(cliMetaActionForInvocation(['lookup', alias])?.id, 'help');
      assert.throws(
        () => parseCliArguments(['lookup', alias, '--output', 'help.txt']),
        /Help accepts only an optional command name/u,
      );
      assert.throws(
        () => parseCliArguments(['example.test', alias, '--palette', 'dark']),
        /Help accepts only an optional command name/u,
      );
    }
    for (const alias of metaActionDefinition('version').aliases) {
      assert.equal(cliMetaActionForInvocation([alias])?.id, 'version');
      assert.throws(
        () => parseCliArguments([alias, '--output', 'version.txt', '--force']),
        /does not accept other arguments/u,
      );
    }

    for (const relativePath of [CLI_SOURCE_EXECUTABLE, 'cli/completion.mts']) {
      const source = readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
      assert.doesNotMatch(source, /['"`]--(?:help|version)['"`]|['"`]-[hV]['"`]/u, relativePath);
    }
  });

  test('serves the registered help directly without taking over other invocations', () => {
    for (const alias of metaActionDefinition('help').aliases) {
      assert.equal(staticCliHelp([alias]), HELP);
      for (const command of CLI_COMMANDS) {
        assert.equal(staticCliHelp([command, alias]), commandHelp(command), `${command} ${alias}`);
      }
    }
    assert.equal(staticCliHelp(['example.test', '--help']), null);
    assert.equal(staticCliHelp(['lookup', '--help', '--palette', 'dark']), null);
    assert.equal(staticCliHelp(['verify-artifact', '--', '--help']), null);
    assert.equal(staticCliHelp(['verify-artifact', '--', '--profile']), null);
  });

  test('treats every argument after the option separator as a literal positional value', () => {
    for (const source of ['--help', '-h', '--config', '--profile', '--', '-evidence.json']) {
      const action = parseCliArguments(['verify-artifact', '--json', '--', source]);
      assert.equal(action.action, 'verify-artifact');
      if (action.action !== 'verify-artifact') throw new Error('Expected artifact verification.');
      assert.equal(action.source, source);
      assert.equal(action.output, 'json');
      assert.equal(cliMetaActionForInvocation(['verify-artifact', '--', source]), null);
    }
    assert.equal(cliMetaActionForInvocation(['lookup', '--observer', '--help']), null);
    assert.throws(() => parseCliArguments(['lookup', '--observer', '--help', '--plan', 'example.test']), /--observer requires/u);
    assert.throws(() => parseCliArguments(['verify-artifact', '--output', '--', '-evidence.json']), /requires one bounded file path/u);
    assert.equal(cliInvocationNetworkEffect('lookup', ['--', '--plan']), 'network');
    assert.equal(cliInvocationNetworkEffect('doctor', ['--', '--network']), 'offline');
    assert.equal(cliInvocationNetworkEffect('workflow-run', ['--', '--approve-network']), 'offline');
    assert.equal(cliInvocationNetworkEffect('lookup', ['--observer', '--plan']), 'network');
  });

  test('binds every declared option constraint to parser rejection', () => {
    for (const definition of CLI_COMMAND_REGISTRY) {
      const command = definition.command;
      for (const constraint of definition.grammar.constraints) {
        if (constraint.kind === 'required') {
          for (const required of constraint.options) {
            const specification = commandOptionSpec(command, required)!;
            assert.throws(
              () => parseCliArguments(withoutOption(MINIMUM_ARGUMENTS[command], required, specification.arity)),
              CliUsageError,
              `${command} requires ${required}`,
            );
          }
          continue;
        }
        if (constraint.kind === 'mutually_exclusive') {
          for (let leftIndex = 0; leftIndex < constraint.options.length; leftIndex += 1) {
            for (let rightIndex = leftIndex + 1; rightIndex < constraint.options.length; rightIndex += 1) {
              const left = constraint.options[leftIndex]!;
              const right = constraint.options[rightIndex]!;
              let argv = ensureOption(MINIMUM_ARGUMENTS[command], command, left);
              argv = ensureOption(argv, command, right);
              assert.throws(() => parseCliArguments(argv), CliUsageError, `${command} ${left} ${right}`);
            }
          }
          continue;
        }
        if (constraint.kind === 'excludes_all') {
          for (const excluded of constraint.excludedOptions) {
            let argv = ensureOption(MINIMUM_ARGUMENTS[command], command, constraint.option);
            argv = ensureOption(argv, command, excluded);
            assert.throws(() => parseCliArguments(argv), CliUsageError, `${command} ${constraint.option} ${excluded}`);
          }
          continue;
        }
        if (constraint.kind === 'value_excludes') {
          for (const excluded of constraint.excludedOptions) {
            let argv = ensureOption(MINIMUM_ARGUMENTS[command], command, constraint.option, constraint.value);
            argv = ensureOption(argv, command, excluded);
            assert.throws(() => parseCliArguments(argv), CliUsageError, `${command} ${constraint.option}=${constraint.value} ${excluded}`);
          }
          continue;
        }
        const requiredOptions = constraint.requiredOptions;
        let argv = ensureOption(MINIMUM_ARGUMENTS[command], command, constraint.option);
        for (const required of requiredOptions) {
          const specification = commandOptionSpec(command, required)!;
          argv = withoutOption(argv, required, specification.arity);
        }
        assert.throws(
          () => parseCliArguments(argv),
          CliUsageError,
          `${command} ${constraint.option} requires ${requiredOptions.join(' or ')}`,
        );
      }
    }
  });

  test('binds every declared enum, policy, and integer boundary to parser behaviour', () => {
    for (const definition of CLI_COMMAND_REGISTRY) {
      for (const option of definition.grammar.options) {
        if (option.valueKind === 'enum' || option.valueKind === 'policy_list') {
          for (const value of option.values) {
            assert.equal(
              parseCliArguments(withGrammarOption(definition.command, option.option, value)).action,
              definition.command,
              `${definition.command} ${option.option} ${value}`,
            );
          }
          assert.throws(
            () => parseCliArguments(withGrammarOption(definition.command, option.option, 'unsupported-value')),
            CliUsageError,
            `${definition.command} ${option.option}`,
          );
        }
        if (option.valueKind === 'integer') {
          for (const range of option.integerRanges) {
            for (const value of [range.minimum, range.maximum]) {
              assert.equal(
                parseCliArguments(withGrammarOption(
                  definition.command,
                  option.option,
                  String(value),
                  range.whenOptionPresent,
                )).action,
                definition.command,
                `${definition.command} ${option.option} ${value}`,
              );
            }
            assert.throws(() => parseCliArguments(withGrammarOption(
              definition.command,
              option.option,
              String(range.maximum + 1),
              range.whenOptionPresent,
            )), CliUsageError, `${definition.command} ${option.option} upper bound`);
          }
          assert.throws(() => parseCliArguments(withGrammarOption(
            definition.command,
            option.option,
            '0',
          )), CliUsageError, `${definition.command} ${option.option} lower bound`);
        }
      }
    }
  });

  test('records exact handler and network ownership without widening catalogue v1', () => {
    const owners = Object.fromEntries(CLI_COMMAND_REGISTRY.map((definition) => [
      definition.command,
      definition.execution.handlerOwner,
    ])) as Record<CliCommand, CliHandlerOwner>;
    assert.deepEqual(Object.entries(owners).filter(([, owner]) => owner === 'lookup').map(([command]) => command), ['lookup']);
    assert.deepEqual(Object.entries(owners).filter(([, owner]) => owner === 'bulk').map(([command]) => command), ['bulk']);
    assert.deepEqual(Object.entries(owners).filter(([, owner]) => owner === 'discovery').map(([command]) => command), ['discover']);
    assert.deepEqual(Object.entries(owners).filter(([, owner]) => owner === 'discovery_scan').map(([command]) => command), ['discover-scan']);
    assert.deepEqual(Object.entries(owners).filter(([, owner]) => owner === 'evidence').map(([command]) => command), ['inspect-archive', 'sign-artifact', 'verify-signature']);
    assert.deepEqual(Object.entries(owners).filter(([, owner]) => owner === 'network').map(([command]) => command), ['ct-search', 'posture', 'resolver-compare', 'peeringdb-context', 'archive-history', 'http', 'tls', 'dnssec-validate', 'mail-transport']);
    assert.deepEqual(
      INLINE_CLI_COMMANDS,
      CLI_COMMAND_REGISTRY.filter((definition) => definition.execution.handlerOwner === 'inline')
        .map((definition) => definition.command),
    );
    const familyCommands = FAMILY_COMMANDS.flatMap(({ commands }) => commands);
    assert.equal(new Set(familyCommands).size, familyCommands.length);
    assert.deepEqual([...familyCommands].sort(), [...INLINE_CLI_COMMANDS].sort());
    assert.deepEqual(FAMILY_COMMANDS.map(({ family }) => family), [
      'support', 'review', 'assurance', 'workflow', 'history',
    ]);
    const inlineHandlerMaps = {
      support: SUPPORT_COMMAND_HANDLERS,
      review: REVIEW_COMMAND_HANDLERS,
      assurance: ASSURANCE_COMMAND_HANDLERS,
      workflow: WORKFLOW_COMMAND_HANDLERS,
      history: HISTORY_COMMAND_HANDLERS,
    } as const;
    for (const { family, commands } of FAMILY_COMMANDS) {
      assert.deepEqual(Object.keys(inlineHandlerMaps[family]).sort(), [...commands].sort(), `${family} handler ownership`);
      assert.equal(Object.isFrozen(inlineHandlerMaps[family]), true, `${family} handler map`);
    }
    assert.deepEqual(
      Object.keys(EVIDENCE_COMMAND_HANDLERS),
      CLI_COMMAND_REGISTRY
        .filter((definition) => definition.execution.handlerOwner === 'evidence')
        .map((definition) => definition.command),
    );
    assert.equal(Object.isFrozen(EVIDENCE_COMMAND_HANDLERS), true);

    const effects = Object.fromEntries(CLI_COMMAND_REGISTRY.map((definition) => [
      definition.command,
      definition.execution.networkEffect,
    ])) as Record<CliCommand, CliNetworkEffect>;
    assert.deepEqual(Object.entries(effects).filter(([, effect]) => effect === 'conditional_network').map(([command]) => command), [
      'doctor', 'lookup', 'bulk', 'discover-scan', 'monitor-tick', 'workflow-run',
    ]);
    assert.deepEqual(Object.entries(effects).filter(([, effect]) => effect === 'always_network').map(([command]) => command), [
      'sources', 'ct-search', 'posture', 'resolver-compare', 'peeringdb-context', 'archive-history', 'http', 'tls', 'dnssec-validate', 'mail-transport', 'monitor-once',
    ]);

    const catalogue = buildCliCommandCatalogue({
      commands: CLI_COMMANDS,
      details: COMMAND_DETAILS,
      collections: COMMAND_COLLECTION,
      usage: COMMAND_USAGE,
      packageVersion: '1.47.4',
    });
    assert.deepEqual(catalogue.commands.map((entry) => entry.command), CLI_COMMANDS);
    for (const entry of catalogue.commands) {
      assert.deepEqual(Object.keys(entry).sort(), [
        'boundary', 'collection', 'command', 'description', 'example', 'usage',
      ]);
      assert.equal(Object.hasOwn(entry, 'grammar'), false);
      assert.equal(Object.hasOwn(entry, 'execution'), false);
    }
  });

  test('dispatches typed command families and rejects impossible runtime actions', async () => {
    type TestArguments =
      | Readonly<{ action: 'increment'; value: number }>
      | Readonly<{ action: 'label'; value: string }>;
    const handlers = Object.freeze({
      increment: async (args: Extract<TestArguments, { action: 'increment' }>, amount: number) => args.value + amount,
      label: async (args: Extract<TestArguments, { action: 'label' }>, amount: number) => args.value.length + amount,
    } satisfies DiscriminatedCommandHandlerMap<TestArguments, [number], number>);

    assert.equal(await runDiscriminatedCommandHandler<TestArguments, [number], number>(
      handlers,
      { action: 'increment', value: 2 },
      3,
    ), 5);
    assert.equal(await runDiscriminatedCommandHandler<TestArguments, [number], number>(
      handlers,
      { action: 'label', value: 'test' },
      1,
    ), 5);
    assert.throws(
      () => runDiscriminatedCommandHandler<TestArguments, [number], number>(
        handlers,
        { action: 'missing', value: 0 } as unknown as TestArguments,
        0,
      ),
      /No command handler is registered for missing/u,
    );
  });

  test('selects the canonical catalogue with deterministic intersection filters', () => {
    const defaults = selectCliCommands(CLI_COMMAND_REGISTRY, { common: false, group: null, mode: null });
    assert.deepEqual(defaults, CLI_COMMANDS);
    // Representative positive and negative controls exercise intersection and
    // ordering without making every new command update a second inventory.
    const selectionCases = CLI_COMMAND_REGISTRY.filter(definition =>
      ['lookup', 'discover', 'review-evidence', 'case', 'case-pack', 'export', 'doctor'].includes(definition.command));
    const filtered = selectCliCommands(selectionCases, {
      common: true,
      group: 'respond',
      mode: 'offline',
    });
    assert.deepEqual(filtered, ['case', 'case-pack', 'export']);
    assert.deepEqual(selectCliCommands(selectionCases, {
      common: true,
      group: 'investigate',
      mode: 'offline',
    }), ['discover', 'review-evidence']);
    assert.ok(CLI_COMMAND_REGISTRY.every((definition) => (
      definition.documentation.inputLimits.length > 0
      && definition.documentation.outputLimits.length > 0
      && definition.documentation.outputFormats.length > 0
    )));
    assert.deepEqual(
      CLI_COMMAND_REGISTRY
        .filter((definition) => definition.documentation.supportedSchemaIdentifiers.length === 0)
        .map((definition) => definition.command),
      ['completion', 'manual', 'peeringdb-context', 'registry-scaffold', 'mcp'],
    );
  });

  test('keeps fixed workflow steps aligned with invocation-level network effects', () => {
    assert.deepEqual(RUNNABLE_INVESTIGATION_PLAN_RECIPES, INVESTIGATION_PLAN_RECIPES);
    for (const recipe of INVESTIGATION_PLAN_RECIPES) {
      const subject = recipe === 'lookalike-review' ? 'Example Brand' : 'example.test';
      const plan = buildInvestigationPlan(recipe, subject, '2026-08-16T00:00:00.000Z');
      for (const step of plan.steps) {
        assert.equal(
          step.mode,
          cliInvocationNetworkEffect(step.command, step.arguments),
          `${recipe}:${step.id}`,
        );
      }
    }
    assert.equal(cliInvocationNetworkEffect('doctor', []), 'offline');
    assert.equal(cliInvocationNetworkEffect('doctor', ['--network']), 'network');
    assert.equal(cliInvocationNetworkEffect('lookup', ['example.test', '--plan']), 'offline');
    assert.equal(cliInvocationNetworkEffect('lookup', ['example.test']), 'network');
    assert.equal(cliInvocationNetworkEffect('workflow-run', ['domain-triage', 'example.test']), 'offline');
    assert.equal(cliInvocationNetworkEffect('workflow-run', ['domain-triage', 'example.test', '--approve-network']), 'network');
    assert.equal(cliInvocationNetworkEffect('doctor', ['--profile', '--network']), 'offline');
    assert.equal(cliInvocationNetworkEffect('lookup', ['example.test', '--observer', '--plan']), 'network');
    assert.equal(cliInvocationNetworkEffect('bulk', ['--checkpoint', '--plan']), 'network');
    assert.equal(cliInvocationNetworkEffect('discover-scan', ['example.test', '--tlds', '--plan']), 'network');
    assert.equal(cliInvocationNetworkEffect('workflow-run', ['domain-triage', 'example.test', '--resume', '--approve-network']), 'offline');
    const valuedPlan = parseCliArguments(['discover-scan', 'example.test', '--tlds', '--plan']);
    assert.equal(valuedPlan.action, 'discover-scan');
    if (valuedPlan.action === 'discover-scan') assert.equal(valuedPlan.plan, false);
  });

  test('projects every command option into focused help, manual, and completion', () => {
    const manual = buildCliManual({
      commands: CLI_COMMANDS,
      details: COMMAND_DETAILS,
      collections: COMMAND_COLLECTION,
      usage: COMMAND_USAGE,
      version: '1.47.4',
    });
    const completions = (['bash', 'zsh', 'fish', 'powershell'] as const).map(buildShellCompletion);
    for (const definition of CLI_COMMAND_REGISTRY) {
      assert.match(HELP, new RegExp(`^  ${definition.command}\\s`, 'mu'), definition.command);
      assert.match(manual, new RegExp(`^\\.SS ${definition.command.replaceAll('-', '\\\\-')}$`, 'mu'), definition.command);
      for (const option of definition.completion.options) {
        assert.equal(definition.reference.usage.includes(option), true, `${definition.command} ${option}`);
        for (const completion of completions) {
          const rendered = option.startsWith('--') && completion.startsWith('# WHOISleuth fish')
            ? `-l ${option.slice(2)}`
            : option;
          assert.equal(completion.includes(rendered), true, `${definition.command} ${option}`);
        }
      }
    }
  });

  test('keeps completion values exact for bootstrap, workflow, policy, and concurrency modes', () => {
    const bash = buildShellCompletion('bash');
    const zsh = buildShellCompletion('zsh');
    const fish = buildShellCompletion('fish');
    const powershell = buildShellCompletion('powershell');
    const fileWordCases = [
      [['whoisleuth', 'verify-artifact', ''], true],
      [['whoisleuth', 'verify-artifact', '--json', ''], true],
      [['whoisleuth', 'verify-artifact', 'package.json', ''], false],
      [['whoisleuth', 'verify-artifact', '--deep', ''], false],
      [['whoisleuth', 'page-compare', 'package.json', ''], true],
      [['whoisleuth', 'page-compare', 'package.json', 'package-lock.json', ''], false],
    ] as const;
    const forbiddenBashCases = [
      [['whoisleuth', 'http', '--scenario', ''], ['registered', 'not_found', 'inconclusive']],
      [['whoisleuth', 'http', '--concurrency', ''], ['1', '2', '3', '4', '5', '6', '7', '8']],
      [['whoisleuth', 'http', '--private-key-file', ''], ['package.json']],
    ] as const;
    const bashWordCases: readonly (readonly string[])[] = [
      ['whoisleuth', 'monitor-once', '--concurrency', ''],
      ['whoisleuth', 'bulk', '--deep', '--concurrency', ''],
      ['whoisleuth', 'bulk', '--fast', '--concurrency', ''],
      ['whoisleuth', 'discover-scan', 'example.test', '--deep', '--scan-limit', ''],
      ['whoisleuth', 'discover-scan', 'example.test', '--tlds', '--deep', '--scan-limit', ''],
      ['whoisleuth', 'discover-scan', 'example.test', '--chunk-size', ''],
      ['whoisleuth', 'monitor-once', '--limit', ''],
      ['whoisleuth', 'workflow-run', ''],
      ['whoisleuth', 'completion', '--'],
      ['whoisleuth', 'workflow-plan', '--'],
      ['whoisleuth', 'verify-artifact', '--manifest-entry', ''],
      ['whoisleuth', 'lookup', 'example.test', '--fail-on', ''],
      ['whoisleuth', 'monitor-once', '--fail-on', ''],
      ...forbiddenBashCases.map(([words]) => words),
      ...fileWordCases.map(([words]) => words),
    ];
    const zshWordCases: readonly (readonly string[])[] = [
      ...fileWordCases.map(([words]) => words),
      ['whoisleuth', 'discover-scan', 'example.test', '--deep', '--scan-limit', ''],
      ['whoisleuth', 'discover-scan', 'example.test', '--tlds', '--deep', '--scan-limit', ''],
      ['whoisleuth', 'completion', '--'],
      ['whoisleuth', 'workflow-run', '--'],
    ];
    const powershellCountCases = [
      ['whoisleuth discover-scan example.test --scan-limit ', 500, '500'],
      ['whoisleuth discover-scan example.test --deep --scan-limit ', 50, '50'],
      ['whoisleuth discover-scan example.test --tlds --deep --scan-limit ', 500, '500'],
      ['whoisleuth discover-scan example.test --chunk-size ', 100, '100'],
      ['whoisleuth monitor-once --limit ', 20, '20'],
    ] as const;
    const powershellFileCases = [
      ['whoisleuth verify-artifact ', true],
      ['whoisleuth verify-artifact --json ', true],
      ['whoisleuth verify-artifact package.json ', false],
      ['whoisleuth verify-artifact --deep ', false],
      ['whoisleuth page-compare package.json ', true],
      ['whoisleuth page-compare package.json package-lock.json ', false],
    ] as const;
    const powershellRejectedCases = [
      'whoisleuth verify-artifact package.json p',
      'whoisleuth verify-artifact --deep p',
      'whoisleuth http example.test p',
    ] as const;
    const powershellLines: readonly string[] = [
      ...powershellCountCases.map(([line]) => line),
      'whoisleuth lookup example.test --observer ',
      'whoisleuth completion --palette ',
      'whoisleuth completion --',
      'whoisleuth workflow-plan --',
      "whoisleuth 'example.test' --de",
      'whoisleuth ',
      'whoisleuth not-a-command ',
      'whoisleuth not-a-command -',
      ...powershellFileCases.map(([line]) => line),
      ...powershellRejectedCases,
    ];
    const bashCandidates = prepareBashCompletionBatch(bash, bashWordCases, REPOSITORY_ROOT);
    const zshCandidates = prepareZshCompletionBatch(zsh, zshWordCases, REPOSITORY_ROOT);
    const powershellCandidates = preparePowerShellCompletionBatch(powershell, powershellLines, REPOSITORY_ROOT);
    for (const script of [bash, zsh, fish, powershell]) {
      assert.match(script, /workflow-run/u);
      for (const recipe of RUNNABLE_INVESTIGATION_PLAN_RECIPES) {
        assert.match(script, new RegExp(recipe, 'u'));
      }
      for (const policy of ['source-failure', 'inconclusive', 'danger', 'material-drift']) {
        assert.match(script, new RegExp(policy, 'u'));
      }
      assert.match(script, /artifact-1[\s\S]*artifact-16/u);
      assert.match(script, /(?:--help|-l help)/u);
      assert.match(script, /(?:-h|-s h)/u);
      assert.match(script, /(?:--version|-l version)/u);
      assert.match(script, /(?:-V|-s V)/u);
    }

    const bashScaffold = bash.match(/^\s*registry-scaffold\) options="([^"]*)"/mu)?.[1] ?? '';
    const zshScaffold = zsh.match(/^\s*registry-scaffold\) options=\(([^)]*)\)/mu)?.[1] ?? '';
    const powershellScaffold = powershell.match(/^\s*'registry-scaffold' = @\(([^)]*)\)/mu)?.[1] ?? '';
    for (const options of [bashScaffold, zshScaffold, powershellScaffold]) {
      assert.doesNotMatch(options, /--config/u);
      assert.equal((options.match(/--profile/gu) || []).length, 1);
    }

    assert.deepEqual(bashCandidates(['whoisleuth', 'monitor-once', '--concurrency', '']), ['1', '2', '3']);
    assert.deepEqual(bashCandidates(['whoisleuth', 'bulk', '--deep', '--concurrency', '']), ['1', '2', '3']);
    assert.deepEqual(bashCandidates(['whoisleuth', 'bulk', '--fast', '--concurrency', '']), ['1', '2', '3', '4', '5', '6', '7', '8']);
    assert.deepEqual(bashCandidates(['whoisleuth', 'discover-scan', 'example.test', '--deep', '--scan-limit', '']).length, 50);
    assert.deepEqual(bashCandidates(['whoisleuth', 'discover-scan', 'example.test', '--tlds', '--deep', '--scan-limit', '']).length, 500);
    assert.deepEqual(bashCandidates(['whoisleuth', 'discover-scan', 'example.test', '--chunk-size', '']).length, 100);
    assert.deepEqual(bashCandidates(['whoisleuth', 'monitor-once', '--limit', '']).length, 20);
    assert.deepEqual(bashCandidates(['whoisleuth', 'workflow-run', '']), RUNNABLE_INVESTIGATION_PLAN_RECIPES);
    assert.ok(bashCandidates(['whoisleuth', 'completion', '--']).includes('--help'));
    assert.ok(bashCandidates(['whoisleuth', 'workflow-plan', '--']).includes('--json'));
    assert.deepEqual(bashCandidates(['whoisleuth', 'verify-artifact', '--manifest-entry', '']), commandOptionSpec('verify-artifact', '--manifest-entry')!.values);
    assert.deepEqual(bashCandidates(['whoisleuth', 'lookup', 'example.test', '--fail-on', '']), [
      'source-failure', 'inconclusive', 'danger',
    ]);
    assert.deepEqual(bashCandidates(['whoisleuth', 'monitor-once', '--fail-on', '']), [
      'source-failure', 'inconclusive', 'material-drift',
    ]);
    for (const [words, forbidden] of forbiddenBashCases) {
      const candidates = bashCandidates(words);
      for (const value of forbidden) assert.equal(candidates.some((candidate) => candidate.endsWith(value)), false, `${words.join(' ')} ${value}`);
    }

    for (const [words, offersFiles] of fileWordCases) {
      assert.equal(
        bashCandidates(words).some((candidate) => candidate.endsWith('package.json')),
        offersFiles,
        words.join(' '),
      );
    }

    for (const [words, offersFiles] of fileWordCases) {
      assert.equal(zshCandidates(words).includes('__FILES__'), offersFiles, words.join(' '));
    }
    assert.equal(zshCandidates(['whoisleuth', 'discover-scan', 'example.test', '--deep', '--scan-limit', '']).length, 50);
    assert.equal(zshCandidates(['whoisleuth', 'discover-scan', 'example.test', '--tlds', '--deep', '--scan-limit', '']).length, 500);
    assert.ok(zshCandidates(['whoisleuth', 'completion', '--']).includes('--help'));
    assert.ok(zshCandidates(['whoisleuth', 'workflow-run', '--']).includes('--json'));

    for (const [line, expectedLength, finalValue] of powershellCountCases) {
      const candidates = powershellCandidates(line);
      assert.equal(candidates.length, expectedLength, line);
      assert.equal(candidates.at(-1), finalValue, line);
    }
    assert.deepEqual(powershellCandidates('whoisleuth lookup example.test --observer '), []);
    assert.deepEqual(powershellCandidates('whoisleuth completion --palette '), ['auto', 'light', 'dark']);
    assert.ok(powershellCandidates('whoisleuth completion --').includes('--help'));
    assert.ok(powershellCandidates('whoisleuth workflow-plan --').includes('--json'));
    assert.deepEqual(powershellCandidates("whoisleuth 'example.test' --de"), ['--deep']);
    assert.ok(powershellCandidates('whoisleuth ').includes('--version'));
    assert.deepEqual(powershellCandidates('whoisleuth not-a-command '), ['--help', '-h']);
    assert.deepEqual(powershellCandidates('whoisleuth not-a-command -'), ['--help', '-h']);
    for (const [line, offersFiles] of powershellFileCases) {
      assert.equal(
        powershellCandidates(line).some((candidate) => /[/\\]package\.json'?$/u.test(candidate)),
        offersFiles,
        line,
      );
    }
    for (const line of powershellRejectedCases) {
      assert.deepEqual(powershellCandidates(line), [], line);
    }

    for (const value of ['source-failure', 'inconclusive', 'danger']) {
      assert.equal(parseCliArguments(['lookup', 'example.test', '--fail-on', value]).action, 'lookup');
    }
    assert.throws(
      () => parseCliArguments(['lookup', 'example.test', '--fail-on', 'material-drift']),
      /for lookup supports/iu,
    );
    for (const value of ['artifact-1', 'artifact-16']) {
      assert.equal(parseCliArguments(['verify-artifact', '--manifest', 'manifest.json', '--manifest-entry', value]).action, 'verify-artifact');
    }
  });

  test('documents the scaffold bootstrap exception in the reference and installed help', () => {
    const reference = readFileSync(new URL('../docs/cli-reference.md', import.meta.url), 'utf8');
    for (const source of [reference, HELP]) {
      assert.match(source, /registry-scaffold[\s\S]*--profile[\s\S]*--config/iu);
    }
    for (const guide of [
      readFileSync(new URL('../docs/cli.md', import.meta.url), 'utf8'),
      readFileSync(new URL('../packages/cli/README.md', import.meta.url), 'utf8'),
    ]) {
      assert.match(guide, /cli-reference\.md/u);
    }
  });

  test('derives workspace archive help from the canonical current and public versions', () => {
    const help = commandHelp('inspect-archive');
    const legacyVersions = SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.filter((version) => version !== WORKSPACE_ARCHIVE_VERSION);
    assert.match(help, new RegExp(`current version-${WORKSPACE_ARCHIVE_VERSION}`, 'u'));
    for (const version of legacyVersions) {
      assert.match(help, new RegExp(`(?:version-|v)${version}\\b`, 'u'));
      assert.doesNotMatch(help, new RegExp(`current version-${version}(?:\\D|$)`, 'u'));
    }
    assert.match(help, new RegExp(`archive v${WORKSPACE_ARCHIVE_VERSION}.*exact ${legacyVersions.map((version) => `v${version}`).join(' and ')} compatibility`, 'su'));
  });

  test('keeps public CLI exit-status guidance aligned with executable ownership', () => {
    const executableCodes = [...Object.values(EXIT_CODES), 143].sort((left, right) => left - right);
    assert.deepEqual(CLI_PUBLIC_GUIDANCE.exitCodes.map((item) => item.code), executableCodes);
  });
});
