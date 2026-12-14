import { MAX_CLI_ARGUMENT_LENGTH, hasUnsafeCliText } from '../contracts/cli-grammar.mts';

export type CommandShell = 'posix' | 'powershell';

/** Quote one literal argument. Each executable keeps its own input limit. */
export function quoteCommandArgument(value: string, shell: CommandShell, maximum = MAX_CLI_ARGUMENT_LENGTH): string {
  if (!value || value.length > maximum || hasUnsafeCliText(value)) throw new Error('Each argument must contain bounded, visible text without line breaks.');
  // PowerShell recognises typographic apostrophes as single-quote delimiters too.
  return "'" + (shell === 'powershell' ? value.replace(/['\u2018-\u201b]/gu, quote => quote + quote) : value.replaceAll("'", "'\"'\"'")) + "'";
}
