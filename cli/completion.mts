import {
  CLI_COMMAND_REGISTRY,
  CLI_COMMANDS,
  COMMAND_DESCRIPTIONS,
  FILE_POSITIONAL_COMMANDS,
  commandOptionSpec,
  commandDefinition,
  commandPositionalSpecs,
  metaActionDefinition,
  type CliCommand,
  type CompletionShell,
} from './command-reference.mts';

// Emergency bound for one static script; input and execution bounds are independent.
const MAX_CLI_COMPLETION_BYTES = 1024 * 1024;
const HELP_META_ACTION = metaActionDefinition('help');
const VERSION_META_ACTION = metaActionDefinition('version');
const COMMAND_META_ALIASES = Object.freeze([...HELP_META_ACTION.aliases]);
const ROOT_META_ALIASES = Object.freeze([
  ...HELP_META_ACTION.aliases,
  ...VERSION_META_ACTION.aliases,
]);

function longMetaAlias(action: typeof HELP_META_ACTION): string {
  const alias = action.aliases.find((candidate) => candidate.startsWith('--'));
  if (!alias) throw new Error(`Missing long CLI meta-action alias for ${action.id}.`);
  return alias;
}

function shortMetaAlias(action: typeof HELP_META_ACTION): string {
  const alias = action.aliases.find((candidate) => /^-[^-]$/u.test(candidate));
  if (!alias) throw new Error(`Missing short CLI meta-action alias for ${action.id}.`);
  return alias;
}

const HELP_LONG_ALIAS = longMetaAlias(HELP_META_ACTION);
const HELP_SHORT_ALIAS = shortMetaAlias(HELP_META_ACTION);

function optionNames(command: CliCommand): readonly string[] {
  const definition = commandDefinition(command);
  return Object.freeze([...new Set([
    ...definition.grammar.options.map((option) => option.option),
    ...definition.grammar.metaActions.flatMap((id) => metaActionDefinition(id).aliases),
  ])]);
}

function optionNamesByKind(command: CliCommand, kinds: readonly string[]): readonly string[] {
  return commandDefinition(command).grammar.options
    .filter((option) => kinds.includes(option.valueKind))
    .map((option) => option.option);
}

function positionalValues(command: CliCommand, oneBasedIndex: number): readonly string[] {
  let offset = 0;
  for (const specification of commandPositionalSpecs(command)) {
    if (oneBasedIndex > offset && oneBasedIndex <= offset + specification.maximum) {
      return specification.values;
    }
    offset += specification.maximum;
  }
  return Object.freeze([]);
}

function maximumFilePositionals(command: CliCommand): number {
  const positionals = commandPositionalSpecs(command);
  return positionals.length > 0 && positionals.every((specification) => specification.valueKind === 'file')
    ? positionals.reduce((total, specification) => total + specification.maximum, 0)
    : 0;
}

function positionalEnumValues(command: CliCommand): readonly string[] {
  return positionalValues(command, 1);
}

const VALUE_OPTION_DEFINITIONS = Object.freeze(CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
  .filter((option) => option.values.length > 0)
  .map((option) => Object.freeze({ command: definition.command, option: option.option, values: option.values }))));
const COMMAND_SPECIFIC_VALUE_OPTION_NAMES = new Set(VALUE_OPTION_DEFINITIONS
  .filter((entry, _index, entries) => new Set(entries
    .filter((candidate) => candidate.option === entry.option)
    .map((candidate) => JSON.stringify(candidate.values))).size > 1)
  .map((entry) => entry.option));
const VALUE_OPTIONS = Object.freeze(Object.fromEntries(VALUE_OPTION_DEFINITIONS
  .filter((entry) => !COMMAND_SPECIFIC_VALUE_OPTION_NAMES.has(entry.option))
  .map((entry) => [entry.option, entry.values]))) as Readonly<Record<string, readonly string[]>>;
const VALUE_OPTIONS_BY_COMMAND = Object.freeze(Object.fromEntries(VALUE_OPTION_DEFINITIONS
  .filter((entry) => COMMAND_SPECIFIC_VALUE_OPTION_NAMES.has(entry.option))
  .map((entry) => [`${entry.command}:${entry.option}`, entry.values]))) as Readonly<Record<string, readonly string[]>>;
const commandValueOptionGroups = new Map<string, { option: string; values: readonly string[]; commands: CliCommand[] }>();
for (const entry of VALUE_OPTION_DEFINITIONS.filter((candidate) => COMMAND_SPECIFIC_VALUE_OPTION_NAMES.has(candidate.option))) {
  const key = `${entry.option}\u0000${JSON.stringify(entry.values)}`;
  const group = commandValueOptionGroups.get(key) ?? { option: entry.option, values: entry.values, commands: [] };
  group.commands.push(entry.command);
  commandValueOptionGroups.set(key, group);
}
const COMMAND_VALUE_OPTION_GROUPS = Object.freeze([...commandValueOptionGroups.values()].map((group) => Object.freeze({
  option: group.option,
  values: group.values,
  commands: Object.freeze([...group.commands]),
})));

function integerValues(command: CliCommand, option: string, whenOptionPresent: string | null): readonly string[] {
  const range = commandOptionSpec(command, option)?.integerRanges
    .find((candidate) => candidate.whenOptionPresent === whenOptionPresent);
  if (!range) throw new Error(`Missing completion range for ${command} ${option}.`);
  return Object.freeze(Array.from(
    { length: range.maximum - range.minimum + 1 },
    (_, index) => String(range.minimum + index),
  ));
}

function commandOptions(command: CliCommand): string {
  return optionNames(command).join(' ');
}

function commandOptionPatterns(kinds: readonly string[]): string {
  return CLI_COMMANDS.flatMap((command) => optionNamesByKind(command, kinds)
    .map((option) => `${command}:${option}`)).join('|');
}

function completionExclusions(): ReadonlyMap<string, readonly string[]> {
  const exclusions = new Map<string, Set<string>>();
  let changed = false;
  const add = (command: CliCommand, selected: string, excluded: string) => {
    const key = `${command}:${selected}`;
    const values = exclusions.get(key) ?? new Set<string>();
    if (!values.has(excluded)) { values.add(excluded); changed = true; }
    exclusions.set(key, values);
  };
  for (const definition of CLI_COMMAND_REGISTRY) {
    for (const constraint of definition.grammar.constraints) {
      if (constraint.kind === 'mutually_exclusive') {
        for (const selected of constraint.options) {
          for (const excluded of constraint.options) {
            if (selected !== excluded) add(definition.command, selected, excluded);
          }
        }
      } else if (constraint.kind === 'excludes_all' || constraint.kind === 'value_excludes') {
        const selected = constraint.kind === 'value_excludes'
          ? `${constraint.option}=${constraint.value}` : constraint.option;
        for (const excluded of constraint.excludedOptions) {
          add(definition.command, selected, excluded);
          add(definition.command, excluded, selected);
        }
      }
    }
  }
  do {
    changed = false;
    for (const definition of CLI_COMMAND_REGISTRY) {
      for (const constraint of definition.grammar.constraints) {
        if (constraint.kind !== 'requires_all' && constraint.kind !== 'requires_any') continue;
        const required = constraint.requiredOptions;
        for (const [key, blocked] of exclusions) {
          if (!key.startsWith(`${definition.command}:`)) continue;
          const unavailable = required.map((option) => blocked.has(option));
          if (constraint.kind === 'requires_all' ? unavailable.some(Boolean) : unavailable.every(Boolean)) {
            add(definition.command, key.slice(definition.command.length + 1), constraint.option);
          }
        }
        const requiredExclusions = required.map((option) => exclusions.get(`${definition.command}:${option}`) ?? new Set<string>());
        for (const blocked of new Set(requiredExclusions.flatMap((values) => [...values]))) {
          if (constraint.kind === 'requires_all' || requiredExclusions.every((values) => values.has(blocked))) {
            add(definition.command, constraint.option, blocked);
          }
        }
      }
    }
  } while (changed);
  return new Map([...exclusions].map(([key, values]) => [key, [...values]]));
}

const COMPLETION_EXCLUSIONS = completionExclusions();

/** The same transitive conflicts used by shell completion, including value-specific conflicts. */
export function optionExclusions(command: CliCommand, selection: string): readonly string[] {
  return COMPLETION_EXCLUSIONS.get(`${command}:${selection}`) ?? [];
}

function groupedCompletionExclusions(): readonly Readonly<{ keys: readonly string[]; excluded: string }>[] {
  const groups = new Map<string, string[]>();
  for (const [key, values] of COMPLETION_EXCLUSIONS) {
    const excluded = [...values].sort().join(' ');
    const keys = groups.get(excluded) ?? [];
    keys.push(key);
    groups.set(excluded, keys);
  }
  return [...groups].map(([excluded, keys]) => ({ keys, excluded }));
}

function repeatableOptions(command: CliCommand): readonly string[] {
  return commandDefinition(command).grammar.options
    .filter((option) => option.occurrence === 'repeatable').map((option) => option.option);
}

function bashCompletion(): string {
  const cases = CLI_COMMANDS.map((command) => `    ${command}) options="${commandOptions(command)}"; value_options="${optionNamesByKind(command, ['enum', 'file', 'integer', 'policy_list', 'text']).join(' ')}"; repeat_options="${repeatableOptions(command).join(' ')}"; file_limit=${maximumFilePositionals(command)} ;;`).join('\n');
  const commandValueCases = COMMAND_VALUE_OPTION_GROUPS.map((group) => `    ${group.commands.map((command) => `${command}:${group.option}`).join('|')}) _whoisleuth_complete_values "${group.values.join(' ')}"; return ;;`).join('\n');
  const valueCases = Object.entries(VALUE_OPTIONS).map(([option, values]) => `    ${option}) _whoisleuth_complete_values "${values.join(' ')}"; return ;;`).join('\n');
  const integerCases = CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
    .filter((option) => option.valueKind === 'integer')
    .map((option) => {
      const ordinary = integerValues(definition.command, option.option, null).join(' ');
      const conditional = option.integerRanges.find((range) => range.whenOptionPresent !== null);
      if (!conditional) {
        return `      ${definition.command}:${option.option}) COMPREPLY=( $(compgen -W "${ordinary}" -- "\${current}") ); return ;;`;
      }
      const narrowed = integerValues(definition.command, option.option, conditional.whenOptionPresent).join(' ');
      return `      ${definition.command}:${option.option}) if [[ " \${seen_options} " == *" ${conditional.whenOptionPresent} "* ]]; then integer_values="${narrowed}"; else integer_values="${ordinary}"; fi; COMPREPLY=( $(compgen -W "\${integer_values}" -- "\${current}") ); return ;;`;
    })).join('\n');
  const positionalValueCases = CLI_COMMANDS.flatMap((command) => {
    const values = positionalEnumValues(command);
    return values.length > 0
      ? [`      ${command}:0) if (( foreign_option == 0 && expect_value == 0 )) && [[ "\${current}" != -* ]]; then COMPREPLY=( $(compgen -W "${values.join(' ')}" -- "\${current}") ); return; fi ;;`]
      : [];
  }).join('\n');
  return `# WHOISleuth bash completion
_whoisleuth_direct_lookup_target() {
  local candidate="\${1}"
  [[ "\${candidate}" != -* ]] || return 1
  case " ${CLI_COMMANDS.join(' ')} " in *" \${candidate} "*) return 1 ;; esac
  "\${COMP_WORDS[0]}" "\${candidate}" --plan --json >/dev/null 2>&1
}
_whoisleuth_complete_files() {
  local candidate
  COMPREPLY=()
  # Readline handles quoting and escapes; preserve each path as one candidate.
  while IFS= read -r candidate; do
    COMPREPLY+=("\${candidate}")
  done < <(compgen -o default -- "\${1}")
}
_whoisleuth_exclusions() {
  case "\${1}:\${2}" in
${groupedCompletionExclusions().map((group) => `    ${group.keys.join('|')}) printf '%s' '${group.excluded}' ;;`).join('\n')}
  esac
}
_whoisleuth_complete_values() {
  local candidate
  COMPREPLY=()
  for candidate in $(compgen -W "\${1}" -- "\${current}"); do
    [[ " \${blocked_options} " == *" \${previous}=\${candidate} "* ]] || COMPREPLY+=("\${candidate}")
  done
}
_whoisleuth_completion() {
  local current previous command options value_options repeat_options file_limit positional_count expect_value foreign_option word integer_values seen_options i ended blocked_options value_option candidate available
  current="\${COMP_WORDS[COMP_CWORD]}"
  previous="\${COMP_WORDS[COMP_CWORD-1]}"
  command="\${COMP_WORDS[1]}"
  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "${CLI_COMMANDS.join(' ')} ${ROOT_META_ALIASES.join(' ')}" -- "\${current}") )
    return
  fi
  if _whoisleuth_direct_lookup_target "\${command}"; then
    command="lookup"
  fi
  case "\${command}" in
${cases}
    *) options="${COMMAND_META_ALIASES.join(' ')}"; value_options=""; file_limit=0 ;;
  esac
  positional_count=0
  expect_value=0
  foreign_option=0
  seen_options=""
  repeat_options="\${repeat_options:-}"
  blocked_options=""
  ended=0
  value_option=""
  for ((i=2; i<COMP_CWORD; i++)); do
    word="\${COMP_WORDS[i]}"
    if (( expect_value )); then
      blocked_options="\${blocked_options} $(_whoisleuth_exclusions "\${command}" "\${value_option}=\${word}")"
      expect_value=0; continue
    fi
    if (( ended )); then ((positional_count+=1)); continue; fi
    if [[ "\${word}" == -- ]]; then ended=1; continue; fi
    if [[ "\${word}" == -* ]]; then
      if [[ " \${options} " != *" \${word} "* ]]; then foreign_option=1; continue; fi
      seen_options="\${seen_options} \${word}"
      blocked_options="\${blocked_options} $(_whoisleuth_exclusions "\${command}" "\${word}")"
      if [[ " \${value_options} " == *" \${word} "* ]]; then expect_value=1; value_option="\${word}"; fi
    else
      ((positional_count+=1))
    fi
  done
  if (( ! ended && expect_value )) && [[ " \${options} " == *" \${previous} "* ]]; then
    case "\${command}:\${previous}" in
${commandValueCases}
    esac
    case "\${previous}" in
${valueCases}
    esac
    case "\${command}:\${previous}" in
      ${commandOptionPatterns(['file'])}) _whoisleuth_complete_files "\${current}"; return ;;
${integerCases}
      ${commandOptionPatterns(['text'])}) COMPREPLY=(); return ;;
    esac
  fi
  case "\${command}:\${positional_count}" in
${positionalValueCases}
  esac
  if (( file_limit > positional_count && foreign_option == 0 && expect_value == 0 )) && { (( ended )) || [[ "\${current}" != -* ]]; }; then
    _whoisleuth_complete_files "\${current}"
    return
  fi
  COMPREPLY=()
  (( ended || foreign_option || expect_value )) && return
  available=""
  for candidate in \${options}; do
    [[ " \${blocked_options} " == *" \${candidate} "* ]] && continue
    if [[ " \${seen_options} " == *" \${candidate} "* && " \${repeat_options} " != *" \${candidate} "* ]]; then continue; fi
    if (( COMP_CWORD > 2 )) && [[ " ${COMMAND_META_ALIASES.join(' ')} " == *" \${candidate} "* ]]; then continue; fi
    available="\${available} \${candidate}"
  done
  COMPREPLY=( $(compgen -W "\${available}" -- "\${current}") )
}
complete -o filenames -F _whoisleuth_completion whoisleuth
`;
}

function zshCompletion(): string {
  const commandEntries = CLI_COMMANDS.map((command) => `'${command}:${COMMAND_DESCRIPTIONS[command] || command}'`).join(' ');
  const cases = CLI_COMMANDS.map((command) => `    ${command}) options=(${commandOptions(command)}); value_options=(${optionNamesByKind(command, ['enum', 'file', 'integer', 'policy_list', 'text']).join(' ')}); repeat_options=(${repeatableOptions(command).join(' ')}); file_limit=${maximumFilePositionals(command)} ;;`).join('\n');
  const commandValueCases = COMMAND_VALUE_OPTION_GROUPS.map((group) => `    ${group.commands.map((command) => `${command}:${group.option}`).join('|')}) _whoisleuth_values ${group.values.join(' ')}; return ;;`).join('\n');
  const valueCases = Object.entries(VALUE_OPTIONS).map(([option, values]) => `    ${option}) _whoisleuth_values ${values.join(' ')}; return ;;`).join('\n');
  const integerCases = CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
    .filter((option) => option.valueKind === 'integer')
    .map((option) => {
      const ordinary = integerValues(definition.command, option.option, null).join(' ');
      const conditional = option.integerRanges.find((range) => range.whenOptionPresent !== null);
      if (!conditional) return `      ${definition.command}:${option.option}) compadd -- ${ordinary}; return ;;`;
      const narrowed = integerValues(definition.command, option.option, conditional.whenOptionPresent).join(' ');
      return `      ${definition.command}:${option.option}) if [[ " \${seen_options[*]} " == *" ${conditional.whenOptionPresent} "* ]]; then compadd -- ${narrowed}; else compadd -- ${ordinary}; fi; return ;;`;
    })).join('\n');
  const positionalValueCases = CLI_COMMANDS.flatMap((command) => {
    const values = positionalEnumValues(command);
    return values.length > 0
      ? [`    ${command}:0) if (( foreign_option == 0 && expect_value == 0 )) && [[ "\${words[CURRENT]}" != -* ]]; then compadd -- ${values.join(' ')}; return; fi ;;`]
      : [];
  }).join('\n');
  return `#compdef whoisleuth
_whoisleuth_direct_lookup_target() {
  local candidate="\${1}"
  [[ "\${candidate}" != -* ]] || return 1
  [[ " ${CLI_COMMANDS.join(' ')} " == *" \${candidate} "* ]] && return 1
  "\${words[1]}" "\${candidate}" --plan --json >/dev/null 2>&1
}
_whoisleuth_exclusions() {
  case "\${1}:\${2}" in
${groupedCompletionExclusions().map((group) => `    ${group.keys.join('|')}) print -r -- '${group.excluded}' ;;`).join('\n')}
  esac
}
_whoisleuth_values() {
  local candidate
  local -a values
  for candidate in "$@"; do
    [[ " \${blocked_options} " == *" \${previous}=\${candidate} "* ]] || values+=("\${candidate}")
  done
  (( \${#values} )) && compadd -- \${values[@]}
}
_whoisleuth() {
  local command previous word blocked_options="" value_option="" candidate
  local -a options commands value_options seen_options repeat_options available
  integer file_limit=0 positional_count=0 expect_value=0 foreign_option=0 ended=0 i
  commands=(${commandEntries} ${[
    ...HELP_META_ACTION.aliases.map((alias) => `'${alias}:Show help'`),
    ...VERSION_META_ACTION.aliases.map((alias) => `'${alias}:Show version'`),
  ].join(' ')})
  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi
  command="\${words[2]}"
  previous="\${words[CURRENT-1]}"
  if _whoisleuth_direct_lookup_target "\${command}"; then
    command="lookup"
  fi
  case "\${command}" in
${cases}
    *) options=(${COMMAND_META_ALIASES.join(' ')}); value_options=(); file_limit=0 ;;
  esac
  for ((i=3; i<CURRENT; i++)); do
    word="\${words[i]}"
    if (( expect_value )); then
      blocked_options="\${blocked_options} $(_whoisleuth_exclusions "\${command}" "\${value_option}=\${word}")"
      expect_value=0; continue
    fi
    if (( ended )); then ((positional_count+=1)); continue; fi
    if [[ "\${word}" == -- ]]; then ended=1; continue; fi
    if [[ "\${word}" == -* ]]; then
      if [[ " \${options[*]} " != *" \${word} "* ]]; then foreign_option=1; continue; fi
      seen_options+=("\${word}")
      blocked_options="\${blocked_options} $(_whoisleuth_exclusions "\${command}" "\${word}")"
      if [[ " \${value_options[*]} " == *" \${word} "* ]]; then expect_value=1; value_option="\${word}"; fi
    else
      ((positional_count+=1))
    fi
  done
  if (( ! ended && expect_value )) && [[ " \${options[*]} " == *" \${previous} "* ]]; then
    case "\${command}:\${previous}" in
${commandValueCases}
    esac
    case "\${previous}" in
${valueCases}
    esac
    case "\${command}:\${previous}" in
      ${commandOptionPatterns(['file'])}) _files; return ;;
${integerCases}
      ${commandOptionPatterns(['text'])}) _message 'value'; return ;;
    esac
  fi
  case "\${command}:\${positional_count}" in
${positionalValueCases}
  esac
  if (( file_limit > positional_count && foreign_option == 0 && expect_value == 0 )) && { (( ended )) || [[ "\${words[CURRENT]}" != -* ]]; }; then
    _files
    return
  fi
  (( ended || foreign_option || expect_value )) && return
  for candidate in \${options[@]}; do
    [[ " \${blocked_options} " == *" \${candidate} "* ]] && continue
    if [[ " \${seen_options[*]} " == *" \${candidate} "* && " \${repeat_options[*]} " != *" \${candidate} "* ]]; then continue; fi
    if (( CURRENT > 3 )) && [[ " ${COMMAND_META_ALIASES.join(' ')} " == *" \${candidate} "* ]]; then continue; fi
    available+=("\${candidate}")
  done
  (( \${#available} )) && compadd -- \${available[@]}
}
if [[ "\${funcstack[1]}" == "_whoisleuth" ]]; then
  _whoisleuth "\$@"
else
  compdef _whoisleuth whoisleuth
fi
`;
}

function fishCompletion(): string {
  const commandLines = CLI_COMMANDS.map((command) => (
    `__whoisleuth_add_command '${command}' '${COMMAND_DESCRIPTIONS[command]}'`
  ));
  const optionGroups = new Map<string, { option: string; arity: 0 | 1; file: boolean; commands: CliCommand[] }>();
  for (const definition of CLI_COMMAND_REGISTRY) {
    const options = [
      ...definition.grammar.options,
      ...definition.grammar.metaActions.map((id) => ({
        option: longMetaAlias(metaActionDefinition(id)), arity: 0 as const, valueKind: 'flag',
      })),
    ];
    for (const option of options) {
      const key = `${option.option}\u0000${option.arity}\u0000${option.valueKind === 'file'}`;
      const group = optionGroups.get(key) ?? {
        option: option.option,
        arity: option.arity,
        file: option.valueKind === 'file',
        commands: [],
      };
      group.commands.push(definition.command);
      optionGroups.set(key, group);
    }
  }
  const optionLines = [...optionGroups.values()].map((group) => {
    const condition = `__whoisleuth_command_is ${group.commands.join(' ')}`
      + (group.commands.includes('lookup') ? '; or __whoisleuth_direct_lookup_target' : '');
    return `complete -c whoisleuth -n 'begin; ${condition}; end; and __whoisleuth_option_available ${group.option}'${group.option === HELP_LONG_ALIAS ? ` -s ${HELP_SHORT_ALIAS.slice(1)}` : ''} -l ${group.option.slice(2)}${group.arity === 1 ? group.file ? ' -r -F' : ' -r -f' : ''}`;
  });
  const commandValueLines = COMMAND_VALUE_OPTION_GROUPS.flatMap((group) => {
    const lines = [
      `complete -c whoisleuth -n '__whoisleuth_command_is ${group.commands.join(' ')}; and __fish_prev_arg_in ${group.option}' -l ${group.option.slice(2)} -r -f -a '(__whoisleuth_values ${group.option} ${group.values.join(' ')})'`,
    ];
    if (group.commands.includes('lookup')) {
      lines.push(`complete -c whoisleuth -n '__whoisleuth_direct_lookup_target; and __fish_prev_arg_in ${group.option}' -l ${group.option.slice(2)} -r -f -a '(__whoisleuth_values ${group.option} ${group.values.join(' ')})'`);
    }
    return lines;
  });
  const valueLines = Object.entries(VALUE_OPTIONS).flatMap(([option, values]) => {
    const commands = CLI_COMMANDS.filter((command) => commandOptionSpec(command, option) !== null);
    const namedCondition = commands.length === CLI_COMMANDS.length
      ? `__fish_prev_arg_in ${option}`
      : `__whoisleuth_command_is ${commands.join(' ')}; and __fish_prev_arg_in ${option}`;
    const lines = commands.length > 0
      ? [`complete -c whoisleuth -n '${namedCondition}' -l ${option.slice(2)} -r -f -a '(__whoisleuth_values ${option} ${values.join(' ')})'`]
      : [];
    if (commands.includes('lookup')) {
      lines.push(`complete -c whoisleuth -n '__whoisleuth_direct_lookup_target; and __fish_prev_arg_in ${option}' -l ${option.slice(2)} -r -f -a '(__whoisleuth_values ${option} ${values.join(' ')})'`);
    }
    return lines;
  });
  const integerLines = CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
    .filter((option) => option.valueKind === 'integer')
    .flatMap((option) => option.integerRanges.map((range) => {
      const qualifiers = [
        `__fish_prev_arg_in ${option.option}`,
        `and __whoisleuth_value_expected ${option.option}`,
        `and __whoisleuth_command_is ${definition.command}`,
        ...(range.whenOptionPresent
          ? [`and __whoisleuth_seen ${definition.command} ${range.whenOptionPresent}`]
          : option.integerRanges.length > 1
            ? [`and not __whoisleuth_seen ${definition.command} ${option.integerRanges.find((candidate) => candidate.whenOptionPresent)?.whenOptionPresent}`]
            : []),
      ].join('; ');
      return `complete -c whoisleuth -n '${qualifiers}' -l ${option.option.slice(2)} -r -f -a '(__whoisleuth_integer_values ${range.minimum} ${range.maximum})'`;
    })));
  const positionalCases = CLI_COMMANDS.map((command) => {
    const definition = commandDefinition(command);
    const commandValueOptions = definition.grammar.options
      .filter((option) => option.arity === 1)
      .map((option) => option.option);
    return `    case ${command}\n        set options ${commandOptions(command)}\n        set value_options ${commandValueOptions.join(' ')}\n        set repeat_options ${repeatableOptions(command).join(' ')}\n        set limit ${maximumFilePositionals(command)}`;
  }).join('\n');
  const positionalEnumLines = CLI_COMMANDS.flatMap((command) => {
    const values = positionalEnumValues(command);
    return values.length > 0
      ? [`complete -c whoisleuth -n '__whoisleuth_position_is 0 ${command}' -a '${values.join(' ')}'`]
      : [];
  });
  return `# WHOISleuth fish
function __whoisleuth_clear_direct_lookup_cache --on-event fish_prompt
    set -e __whoisleuth_direct_lookup_cache_key
    set -e __whoisleuth_direct_lookup_cache_status
end
function __whoisleuth_direct_lookup_target
    set -l words (commandline -opc)
    if test (count \$words) -lt 2
        return 1
    end
    set -l first \$words[2]
    string match -q -- '-*' \$first; and return 1
    contains -- \$first ${CLI_COMMANDS.join(' ')}; and return 1
    set -l cache_key "\$words[1]:\$first"
    if test "\$__whoisleuth_direct_lookup_cache_key" = "\$cache_key"
        return \$__whoisleuth_direct_lookup_cache_status
    end
    \$words[1] \$first --plan --json >/dev/null 2>&1
    set -l result \$status
    set -g __whoisleuth_direct_lookup_cache_key \$cache_key
    set -g __whoisleuth_direct_lookup_cache_status \$result
    return \$result
end
function __whoisleuth_command_is
    set -l words (commandline -opc)
    test (count \$words) -ge 2; or return 1
    contains -- \$words[2] $argv
end
function __whoisleuth_add_command
    complete -c whoisleuth -n '__fish_use_subcommand' -a \$argv[1] -d \$argv[2]
end
function __whoisleuth_integer_values
    set -l value $argv[1]
    while test $value -le $argv[2]
        echo $value
        set value (math $value + 1)
    end
end
function __whoisleuth_exclusions
    switch "$argv[1]:$argv[2]"
${groupedCompletionExclusions().map((group) => `    case ${group.keys.map((key) => `'${key}'`).join(' ')}\n        printf '%s\\n' ${group.excluded}`).join('\n')}
    end
end
function __whoisleuth_position_state
    set -l expected_command $argv[1]
    set -l words (commandline -opc)
    test (count $words) -ge 2; or return 1
    set -l command $words[2]
    if not contains -- $command ${CLI_COMMANDS.join(' ')}
        __whoisleuth_direct_lookup_target; or return 1
        set command lookup
    end
    if test -n "$expected_command"
        test "$command" = "$expected_command"; or return 1
    end
    set -l options
    set -l value_options
    set -l repeat_options
    set -l limit 0
    switch $command
${positionalCases}
        case '*'
            return 1
    end
    set -l expect_value 0
    set -l value_option @none
    set -l ended 0
    set -l positional_count 0
    set -l seen
    set -l blocked
    for word in $words[3..-1]
        if test $expect_value -eq 1
            set -a blocked (__whoisleuth_exclusions $command "$value_option=$word")
            set expect_value 0
            set value_option @none
            continue
        end
        if test $ended -eq 1
            set positional_count (math $positional_count + 1)
            continue
        end
        if test "$word" = --
            set ended 1
            continue
        end
        if string match -q -- '-*' $word
            contains -- $word $options; or return 1
            set -a seen $word
            set -a blocked (__whoisleuth_exclusions $command $word)
            if contains -- $word $value_options
                set expect_value 1
                set value_option $word
            end
        else
            set positional_count (math $positional_count + 1)
        end
    end
    # Rows: position, file limit, pending option, separator, argument count,
    # supplied options, excluded options/values, and repeatable options.
    printf '%s\\n' $positional_count $limit $value_option $ended (math (count $words) - 2) "seen $seen" "blocked $blocked" "repeat $repeat_options"
end
function __whoisleuth_position_is
    set -l state (__whoisleuth_position_state $argv[2]); or return 1
    test "$state[3]" = @none; or return 1
    test $state[1] -eq $argv[1]
end
function __whoisleuth_file_position
    set -l words (commandline -opc)
    test (count $words) -ge 2; or return 1
    set -l state (__whoisleuth_position_state); or return 1
    test $state[2] -gt $state[1]; or return 1
    test "$state[3]" = @none; or return 1
    test $state[4] -eq 1; and return 0
    not string match -qr -- ^- (commandline -ct)
end
function __whoisleuth_seen
    set -l s (__whoisleuth_position_state $argv[1]); or return 1
    contains -- $argv[2] (string split ' ' -- $s[6])
end
function __whoisleuth_option_available
    set -l state (__whoisleuth_position_state); or return 1
    test $state[4] -eq 0; or return 1
    if test "$state[3]" != @none
        test "$state[3]" = "$argv[1]"
        return $status
    end
    contains -- $argv[1] (string split ' ' -- $state[7]); and return 1
    if contains -- $argv[1] (string split ' ' -- $state[6])
        contains -- $argv[1] (string split ' ' -- $state[8]); or return 1
    end
    if test $state[5] -gt 0
        contains -- $argv[1] ${COMMAND_META_ALIASES.join(' ')}; and return 1
    end
    return 0
end
function __whoisleuth_value_expected
    set -l state (__whoisleuth_position_state); or return 1
    test $state[4] -eq 0; and test "$state[3]" = "$argv[1]"
end
function __whoisleuth_values
    set -l state (__whoisleuth_position_state); or return 1
    test $state[4] -eq 0; and test "$state[3]" = "$argv[1]"; or return 1
    for value in $argv[2..-1]
        contains -- "$argv[1]=$value" (string split ' ' -- $state[7]); or printf '%s\\n' $value
    end
end
complete -c whoisleuth -f
${[HELP_META_ACTION, VERSION_META_ACTION].map((action) => (
    `complete -c whoisleuth -n '__fish_use_subcommand' -s ${shortMetaAlias(action).slice(1)} -l ${longMetaAlias(action).slice(2)}`
  )).join('\n')}
${commandLines.join('\n')}
functions -e __whoisleuth_add_command
${positionalEnumLines.join('\n')}
complete -c whoisleuth -n '__whoisleuth_file_position' -F
${optionLines.join('\n')}
${valueLines.join('\n')}
${commandValueLines.join('\n')}
${integerLines.join('\n')}
`;
}

function powershellCompletion(): string {
  const commandOptions = Object.fromEntries(CLI_COMMANDS.map((command) => [
    command,
    optionNames(command),
  ]));
  const positionalValuesByCommand = Object.fromEntries(CLI_COMMANDS.flatMap((command) => {
    const values = positionalEnumValues(command);
    return values.length > 0 ? [[`${command}:0`, values]] : [];
  }));
  const integerRanges = Object.fromEntries(CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
    .filter((option) => option.valueKind === 'integer')
    .map((option) => {
      const range = option.integerRanges.find((candidate) => candidate.whenOptionPresent === null);
      if (!range) throw new Error(`Missing ordinary completion range for ${definition.command} ${option.option}.`);
      return [`${definition.command}:${option.option}`, Object.freeze({
        minimum: range.minimum,
        maximum: range.maximum,
      })];
    })));
  const conditionalIntegerRanges = Object.fromEntries(CLI_COMMAND_REGISTRY.flatMap((definition) => definition.grammar.options
    .filter((option) => option.valueKind === 'integer')
    .flatMap((option) => option.integerRanges
      .filter((range) => range.whenOptionPresent !== null)
      .map((range) => [`${definition.command}:${option.option}`, Object.freeze({
        option: range.whenOptionPresent,
        minimum: range.minimum,
        maximum: range.maximum,
      })]))));
  return `# WHOISleuth PowerShell completion
Register-ArgumentCompleter -Native -CommandName whoisleuth -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $noMatch = { [System.Management.Automation.CompletionResult]::new(' ', 'no matches', 'ParameterValue', 'No completion available') }
  $completeFiles = {
    param($prefix)
    $files = @([System.Management.Automation.CompletionCompleters]::CompleteFilename($prefix))
    foreach ($file in $files) {
      # Native arguments need literal paths, not provider wildcard escapes.
      $path = $file.ToolTip
      if ($file.ResultType -eq 'ProviderContainer') { $path += [IO.Path]::DirectorySeparatorChar }
      $literal = "'" + [System.Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($path) + "'"
      [System.Management.Automation.CompletionResult]::new($literal, $file.ListItemText, $file.ResultType, $file.ToolTip)
    }
    if ($files.Count -eq 0) { & $noMatch }
  }
  $commands = @(${CLI_COMMANDS.map((command) => `'${command}'`).join(', ')})
  $options = @{
${Object.entries(commandOptions).map(([command, options]) => `    '${command}' = @(${options.map((option) => `'${option}'`).join(', ')})`).join('\n')}
  }
  $repeatOptions = @{
${CLI_COMMANDS.filter((command) => repeatableOptions(command).length > 0).map((command) => `    '${command}' = @(${repeatableOptions(command).map((option) => `'${option}'`).join(', ')})`).join('\n')}
  }
  $exclusions = @{
${[...COMPLETION_EXCLUSIONS].map(([key, excluded]) => `    '${key}' = @(${excluded.map((option) => `'${option}'`).join(', ')})`).join('\n')}
  }
  $values = @{
${[
    ...Object.entries(VALUE_OPTIONS).map(([option, values]) => `    '${option}' = @(${values.map((value) => `'${value}'`).join(', ')})`),
    ...Object.entries(VALUE_OPTIONS_BY_COMMAND).map(([key, values]) => `    '${key}' = @(${values.map((value) => `'${value}'`).join(', ')})`),
  ].join('\n')}
  }
  $fileOptions = @{
${CLI_COMMANDS.map((command) => `    '${command}' = @(${optionNamesByKind(command, ['file']).map((option) => `'${option}'`).join(', ')})`).join('\n')}
  }
  $textOptions = @{
${CLI_COMMANDS.map((command) => `    '${command}' = @(${optionNamesByKind(command, ['text']).map((option) => `'${option}'`).join(', ')})`).join('\n')}
  }
  $valueOptions = @{
${CLI_COMMANDS.map((command) => `    '${command}' = @(${optionNamesByKind(command, ['enum', 'file', 'integer', 'policy_list', 'text']).map((option) => `'${option}'`).join(', ')})`).join('\n')}
  }
  $fileLimits = @{
${FILE_POSITIONAL_COMMANDS.map((command) => `    '${command}' = ${maximumFilePositionals(command)}`).join('\n')}
  }
  $positionValues = @{
${Object.entries(positionalValuesByCommand).map(([key, values]) => `    '${key}' = @(${values.map((value) => `'${value}'`).join(', ')})`).join('\n')}
  }
  $integerRanges = @{
${Object.entries(integerRanges).map(([key, range]) => `    '${key}' = @(${range.minimum}, ${range.maximum})`).join('\n')}
  }
  $conditionalIntegerRanges = @{
${Object.entries(conditionalIntegerRanges).map(([key, range]) => `    '${key}' = @('${range.option}', ${range.minimum}, ${range.maximum})`).join('\n')}
  }
  $elements = @($commandAst.CommandElements | ForEach-Object {
    if ($_ -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $_.Value }
    else { $_.Extent.Text }
  })
  $command = if ($elements.Count -gt 1) { $elements[1] } else { '' }
  $previousIndex = if ($wordToComplete) { $elements.Count - 2 } else { $elements.Count - 1 }
  $previous = if ($previousIndex -ge 0) { $elements[$previousIndex] } else { '' }
  $rootCompletion = $elements.Count -eq 1 -or (
    $elements.Count -eq 2 -and $cursorPosition -le $commandAst.Extent.EndOffset
  )
  $directLookup = $false
  if ($command -notmatch '^-' -and $elements.Count -gt 1 -and $commands -notcontains $command) {
    & $elements[0] $command '--plan' '--json' *> $null
    $directLookup = $LASTEXITCODE -eq 0
  }
  if ($directLookup) { $command = 'lookup' }
  $commandKnown = $options.ContainsKey($command)
  $activeOptions = if ($commandKnown) { $options[$command] } else { @(${COMMAND_META_ALIASES.map((alias) => `'${alias}'`).join(', ')}) }
  $positionCount = 0
  $expectValue = $false
  $foreignOption = $false
  $ended = $false
  $valueOption = ''
  $seenOptions = @()
  $blockedOptions = @()
  for ($index = 2; $index -le $previousIndex; $index += 1) {
    $word = $elements[$index]
    if ($expectValue) {
      $key = "${'$'}{command}:${'$'}valueOption=$word"
      if ($exclusions.ContainsKey($key)) { $blockedOptions += $exclusions[$key] }
      $expectValue = $false; continue
    }
    if ($ended) { $positionCount += 1; continue }
    if ($word -eq '--') { $ended = $true; continue }
    if ($word.StartsWith('-')) {
      if ($activeOptions -notcontains $word) { $foreignOption = $true; continue }
      $seenOptions += $word
      $key = "${'$'}{command}:$word"
      if ($exclusions.ContainsKey($key)) { $blockedOptions += $exclusions[$key] }
      if ($valueOptions.ContainsKey($command) -and $valueOptions[$command] -contains $word) { $expectValue = $true; $valueOption = $word }
    } else {
      $positionCount += 1
    }
  }
  $previousOwned = -not $ended -and $expectValue -and $activeOptions -contains $previous
  if ($previousOwned -and $fileOptions.ContainsKey($command) -and $fileOptions[$command] -contains $previous) {
    & $completeFiles $wordToComplete
    return
  }
  if ($previousOwned -and $textOptions.ContainsKey($command) -and $textOptions[$command] -contains $previous) {
    $completionText = if ([string]::IsNullOrEmpty($wordToComplete)) { ' ' } else { [string]$wordToComplete }
    $listItemText = if ([string]::IsNullOrEmpty($wordToComplete)) { 'value' } else { [string]$wordToComplete }
    [System.Management.Automation.CompletionResult]::new($completionText, $listItemText, 'ParameterValue', 'Enter a value')
    return
  }
  $integerKey = "${'$'}{command}:${'$'}previous"
  if ($previousOwned -and $integerRanges.ContainsKey($integerKey)) {
    $range = $integerRanges[$integerKey]
    if ($conditionalIntegerRanges.ContainsKey($integerKey)) {
      $condition = $conditionalIntegerRanges[$integerKey]
      if ($seenOptions -contains $condition[0]) { $range = @($condition[1], $condition[2]) }
    }
    $matched = $false
    foreach ($number in $range[0]..$range[1]) {
      $candidate = [string]$number
      if ($candidate.StartsWith($wordToComplete, [System.StringComparison]::OrdinalIgnoreCase)) {
        [System.Management.Automation.CompletionResult]::new($candidate, $candidate, 'ParameterValue', $candidate)
        $matched = $true
      }
    }
    if (-not $matched) { & $noMatch }
    return
  }
  $valueKey = "${'$'}{command}:${'$'}previous"
  if (-not $values.ContainsKey($valueKey)) { $valueKey = $previous }
  if ($previousOwned -and $values.ContainsKey($valueKey)) {
    $matched = $false
    foreach ($candidate in $values[$valueKey]) {
      if ($blockedOptions -contains "$previous=$candidate") { continue }
      if ($candidate.StartsWith($wordToComplete, [System.StringComparison]::OrdinalIgnoreCase)) {
        [System.Management.Automation.CompletionResult]::new($candidate, $candidate, 'ParameterValue', $candidate)
        $matched = $true
      }
    }
    if (-not $matched) { & $noMatch }
    return
  }
  $positionKey = "${'$'}{command}:${'$'}positionCount"
  if ($positionValues.ContainsKey($positionKey) -and -not $foreignOption -and -not $expectValue -and -not $wordToComplete.StartsWith('-')) {
    $matched = $false
    foreach ($candidate in $positionValues[$positionKey]) {
      if ($candidate.StartsWith($wordToComplete, [System.StringComparison]::OrdinalIgnoreCase)) {
        [System.Management.Automation.CompletionResult]::new($candidate, $candidate, 'ParameterValue', $candidate)
        $matched = $true
      }
    }
    if (-not $matched) { & $noMatch }
    return
  }
  if ($fileLimits.ContainsKey($command) -and $fileLimits[$command] -gt $positionCount -and -not $foreignOption -and -not $expectValue -and ($ended -or -not $wordToComplete.StartsWith('-'))) {
    & $completeFiles $wordToComplete
    return
  }
  if ($ended -or $foreignOption -or $expectValue) { & $noMatch; return }
  $candidates = if ($rootCompletion -and -not $directLookup) {
    @($commands) + @(${ROOT_META_ALIASES.map((alias) => `'${alias}'`).join(', ')})
  } elseif ($commandKnown) {
    $activeOptions
  } else {
    @(${COMMAND_META_ALIASES.map((alias) => `'${alias}'`).join(', ')})
  }
  $matched = $false
  foreach ($candidate in $candidates) {
    if ($blockedOptions -contains $candidate) { continue }
    if ($seenOptions -contains $candidate -and (-not $repeatOptions.ContainsKey($command) -or $repeatOptions[$command] -notcontains $candidate)) { continue }
    if ($previousIndex -ge 2 -and @(${COMMAND_META_ALIASES.map((alias) => `'${alias}'`).join(', ')}) -contains $candidate) { continue }
    if ($candidate.StartsWith($wordToComplete, [System.StringComparison]::OrdinalIgnoreCase)) {
      [System.Management.Automation.CompletionResult]::new($candidate, $candidate, 'ParameterValue', $candidate)
      $matched = $true
    }
  }
  if (-not $matched) { & $noMatch }
}
`;
}

function buildShellCompletion(shell: CompletionShell): string {
  const script = shell === 'bash'
    ? bashCompletion()
    : shell === 'zsh'
      ? zshCompletion()
      : shell === 'fish'
        ? fishCompletion()
        : powershellCompletion();
  const byteLength = Buffer.byteLength(script, 'utf8');
  if (byteLength > MAX_CLI_COMPLETION_BYTES) {
    throw new RangeError(`Generated ${shell} completion is ${byteLength} UTF-8 bytes; the limit is ${MAX_CLI_COMPLETION_BYTES}.`);
  }
  return script;
}

export {
  MAX_CLI_COMPLETION_BYTES,
  buildShellCompletion,
};
